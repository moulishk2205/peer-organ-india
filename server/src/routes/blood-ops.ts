import { Router } from 'express';
import PDFDocument from 'pdfkit';
import bwipjs from 'bwip-js';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { nextCode } from '../lib/ids.js';
import { actorOf, hasPerm, isStateWide, requireAuth, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { notifyOrgRoles, notifyState, notifyUsers, usersWithRoles } from '../notify/notify.js';
import { BLOOD_GROUPS_EXT, COMPONENTS, TTI_TESTS, componentCompatible, type Component } from '../domain/blood.js';
import {
  PLASMA_RICH, QC_SPECS, SPECIAL_REQUIREMENTS, STORAGE_KINDS, evaluateQc, expiryAfterIrradiation, formatDin, interpretGrouping, irradiationBlocker, isbtCheckChar,
  leukoreductionBlocker, qcRequired, returnDecision, type StorageKind,
} from '../domain/blood-lab.js';
import { licenceOf, recordStorageReading, releaseIfReady, syncERaktKosh } from '../blood/service.js';
import { bankOf, eligibilityFor } from './blood.js';
import { forecastActions, forecastStock } from '../ai/assist.js';

/**
 * Blood centre operations beyond the core cycle: laboratory grouping, ISBT 128 labels,
 * irradiation / leukoreduction, unit returns, crossmatch after emergency release, storage
 * temperature monitoring, transfers between centres, lookback, component QC, bedside
 * transfusion records, regular transfusion programmes, national reporting and licences.
 */
export const bloodOpsRouter = Router();

const bank = [requireAuth, requireStaff, requirePerm('blood.bank')];
const bankOrState = [requireAuth, requireStaff, requirePerm('blood.bank', 'blood.read')];
const hospital = [requireAuth, requireStaff, requirePerm('blood.request')];
const componentEnum = z.enum(Object.keys(COMPONENTS) as [Component, ...Component[]]);
const groupEnum = z.enum(BLOOD_GROUPS_EXT);
const requirementEnum = z.enum(Object.keys(SPECIAL_REQUIREMENTS) as [keyof typeof SPECIAL_REQUIREMENTS, ...(keyof typeof SPECIAL_REQUIREMENTS)[]]);

async function ownUnit(id: string, bankId: string) {
  const u = await db.one<any>(`SELECT u.*, dn.collected_at, dn.din FROM blood_units u JOIN blood_donations dn ON dn.id = u.donation_id WHERE u.id = $1`, [id]);
  if (!u) throw notFound('Unit');
  if (u.bank_id !== bankId) throw forbidden('This unit belongs to another blood centre');
  return u;
}

// ===================================================================== laboratory grouping
/** Forward and reverse ABO, Rh(D) and antibody screen. Units stay in quarantine until the group is confirmed. */
bloodOpsRouter.post('/bank/donations/:id/grouping', ...bank, async (req, res) => {
  const bankId = bankOf(req);
  const b = parse(
    z.object({
      antiA: z.boolean(), antiB: z.boolean(), antiD: z.boolean(), aCells: z.boolean(), bCells: z.boolean(), oCells: z.boolean().default(false),
      antibodyScreen: z.enum(['NEGATIVE', 'POSITIVE']),
    }),
    req.body,
  );
  const dn = await db.one<any>(`SELECT dn.*, d.blood_group AS donor_group, d.group_verified, d.user_id FROM blood_donations dn JOIN blood_donors d ON d.id = dn.donor_id WHERE dn.id = $1`, [req.params.id]);
  if (!dn) throw notFound('Donation');
  if (dn.bank_id !== bankId) throw forbidden();
  if (dn.status !== 'QUARANTINE') throw conflict('This donation is no longer in quarantine');
  const g = interpretGrouping(b);
  let discrepancy = g.discrepancy;
  if (g.group && dn.group_verified && g.group !== dn.donor_group) discrepancy = `Lab group ${g.group} differs from the donor's verified group ${dn.donor_group}: repeat on a fresh sample`;
  const grouping = { ...b, ...g, group: discrepancy ? null : g.group, discrepancy, testedAt: new Date().toISOString(), testedBy: req.user!.id };
  const state = await db.tx(async () => {
    await db.query(`UPDATE blood_donations SET grouping = $2 WHERE id = $1`, [dn.id, JSON.stringify(grouping)]);
    if (!discrepancy && g.group) {
      await db.query(`UPDATE blood_donors SET blood_group = $2, group_verified = true, updated_at = now() WHERE id = $1`, [dn.donor_id, g.group]);
      await db.query(`UPDATE blood_units SET blood_group = $2 WHERE donation_id = $1`, [dn.id, g.group]);
    }
    // An irregular antibody in donor plasma: plasma-rich components are not issued; red cells can be.
    if (b.antibodyScreen === 'POSITIVE')
      await db.query(`UPDATE blood_units SET status = 'DISCARDED', discard_reason = 'Irregular antibody in donor plasma' WHERE donation_id = $1 AND component = ANY($2) AND status IN ('QUARANTINE','AVAILABLE')`, [dn.id, PLASMA_RICH]);
    return releaseIfReady(dn.id);
  });
  await audit(actorOf(req), 'blood.grouped', 'blood_donation', dn.id, { group: grouping.group, discrepancy, antibodyScreen: b.antibodyScreen, state });
  res.json({ ...g, discrepancy, status: state });
});

// ===================================================================== ISBT 128 labels
async function drawLabel(doc: PDFKit.PDFDocument, u: any, bankName: string) {
  const check = isbtCheckChar(u.din);
  const png = await bwipjs.toBuffer({ bcid: 'code128', text: `=${u.din}`, scale: 2, height: 10, includetext: false });
  const x = doc.x;
  const y = doc.y;
  doc.rect(x - 8, y - 8, 266, 172).lineWidth(0.8).stroke('#111');
  doc.image(png, x, y, { width: 180, height: 34 });
  doc.font('Courier-Bold').fontSize(11).fillColor('#111').text(`${formatDin(u.din)}`, x, y + 38);
  doc.rect(x + 132, y + 36, 14, 14).stroke().fontSize(10).text(check, x + 135, y + 38);
  doc.font('Helvetica-Bold').fontSize(30).text(u.blood_group.startsWith('Oh') ? `Oh ${u.blood_group.slice(2)}` : u.blood_group, x + 190, y - 2, { width: 66, align: 'right' });
  doc.font('Helvetica-Bold').fontSize(10).text(COMPONENTS[u.component as Component].label, x, y + 62, { width: 250 });
  const flags = [u.irradiated_at ? 'IRRADIATED' : null, u.leukoreduced ? 'LEUKOREDUCED' : null].filter(Boolean).join(' · ');
  doc.font('Helvetica').fontSize(8).text(`${u.volume_ml} ml · Store ${COMPONENTS[u.component as Component].storage}${flags ? ` · ${flags}` : ''}`, x, y + 76, { width: 250 });
  doc.text(`Collected ${new Date(u.collected_at).toISOString().slice(0, 10)}`, x, y + 90);
  doc.font('Helvetica-Bold').fontSize(10).text(`EXPIRES ${new Date(u.expires_at).toISOString().slice(0, 16).replace('T', ' ')}`, x, y + 102);
  doc.font('Helvetica').fontSize(7).fillColor('#444').text(`Unit ${u.unit_no} · ${bankName}`, x, y + 118, { width: 250 });
  doc.text('Tested non-reactive for HIV 1/2, HBsAg, HCV, syphilis and malaria. Rx only. Check patient identity at the bedside.', x, y + 128, { width: 250 });
  doc.x = x;
}

bloodOpsRouter.get('/bank/units/:id/label.pdf', ...bank, async (req, res) => {
  const u = await ownUnit(req.params.id as string, bankOf(req));
  if (!u.din) throw badRequest('This unit has no ISBT 128 donation number');
  if (!['AVAILABLE', 'RESERVED', 'ISSUED'].includes(u.status)) throw conflict('Labels are printed only for released units');
  const org = await db.one<any>('SELECT name FROM organizations WHERE id = $1', [u.bank_id]);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="label-${u.unit_no}.pdf"`);
  const doc = new PDFDocument({ size: [300, 200], margin: 22 });
  doc.pipe(res);
  await drawLabel(doc, u, org.name);
  doc.end();
});

// ===================================================================== processing
bloodOpsRouter.post('/bank/units/:id/process', ...bank, async (req, res) => {
  const { process } = parse(z.object({ process: z.enum(['IRRADIATE', 'LEUKOREDUCE']) }), req.body);
  const u = await ownUnit(req.params.id as string, bankOf(req));
  if (!['AVAILABLE', 'QUARANTINE'].includes(u.status)) throw conflict(`Unit is ${u.status.toLowerCase()}`);
  const collected = new Date(u.collected_at);
  if (process === 'IRRADIATE') {
    if (u.irradiated_at) throw conflict('Already irradiated');
    const why = irradiationBlocker(u.component, collected);
    if (why) throw badRequest(why);
    const exp = expiryAfterIrradiation(u.component, collected, new Date(), new Date(u.expires_at));
    await db.query(`UPDATE blood_units SET irradiated_at = now(), expires_at = $2 WHERE id = $1`, [u.id, exp.toISOString()]);
  } else {
    if (u.leukoreduced) throw conflict('Already leukoreduced');
    const why = leukoreductionBlocker(u.component, collected);
    if (why) throw badRequest(why);
    await db.query(`UPDATE blood_units SET leukoreduced = true WHERE id = $1`, [u.id]);
  }
  await audit(actorOf(req), `blood.unit_${process.toLowerCase()}d`, 'blood_unit', u.id, {});
  res.json(await db.one('SELECT id, unit_no, irradiated_at, leukoreduced, expires_at FROM blood_units WHERE id = $1', [u.id]));
});

// ===================================================================== returns
/** An issued unit the patient did not need comes back. It is restocked only if its cold chain was kept. */
bloodOpsRouter.post('/bank/units/:id/return', ...bank, async (req, res) => {
  const b = parse(z.object({ minutesOut: z.number().int().min(0).max(10_000), storedCorrectly: z.boolean(), sealIntact: z.boolean() }), req.body);
  const u = await ownUnit(req.params.id as string, bankOf(req));
  if (u.status !== 'ISSUED') throw conflict('Only issued units can be returned');
  const given = await db.one('SELECT id FROM blood_transfusions WHERE unit_id = $1', [u.id]);
  if (given) throw conflict('This unit has a transfusion record and cannot be returned');
  const d = returnDecision(u.component, b);
  const expired = new Date(u.expires_at) <= new Date();
  const restock = d.restock && !expired;
  await db.tx(async () => {
    await db.query(
      `UPDATE blood_units SET status = $2, returned_at = now(), request_id = CASE WHEN $3 THEN NULL ELSE request_id END, issued_at = CASE WHEN $3 THEN NULL ELSE issued_at END, crossmatch = NULL, discard_reason = $4 WHERE id = $1`,
      [u.id, restock ? 'AVAILABLE' : 'DISCARDED', restock, restock ? null : `Returned: ${expired ? 'expired' : d.reason}`],
    );
    if (u.request_id) await db.query(`UPDATE blood_requests SET units_returned = units_returned + 1, updated_at = now() WHERE id = $1`, [u.request_id]);
  });
  await audit(actorOf(req), 'blood.unit_returned', 'blood_unit', u.id, { restocked: restock, reason: d.reason, ...b });
  res.json({ restocked: restock, reason: expired ? 'Unit has expired' : d.reason });
});

// ===================================================================== crossmatch after emergency release
bloodOpsRouter.post('/requests/:id/post-crossmatch', ...bank, async (req, res) => {
  const b = parse(z.object({ result: z.enum(['COMPATIBLE', 'INCOMPATIBLE']), notes: z.string().max(500).optional() }), req.body);
  const r = await db.one<any>(`SELECT * FROM blood_requests WHERE id = $1`, [req.params.id]);
  if (!r) throw notFound('Request');
  if (r.bank_id !== bankOf(req)) throw forbidden();
  if (!r.crossmatch_pending) throw conflict('No crossmatch is pending for this request');
  await db.query(`UPDATE blood_requests SET crossmatch_pending = false, notes = coalesce($2, notes), updated_at = now() WHERE id = $1`, [r.id, b.notes ?? null]);
  await db.query(`UPDATE blood_units SET crossmatch = $2 WHERE request_id = $1 AND crossmatch = 'PENDING_AFTER_EMERGENCY_RELEASE'`, [r.id, b.result === 'COMPATIBLE' ? 'COMPATIBLE_AFTER_RELEASE' : 'INCOMPATIBLE_AFTER_RELEASE']);
  if (b.result === 'INCOMPATIBLE') {
    const h = await db.one<any>(
      `INSERT INTO haemovigilance(kind, org_id, severity, description, reported_by) VALUES ('TRANSFUSION_REACTION', $1, 'SEVERE', $2, $3) RETURNING id`,
      [r.hospital_id, `Crossmatch after emergency release for ${r.request_no} (${r.patient_ref}) was INCOMPATIBLE. ${b.notes ?? ''}`.trim(), req.user!.id],
    );
    const p = { type: 'blood', severity: 'critical' as const, title: `STOP transfusion for ${r.patient_ref}: emergency-released blood is crossmatch incompatible`, link: '/staff/blood?tab=requests' };
    await notifyOrgRoles(r.hospital_id, ['TRANSPLANT_COORDINATOR', 'ICU_PHYSICIAN', 'TRANSPLANT_SURGEON', 'HOSPITAL_ADMIN'], p, { sms: true });
    await notifyState(p);
    await audit(actorOf(req), 'blood.post_crossmatch_incompatible', 'blood_request', r.id, { haemovigilance: h!.id });
  } else await audit(actorOf(req), 'blood.post_crossmatch_compatible', 'blood_request', r.id, {});
  res.json({ ok: true });
});

// ===================================================================== storage and temperature
bloodOpsRouter.get('/bank/storage', ...bankOrState, async (req, res) => {
  const all = isStateWide(req);
  const storage = await db.query<any>(`SELECT s.*, o.name AS bank_name FROM blood_storage s JOIN organizations o ON o.id = s.bank_id WHERE $1::boolean OR s.bank_id = $2 ORDER BY o.name, s.kind, s.name`, [all, req.user!.orgId]);
  const readings = await db.query<any>(
    `SELECT storage_id, temp_c, alarm, source, recorded_at FROM blood_storage_readings WHERE storage_id = ANY($1) AND recorded_at > now() - interval '24 hours' ORDER BY recorded_at`,
    [storage.map((s) => s.id)],
  );
  const excursions = await db.query<any>(
    `SELECT e.*, s.name AS storage_name, s.kind, s.min_c, s.max_c FROM blood_storage_excursions e JOIN blood_storage s ON s.id = e.storage_id WHERE $1::boolean OR e.bank_id = $2 ORDER BY e.status = 'OPEN' DESC, e.started_at DESC LIMIT 30`,
    [all, req.user!.orgId],
  );
  res.json({ kinds: STORAGE_KINDS, storage: storage.map((s) => ({ ...s, readings: readings.filter((r) => r.storage_id === s.id) })), excursions });
});

bloodOpsRouter.post('/bank/storage', ...bank, async (req, res) => {
  const b = parse(z.object({ name: z.string().min(2).max(80), kind: z.enum(Object.keys(STORAGE_KINDS) as [StorageKind, ...StorageKind[]]), deviceId: z.string().max(80).optional() }), req.body);
  const k = STORAGE_KINDS[b.kind];
  const s = await db.one<any>(`INSERT INTO blood_storage(bank_id, name, kind, min_c, max_c, device_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [bankOf(req), b.name, b.kind, k.minC, k.maxC, b.deviceId ?? null]);
  await audit(actorOf(req), 'blood.storage_added', 'blood_storage', s.id, { kind: b.kind });
  res.status(201).json(s);
});

/** Manual reading (twice a day per the standards, or when the probe is offline). */
bloodOpsRouter.post('/bank/storage/:id/readings', ...bank, async (req, res) => {
  const { tempC } = parse(z.object({ tempC: z.number().min(-90).max(60) }), req.body);
  const s = await db.one<any>(`SELECT bank_id FROM blood_storage WHERE id = $1`, [req.params.id]);
  if (!s) throw notFound('Storage equipment');
  if (s.bank_id !== bankOf(req)) throw forbidden();
  res.status(201).json(await recordStorageReading(actorOf(req), req.params.id as string, tempC, 'MANUAL', req.user!.id));
});

/** After an excursion, a medical officer decides whether the held units are safe. */
bloodOpsRouter.post('/bank/excursions/:id/resolve', ...bank, async (req, res) => {
  const b = parse(z.object({ decision: z.enum(['RELEASE', 'DISCARD']), resolution: z.string().min(10).max(500) }), req.body);
  const e = await db.one<any>(`SELECT e.*, s.name FROM blood_storage_excursions e JOIN blood_storage s ON s.id = e.storage_id WHERE e.id = $1`, [req.params.id]);
  if (!e) throw notFound('Excursion');
  if (e.bank_id !== bankOf(req)) throw forbidden();
  if (e.status !== 'OPEN') throw conflict('Already resolved');
  if (!e.ended_at) throw conflict('The equipment is still out of range. Move the units to working storage first.');
  const reason = `Temperature excursion: ${e.name}`;
  const n = await db.tx(async () => {
    const rows =
      b.decision === 'RELEASE'
        ? await db.query(
            `UPDATE blood_units u SET status = 'AVAILABLE', hold_reason = NULL FROM blood_donations dn WHERE dn.id = u.donation_id AND u.bank_id = $1 AND u.hold_reason = $2 AND u.status = 'QUARANTINE' AND dn.status = 'RELEASED' AND u.expires_at > now() RETURNING u.id`,
            [e.bank_id, reason],
          )
        : await db.query(`UPDATE blood_units SET status = 'DISCARDED', discard_reason = $2, hold_reason = NULL WHERE bank_id = $1 AND hold_reason = $2 AND status = 'QUARANTINE' RETURNING id`, [e.bank_id, reason]);
    await db.query(`UPDATE blood_storage_excursions SET status = 'RESOLVED', decision = $2, resolution = $3, resolved_by = $4, resolved_at = now() WHERE id = $1`, [e.id, b.decision, b.resolution, req.user!.id]);
    return rows.length;
  });
  await audit(actorOf(req), 'blood.excursion_resolved', 'blood_storage_excursion', e.id, { decision: b.decision, units: n });
  res.json({ units: n });
});

// ===================================================================== transfers between centres
bloodOpsRouter.get('/bank/centres', ...bank, async (req, res) => {
  const q = parse(z.object({ group: groupEnum.optional(), component: componentEnum.optional() }), req.query);
  res.json(
    await db.query(
      `SELECT o.id, o.name, o.district, o.phone,
              (SELECT count(*)::int FROM blood_units u WHERE u.bank_id = o.id AND u.status = 'AVAILABLE' AND u.expires_at > now() AND ($2::text IS NULL OR u.blood_group = $2) AND ($3::text IS NULL OR u.component = $3)) AS available
         FROM organizations o WHERE o.type = 'BLOOD_BANK' AND o.status = 'ACTIVE' AND o.id <> $1 ORDER BY available DESC, o.name`,
      [bankOf(req), q.group ?? null, q.component ?? null],
    ),
  );
});

bloodOpsRouter.get('/bank/transfers', ...bankOrState, async (req, res) => {
  res.json(
    await db.query(
      `SELECT t.*, f.name AS from_name, d.name AS to_name, (SELECT json_agg(json_build_object('id', u.id, 'unit_no', u.unit_no, 'status', u.status)) FROM blood_units u WHERE u.id = ANY(t.unit_ids)) AS unit_list
         FROM blood_transfers t JOIN organizations f ON f.id = t.from_bank JOIN organizations d ON d.id = t.to_bank
        WHERE $1::boolean OR t.from_bank = $2 OR t.to_bank = $2 ORDER BY t.status IN ('REQUESTED','DISPATCHED') DESC, t.created_at DESC LIMIT 100`,
      [isStateWide(req), req.user!.orgId],
    ),
  );
});

/** The centre that needs blood asks another centre for it. */
bloodOpsRouter.post('/bank/transfers', ...bank, async (req, res) => {
  const me = bankOf(req);
  const b = parse(z.object({ fromBank: z.string().uuid(), bloodGroup: groupEnum, component: componentEnum, units: z.number().int().min(1).max(50), reason: z.string().min(5).max(300) }), req.body);
  if (b.fromBank === me) throw badRequest('Choose another blood centre');
  const from = await db.one<any>(`SELECT id FROM organizations WHERE id = $1 AND type = 'BLOOD_BANK' AND status = 'ACTIVE'`, [b.fromBank]);
  if (!from) throw notFound('Blood centre');
  const t = await db.one<any>(
    `INSERT INTO blood_transfers(transfer_no, from_bank, to_bank, blood_group, component, units, reason, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [await nextCode('BT'), b.fromBank, me, b.bloodGroup, b.component, b.units, b.reason, req.user!.id],
  );
  await notifyOrgRoles(b.fromBank, ['BLOOD_BANK_OFFICER'], { type: 'blood', severity: 'warning', title: `Transfer request ${t.transfer_no}: ${b.units} × ${COMPONENTS[b.component].label} ${b.bloodGroup}`, link: '/staff/blood?tab=transfers' });
  await audit(actorOf(req), 'blood.transfer_requested', 'blood_transfer', t.id, { from: b.fromBank, units: b.units });
  res.status(201).json(t);
});

/** The sending centre picks units; they leave its stock and travel under cold chain. */
bloodOpsRouter.post('/bank/transfers/:id/dispatch', ...bank, async (req, res) => {
  const me = bankOf(req);
  const { unitIds } = parse(z.object({ unitIds: z.array(z.string().uuid()).min(1).max(50) }), req.body);
  const t = await db.tx(async () => {
    const t = await db.one<any>(`SELECT * FROM blood_transfers WHERE id = $1 FOR UPDATE`, [req.params.id]);
    if (!t) throw notFound('Transfer');
    if (t.from_bank !== me) throw forbidden('Only the sending centre can dispatch');
    if (t.status !== 'REQUESTED') throw conflict(`Transfer is ${t.status.toLowerCase()}`);
    if (unitIds.length > t.units) throw badRequest(`Only ${t.units} unit(s) were requested`);
    const units = await db.query<any>(`SELECT * FROM blood_units WHERE id = ANY($1) AND bank_id = $2 FOR UPDATE`, [unitIds, me]);
    if (units.length !== unitIds.length) throw badRequest('Some units are not in your stock');
    for (const u of units) {
      if (u.status !== 'AVAILABLE' || new Date(u.expires_at) <= new Date()) throw conflict(`Unit ${u.unit_no} is not available`);
      if (u.component !== t.component) throw badRequest(`Unit ${u.unit_no} is ${u.component}`);
      if (u.blood_group !== t.blood_group && !componentCompatible(t.component, u.blood_group, t.blood_group)) throw badRequest(`Unit ${u.unit_no} (${u.blood_group}) does not match ${t.blood_group}`);
    }
    await db.query(`UPDATE blood_units SET status = 'IN_TRANSIT', transfer_id = $2 WHERE id = ANY($1)`, [unitIds, t.id]);
    await db.query(`UPDATE blood_transfers SET status = 'DISPATCHED', unit_ids = $2, dispatched_by = $3, dispatched_at = now() WHERE id = $1`, [t.id, unitIds, req.user!.id]);
    return t;
  });
  await notifyOrgRoles(t.to_bank, ['BLOOD_BANK_OFFICER'], { type: 'blood', title: `Transfer ${t.transfer_no} dispatched: ${unitIds.length} unit(s) on the way`, link: '/staff/blood?tab=transfers' });
  await audit(actorOf(req), 'blood.transfer_dispatched', 'blood_transfer', t.id, { units: unitIds.length });
  res.json({ ok: true });
});

/** The receiving centre checks the cold chain on arrival; units join its stock or are discarded. */
bloodOpsRouter.post('/bank/transfers/:id/receive', ...bank, async (req, res) => {
  const me = bankOf(req);
  const b = parse(z.object({ coldChainOk: z.boolean(), arrivalTempC: z.number().min(-90).max(60).optional(), notes: z.string().max(300).optional() }), req.body);
  const t = await db.one<any>(`SELECT * FROM blood_transfers WHERE id = $1`, [req.params.id]);
  if (!t) throw notFound('Transfer');
  if (t.to_bank !== me) throw forbidden('Only the receiving centre can receive');
  if (t.status !== 'DISPATCHED') throw conflict(`Transfer is ${t.status.toLowerCase()}`);
  await db.tx(async () => {
    if (b.coldChainOk) await db.query(`UPDATE blood_units SET status = 'AVAILABLE', bank_id = $2 WHERE id = ANY($1) AND status = 'IN_TRANSIT'`, [t.unit_ids, me]);
    else await db.query(`UPDATE blood_units SET status = 'DISCARDED', bank_id = $2, discard_reason = $3 WHERE id = ANY($1) AND status = 'IN_TRANSIT'`, [t.unit_ids, me, `Cold chain broken in transfer ${t.transfer_no}`]);
    await db.query(`UPDATE blood_transfers SET status = 'RECEIVED', received_by = $2, received_at = now(), notes = $3 WHERE id = $1`, [t.id, req.user!.id, [b.coldChainOk ? 'Cold chain intact' : 'Cold chain broken', b.arrivalTempC !== undefined ? `${b.arrivalTempC} °C on arrival` : null, b.notes].filter(Boolean).join('. ')]);
  });
  await audit(actorOf(req), 'blood.transfer_received', 'blood_transfer', t.id, { coldChainOk: b.coldChainOk });
  res.json({ ok: true, units: t.unit_ids.length, accepted: b.coldChainOk });
});

bloodOpsRouter.post('/bank/transfers/:id/close', ...bank, async (req, res) => {
  const me = bankOf(req);
  const b = parse(z.object({ status: z.enum(['REJECTED', 'CANCELLED']), notes: z.string().min(3).max(300) }), req.body);
  const t = await db.one<any>(`SELECT * FROM blood_transfers WHERE id = $1`, [req.params.id]);
  if (!t) throw notFound('Transfer');
  if (t.status !== 'REQUESTED') throw conflict('Only a transfer that has not been dispatched can be closed');
  if (b.status === 'REJECTED' ? t.from_bank !== me : t.to_bank !== me) throw forbidden();
  await db.query(`UPDATE blood_transfers SET status = $2, notes = $3 WHERE id = $1`, [t.id, b.status, b.notes]);
  await notifyOrgRoles(b.status === 'REJECTED' ? t.to_bank : t.from_bank, ['BLOOD_BANK_OFFICER'], { type: 'blood', title: `Transfer ${t.transfer_no} ${b.status.toLowerCase()}: ${b.notes}`, link: '/staff/blood?tab=transfers' });
  res.json({ ok: true });
});

// ===================================================================== lookback
bloodOpsRouter.get('/lookbacks', requireAuth, requireStaff, async (req, res) => {
  const isBank = hasPerm(req, 'blood.bank');
  const state = isStateWide(req) && hasPerm(req, 'blood.read');
  if (!isBank && !state && !hasPerm(req, 'blood.request')) throw forbidden();
  const org = req.user!.orgId;
  const items = await db.query<any>(
    `SELECT i.*, u.unit_no, u.component, u.blood_group, r.patient_ref, r.request_no, u.issued_at, h.name AS hospital_name, l.lookback_no
       FROM blood_lookback_items i JOIN blood_units u ON u.id = i.unit_id JOIN blood_lookbacks l ON l.id = i.lookback_id
       LEFT JOIN blood_requests r ON r.id = u.request_id LEFT JOIN organizations h ON h.id = i.hospital_id
      WHERE $1::boolean OR ($2::boolean AND (l.bank_id = $3 OR u.bank_id = $3)) OR i.hospital_id = $3
      ORDER BY l.created_at DESC`,
    [state, isBank, org],
  );
  const ids = [...new Set(items.map((i) => i.lookback_id))];
  // Markers are confidential to the blood centre and the State; hospitals only see what to do.
  const lookbacks = await db.query<any>(
    `SELECT l.id, l.lookback_no, l.status, l.created_at, l.closed_at, l.notes, l.bank_id, o.name AS bank_name, CASE WHEN $2::boolean THEN l.markers ELSE NULL END AS markers
       FROM blood_lookbacks l JOIN organizations o ON o.id = l.bank_id WHERE l.id = ANY($1) ORDER BY l.status = 'OPEN' DESC, l.created_at DESC`,
    [ids, state || isBank],
  );
  res.json(lookbacks.map((l) => ({ ...l, items: items.filter((i) => i.lookback_id === l.id && (state || isBank || i.hospital_id === org)) })));
});

bloodOpsRouter.post('/lookbacks/:id/items/:unitId/acknowledge', ...hospital, async (req, res) => {
  const { outcome } = parse(z.object({ outcome: z.string().min(10).max(500) }), req.body);
  const i = await db.one<any>(
    `UPDATE blood_lookback_items SET acknowledged_at = now(), acknowledged_by = $4, outcome = $5 WHERE lookback_id = $1 AND unit_id = $2 AND hospital_id = $3 AND action = 'RECIPIENT_FOLLOW_UP' RETURNING lookback_id`,
    [req.params.id, req.params.unitId, req.user!.orgId, req.user!.id, outcome],
  );
  if (!i) throw notFound('Lookback item for your hospital');
  await audit(actorOf(req), 'blood.lookback_acknowledged', 'blood_lookback', req.params.id as string, { unit: req.params.unitId });
  res.json({ ok: true });
});

bloodOpsRouter.post('/lookbacks/:id/close', ...bank, async (req, res) => {
  const { notes } = parse(z.object({ notes: z.string().min(10).max(1000) }), req.body);
  const l = await db.one<any>(`SELECT * FROM blood_lookbacks WHERE id = $1`, [req.params.id]);
  if (!l) throw notFound('Lookback');
  if (l.bank_id !== bankOf(req)) throw forbidden();
  if (l.status !== 'OPEN') throw conflict('Already closed');
  const open = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM blood_lookback_items WHERE lookback_id = $1 AND action = 'RECIPIENT_FOLLOW_UP' AND acknowledged_at IS NULL`, [l.id]);
  if ((open?.n ?? 0) > 0) throw conflict(`${open!.n} hospital follow up(s) are still open`);
  await db.query(`UPDATE blood_lookbacks SET status = 'CLOSED', notes = $2, closed_by = $3, closed_at = now() WHERE id = $1`, [l.id, notes, req.user!.id]);
  await audit(actorOf(req), 'blood.lookback_closed', 'blood_lookback', l.id, {});
  res.json({ ok: true });
});

// ===================================================================== quality control
bloodOpsRouter.get('/bank/qc', ...bankOrState, async (req, res) => {
  const all = isStateWide(req);
  const org = req.user!.orgId;
  const prepared = await db.query<any>(
    `SELECT component, count(*)::int AS n FROM blood_units WHERE prepared_at >= date_trunc('month', now()) AND ($1::boolean OR bank_id = $2) GROUP BY component`,
    [all, org],
  );
  const done = await db.query<any>(
    `SELECT component, count(*)::int AS n, count(*) FILTER (WHERE pass)::int AS passed FROM blood_qc WHERE tested_at >= date_trunc('month', now()) AND ($1::boolean OR bank_id = $2) GROUP BY component`,
    [all, org],
  );
  const recent = await db.query<any>(
    `SELECT q.*, u.unit_no, us.name AS tested_by_name FROM blood_qc q LEFT JOIN blood_units u ON u.id = q.unit_id LEFT JOIN users us ON us.id = q.tested_by WHERE $1::boolean OR q.bank_id = $2 ORDER BY q.tested_at DESC LIMIT 50`,
    [all, org],
  );
  const summary = (Object.keys(QC_SPECS) as Component[]).map((c) => {
    const p = prepared.find((x) => x.component === c)?.n ?? 0;
    const d = done.find((x) => x.component === c);
    return { component: c, prepared: p, required: qcRequired(p), done: d?.n ?? 0, passed: d?.passed ?? 0 };
  });
  res.json({ specs: QC_SPECS, summary, recent });
});

bloodOpsRouter.post('/bank/qc', ...bank, async (req, res) => {
  const me = bankOf(req);
  const b = parse(z.object({ unitId: z.string().uuid(), results: z.record(z.string(), z.number()) }), req.body);
  const u = await ownUnit(b.unitId, me);
  const ev = evaluateQc(u.component, b.results);
  const q = await db.one<any>(`INSERT INTO blood_qc(bank_id, unit_id, component, results, pass, failures, tested_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [me, u.id, u.component, JSON.stringify(b.results), ev.pass, ev.failures, req.user!.id]);
  // QC sampling is destructive for most parameters; the sampled unit leaves stock.
  if (['AVAILABLE', 'QUARANTINE'].includes(u.status)) await db.query(`UPDATE blood_units SET status = 'DISCARDED', discard_reason = $2 WHERE id = $1`, [u.id, ev.pass ? 'Used for quality control' : 'Failed quality control']);
  if (!ev.pass) await notifyOrgRoles(me, ['BLOOD_BANK_OFFICER'], { type: 'blood', severity: 'warning', title: `QC failure: ${COMPONENTS[u.component as Component].label} ${u.unit_no}`, body: ev.failures.join('; '), link: '/staff/blood?tab=quality' });
  await audit(actorOf(req), 'blood.qc_recorded', 'blood_qc', q.id, { pass: ev.pass });
  res.status(201).json(q);
});

// ===================================================================== bedside transfusion
bloodOpsRouter.get('/requests/:id/units', requireAuth, requireStaff, async (req, res) => {
  const r = await db.one<any>(`SELECT * FROM blood_requests WHERE id = $1`, [req.params.id]);
  if (!r) throw notFound('Request');
  const mine = r.hospital_id === req.user!.orgId || (hasPerm(req, 'blood.bank') && r.bank_id === req.user!.orgId) || (isStateWide(req) && hasPerm(req, 'blood.read'));
  if (!mine) throw forbidden();
  res.json(
    await db.query(
      `SELECT u.id, u.unit_no, u.component, u.blood_group, u.status, u.issued_at, u.expires_at, u.crossmatch, u.irradiated_at, u.leukoreduced, u.returned_at,
              t.id AS transfusion_id, t.started_at, t.ended_at, t.outcome, t.volume_ml AS transfused_ml, t.reaction_id
         FROM blood_units u LEFT JOIN blood_transfusions t ON t.unit_id = u.id WHERE u.request_id = $1 ORDER BY u.issued_at`,
      [r.id],
    ),
  );
});

const vitals = z.object({ temp: z.number().min(30).max(43), pulse: z.number().int().min(20).max(220), systolic: z.number().int().min(40).max(260), diastolic: z.number().int().min(20).max(160), resp: z.number().int().min(4).max(60).optional() });

/** Two people check patient and unit at the bedside; the record links any reaction to the unit. */
bloodOpsRouter.post('/transfusions', ...hospital, async (req, res) => {
  const b = parse(
    z.object({
      unitNo: z.string().min(3).max(60),
      patientRef: z.string().min(2).max(60),
      checkedBy: z.string().min(3).max(120),
      preHb: z.number().min(1).max(25).optional(),
      preVitals: vitals,
      postVitals: vitals.optional(),
      startedAt: z.string().datetime({ offset: true }),
      endedAt: z.string().datetime({ offset: true }).optional(),
      volumeMl: z.number().int().min(0).max(1000).optional(),
      outcome: z.enum(['COMPLETED', 'STOPPED']),
      reaction: z.object({ severity: z.enum(['MILD', 'MODERATE', 'SEVERE']), description: z.string().min(10).max(1000) }).optional(),
    }),
    req.body,
  );
  const u = await db.one<any>(`SELECT u.*, r.patient_ref, r.hospital_id, r.id AS req_id FROM blood_units u LEFT JOIN blood_requests r ON r.id = u.request_id WHERE u.unit_no = $1`, [b.unitNo]);
  if (!u || u.hospital_id !== req.user!.orgId) throw notFound('Unit issued to your hospital');
  if (u.status !== 'ISSUED') throw conflict(`Unit is ${u.status.toLowerCase()}`);
  // Bedside identity check: the wrong patient is the commonest cause of fatal transfusion reactions.
  if (u.patient_ref.trim().toUpperCase() !== b.patientRef.trim().toUpperCase()) throw badRequest(`STOP: unit ${u.unit_no} was crossmatched for a different patient. Do not transfuse.`);
  if (new Date(b.startedAt) > new Date(Date.now() + 5 * 60_000)) throw badRequest('Start time is in the future');
  if (new Date(u.expires_at) < new Date(b.startedAt)) throw badRequest('This unit had expired when the transfusion started');
  if (b.endedAt && new Date(b.endedAt) < new Date(b.startedAt)) throw badRequest('End time is before the start time');
  if (b.outcome === 'STOPPED' && !b.reaction) throw badRequest('Describe the reaction that stopped the transfusion');
  const exists = await db.one('SELECT id FROM blood_transfusions WHERE unit_id = $1', [u.id]);
  if (exists) throw conflict('A transfusion is already recorded for this unit');
  const t = await db.tx(async () => {
    let reactionId: string | null = null;
    if (b.reaction) {
      const h = await db.one<any>(`INSERT INTO haemovigilance(kind, org_id, unit_id, severity, description, reported_by) VALUES ('TRANSFUSION_REACTION',$1,$2,$3,$4,$5) RETURNING id`, [u.hospital_id, u.id, b.reaction.severity, b.reaction.description, req.user!.id]);
      reactionId = h!.id;
    }
    return db.one<any>(
      `INSERT INTO blood_transfusions(unit_id, request_id, hospital_id, patient_ref, pre_hb, pre_vitals, post_vitals, started_at, ended_at, volume_ml, outcome, reaction_id, checked_by, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [u.id, u.req_id, u.hospital_id, u.patient_ref, b.preHb ?? null, JSON.stringify(b.preVitals), b.postVitals ? JSON.stringify(b.postVitals) : null, b.startedAt, b.endedAt ?? null, b.volumeMl ?? null, b.outcome, reactionId, b.checkedBy, req.user!.id],
    );
  });
  if (b.reaction) {
    const p = { type: 'blood', severity: (b.reaction.severity === 'SEVERE' ? 'critical' : 'warning') as 'critical' | 'warning', title: `Transfusion reaction (${b.reaction.severity.toLowerCase()}) with unit ${u.unit_no}`, link: '/staff/blood?tab=haemovigilance' };
    await notifyOrgRoles(u.bank_id, ['BLOOD_BANK_OFFICER'], p);
    if (b.reaction.severity === 'SEVERE') await notifyState(p);
  }
  await audit(actorOf(req), 'blood.transfused', 'blood_transfusion', t.id, { unit: u.unit_no, outcome: b.outcome, reaction: !!b.reaction });
  res.status(201).json(t);
});

