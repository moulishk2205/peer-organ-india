import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { actorOf, isStateWide, requirePerm, requireStaff } from '../auth/session.js';
import { audit, verifyAuditChain } from '../audit/audit.js';
import { decideApproval, listApprovals } from '../services/approvals.js';
import { notifyOrgRoles, notifyState } from '../notify/notify.js';

export const governanceRouter = Router();

// ---------------- Notifications ----------------
governanceRouter.get('/notifications', async (req, res) => {
  res.json(await db.query('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [req.user!.id]));
});
governanceRouter.post('/notifications/read-all', async (req, res) => {
  await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user!.id]);
  res.json({ ok: true });
});
governanceRouter.post('/notifications/:id/read', async (req, res) => {
  await db.query('UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2', [req.params.id, req.user!.id]);
  res.json({ ok: true });
});

// ---------------- Two-person approvals ----------------
governanceRouter.get('/approvals', requireStaff, async (req, res) => res.json(await listApprovals(req)));
governanceRouter.post('/approvals/:id/decide', requireStaff, async (req, res) => {
  const b = parse(z.object({ approve: z.boolean(), reason: z.string().max(500).optional() }), req.body);
  if (!b.approve && !b.reason) throw badRequest('Give a reason for rejecting');
  res.json(await decideApproval(req, String(req.params.id), b.approve, b.reason));
});
governanceRouter.post('/approvals/:id/cancel', requireStaff, async (req, res) => {
  const a = await db.one<any>('SELECT * FROM approvals WHERE id = $1', [req.params.id]);
  if (!a) throw notFound('Approval');
  if (a.requested_by !== req.user!.id) throw forbidden();
  if (a.status !== 'PENDING') throw conflict('Already decided');
  await db.query(`UPDATE approvals SET status = 'CANCELLED', decided_at = now() WHERE id = $1`, [a.id]);
  await audit(actorOf(req), 'approval.cancelled', 'approval', a.id);
  res.json({ ok: true });
});

// ---------------- Emergency (break-glass) access ----------------
const BG_TYPES = { donor_case: 'donor_cases', recipient: 'recipients', living_pair: 'living_pairs' } as const;

governanceRouter.post('/break-glass', requireStaff, async (req, res) => {
  const b = parse(z.object({ entityType: z.enum(['donor_case', 'recipient', 'living_pair']), entityId: z.string().uuid(), reason: z.string().min(20, 'Describe the clinical emergency (20+ characters)').max(1000) }), req.body);
  const owner = await db.one<any>(`SELECT hospital_id FROM ${BG_TYPES[b.entityType]} WHERE id = $1`, [b.entityId]);
  if (!owner) throw notFound('Record');
  const g = await db.one<any>(`INSERT INTO break_glass(user_id, entity_type, entity_id, reason, expires_at) VALUES ($1,$2,$3,$4, now() + interval '60 minutes') RETURNING *`, [req.user!.id, b.entityType, b.entityId, b.reason]);
  await audit(actorOf(req), 'breakglass.granted', b.entityType, b.entityId, { grantId: g.id, reason: b.reason });
  const alert = { type: 'breakglass', severity: 'warning' as const, title: `Emergency access used by ${req.user!.name}`, body: b.reason, link: '/staff/admin/break-glass' };
  await notifyState(alert);
  await notifyOrgRoles(owner.hospital_id, ['HOSPITAL_ADMIN'], alert);
  res.status(201).json(g);
});

governanceRouter.get('/break-glass', requirePerm('breakglass.review'), async (req, res) => {
  res.json(
    await db.query(
      `SELECT g.*, u.name AS user_name, o.name AS user_org, r.name AS reviewed_by_name FROM break_glass g JOIN users u ON u.id = g.user_id LEFT JOIN organizations o ON o.id = u.org_id LEFT JOIN users r ON r.id = g.reviewed_by
        WHERE $1::boolean OR u.org_id = $2 ORDER BY g.reviewed_at NULLS FIRST, g.granted_at DESC LIMIT 200`,
      [isStateWide(req), req.user!.orgId],
    ),
  );
});

governanceRouter.post('/break-glass/:id/review', requirePerm('breakglass.review'), async (req, res) => {
  const b = parse(z.object({ outcome: z.enum(['JUSTIFIED', 'NOT_JUSTIFIED']), note: z.string().max(500).optional() }), req.body);
  const g = await db.one<any>('SELECT * FROM break_glass WHERE id = $1', [req.params.id]);
  if (!g) throw notFound('Grant');
  if (g.user_id === req.user!.id) throw forbidden('You cannot review your own emergency access');
  await db.query('UPDATE break_glass SET reviewed_by = $2, reviewed_at = now(), review_outcome = $3, expires_at = LEAST(expires_at, now()) WHERE id = $1', [g.id, req.user!.id, `${b.outcome}${b.note ? ': ' + b.note : ''}`]);
  await audit(actorOf(req), 'breakglass.reviewed', g.entity_type, g.entity_id, { grantId: g.id, outcome: b.outcome });
  res.json({ ok: true });
});

