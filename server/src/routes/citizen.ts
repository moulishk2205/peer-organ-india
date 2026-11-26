import { Router } from 'express';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { sha256, signRecord } from '../lib/crypto.js';
import { nextCode } from '../lib/ids.js';
import { actorOf, requireCitizen } from '../auth/session.js';
import { audit, stableStringify } from '../audit/audit.js';
import { ORGANS, TISSUES, ageYears, yearsSince, requiredLivingDocs, DOC_TYPES } from '../domain/medical.js';

const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const inDate = (d: string | Date) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
import { notifyOrgRoles } from '../notify/notify.js';

export const pledgeRouter = Router();
export const patientRouter = Router();

/**
 * Cultural & faith care preferences. These support counselling, last rites and hospital
 * care. They are NEVER visible to, or used by, the allocation engine.
 */
export const carePreferencesSchema = z
  .object({
    faith: z.string().max(60).optional(),
    faithCounsellor: z.boolean().optional(),
    lastRitesNotes: z.string().max(500).optional(),
    bodyReleaseUrgency: z.enum(['STANDARD', 'SAME_DAY', 'BEFORE_SUNSET']).optional(),
    dietary: z.string().max(100).optional(),
    language: z.enum(['en', 'hi', 'ta', 'te', 'kn', 'ml', 'mr', 'bn']).optional(),
    notes: z.string().max(500).optional(),
  })
  .strict();

const nomineeSchema = z.object({ name: z.string().min(2).max(120), relationship: z.string().min(2).max(40), phone: z.string().regex(/^[6-9]\d{9}$/) });

pledgeRouter.use(requireCitizen);