bloodOpsRouter.get('/transfusions', requireAuth, requireStaff, async (req, res) => {
  if (!hasPerm(req, 'blood.request') && !hasPerm(req, 'blood.read') && !hasPerm(req, 'blood.bank')) throw forbidden();
  res.json(
    await db.query(
      `SELECT t.*, u.unit_no, u.component, u.blood_group, r.request_no, u.bank_id FROM blood_transfusions t JOIN blood_units u ON u.id = t.unit_id JOIN blood_requests r ON r.id = t.request_id
        WHERE ($1::boolean AND $2::boolean) OR t.hospital_id = $3 OR ($4::boolean AND u.bank_id = $3) ORDER BY t.started_at DESC LIMIT 100`,
      [isStateWide(req), hasPerm(req, 'blood.read'), req.user!.orgId, hasPerm(req, 'blood.bank')],
    ),
  );
});

// ===================================================================== regular transfusion programme
bloodOpsRouter.get('/programme', requireAuth, requireStaff, async (req, res) => {
  const isBank = hasPerm(req, 'blood.bank');
  if (!isBank && !hasPerm(req, 'blood.request') && !hasPerm(req, 'blood.read')) throw forbidden();
  res.json(
    await db.query(
      `SELECT p.*, h.name AS hospital_name, b.name AS bank_name,
              (SELECT count(*)::int FROM blood_requests r WHERE r.programme_patient_id = p.id AND r.status IN ('PENDING','PARTIAL')) AS open_requests,
              (SELECT count(*)::int FROM blood_requests r WHERE r.programme_patient_id = p.id AND r.status = 'ISSUED') AS visits
         FROM blood_programme_patients p JOIN organizations h ON h.id = p.hospital_id LEFT JOIN organizations b ON b.id = p.bank_id
        WHERE ($1::boolean AND $2::boolean) OR p.hospital_id = $3 OR ($4::boolean AND (p.bank_id = $3 OR p.bank_id IS NULL))
        ORDER BY p.active DESC, p.next_due_at`,
      [isStateWide(req), hasPerm(req, 'blood.read'), req.user!.orgId, isBank],
    ),
  );
});

