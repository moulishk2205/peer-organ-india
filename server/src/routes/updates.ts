import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { actorOf, isStateWide, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { afterPublish, publishUpdate } from '../services/citizenUpdates.js';

/** Staff side of hospital-approved citizen communication. */
export const updatesRouter = Router();
updatesRouter.use(requireStaff, requirePerm('letters.moderate'));

const TABLE = { RECIPIENT: 'recipients', LIVING_DONOR: 'living_pairs', DONOR_FAMILY: 'donor_cases' } as const;

async function ownerHospital(audience: keyof typeof TABLE, entityId: string): Promise<string> {
  const row = await db.one<any>(`SELECT hospital_id FROM ${TABLE[audience]} WHERE id = $1`, [entityId]);
  if (!row) throw notFound('Record');
  return row.hospital_id;
}

updatesRouter.get('/', async (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  const rows = await db.query(
    `SELECT u.*, cb.name AS published_by_name,
            CASE u.audience WHEN 'RECIPIENT' THEN (SELECT r.registry_id || ' · ' || r.name FROM recipients r WHERE r.id = u.entity_id)
                            WHEN 'LIVING_DONOR' THEN (SELECT lp.pair_no || ' · donor ' || lp.donor_name FROM living_pairs lp WHERE lp.id = u.entity_id)
                            ELSE (SELECT dc.case_no || ' · family of donor' FROM donor_cases dc WHERE dc.id = u.entity_id) END AS target
       FROM citizen_updates u LEFT JOIN users cb ON cb.id = u.published_by
      WHERE ($1::boolean OR u.hospital_id = $2) AND ($3::text IS NULL OR u.status = $3)
      ORDER BY u.status = 'DRAFT' DESC, coalesce(u.published_at, u.created_at) DESC LIMIT 300`,
    [isStateWide(req), req.user!.orgId, status],
  );
  res.json(rows);
});

/** Search people this hospital may write to. */
updatesRouter.get('/targets', async (req, res) => {
  const q = `%${String(req.query.q ?? '').trim()}%`;
  const org = req.user!.orgId;
  const all = isStateWide(req);
  const recips = await db.query(`SELECT 'RECIPIENT' AS audience, id, registry_id || ' · ' || name || ' (' || lower(organ) || ', ' || lower(status) || ')' AS label FROM recipients WHERE ($1::boolean OR hospital_id = $2) AND (registry_id ILIKE $3 OR name ILIKE $3) ORDER BY updated_at DESC LIMIT 10`, [all, org, q]);
  const pairs = await db.query(`SELECT 'LIVING_DONOR' AS audience, id, pair_no || ' · donor ' || donor_name AS label FROM living_pairs WHERE ($1::boolean OR hospital_id = $2) AND (pair_no ILIKE $3 OR donor_name ILIKE $3) ORDER BY created_at DESC LIMIT 10`, [all, org, q]);
  const fams = await db.query(`SELECT 'DONOR_FAMILY' AS audience, id, case_no || ' · family of donor (' || coalesce(family->>'consenterName','—') || ')' AS label FROM donor_cases WHERE ($1::boolean OR hospital_id = $2) AND family->>'decision' = 'GRANTED' AND (case_no ILIKE $3 OR family->>'consenterName' ILIKE $3) ORDER BY created_at DESC LIMIT 10`, [all, org, q]);
  res.json([...recips, ...pairs, ...fams]);
});

const content = z.object({ title: z.string().min(3).max(140), body: z.string().min(10).max(2000), kind: z.enum(['INFO', 'ACTION', 'MILESTONE', 'URGENT']).default('INFO') });

/** A coordinator writing and publishing an update is itself the hospital's approval. */
updatesRouter.post('/', async (req, res) => {
  const b = parse(content.extend({ audience: z.enum(['RECIPIENT', 'LIVING_DONOR', 'DONOR_FAMILY']), entityId: z.string().uuid() }), req.body);
  const hospitalId = await ownerHospital(b.audience, b.entityId);
  if (!isStateWide(req) && hospitalId !== req.user!.orgId) throw forbidden('You can only write to your own hospital’s patients and families');
  const u = await db.one<any>(
    `INSERT INTO citizen_updates(audience, entity_id, hospital_id, kind, title, body, status, trigger, created_by, published_by, published_at) VALUES ($1,$2,$3,$4,$5,$6,'PUBLISHED','manual',$7,$7,now()) RETURNING *`,
    [b.audience, b.entityId, hospitalId, b.kind, b.title, b.body, req.user!.id],
  );
  await afterPublish(u, actorOf(req));
  res.status(201).json(u);
});

updatesRouter.post('/:id/publish', async (req, res) => {
  const b = parse(content.partial(), req.body);
  const u = await db.one<any>('SELECT * FROM citizen_updates WHERE id = $1', [req.params.id]);
  if (!u) throw notFound('Update');
  if (!isStateWide(req) && u.hospital_id !== req.user!.orgId) throw forbidden();
  if (u.status !== 'DRAFT') throw conflict('Already handled');
  if (b.title || b.body || b.kind) await db.query('UPDATE citizen_updates SET title = coalesce($2, title), body = coalesce($3, body), kind = coalesce($4, kind) WHERE id = $1', [u.id, b.title ?? null, b.body ?? null, b.kind ?? null]);
  const done = await publishUpdate(u.id, actorOf(req));
  if (!done) throw badRequest('Could not publish');
  res.json(done);
});

updatesRouter.post('/:id/discard', async (req, res) => {
  const u = await db.one<any>('SELECT * FROM citizen_updates WHERE id = $1', [req.params.id]);
  if (!u) throw notFound('Update');
  if (!isStateWide(req) && u.hospital_id !== req.user!.orgId) throw forbidden();
  if (u.status !== 'DRAFT') throw conflict('Already handled');
  await db.query(`UPDATE citizen_updates SET status = 'DISCARDED' WHERE id = $1`, [u.id]);
  await audit(actorOf(req), 'citizen_update.discarded', u.audience.toLowerCase(), u.entity_id, { updateId: u.id });
  res.json({ ok: true });
});