pledgeRouter.get('/mine', async (req, res) => {
  const p = await db.one('SELECT * FROM pledges WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [req.user!.id]);
  res.json(p);
});

pledgeRouter.post('/', async (req, res) => {
  if (!req.user!.identityVerified) throw badRequest('Complete Aadhaar / ABHA verification before pledging');
  const body = parse(
    z.object({
      organs: z.array(z.enum(ORGANS)).default([]),
      tissues: z.array(z.enum(TISSUES)).default([]),
      nominees: z.array(nomineeSchema).min(1, 'Add at least one family member to be informed').max(4),
      carePreferences: carePreferencesSchema.prefault({}),
      declaration: z.literal(true, { error: 'You must accept the declaration' }),
    }),
    req.body,
  );
  if (body.organs.length + body.tissues.length === 0) throw badRequest('Select at least one organ or tissue');
  const u = await db.one<any>('SELECT name, dob FROM users WHERE id = $1', [req.user!.id]);
  if (u?.dob && ageYears(u.dob) < 18) throw badRequest('Pledges can be made by persons aged 18 or above. Minors may be registered by a parent at the time of donation.');
  const content = { userId: req.user!.id, organs: body.organs, tissues: body.tissues, nominees: body.nominees };
  const signature = signRecord(req.user!.id, u.name, sha256(stableStringify(content)));
  const existing = await db.one<any>(`SELECT id, pledge_no FROM pledges WHERE user_id = $1 AND status = 'ACTIVE'`, [req.user!.id]);
  let pledge;
  if (existing) {
    pledge = await db.one(
      `UPDATE pledges SET organs = $2, tissues = $3, nominees = $4, care_preferences = $5, signature = $6, updated_at = now() WHERE id = $1 RETURNING *`,
      [existing.id, body.organs, body.tissues, JSON.stringify(body.nominees), JSON.stringify(body.carePreferences), JSON.stringify(signature)],
    );
  } else {
    pledge = await db.one(
      `INSERT INTO pledges(user_id, pledge_no, organs, tissues, nominees, care_preferences, signature) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user!.id, await nextCode('PL'), body.organs, body.tissues, JSON.stringify(body.nominees), JSON.stringify(body.carePreferences), JSON.stringify(signature)],
    );
  }
  await audit(actorOf(req), existing ? 'pledge.updated' : 'pledge.created', 'pledge', pledge.id, { organs: body.organs, tissues: body.tissues });
  res.status(existing ? 200 : 201).json(pledge);
});

pledgeRouter.post('/revoke', async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().max(300).optional() }), req.body);
  const p = await db.one<any>(`UPDATE pledges SET status = 'REVOKED', revoked_at = now() WHERE user_id = $1 AND status = 'ACTIVE' RETURNING id`, [req.user!.id]);
  if (!p) throw notFound('Active pledge');
  await audit(actorOf(req), 'pledge.revoked', 'pledge', p.id, { reason: reason ?? null });
  res.json({ ok: true });
});

const label = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

pledgeRouter.get('/certificate.pdf', async (req, res) => {
  const p = await db.one<any>(`SELECT p.*, u.name, u.abha_id FROM pledges p JOIN users u ON u.id = p.user_id WHERE p.user_id = $1 AND p.status = 'ACTIVE'`, [req.user!.id]);
  if (!p) throw notFound('Active pledge');
  const verifyUrl = `${config.publicOrigin}/verify/${p.pledge_no}`;
  const qr = await QRCode.toBuffer(verifyUrl, { margin: 1, width: 180 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="pledge-${p.pledge_no}.pdf"`);
  const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: `Organ Donor Pledge ${p.pledge_no}`, Author: 'Peer Organ India' } });
  doc.pipe(res);
  doc.rect(28, 28, doc.page.width - 56, doc.page.height - 56).lineWidth(1.5).stroke('#0b7a66');
  doc.fillColor('#0b7a66').fontSize(11).text('PEER ORGAN INDIA  ·  ' + config.stateName.toUpperCase(), { align: 'center' });
  doc.moveDown(0.6).fillColor('#111').fontSize(24).text('Organ & Tissue Donor Pledge', { align: 'center' });
  doc.fontSize(10).fillColor('#555').text('Form 7 — under the Transplantation of Human Organs and Tissues Act, 1994 and Rules, 2014', { align: 'center' });
  doc.moveDown(2).fillColor('#111').fontSize(12);
  doc.text(`I, ${p.name}, of my own free will, pledge to donate the following after my death:`);
  doc.moveDown(0.8).fontSize(13).fillColor('#0b7a66').text([...p.organs, ...p.tissues].map(label).join('  ·  '));
  doc.moveDown(1).fillColor('#111').fontSize(11);
  doc.text(`Pledge number: ${p.pledge_no}`);
  if (p.abha_id) doc.text(`ABHA number: ${p.abha_id}`);
  doc.text(`Registered on: ${new Date(p.created_at).toDateString()}   Last updated: ${new Date(p.updated_at).toDateString()}`);
  doc.moveDown(0.8).text('Family members to be informed:');
  for (const n of p.nominees) doc.text(`   • ${n.name} (${n.relationship}) — ${n.phone.replace(/^(\d{2})\d{5}/, '$1•••••')}`);
  doc.moveDown(1.2).fontSize(10).fillColor('#444').text(
    'Please share your decision with your family. At the time of death, the consent of the person lawfully in possession of the body (Form 8) is also obtained. ' +
      'You may update or revoke this pledge at any time from the Peer Organ India portal.',
  );
  doc.moveDown(1).fontSize(8).fillColor('#777').text(`Digital signature: ${p.signature?.mac?.slice(0, 32)}…  signed ${p.signature?.signedAt}`);
  doc.image(qr, doc.page.width - 56 - 110, doc.page.height - 56 - 130, { width: 110 });
  doc.fontSize(8).text('Scan to verify', doc.page.width - 56 - 110, doc.page.height - 56 - 18, { width: 110, align: 'center' });
  doc.end();
});

// ---------------- Patient (recipient) portal: read-only, no donor information ----------------
patientRouter.use(requireCitizen);

async function linkedRecipients(userId: string) {
  const u = await db.one<any>('SELECT phone, abha_id FROM users WHERE id = $1', [userId]);
  return db.query<any>(
    `SELECT r.id, r.registry_id, r.organ, r.status, r.status_reason, r.listing_date, r.dialysis_start, r.blood_group, r.care_preferences,
            r.hospital_id, r.linked_user_id, o.name AS hospital_name, o.phone AS hospital_phone, o.city AS hospital_city, r.updated_at
       FROM recipients r JOIN organizations o ON o.id = r.hospital_id
      WHERE r.linked_user_id = $1 OR (r.phone IS NOT NULL AND r.phone = $2) OR (r.abha_id IS NOT NULL AND r.abha_id = $3)
      ORDER BY r.created_at DESC`,
    [userId, u?.phone ?? null, u?.abha_id ?? null],
  );
}

