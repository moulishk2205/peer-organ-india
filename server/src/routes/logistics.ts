import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db } from '../db/index.js';
import { badRequest, conflict, forbidden, notFound, parse, unauthorized } from '../lib/errors.js';
import { peppered, randomToken } from '../lib/crypto.js';
import { actorOf, assertOrgAccess, isStateWide, requireAuth, requirePerm, requireStaff } from '../auth/session.js';
import { audit, SYSTEM_ACTOR } from '../audit/audit.js';
import { estimate, hoursSince, type Mode } from '../domain/logistics.js';
import { getActivePolicy } from '../allocation/service.js';
import { notifyOrgRoles, notifyState, broadcastChange, usersWithRoles } from '../notify/notify.js';
import { drafts } from '../services/citizenUpdates.js';

export const logisticsRouter = Router();
export const custodyRouter = Router();
logisticsRouter.use(requireStaff);

async function organFull(id: string) {
  const o = await db.one<any>(
    `SELECT co.*, dc.case_no, dc.hospital_id AS donor_hospital_id, dc.cross_clamp_at, dc.care_preferences AS case_care, dh.name AS donor_hospital, dh.lat AS dlat, dh.lng AS dlng,
            rh.name AS recipient_hospital, rh.lat AS rlat, rh.lng AS rlng
       FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id JOIN organizations dh ON dh.id = dc.hospital_id LEFT JOIN organizations rh ON rh.id = co.hospital_id
      WHERE co.id = $1`,
    [id],
  );
  if (!o) throw notFound('Organ');
  return o;
}

const notifyParties = async (o: any) => {
  const ids = [...(await usersWithRoles(o.donor_hospital_id, ['TRANSPLANT_COORDINATOR', 'LOGISTICS'])), ...(o.hospital_id ? await usersWithRoles(o.hospital_id, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'LOGISTICS']) : []), ...(await usersWithRoles(null, ['SOTTO_OFFICER']))];
  broadcastChange(ids, 'case', o.case_id);
};

/** Live board of every organ currently between acceptance and transplant. */
logisticsRouter.get('/board', requirePerm('logistics.manage', 'donor.read'), async (req, res) => {
  const policy = await getActivePolicy();
  const rows = await db.query<any>(
    `SELECT co.id, co.organ, co.status, co.case_id, dc.case_no, dc.cross_clamp_at, dc.hospital_id AS donor_hospital_id, dh.name AS donor_hospital, co.hospital_id, rh.name AS recipient_hospital,
            (SELECT row_to_json(t) FROM transports t WHERE t.case_organ_id = co.id AND t.status <> 'CANCELLED' ORDER BY t.created_at DESC LIMIT 1) AS transport,
            (SELECT row_to_json(p) FROM packages p WHERE p.case_organ_id = co.id) AS package,
            (SELECT row_to_json(x) FROM (SELECT temp_c, ts FROM telemetry tm JOIN packages pk ON pk.id = tm.package_id WHERE pk.case_organ_id = co.id ORDER BY tm.ts DESC LIMIT 1) x) AS last_reading
       FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id JOIN organizations dh ON dh.id = dc.hospital_id LEFT JOIN organizations rh ON rh.id = co.hospital_id
      WHERE co.status IN ('ACCEPTED','RETRIEVED','IN_TRANSIT','DELIVERED') AND ($1::boolean OR dc.hospital_id = $2 OR co.hospital_id = $2)
      ORDER BY dc.cross_clamp_at NULLS LAST`,
    [isStateWide(req), req.user!.orgId],
  );
  res.json(
    rows.map((r) => {
      const max = policy.config.organs[r.organ]?.maxCitHours ?? 24;
      const left = r.cross_clamp_at ? max - hoursSince(r.cross_clamp_at) : null;
      const etaH = r.transport && r.transport.status !== 'ARRIVED' ? r.transport.eta_minutes / 60 : 0;
      return { ...r, viability: { maxHours: max, hoursLeft: left === null ? null : +left.toFixed(2) }, atRisk: left !== null && etaH > left };
    }),
  );
});