bloodOpsRouter.post('/programme', ...hospital, async (req, res) => {
  const b = parse(
    z.object({
      patientRef: z.string().min(2).max(60),
      condition: z.enum(['THALASSAEMIA', 'SICKLE_CELL', 'APLASTIC_ANAEMIA', 'HAEMOPHILIA', 'OTHER']),
      bloodGroup: groupEnum,
      phenotype: z.object({ C: z.boolean(), c: z.boolean(), E: z.boolean(), e: z.boolean(), K: z.boolean() }).partial().default({}),
      intervalDays: z.number().int().min(7).max(90),
      unitsPerVisit: z.number().int().min(1).max(4),
      requirements: z.array(requirementEnum).max(2).default(['LEUKOREDUCED']),
      targetPreHb: z.number().min(7).max(12).default(9.5),
      nextDueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      bankId: z.string().uuid().optional(),
    }),
    req.body,
  );
  const exists = await db.one('SELECT id FROM blood_programme_patients WHERE hospital_id = $1 AND patient_ref = $2', [req.user!.orgId, b.patientRef]);
  if (exists) throw conflict('This patient is already enrolled');
  const p = await db.one<any>(
    `INSERT INTO blood_programme_patients(hospital_id, bank_id, patient_ref, condition, blood_group, phenotype, interval_days, units_per_visit, requirements, target_pre_hb, next_due_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [req.user!.orgId, b.bankId ?? null, b.patientRef, b.condition, b.bloodGroup, JSON.stringify(b.phenotype), b.intervalDays, b.unitsPerVisit, b.requirements, b.targetPreHb, b.nextDueAt, req.user!.id],
  );
  await audit(actorOf(req), 'blood.programme_enrolled', 'blood_programme_patient', p.id, { condition: b.condition });
  res.status(201).json(p);
});

/** Raises the request for the next scheduled visit with the patient's standing requirements. */
bloodOpsRouter.post('/programme/:id/request', ...hospital, async (req, res) => {
  const { preHb } = parse(z.object({ preHb: z.number().min(1).max(20).optional() }), req.body);
  const p = await db.one<any>(`SELECT * FROM blood_programme_patients WHERE id = $1 AND hospital_id = $2 AND active`, [req.params.id, req.user!.orgId]);
  if (!p) throw notFound('Programme patient');
  const open = await db.one(`SELECT id FROM blood_requests WHERE programme_patient_id = $1 AND status IN ('PENDING','PARTIAL')`, [p.id]);
  if (open) throw conflict('A request for this patient is already open');
  const r = await db.one<any>(
    `INSERT INTO blood_requests(request_no, hospital_id, bank_id, patient_ref, patient_blood_group, component, units, urgency, indication, required_by, created_by, special_requirements, programme_patient_id)
     VALUES ($1,$2,$3,$4,$5,'PRBC',$6,'ROUTINE',$7,(SELECT (next_due_at::timestamp + interval '3 hours 30 minutes') AT TIME ZONE 'UTC' FROM blood_programme_patients WHERE id = $8),$9,$10,$8) RETURNING *`,
    [
      await nextCode('BR'), p.hospital_id, p.bank_id, p.patient_ref, p.blood_group, p.units_per_visit,
      `Regular transfusion: ${p.condition.toLowerCase().replace('_', ' ')}${preHb ? `, pre-transfusion Hb ${preHb} g/dL` : ''}${Object.keys(p.phenotype ?? {}).length ? ', antigen-matched units preferred' : ''}`,
      p.id, req.user!.id, p.requirements,
    ],
  );
  const targets = p.bank_id ? await usersWithRoles(p.bank_id, ['BLOOD_BANK_OFFICER']) : await usersWithRoles(null, ['BLOOD_BANK_OFFICER']);
  await notifyUsers(targets, { type: 'blood', title: `Scheduled transfusion: ${p.units_per_visit} × packed red cells (${p.blood_group}) for ${p.patient_ref}`, link: '/staff/blood?tab=requests' });
  await audit(actorOf(req), 'blood.programme_request', 'blood_request', r.id, { programme: p.id });
  res.status(201).json(r);
});

bloodOpsRouter.post('/programme/:id/deactivate', ...hospital, async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().min(3).max(300) }), req.body);
  const p = await db.one<any>(`UPDATE blood_programme_patients SET active = false WHERE id = $1 AND hospital_id = $2 AND active RETURNING id`, [req.params.id, req.user!.orgId]);
  if (!p) throw notFound('Programme patient');
  await audit(actorOf(req), 'blood.programme_ended', 'blood_programme_patient', p.id, { reason });
  res.json({ ok: true });
});

// ===================================================================== shortage forecast
/** Seven-day red cell forecast per blood group, with the actions that would prevent a shortage. */
bloodOpsRouter.get('/bank/forecast', ...bankOrState, async (req, res) => {
  const all = isStateWide(req);
  const org = req.user!.orgId;
  const P = [all, org];
  const RED = `component IN ('PRBC','WHOLE_BLOOD')`;
  const issued = await db.query<any>(
    `SELECT to_char(issued_at, 'YYYY-MM-DD') AS day, blood_group AS group, count(*)::int AS n FROM blood_units
      WHERE ${RED} AND issued_at > now() - interval '56 days' AND ($1::boolean OR bank_id = $2) GROUP BY 1, 2`,
    P,
  );
  const collected = await db.query<any>(
    // Collections are what this centre's own donors gave (units transferred in are not supply it can plan on).
    `SELECT to_char(u.prepared_at, 'YYYY-MM-DD') AS day, u.blood_group AS group, count(*)::int AS n FROM blood_units u JOIN blood_donations dn ON dn.id = u.donation_id
      WHERE u.${RED} AND u.prepared_at > now() - interval '56 days' AND coalesce(u.discard_reason, '') <> 'Reactive TTI screening' AND ($1::boolean OR dn.bank_id = $2) GROUP BY 1, 2`,
    P,
  );
  const rows = new Map<string, { day: string; group: string; issued: number; collected: number }>();
  for (const r of issued) rows.set(`${r.day}|${r.group}`, { day: r.day, group: r.group, issued: r.n, collected: 0 });
  for (const r of collected) {
    const k = `${r.day}|${r.group}`;
    rows.set(k, { ...(rows.get(k) ?? { day: r.day, group: r.group, issued: 0, collected: 0 }), collected: r.n });
  }
  const stockRows = await db.query<any>(`SELECT blood_group AS group, count(*)::int AS n FROM blood_units WHERE ${RED} AND status = 'AVAILABLE' AND expires_at > now() AND ($1::boolean OR bank_id = $2) GROUP BY 1`, P);
  const expRows = await db.query<any>(
    `SELECT blood_group AS group, (expires_at::date - current_date)::int AS d, count(*)::int AS n FROM blood_units
      WHERE ${RED} AND status = 'AVAILABLE' AND expires_at > now() AND expires_at < now() + interval '8 days' AND ($1::boolean OR bank_id = $2) GROUP BY 1, 2`,
    P,
  );
  const expiring: Record<string, number[]> = {};
  for (const r of expRows) {
    expiring[r.group] ??= [0, 0, 0, 0, 0, 0, 0];
    if (r.d >= 1 && r.d <= 7) expiring[r.group][r.d - 1] += r.n;
  }
  const groups = ['O+', 'B+', 'A+', 'AB+', 'O-', 'B-', 'A-', 'AB-'];
  // Minimum red cell levels a centre keeps (the same levels as the dashboard's low stock alert).
  const MIN: Record<string, number> = { 'O+': 12, 'B+': 12, 'A+': 10, 'AB+': 4, 'O-': 3, 'B-': 3, 'A-': 2, 'AB-': 1 };
  const f = forecastStock([...rows.values()], Object.fromEntries(stockRows.map((r) => [r.group, r.n])), expiring, groups, new Date(), all ? Object.fromEntries(Object.entries(MIN).map(([k, v]) => [k, v * 4])) : MIN);
  const donors = await db.query<any>(`SELECT d.*, u.dob, u.sex FROM blood_donors d JOIN users u ON u.id = d.user_id WHERE d.permanent_deferral IS NULL AND d.available_for_emergency`);
  const counts = new Map<string, { district: string; group: string; eligible: number }>();
  const inAWeek = new Date(Date.now() + 7 * 86400_000);
  for (const d of donors) {
    if (!eligibilityFor(d, { on: inAWeek }).eligible) continue; // can give at a camp this week
    const k = `${d.district}|${d.blood_group}`;
    counts.set(k, { district: d.district, group: d.blood_group, eligible: (counts.get(k)?.eligible ?? 0) + 1 });
  }
  const home = org ? (await db.one<any>(`SELECT district FROM organizations WHERE id = $1`, [org]))?.district ?? 'Chennai' : 'Chennai';
  res.json({
    method: 'Weekday-adjusted average of the last 8 weeks of collections and issues, minus units expiring unused (first expiry, first out).',
    generatedAt: new Date().toISOString(),
    groups: f,
    actions: forecastActions(f, [...counts.values()], home),
  });
});

// ===================================================================== reports, national systems, licences
/** Annual return to the State Blood Transfusion Council / NBTC. */
bloodOpsRouter.get('/bank/reports/annual', ...bankOrState, async (req, res) => {
  const q = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100).default(new Date().getFullYear()), format: z.enum(['json', 'csv']).default('json') }), req.query);
  const all = isStateWide(req);
  const org = req.user!.orgId;
  const P = [q.year, all, org];
  const one = async (sql: string) => (await db.one<any>(sql, P)) ?? {};
  const scope = (col: string) => `($2::boolean OR ${col} = $3)`;
  const donations = await one(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE donation_mode = 'VOLUNTARY')::int AS voluntary, count(*) FILTER (WHERE donation_mode = 'REPLACEMENT')::int AS replacement,
            count(*) FILTER (WHERE type = 'WHOLE_BLOOD')::int AS whole_blood, count(*) FILTER (WHERE type <> 'WHOLE_BLOOD')::int AS apheresis, count(*) FILTER (WHERE camp_id IS NOT NULL)::int AS at_camps
       FROM blood_donations WHERE extract(year FROM collected_at) = $1 AND ${scope('bank_id')}`,
  );
  const tti = await one(
    `SELECT ${TTI_TESTS.map((t) => `count(*) FILTER (WHERE screening->>'${t}' = 'REACTIVE')::int AS ${t}`).join(', ')}, count(*) FILTER (WHERE screening ? 'hiv')::int AS tested
       FROM blood_donations WHERE extract(year FROM collected_at) = $1 AND ${scope('bank_id')}`,
  );
  const components = await db.query<any>(
    `SELECT component, count(*)::int AS prepared, count(*) FILTER (WHERE status = 'ISSUED')::int AS issued, count(*) FILTER (WHERE status = 'EXPIRED')::int AS expired,
            count(*) FILTER (WHERE status IN ('DISCARDED','RECALLED'))::int AS discarded
       FROM blood_units WHERE extract(year FROM prepared_at) = $1 AND ${scope('bank_id')} GROUP BY component ORDER BY component`,
    P,
  );
  const camps = await one(`SELECT count(*)::int AS held FROM blood_camps WHERE status = 'COMPLETED' AND extract(year FROM starts_at) = $1 AND ${scope('bank_id')}`);
  const reactions = await db.query<any>(
    `SELECT kind, severity, count(*)::int AS n FROM haemovigilance h WHERE extract(year FROM created_at) = $1 AND ($2::boolean OR h.org_id = $3 OR h.unit_id IN (SELECT id FROM blood_units WHERE bank_id = $3)) GROUP BY 1, 2 ORDER BY 1, 2`,
    P,
  );
  const qc = await one(`SELECT count(*)::int AS tests, count(*) FILTER (WHERE pass)::int AS passed FROM blood_qc WHERE extract(year FROM tested_at) = $1 AND ${scope('bank_id')}`);
  const report = {
    year: q.year,
    centre: all ? `All blood centres, ${config.stateName}` : (await db.one<any>('SELECT name FROM organizations WHERE id = $1', [org]))?.name,
    licence: all ? null : await licenceOf(org!),
    donations,
    voluntaryPercent: donations.total ? Math.round((donations.voluntary / donations.total) * 1000) / 10 : 0,
    tti,
    components,
    camps,
    reactions,
    qc,
    generatedAt: new Date().toISOString(),
  };
  if (q.format === 'json') return void res.json(report);
  const rows: (string | number)[][] = [
    ['Section', 'Item', 'Value'],
    ['Centre', 'Name', report.centre ?? ''],
    ['Centre', 'Year', q.year],
    ...Object.entries(donations).map(([k, v]) => ['Donations', k, v as number]),
    ['Donations', 'voluntary_percent', report.voluntaryPercent],
    ...Object.entries(tti).map(([k, v]) => ['TTI reactive', k, v as number]),
    ...components.flatMap((c) => ['prepared', 'issued', 'expired', 'discarded'].map((k) => [`Component ${c.component}`, k, c[k]])),
    ['Camps', 'held', camps.held ?? 0],
    ...reactions.map((r) => ['Reactions', `${r.kind} ${r.severity}`, r.n]),
    ['Quality control', 'tests', qc.tests ?? 0],
    ['Quality control', 'passed', qc.passed ?? 0],
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="blood-annual-return-${q.year}.csv"`);
  res.send(rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'));
});

bloodOpsRouter.get('/bank/sync', ...bankOrState, async (req, res) => {
  res.json(await db.query(`SELECT l.*, o.name AS bank_name FROM blood_sync_log l JOIN organizations o ON o.id = l.bank_id WHERE $1::boolean OR l.bank_id = $2 ORDER BY l.created_at DESC LIMIT 20`, [isStateWide(req), req.user!.orgId]));
});

bloodOpsRouter.post('/bank/sync', ...bank, async (req, res) => {
  const r = await syncERaktKosh(bankOf(req));
  await audit(actorOf(req), 'blood.eraktkosh_sync', 'organization', bankOf(req), { ok: r[0]?.ok });
  res.json(r[0] ?? { ok: false, error: 'Blood centre not active' });
});

/** Licences of every blood centre (State view) and renewal by the State authority. */
bloodOpsRouter.get('/licences', requireAuth, requireStaff, requirePerm('blood.read'), async (_req, res) => {
  const rows = await db.query<any>(`SELECT id, name, district, drug_licence_no, drug_licence_valid_until, isbt_fin, status FROM organizations WHERE type = 'BLOOD_BANK' ORDER BY drug_licence_valid_until NULLS FIRST`);
  res.json(rows.map((r) => ({ ...r, daysLeft: r.drug_licence_valid_until ? Math.floor((new Date(r.drug_licence_valid_until).getTime() - Date.now()) / 86400_000) + 1 : null })));
});

bloodOpsRouter.post('/licences/:id', requireAuth, requireStaff, requirePerm('blood.read'), async (req, res) => {
  if (!isStateWide(req)) throw forbidden();
  const b = parse(z.object({ licenceNo: z.string().min(3).max(60), validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }), req.body);
  const o = await db.one<any>(`UPDATE organizations SET drug_licence_no = $2, drug_licence_valid_until = $3 WHERE id = $1 AND type = 'BLOOD_BANK' RETURNING id`, [req.params.id, b.licenceNo, b.validUntil]);
  if (!o) throw notFound('Blood centre');
  await audit(actorOf(req), 'blood.licence_updated', 'organization', o.id, b);
  res.json({ ok: true });
});