patientRouter.get('/me', async (req, res) => {
  const rows = await linkedRecipients(req.user!.id);
  const out = [];
  for (const r of rows) {
    if (!r.linked_user_id) await db.query('UPDATE recipients SET linked_user_id = $2 WHERE id = $1 AND linked_user_id IS NULL', [r.id, req.user!.id]);
    const docs = await db.query<any>(`SELECT doc_type, status, uploaded_at FROM documents WHERE entity_type = 'recipient' AND entity_id = $1`, [r.id]);
    const outcomes = await db.query<any>('SELECT followup_day, graft_functioning, recorded_at FROM outcomes WHERE recipient_id = $1 ORDER BY followup_day', [r.id]);
    out.push({
      ...r,
      waitingYears: +yearsSince(r.dialysis_start ?? r.listing_date).toFixed(1),
      documents: docs,
      outcomes,
      guidance:
        r.status === 'ACTIVE'
          ? ['Keep your phone reachable at all times — offers must be answered quickly.', 'Attend monthly antibody (PRA) blood tests so your record stays current.', 'Tell your coordinator about any infection, hospital admission or travel.']
          : r.status === 'ON_HOLD'
            ? ['You are temporarily not receiving offers. Contact your transplant coordinator to understand what is needed to reactivate.']
            : [],
    });
  }
  res.json(out);
});

patientRouter.patch('/recipients/:id/preferences', async (req, res) => {
  const prefs = parse(carePreferencesSchema, req.body);
  const rows = await linkedRecipients(req.user!.id);
  if (!rows.some((r) => r.id === req.params.id)) throw forbidden();
  await db.query('UPDATE recipients SET care_preferences = $2, updated_at = now() WHERE id = $1', [req.params.id, JSON.stringify(prefs)]);
  await audit(actorOf(req), 'recipient.care_preferences', 'recipient', String(req.params.id), {});
  res.json({ ok: true });
});

/**
 * One personal dashboard for every role a citizen may have: pledger, waiting-list patient,
 * living donor, or family of a deceased donor. Only the citizen's own records are returned, and
 * anything about donors, offers or other families appears only through updates a hospital has
 * explicitly published (or letters a coordinator approved).
 */