logisticsRouter.get('/estimate/:organId', requirePerm('logistics.manage'), async (req, res) => {
  const o = await organFull(String(req.params.organId));
  if (!o.hospital_id) throw badRequest('Organ has no accepting hospital yet');
  res.json(estimate({ lat: o.dlat, lng: o.dlng }, { lat: o.rlat, lng: o.rlng }));
});

logisticsRouter.post('/organs/:organId/transport', requirePerm('logistics.manage'), async (req, res) => {
  const o = await organFull(String(req.params.organId));
  await assertOrgAccess(req, o.donor_hospital_id, 'donor_case', o.case_id, [o.hospital_id]);
  if (!['ACCEPTED', 'RETRIEVED'].includes(o.status)) throw conflict('Transport is planned after an offer is accepted');
  const b = parse(z.object({ mode: z.enum(['ROAD', 'GREEN_CORRIDOR', 'AIR', 'RAIL']).optional(), vehicle: z.string().max(100).optional(), policeUnit: z.string().max(100).optional(), notes: z.string().max(500).optional() }), req.body);
  const est = estimate({ lat: o.dlat, lng: o.dlng }, { lat: o.rlat, lng: o.rlng });
  const chosen = b.mode ? est.options.find((x) => x.mode === b.mode) : est.best;
  if (!chosen) throw badRequest(`${b.mode} is not practical for ${est.straightKm} km`);
  const policy = await getActivePolicy();
  const max = policy.config.organs[o.organ]?.maxCitHours ?? 24;
  const elapsed = o.cross_clamp_at ? hoursSince(o.cross_clamp_at) : 0;
  const warning = elapsed + chosen.etaMinutes / 60 > max ? `ETA exceeds remaining viability (${(max - elapsed).toFixed(1)} h). Choose a faster mode.` : null;
  await db.query(`UPDATE transports SET status = 'CANCELLED' WHERE case_organ_id = $1 AND status IN ('PLANNED','DISPATCHED')`, [o.id]);
  const t = await db.one<any>(
    `INSERT INTO transports(case_organ_id, mode, from_org, to_org, distance_km, eta_minutes, green_corridor, police_unit, vehicle, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [o.id, chosen.mode, o.donor_hospital_id, o.hospital_id, chosen.distanceKm, chosen.etaMinutes, chosen.mode === 'GREEN_CORRIDOR' ? 'REQUESTED' : 'NOT_REQUESTED', b.policeUnit ?? null, b.vehicle ?? null, b.notes ?? null, req.user!.id],
  );
  await audit(actorOf(req), 'transport.planned', 'case_organ', o.id, { mode: chosen.mode, etaMinutes: chosen.etaMinutes, km: chosen.distanceKm });
  if (chosen.mode === 'GREEN_CORRIDOR') await notifyState({ type: 'logistics', severity: 'critical', title: `Green corridor requested: ${o.donor_hospital} → ${o.recipient_hospital}`, body: `${o.organ}, ${chosen.distanceKm} km, ETA ${chosen.etaMinutes} min`, link: `/staff/logistics` }, { sms: true });
  await notifyParties(o);
  res.status(201).json({ transport: t, warning, options: est.options });
});

logisticsRouter.patch('/transports/:id', requirePerm('logistics.manage'), async (req, res) => {
  const b = parse(z.object({ status: z.enum(['DISPATCHED', 'IN_TRANSIT', 'ARRIVED', 'CANCELLED']).optional(), greenCorridor: z.enum(['REQUESTED', 'CONFIRMED', 'DENIED']).optional(), policeUnit: z.string().max(100).optional(), vehicle: z.string().max(100).optional(), etaMinutes: z.number().int().min(1).max(5000).optional() }), req.body);
  const t = await db.one<any>('SELECT * FROM transports WHERE id = $1', [req.params.id]);
  if (!t) throw notFound('Transport');
  const o = await organFull(t.case_organ_id);
  await assertOrgAccess(req, o.donor_hospital_id, 'donor_case', o.case_id, [o.hospital_id]);
  if (b.greenCorridor && b.greenCorridor !== 'REQUESTED' && !isStateWide(req) && !req.user!.roles.includes('LOGISTICS')) throw forbidden('Green corridor confirmation is recorded by the logistics / police liaison');
  await db.query(
    `UPDATE transports SET status = coalesce($2, status), green_corridor = coalesce($3, green_corridor), police_unit = coalesce($4, police_unit), vehicle = coalesce($5, vehicle), eta_minutes = coalesce($6, eta_minutes),
            departed_at = CASE WHEN $2 IN ('DISPATCHED','IN_TRANSIT') AND departed_at IS NULL THEN now() ELSE departed_at END,
            arrived_at = CASE WHEN $2 = 'ARRIVED' THEN now() ELSE arrived_at END WHERE id = $1`,
    [t.id, b.status ?? null, b.greenCorridor ?? null, b.policeUnit ?? null, b.vehicle ?? null, b.etaMinutes ?? null],
  );
  await audit(actorOf(req), 'transport.updated', 'case_organ', o.id, b);
  await notifyParties(o);
  res.json({ ok: true });
});

/** Transplant performed — closes the organ's journey and the recipient's listing. */
logisticsRouter.post('/organs/:organId/transplanted', requirePerm('outcome.record'), async (req, res) => {
  const o = await organFull(String(req.params.organId));
  if (o.hospital_id !== req.user!.orgId) throw forbidden('Only the recipient centre can record the transplant');
  if (!['DELIVERED', 'RETRIEVED', 'IN_TRANSIT'].includes(o.status)) throw conflict('Organ must be delivered first');
  const offer = await db.one<any>(`SELECT crossmatch FROM offers WHERE case_organ_id = $1 AND status = 'ACCEPTED'`, [o.id]);
  if (offer?.crossmatch?.required && offer.crossmatch.status !== 'NEGATIVE') throw conflict('A negative physical crossmatch must be recorded before transplant');
  const { at } = parse(z.object({ at: z.string().datetime({ offset: true }).optional() }), req.body);
  await db.tx(async () => {
    await db.query(`UPDATE case_organs SET status = 'TRANSPLANTED', quality = quality || $2::jsonb, updated_at = now() WHERE id = $1`, [o.id, JSON.stringify({ transplantedAt: at ?? new Date().toISOString(), coldIschaemiaHours: o.cross_clamp_at ? +hoursSince(o.cross_clamp_at, at ? new Date(at) : new Date()).toFixed(2) : null })]);
    await db.query(`UPDATE recipients SET status = 'TRANSPLANTED', status_reason = $2, updated_at = now() WHERE id = $1`, [o.recipient_id, `Deceased donor transplant (${o.case_no})`]);
  });
  await audit(actorOf(req), 'organ.transplanted', 'case_organ', o.id, { at: at ?? null });
  await drafts.recipientTransplanted(o.recipient_id, o.hospital_id, o.organ);
  await drafts.familyGiftUsed(o.case_id, o.donor_hospital_id, o.organ);
  await notifyOrgRoles(o.donor_hospital_id, ['TRANSPLANT_COORDINATOR'], { type: 'case', title: `${o.organ} from ${o.case_no} successfully transplanted`, link: `/staff/cases/${o.case_id}` });
  await notifyParties(o);
  res.json({ ok: true });
});

logisticsRouter.post('/outcomes', requirePerm('outcome.record'), async (req, res) => {
  const b = parse(z.object({ recipientId: z.string().uuid(), caseOrganId: z.string().uuid().optional(), livingPairId: z.string().uuid().optional(), followupDay: z.number().int().refine((d) => [7, 30, 90, 180, 365, 730, 1825].includes(d), 'Use 7, 30, 90, 180, 365, 730 or 1825'), graftFunctioning: z.boolean(), patientAlive: z.boolean(), creatinine: z.number().optional(), notes: z.string().max(1000).optional() }), req.body);
  const r = await db.one<any>('SELECT hospital_id, status FROM recipients WHERE id = $1', [b.recipientId]);
  if (!r) throw notFound('Recipient');
  if (r.hospital_id !== req.user!.orgId) throw forbidden();
  if (!['TRANSPLANTED', 'DECEASED'].includes(r.status)) throw conflict('Outcomes can only be recorded after a transplant');
  const row = await db.one(
    `INSERT INTO outcomes(case_organ_id, living_pair_id, recipient_id, followup_day, graft_functioning, patient_alive, creatinine, notes, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [b.caseOrganId ?? null, b.livingPairId ?? null, b.recipientId, b.followupDay, b.graftFunctioning, b.patientAlive, b.creatinine ?? null, b.notes ?? null, req.user!.id],
  );
  if (!b.patientAlive) await db.query(`UPDATE recipients SET status = 'DECEASED', updated_at = now() WHERE id = $1`, [b.recipientId]);
  await audit(actorOf(req), 'outcome.recorded', 'recipient', b.recipientId, { day: b.followupDay, graft: b.graftFunctioning, alive: b.patientAlive });
  res.status(201).json(row);
});

// ---------------- Chain of custody ----------------
const labelCode = () => `PO-${Date.now().toString(36).toUpperCase()}-${randomToken(4).replace(/[^A-Za-z0-9]/g, 'X').toUpperCase()}`;

custodyRouter.post('/organs/:organId/package', requireAuth, requireStaff, requirePerm('custody.scan'), async (req, res) => {
  const o = await organFull(String(req.params.organId));
  await assertOrgAccess(req, o.donor_hospital_id, 'donor_case', o.case_id);
  if (!['ACCEPTED', 'RETRIEVED'].includes(o.status)) throw conflict('Package the organ after acceptance / retrieval');
  const exists = await db.one('SELECT id FROM packages WHERE case_organ_id = $1', [o.id]);
  if (exists) throw conflict('Organ already packaged');
  const b = parse(z.object({ tempMinC: z.number().default(2), tempMaxC: z.number().default(8), sealIntact: z.literal(true), tempC: z.number().optional() }), req.body);
  const code = labelCode();
  const pkg = await db.one<any>(`INSERT INTO packages(case_organ_id, label_code, holder, temp_min_c, temp_max_c, sealed_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [o.id, code, o.donor_hospital, b.tempMinC, b.tempMaxC, req.user!.id]);
  await db.query(`INSERT INTO custody_events(package_id, event, to_party, by_user, temp_c, seal_intact) VALUES ($1,'SEALED',$2,$3,$4,true)`, [pkg.id, o.donor_hospital, req.user!.id, b.tempC ?? null]);
  await db.query(`UPDATE case_organs SET status = CASE WHEN status = 'ACCEPTED' THEN 'RETRIEVED' ELSE status END, updated_at = now() WHERE id = $1`, [o.id]);
  await audit(actorOf(req), 'custody.sealed', 'case_organ', o.id, { label: code });
  await notifyParties(o);
  res.status(201).json({ ...pkg, qr: await QRCode.toDataURL(code, { margin: 1, width: 240 }) });
});

async function pkgByCode(code: string) {
  const p = await db.one<any>(
    `SELECT p.*, co.organ, co.status AS organ_status, co.hospital_id, co.case_id, dc.case_no, dc.hospital_id AS donor_hospital_id, dh.name AS donor_hospital, rh.name AS recipient_hospital
       FROM packages p JOIN case_organs co ON co.id = p.case_organ_id JOIN donor_cases dc ON dc.id = co.case_id JOIN organizations dh ON dh.id = dc.hospital_id LEFT JOIN organizations rh ON rh.id = co.hospital_id
      WHERE p.label_code = $1`,
    [code],
  );
  if (!p) throw notFound('Package');
  return p;
}

custodyRouter.get('/packages/:code', requireAuth, requireStaff, requirePerm('custody.scan', 'donor.read'), async (req, res) => {
  const p = await pkgByCode(String(req.params.code));
  await assertOrgAccess(req, p.donor_hospital_id, 'donor_case', p.case_id, [p.hospital_id]);
  const events = await db.query(`SELECT e.*, u.name AS by_name FROM custody_events e LEFT JOIN users u ON u.id = e.by_user WHERE e.package_id = $1 ORDER BY e.ts`, [p.id]);
  const telemetry = await db.query('SELECT ts, temp_c, lat, lng, shock_g FROM telemetry WHERE package_id = $1 ORDER BY ts DESC LIMIT 200', [p.id]);
  res.json({ ...p, events, telemetry, qr: await QRCode.toDataURL(p.label_code, { margin: 1, width: 240 }) });
});

custodyRouter.post('/packages/:code/scan', requireAuth, requireStaff, requirePerm('custody.scan'), async (req, res) => {
  const p = await pkgByCode(String(req.params.code));
  await assertOrgAccess(req, p.donor_hospital_id, 'donor_case', p.case_id, [p.hospital_id]);
  const b = parse(z.object({ event: z.enum(['HANDOFF', 'RECEIVED', 'OPENED', 'EXCEPTION']), toParty: z.string().min(2).max(120).optional(), tempC: z.number().min(-30).max(40).optional(), sealIntact: z.boolean(), lat: z.number().optional(), lng: z.number().optional(), notes: z.string().max(500).optional() }), req.body);
  const order = { SEALED: 0, IN_TRANSIT: 1, RECEIVED: 2, OPENED: 3 } as const;
  if (b.event === 'RECEIVED' && req.user!.orgId !== p.hospital_id) throw forbidden('Only the recipient hospital can confirm receipt');
  if (b.event === 'OPENED' && p.status !== 'RECEIVED') throw conflict('Package must be received before it is opened');
  if (b.event === 'HANDOFF' && order[p.status as keyof typeof order] >= 2) throw conflict('Package already received');
  if (b.event === 'HANDOFF' && !b.toParty) throw badRequest('Who is taking custody?');
  await db.query(`INSERT INTO custody_events(package_id, event, from_party, to_party, by_user, lat, lng, temp_c, seal_intact, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [
    p.id, b.event, p.holder, b.toParty ?? (b.event === 'RECEIVED' ? p.recipient_hospital : p.holder), req.user!.id, b.lat ?? null, b.lng ?? null, b.tempC ?? null, b.sealIntact, b.notes ?? null,
  ]);
  const newStatus = b.event === 'HANDOFF' ? 'IN_TRANSIT' : b.event === 'RECEIVED' ? 'RECEIVED' : b.event === 'OPENED' ? 'OPENED' : p.status;
  await db.query('UPDATE packages SET status = $2, holder = $3 WHERE id = $1', [p.id, newStatus, b.event === 'HANDOFF' ? b.toParty : b.event === 'RECEIVED' ? p.recipient_hospital : p.holder]);
  if (b.event === 'HANDOFF') await db.query(`UPDATE case_organs SET status = 'IN_TRANSIT', updated_at = now() WHERE id = $1 AND status IN ('ACCEPTED','RETRIEVED')`, [p.case_organ_id]);
  if (b.event === 'RECEIVED') {
    await db.query(`UPDATE case_organs SET status = 'DELIVERED', updated_at = now() WHERE id = $1`, [p.case_organ_id]);
    await db.query(`UPDATE transports SET status = 'ARRIVED', arrived_at = now() WHERE case_organ_id = $1 AND status IN ('PLANNED','DISPATCHED','IN_TRANSIT')`, [p.case_organ_id]);
  }
  const tempBad = b.tempC !== undefined && (b.tempC < p.temp_min_c || b.tempC > p.temp_max_c);
  if (!b.sealIntact || tempBad || b.event === 'EXCEPTION') {
    const detail = [!b.sealIntact && 'seal broken', tempBad && `temperature ${b.tempC}°C out of range`, b.notes].filter(Boolean).join('; ');
    const alert = { type: 'custody', severity: 'critical' as const, title: `Custody exception on ${p.organ} (${p.case_no}): ${detail}`, link: `/staff/custody/${p.label_code}` };
    await notifyState(alert, { sms: true });
    await notifyOrgRoles(p.donor_hospital_id, ['TRANSPLANT_COORDINATOR'], alert);
    if (p.hospital_id) await notifyOrgRoles(p.hospital_id, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'], alert);
  }
  await audit(actorOf(req), `custody.${b.event.toLowerCase()}`, 'case_organ', p.case_organ_id, { label: p.label_code, toParty: b.toParty ?? null, tempC: b.tempC ?? null, sealIntact: b.sealIntact });
  await notifyParties({ ...p, case_id: p.case_id });
  res.status(201).json({ status: newStatus });
});

// IoT cold-box devices
custodyRouter.post('/devices', requireAuth, requireStaff, requirePerm('device.manage'), async (req, res) => {
  const { name } = parse(z.object({ name: z.string().min(2).max(80) }), req.body);
  const key = `pod_${randomToken(24)}`;
  const d = await db.one<any>('INSERT INTO devices(org_id, name, api_key_hash) VALUES ($1,$2,$3) RETURNING id, name, created_at', [req.user!.orgId, name, peppered(key)]);
  await audit(actorOf(req), 'device.created', 'device', d.id, { name });
  res.status(201).json({ ...d, apiKey: key, note: 'Store this key in the device. It will not be shown again.' });
});

custodyRouter.get('/devices', requireAuth, requireStaff, requirePerm('device.manage'), async (req, res) => {
  res.json(await db.query('SELECT id, name, created_at, revoked_at FROM devices WHERE org_id = $1 ORDER BY created_at DESC', [req.user!.orgId]));
});

custodyRouter.post('/telemetry', rateLimit({ windowMs: 60_000, limit: 240 }), async (req, res) => {
  const key = req.headers['x-device-key'];
  if (typeof key !== 'string') throw unauthorized('Device key required');
  const dev = await db.one<any>('SELECT * FROM devices WHERE api_key_hash = $1 AND revoked_at IS NULL', [peppered(key)]);
  if (!dev) throw unauthorized('Unknown device');
  const b = parse(z.object({ labelCode: z.string(), readings: z.array(z.object({ ts: z.string().datetime({ offset: true }).optional(), tempC: z.number().optional(), lat: z.number().optional(), lng: z.number().optional(), shockG: z.number().optional() })).min(1).max(100) }), req.body);
  const p = await pkgByCode(b.labelCode);
  if (p.status === 'OPENED') throw conflict('Package already opened');
  if (p.device_id && p.device_id !== dev.id) throw forbidden('Package is bound to another device');
  if (!p.device_id) await db.query('UPDATE packages SET device_id = $2 WHERE id = $1', [p.id, dev.id]);
  let breach: number | null = null;
  for (const r of b.readings) {
    await db.query('INSERT INTO telemetry(package_id, device_id, ts, temp_c, lat, lng, shock_g) VALUES ($1,$2,coalesce($3::timestamptz, now()),$4,$5,$6,$7)', [p.id, dev.id, r.ts ?? null, r.tempC ?? null, r.lat ?? null, r.lng ?? null, r.shockG ?? null]);
    if (r.tempC !== undefined && (r.tempC < p.temp_min_c || r.tempC > p.temp_max_c)) breach = r.tempC;
  }
  if (breach !== null) {
    const recent = await db.one(`SELECT id FROM custody_events WHERE package_id = $1 AND event = 'EXCEPTION' AND ts > now() - interval '15 minutes'`, [p.id]);
    if (!recent) {
      await db.query(`INSERT INTO custody_events(package_id, event, by_user, temp_c, seal_intact, notes) VALUES ($1,'EXCEPTION',NULL,$2,NULL,'Automatic: temperature out of range (IoT)')`, [p.id, breach]);
      await audit({ ...SYSTEM_ACTOR, orgId: dev.org_id }, 'custody.temperature_breach', 'case_organ', p.case_organ_id, { tempC: breach, device: dev.id });
      await notifyState({ type: 'custody', severity: 'critical', title: `Cold-chain breach: ${p.organ} (${p.case_no}) at ${breach}°C`, link: `/staff/custody/${p.label_code}` }, { sms: true });
      if (p.hospital_id) await notifyOrgRoles(p.hospital_id, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'], { type: 'custody', severity: 'critical', title: `Cold-chain breach on incoming ${p.organ}: ${breach}°C`, link: `/staff/custody/${p.label_code}` });
    }
  }
  res.status(202).json({ accepted: b.readings.length, breach: breach !== null });
});
