import { Router, type Request } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { signRecord, verifySignature } from '../lib/crypto.js';
import { actorOf, assertOrgAccess, hasPerm, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { DOC_TYPES } from '../domain/medical.js';

export const documentRouter = Router();
documentRouter.use(requireStaff);

const upload = multer({
  storage: multer.diskStorage({
    destination: config.storageDir,
    filename: (_req, _file, cb) => cb(null, crypto.randomUUID()),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
});

const MAGIC: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString() === '%PDF-',
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};

/** Resolves who owns the entity a document is attached to, for access control. */
async function ownerOf(entityType: string, entityId: string): Promise<{ org: string | null; partners: string[] }> {
  switch (entityType) {
    case 'donor_case': {
      const c = await db.one<any>('SELECT hospital_id FROM donor_cases WHERE id = $1', [entityId]);
      if (!c) throw notFound('Donor case');
      const partners = await db.query<any>(`SELECT DISTINCT o.hospital_id FROM offers o JOIN case_organs co ON co.id = o.case_organ_id WHERE co.case_id = $1 AND o.status = 'ACCEPTED'`, [entityId]);
      return { org: c.hospital_id, partners: partners.map((p) => p.hospital_id) };
    }
    case 'living_pair': {
      const p = await db.one<any>('SELECT hospital_id FROM living_pairs WHERE id = $1', [entityId]);
      if (!p) throw notFound('Pair');
      return { org: p.hospital_id, partners: [] };
    }
    case 'recipient': {
      const r = await db.one<any>('SELECT hospital_id FROM recipients WHERE id = $1', [entityId]);
      if (!r) throw notFound('Recipient');
      return { org: r.hospital_id, partners: [] };
    }
    case 'organization':
      return { org: entityId, partners: [] };
    default:
      throw badRequest('Unsupported entity type');
  }
}

async function checkAccess(req: Request, entityType: string, entityId: string) {
  const o = await ownerOf(entityType, entityId);
  if (entityType === 'living_pair' && req.user!.roles.includes('AUTH_COMMITTEE')) return o;
  await assertOrgAccess(req, o.org, entityType, entityId, o.partners);
  return o;
}

documentRouter.get('/types', (_req, res) => res.json(DOC_TYPES));

documentRouter.get('/', async (req, res) => {
  const q = parse(z.object({ entityType: z.string(), entityId: z.string().uuid() }), req.query);
  await checkAccess(req, q.entityType, q.entityId);
  res.json(
    await db.query(
      `SELECT d.id, d.doc_type, d.filename, d.mime, d.size_bytes, d.sha256, d.status, d.uploaded_at, d.verified_at, d.review_note, d.signature,
              u.name AS uploaded_by_name, v.name AS verified_by_name
         FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by LEFT JOIN users v ON v.id = d.verified_by
        WHERE d.entity_type = $1 AND d.entity_id = $2 ORDER BY d.uploaded_at DESC`,
      [q.entityType, q.entityId],
    ),
  );
});

documentRouter.post('/', requirePerm('document.upload'), upload.single('file'), async (req, res) => {
  const file = req.file;
  try {
    if (!file) throw badRequest('Attach a file');
    const b = parse(z.object({ entityType: z.enum(['donor_case', 'living_pair', 'recipient', 'organization']), entityId: z.string().uuid(), docType: z.enum(Object.keys(DOC_TYPES) as [string, ...string[]]) }), req.body);
    await checkAccess(req, b.entityType, b.entityId);
    const buf = fs.readFileSync(file.path);
    const mime = Object.keys(MAGIC).find((m) => MAGIC[m](buf));
    if (!mime) throw badRequest('Only PDF, PNG or JPEG files are accepted');
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const safeName = path.basename(file.originalname).replace(/[^\w.\- ]+/g, '_').slice(0, 150);
    const d = await db.one<any>(
      `INSERT INTO documents(entity_type, entity_id, doc_type, filename, mime, size_bytes, sha256, storage_key, uploaded_by, uploaded_org) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, doc_type, status, sha256, uploaded_at`,
      [b.entityType, b.entityId, b.docType, safeName, mime, file.size, sha, path.basename(file.path), req.user!.id, req.user!.orgId],
    );
    await audit(actorOf(req), 'document.uploaded', b.entityType, b.entityId, { documentId: d.id, docType: b.docType, sha256: sha });
    res.status(201).json(d);
  } catch (e) {
    if (file) fs.rmSync(file.path, { force: true });
    throw e;
  }
});

documentRouter.get('/:id/download', async (req, res) => {
  const d = await db.one<any>('SELECT * FROM documents WHERE id = $1', [req.params.id]);
  if (!d) throw notFound('Document');
  await checkAccess(req, d.entity_type, d.entity_id);
  const p = path.join(config.storageDir, path.basename(d.storage_key));
  if (!fs.existsSync(p)) throw notFound('Stored file');
  const buf = fs.readFileSync(p);
  const intact = crypto.createHash('sha256').update(buf).digest('hex') === d.sha256;
  if (!intact) {
    await audit(actorOf(req), 'document.integrity_failure', d.entity_type, d.entity_id, { documentId: d.id });
    throw conflict('Stored file failed its integrity check and has been withheld. The incident has been logged.');
  }
  await audit(actorOf(req), 'document.downloaded', d.entity_type, d.entity_id, { documentId: d.id });
  res.setHeader('Content-Type', d.mime);
  res.setHeader('Content-Disposition', `inline; filename="${d.filename.replace(/"/g, '')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buf);
});

/** Verification is done by a different person from the uploader (four-eyes) and is digitally signed. */
documentRouter.post('/:id/verify', requirePerm('document.verify'), async (req, res) => {
  const b = parse(z.object({ approve: z.boolean(), note: z.string().max(500).optional() }), req.body);
  const d = await db.one<any>('SELECT * FROM documents WHERE id = $1', [req.params.id]);
  if (!d) throw notFound('Document');
  await checkAccess(req, d.entity_type, d.entity_id);
  if (d.uploaded_by === req.user!.id) throw forbidden('A document must be verified by someone other than the uploader');
  if (d.status !== 'UPLOADED') throw conflict('Document already reviewed');
  if (!b.approve && !b.note) throw badRequest('Give a reason for rejecting');
  const sig = b.approve ? signRecord(req.user!.id, req.user!.name, d.sha256) : null;
  await db.query(`UPDATE documents SET status = $2, verified_by = $3, verified_at = now(), review_note = $4, signature = $5 WHERE id = $1`, [d.id, b.approve ? 'VERIFIED' : 'REJECTED', req.user!.id, b.note ?? null, sig ? JSON.stringify(sig) : null]);
  await audit(actorOf(req), b.approve ? 'document.verified' : 'document.rejected', d.entity_type, d.entity_id, { documentId: d.id, docType: d.doc_type, note: b.note ?? null });
  res.json({ status: b.approve ? 'VERIFIED' : 'REJECTED', signature: sig });
});

documentRouter.get('/:id/signature', async (req, res) => {
  const d = await db.one<any>('SELECT * FROM documents WHERE id = $1', [req.params.id]);
  if (!d) throw notFound('Document');
  await checkAccess(req, d.entity_type, d.entity_id);
  if (!d.signature) return void res.json({ signed: false });
  let valid = false;
  try {
    valid = verifySignature(d.signature) && d.signature.contentHash === d.sha256;
  } catch {
    valid = false;
  }
  res.json({ signed: true, valid, signature: d.signature, canVerify: hasPerm(req, 'document.verify') });
});