patientRouter.get('/overview', async (req, res) => {
  const me = await db.one<any>('SELECT id, phone, abha_id, aadhaar_token FROM users WHERE id = $1', [req.user!.id]);
  const published = async (audience: string, entityId: string) =>
    db.query(`SELECT id, kind, title, body, published_at FROM citizen_updates WHERE audience = $1 AND entity_id = $2 AND status = 'PUBLISHED' ORDER BY published_at DESC`, [audience, entityId]);
  const step = (label: string, state: 'done' | 'current' | 'todo' | 'paused', note?: string) => ({ label, state, note });

  const pledge = await db.one<any>(`SELECT pledge_no, status, organs, tissues, nominees, care_preferences, created_at, updated_at FROM pledges WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [me.id]);

  // ---- waiting-list patient ----
  const patient = [];
  for (const r of await linkedRecipients(me.id)) {
    if (!r.linked_user_id) await db.query('UPDATE recipients SET linked_user_id = $2 WHERE id = $1 AND linked_user_id IS NULL', [r.id, me.id]);
    const outcomes = await db.query<any>('SELECT followup_day, graft_functioning, recorded_at FROM outcomes WHERE recipient_id = $1 ORDER BY followup_day', [r.id]);
    const s = r.status;
    const journey = [
      step('Registered by hospital', 'done', inDate(r.listing_date)),
      step('Waiting for a match', s === 'ACTIVE' ? 'current' : s === 'ON_HOLD' ? 'paused' : s === 'TRANSPLANTED' ? 'done' : 'todo', s === 'ON_HOLD' ? 'Offers paused by your team' : undefined),
      step('Transplant', s === 'TRANSPLANTED' ? 'done' : 'todo'),
      step('Recovery & follow-up', s === 'TRANSPLANTED' ? (outcomes.length >= 5 ? 'done' : 'current') : 'todo', s === 'TRANSPLANTED' ? `${outcomes.length} of 5 check-ups recorded` : undefined),
    ];
    const due = [7, 30, 90, 180, 365].filter((d) => !outcomes.some((o) => o.followup_day === d));
    patient.push({
      id: r.id, registryId: r.registry_id, organ: r.organ, status: s, statusReason: r.status_reason, listingDate: r.listing_date,
      waitingYears: +yearsSince(r.dialysis_start ?? r.listing_date).toFixed(1), hospital: { name: r.hospital_name, phone: r.hospital_phone, city: r.hospital_city },
      journey, outcomes, nextFollowUpDay: s === 'TRANSPLANTED' ? due[0] ?? null : null, carePreferences: r.care_preferences,
      checklist: s === 'TRANSPLANTED'
        ? ['Take anti-rejection medicines at the same time every day', 'Never stop or change medicines without your team', 'Report fever, pain at the graft, or reduced urine immediately', 'Avoid crowded places and raw food for the first 3 months']
        : s === 'ACTIVE'
          ? ['Keep your phone switched on and charged — offers must be answered within minutes', 'Give monthly blood samples for antibody (PRA) testing', 'Tell your coordinator about infections, admissions or travel', 'Keep a bag ready with ID, ABHA card and current medicines']
          : ['Contact your transplant coordinator to understand the next step'],
      updates: await published('RECIPIENT', r.id),
    });
  }

  // ---- living donor ----
  const living = [];
  const pairs = await db.query<any>(
    `SELECT lp.*, o.name AS hospital_name, o.phone AS hospital_phone FROM living_pairs lp JOIN organizations o ON o.id = lp.hospital_id
      WHERE (lp.donor_phone IS NOT NULL AND lp.donor_phone = $1) OR (lp.donor_aadhaar_token IS NOT NULL AND lp.donor_aadhaar_token = $2) ORDER BY lp.created_at DESC`,
    [me.phone, me.aadhaar_token],
  );
  for (const p of pairs) {
    const docs = await db.query<any>(`SELECT doc_type, status FROM documents WHERE entity_type = 'living_pair' AND entity_id = $1`, [p.id]);
    const required = requiredLivingDocs(p.relation_category, p.donor_nationality !== 'IN');
    const verified = new Set(docs.filter((d) => d.status === 'VERIFIED').map((d) => d.doc_type));
    const hearing = await db.one<any>('SELECT scheduled_at, venue, decision, decided_at FROM committee_hearings WHERE pair_id = $1 ORDER BY scheduled_at DESC LIMIT 1', [p.id]);
    const st = p.status as string;
    const order = ['DOCS_PENDING', 'COMMITTEE_SCHEDULED', 'APPROVED', 'IN_EXCHANGE_POOL', 'EXCHANGE_MATCHED', 'TRANSPLANTED'];
    const at = order.indexOf(st);
    const exchange = ['IN_EXCHANGE_POOL', 'EXCHANGE_MATCHED'].includes(st) || (st === 'TRANSPLANTED' && !p.compatibility?.compatible);
    const journey = [
      step('Medical evaluation & documents', at > 0 ? 'done' : st === 'DOCS_PENDING' ? 'current' : 'todo', `${verified.size} of ${required.length} documents verified`),
      step('Authorisation Committee', at >= 2 ? 'done' : st === 'COMMITTEE_SCHEDULED' ? 'current' : 'todo', hearing?.scheduled_at && !hearing.decision ? `Hearing ${inDate(hearing.scheduled_at)}` : hearing?.decision ? title(hearing.decision) : undefined),
      ...(exchange ? [step('Paired-exchange match', st === 'IN_EXCHANGE_POOL' ? 'current' : at >= 4 ? 'done' : 'todo', st === 'IN_EXCHANGE_POOL' ? 'Waiting for a compatible swap' : undefined)] : []),
      step('Surgery', st === 'TRANSPLANTED' ? 'done' : at >= 2 && st !== 'IN_EXCHANGE_POOL' ? 'current' : 'todo'),
      step('Lifelong follow-up', st === 'TRANSPLANTED' ? 'current' : 'todo'),
    ];
    living.push({
      id: p.id, pairNo: p.pair_no, organ: p.organ, status: st, relationship: p.relationship, inExchange: exchange,
      hospital: { name: p.hospital_name, phone: p.hospital_phone }, journey,
      documents: required.map((d) => ({ label: DOC_TYPES[d], status: verified.has(d) ? 'VERIFIED' : docs.some((x) => x.doc_type === d) ? 'UPLOADED' : 'MISSING' })),
      hearing: hearing ? { scheduledAt: hearing.scheduled_at, venue: hearing.venue, decision: hearing.decision } : null,
      rights: ['You can withdraw consent at any time before surgery, without giving a reason.', 'No one may pay or reward you for donating — that is a crime under THOTA. Report any pressure to the State helpline.', 'Your own health comes first: the team will stop if any test shows donation is unsafe for you.'],
      checklist: st === 'TRANSPLANTED'
        ? ['Annual check-up: blood pressure, creatinine, urine protein', 'Avoid NSAID painkillers (e.g. ibuprofen) unless your doctor approves', 'Stay hydrated and keep a healthy weight']
        : ['Bring original ID and relationship documents to every visit', 'Attend the counselling session before the committee hearing', 'Ask your coordinator anything — there are no wrong questions'],
      updates: await published('LIVING_DONOR', p.id),
    });
  }

  // ---- family of a deceased donor ----
  const family = [];
  const cases = await db.query<any>(
    `SELECT dc.id, dc.created_at, dc.family, o.name AS hospital_name, o.phone AS hospital_phone FROM donor_cases dc JOIN organizations o ON o.id = dc.hospital_id
      WHERE dc.family->>'consenterPhone' = $1 AND dc.family->>'decision' = 'GRANTED' ORDER BY dc.created_at DESC`,
    [me.phone],
  );
  for (const c of cases) {
    const letters = await db.query<any>(`SELECT id, body, language, moderated_at FROM letters WHERE case_id = $1 AND status = 'APPROVED' ORDER BY moderated_at DESC`, [c.id]);
    family.push({
      id: c.id, date: c.created_at, hospital: { name: c.hospital_name, phone: c.hospital_phone },
      organsConsented: [...(c.family.organsConsented ?? []), ...(c.family.tissuesConsented ?? [])],
      letters, updates: await published('DONOR_FAMILY', c.id),
      support: ['A grief counsellor is available to your family — ask the hospital at any time.', 'You may receive anonymous letters from recipients; you can reply through the hospital.', 'The State honours donor families each year on Indian Organ Donation Day (27 November).'],
    });
  }

  const roles = [pledge?.status === 'ACTIVE' && 'PLEDGER', patient.length && 'PATIENT', living.length && 'LIVING_DONOR', family.length && 'DONOR_FAMILY'].filter(Boolean);
  res.json({ roles, pledge, patient, living, family });
});

/** Anonymous gratitude letter to the donor family; moderated by a coordinator before delivery. */
patientRouter.post('/letters', async (req, res) => {
  const body = parse(z.object({ recipientId: z.string().uuid(), body: z.string().min(20).max(3000), language: z.enum(['en', 'ta']).default('en') }), req.body);
  const rows = await linkedRecipients(req.user!.id);
  const r = rows.find((x) => x.id === body.recipientId);
  if (!r) throw forbidden();
  if (r.status !== 'TRANSPLANTED') throw badRequest('Letters can be written after a transplant');
  const organ = await db.one<any>(`SELECT case_id FROM case_organs WHERE recipient_id = $1 AND status = 'TRANSPLANTED' ORDER BY updated_at DESC LIMIT 1`, [r.id]);
  const recent = await db.one<any>(`SELECT id FROM letters WHERE recipient_id = $1 AND status = 'SUBMITTED'`, [r.id]);
  if (recent) throw conflict('Your previous letter is still being reviewed');
  const l = await db.one<any>(`INSERT INTO letters(recipient_id, case_id, author_user, body, language) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [r.id, organ?.case_id ?? null, req.user!.id, body.body, body.language]);
  await audit(actorOf(req), 'letter.submitted', 'letter', l.id, {});
  await notifyOrgRoles(r.hospital_id, ['TRANSPLANT_COORDINATOR'], { type: 'letter', title: 'A gratitude letter is waiting for review', link: '/staff/letters' });
  res.status(201).json({ id: l.id, status: 'SUBMITTED' });
});

patientRouter.get('/letters', async (req, res) => {
  res.json(await db.query('SELECT id, recipient_id, status, created_at, moderation_note FROM letters WHERE author_user = $1 ORDER BY created_at DESC', [req.user!.id]));
});