// ---------------- Audit log ----------------
governanceRouter.get('/audit', requirePerm('audit.read'), async (req, res) => {
  const q = parse(z.object({ entityType: z.string().optional(), entityId: z.string().optional(), action: z.string().optional(), before: z.coerce.number().optional(), limit: z.coerce.number().min(1).max(500).default(100) }), req.query);
  const rows = await db.query(
    `SELECT a.seq, a.ts, a.action, a.entity_type, a.entity_id, a.data, a.ip, a.hash, a.prev_hash, u.name AS actor, o.name AS org
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN organizations o ON o.id = a.actor_org_id
      WHERE ($1::boolean OR a.actor_org_id = $2)
        AND ($3::text IS NULL OR a.entity_type = $3) AND ($4::text IS NULL OR a.entity_id = $4) AND ($5::text IS NULL OR a.action LIKE $5 || '%')
        AND ($6::bigint IS NULL OR a.seq < $6)
      ORDER BY a.seq DESC LIMIT $7`,
    [isStateWide(req), req.user!.orgId, q.entityType ?? null, q.entityId ?? null, q.action ?? null, q.before ?? null, q.limit],
  );
  res.json(rows);
});

governanceRouter.get('/audit/verify', requirePerm('audit.read'), async (req, res) => {
  const r = await verifyAuditChain();
  await audit(actorOf(req), 'audit.verified', null, null, r);
  res.json(r);
});

// ---------------- Integrity flags ----------------
governanceRouter.get('/flags', requirePerm('flags.review'), async (req, res) => {
  const open = req.query.open !== 'false';
  res.json(await db.query(`SELECT f.*, u.name AS resolved_by_name FROM risk_flags f LEFT JOIN users u ON u.id = f.resolved_by WHERE ($1::boolean = false OR f.resolved_at IS NULL) ORDER BY f.severity = 'HIGH' DESC, f.created_at DESC LIMIT 300`, [open]));
});
governanceRouter.post('/flags/:id/resolve', requirePerm('flags.review'), async (req, res) => {
  const { resolution } = parse(z.object({ resolution: z.string().min(10).max(1000) }), req.body);
  const f = await db.one<any>('UPDATE risk_flags SET resolved_by = $2, resolved_at = now(), resolution = $3 WHERE id = $1 AND resolved_at IS NULL RETURNING *', [req.params.id, req.user!.id, resolution]);
  if (!f) throw notFound('Open flag');
  await audit(actorOf(req), 'flag.resolved', f.entity_type, f.entity_id, { flagId: f.id, code: f.code });
  res.json(f);
});

// ---------------- Gratitude letters moderation ----------------
governanceRouter.get('/letters', requirePerm('letters.moderate'), async (req, res) => {
  res.json(
    await db.query(
      `SELECT l.*, r.registry_id, r.hospital_id, dc.case_no, dh.name AS donor_hospital FROM letters l JOIN recipients r ON r.id = l.recipient_id LEFT JOIN donor_cases dc ON dc.id = l.case_id LEFT JOIN organizations dh ON dh.id = dc.hospital_id
        WHERE $1::boolean OR r.hospital_id = $2 OR dc.hospital_id = $2 ORDER BY l.status = 'SUBMITTED' DESC, l.created_at DESC`,
      [isStateWide(req), req.user!.orgId],
    ),
  );
});
governanceRouter.post('/letters/:id/moderate', requirePerm('letters.moderate'), async (req, res) => {
  const b = parse(z.object({ approve: z.boolean(), note: z.string().max(500).optional() }), req.body);
  const l = await db.one<any>(`SELECT l.*, r.hospital_id, dc.hospital_id AS donor_hospital_id FROM letters l JOIN recipients r ON r.id = l.recipient_id LEFT JOIN donor_cases dc ON dc.id = l.case_id WHERE l.id = $1`, [req.params.id]);
  if (!l) throw notFound('Letter');
  if (!isStateWide(req) && req.user!.orgId !== l.hospital_id) throw forbidden();
  if (l.status !== 'SUBMITTED') throw conflict('Already moderated');
  await db.query('UPDATE letters SET status = $2, moderated_by = $3, moderated_at = now(), moderation_note = $4 WHERE id = $1', [l.id, b.approve ? 'APPROVED' : 'REJECTED', req.user!.id, b.note ?? null]);
  await audit(actorOf(req), b.approve ? 'letter.approved' : 'letter.rejected', 'letter', l.id, {});
  if (b.approve && l.donor_hospital_id) await notifyOrgRoles(l.donor_hospital_id, ['TRANSPLANT_COORDINATOR'], { type: 'letter', title: 'A gratitude letter is ready to share with a donor family', link: '/staff/letters' });
  res.json({ ok: true });
});
