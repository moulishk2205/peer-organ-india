import { Router, type Request } from 'express';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { nextCode } from '../lib/ids.js';
import { actorOf, hasPerm, isStateWide, requireAuth, requireCitizen, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { notifyUsers, notifyOrgRoles, notifyState, usersWithRoles } from '../notify/notify.js';
import { sms } from '../integrations/index.js';
import { ageYears } from '../domain/medical.js';
import {
  BLOOD_GROUPS_EXT, COMPONENTS, DEFERRAL_QUESTIONS, DONATION_TYPES, TTI_TESTS, checkEligibility, componentCompatible, donorGroupsFor, stockBand,
  type Component, type DeferralKey, type DonationType,
} from '../domain/blood.js';
import { SPECIAL_REQUIREMENTS, emergencyUnitBlocker, meetsRequirements, qcRequired } from '../domain/blood-lab.js';
import { assertLicensed, assignDin, licenceOf, releaseIfReady, startLookback } from '../blood/service.js';

/**
 * Blood donation & blood centre management:
 *   public availability and camps · donor registration, eligibility and appointments ·
 *   collection, TTI screening, quarantine and component separation · inventory with expiry ·
 *   hospital requests and compatible issue · emergency appeals · haemovigilance.
 */
export const bloodRouter = Router();

const groupEnum = z.enum(BLOOD_GROUPS_EXT);
const componentEnum = z.enum(Object.keys(COMPONENTS) as [Component, ...Component[]]);
const answersSchema = z.record(z.string(), z.boolean()).prefault({});
const requirementEnum = z.enum(Object.keys(SPECIAL_REQUIREMENTS) as [keyof typeof SPECIAL_REQUIREMENTS, ...(keyof typeof SPECIAL_REQUIREMENTS)[]]);

export const bankOf = (req: Request) => {
  if (!req.user?.orgId) throw forbidden('Blood centre staff only');
  return req.user.orgId;
};

async function donorFor(userId: string) {
  return db.one<any>(
    `SELECT d.*, u.name, u.phone, u.dob, u.sex FROM blood_donors d JOIN users u ON u.id = d.user_id WHERE d.user_id = $1`,
    [userId],
  );
}

export function eligibilityFor(d: any, opts: { type?: DonationType; hb?: number | null; answers?: Record<string, boolean>; on?: Date } = {}) {
  return checkEligibility({
    age: d.dob ? ageYears(d.dob) : 30,
    sex: d.sex ?? 'M',
    weightKg: d.weight_kg,
    type: opts.type,
    lastWholeBloodAt: d.last_whole_blood_at,
    lastApheresisAt: d.last_apheresis_at,
    permanentDeferral: d.permanent_deferral,
    temporaryDeferralUntil: d.temporary_deferral_until,
    hb: opts.hb,
    answers: opts.answers as Partial<Record<DeferralKey, boolean>>,
    firstTime: d.total_donations === 0,
    on: opts.on,
  });
}

// ===================================================================== public
bloodRouter.get('/public/availability', async (req, res) => {
  const q = parse(z.object({ district: z.string().max(80).optional(), group: z.string().max(4).optional() }), req.query);
  const banks = await db.query<any>(`SELECT id, name, district, city, phone, lat, lng FROM organizations WHERE type = 'BLOOD_BANK' AND status = 'ACTIVE' AND ($1::text IS NULL OR district = $1) ORDER BY name`, [q.district ?? null]);
  const stock = await db.query<any>(
    `SELECT bank_id, blood_group, component, count(*)::int AS n FROM blood_units WHERE status = 'AVAILABLE' AND expires_at > now() GROUP BY bank_id, blood_group, component`,
  );
  res.json({
    groups: BLOOD_GROUPS_EXT,
    components: Object.fromEntries(Object.entries(COMPONENTS).map(([k, v]) => [k, v.label])),
    banks: banks.map((b) => {
      const mine = stock.filter((s) => s.bank_id === b.id && (!q.group || s.blood_group === q.group));
      const byGroup: Record<string, { total: number; band: string; components: Record<string, number> }> = {};
      for (const g of BLOOD_GROUPS_EXT) {
        const rows = mine.filter((s) => s.blood_group === g);
        const total = rows.reduce((a, r) => a + r.n, 0);
        byGroup[g] = { total, band: stockBand(total), components: Object.fromEntries(rows.map((r) => [r.component, r.n])) };
      }
      return { ...b, byGroup };
    }),
    generatedAt: new Date().toISOString(),
  });
});

bloodRouter.get('/public/camps', async (_req, res) => {
  res.json(
    await db.query(
      `SELECT c.id, c.title, c.organiser, c.venue, c.district, c.starts_at, c.ends_at, c.capacity, o.name AS bank_name,
              (SELECT count(*)::int FROM blood_appointments a WHERE a.camp_id = c.id AND a.status <> 'CANCELLED') AS booked
         FROM blood_camps c JOIN organizations o ON o.id = c.bank_id WHERE c.status = 'SCHEDULED' AND c.ends_at > now() ORDER BY c.starts_at LIMIT 30`,
    ),
  );
});

bloodRouter.get('/public/rules', (_req, res) => {
  res.json({
    questions: Object.fromEntries(Object.entries(DEFERRAL_QUESTIONS).map(([k, v]) => [k, { q: v.q, days: v.days === Infinity ? null : v.days }])),
    components: COMPONENTS,
    donationTypes: DONATION_TYPES,
    basics: ['Age 18 to 65 (first time donors up to 60)', 'Weight at least 45 kg (50 kg for apheresis)', 'Haemoglobin at least 12.5 g/dL', 'Whole blood every 90 days (men) or 120 days (women)', 'Feeling well, with a meal in the last 4 hours'],
  });
});

bloodRouter.post('/public/eligibility', (req, res) => {
  const b = parse(z.object({ age: z.number().int().min(0).max(120), sex: z.enum(['M', 'F', 'O']), weightKg: z.number().min(10).max(250), lastDonation: z.string().optional(), answers: answersSchema }), req.body);
  res.json(checkEligibility({ age: b.age, sex: b.sex, weightKg: b.weightKg, lastWholeBloodAt: b.lastDonation ?? null, answers: b.answers as never, firstTime: !b.lastDonation }));
});

// ===================================================================== citizen donor
bloodRouter.get('/me', requireAuth, requireCitizen, async (req, res) => {
  const d = await donorFor(req.user!.id);
  if (!d) return void res.json({ registered: false });
  const donations = await db.query<any>(
    `SELECT dn.id, dn.donation_no, dn.type, dn.volume_ml, dn.collected_at, dn.status, o.name AS bank_name,
            (SELECT count(*)::int FROM blood_units u WHERE u.donation_id = dn.id AND u.status = 'ISSUED') AS units_used
       FROM blood_donations dn JOIN organizations o ON o.id = dn.bank_id WHERE dn.donor_id = $1 ORDER BY dn.collected_at DESC`,
    [d.id],
  );
  const appointments = await db.query<any>(
    `SELECT a.id, a.slot_at, a.status, a.type, o.name AS bank_name, c.title AS camp_title, c.venue FROM blood_appointments a JOIN organizations o ON o.id = a.bank_id LEFT JOIN blood_camps c ON c.id = a.camp_id
      WHERE a.donor_id = $1 ORDER BY a.slot_at DESC LIMIT 20`,
    [d.id],
  );
  const appeals = await db.query<any>(
    `SELECT ap.id, ap.blood_group, ap.units_needed, ap.district, ap.message, ap.created_at, o.name AS bank_name, o.phone AS bank_phone,
            (SELECT response FROM blood_appeal_responses r WHERE r.appeal_id = ap.id AND r.donor_id = $1) AS my_response
       FROM blood_appeals ap JOIN organizations o ON o.id = ap.bank_id WHERE ap.status = 'OPEN' ORDER BY ap.created_at DESC`,
    [d.id],
  );
  const relevant = appeals.filter((a) => donorGroupsFor(a.blood_group).includes(d.blood_group));
  const usedUnits = donations.reduce((s, x) => s + x.units_used, 0);
  res.json({
    registered: true,
    donor: { donorNo: d.donor_no, bloodGroup: d.blood_group, groupVerified: d.group_verified, weightKg: d.weight_kg, district: d.district, availableForEmergency: d.available_for_emergency, stemCellRegistry: d.stem_cell_registry, totalDonations: d.total_donations, permanentDeferral: !!d.permanent_deferral, temporaryDeferralUntil: d.temporary_deferral_until },
    eligibility: eligibilityFor(d),
    impact: { donations: donations.length, unitsUsed: usedUnits, livesHelped: usedUnits },
    donations,
    appointments,
    appeals: relevant,
  });
});

bloodRouter.post('/me', requireAuth, requireCitizen, async (req, res) => {
  const b = parse(
    z.object({
      bloodGroup: groupEnum,
      weightKg: z.number().min(30).max(250),
      district: z.string().min(2).max(80),
      availableForEmergency: z.boolean().default(true),
      stemCellRegistry: z.boolean().default(false),
      answers: answersSchema,
      consent: z.literal(true, { error: 'Consent is required' }),
    }),
    req.body,
  );
  const u = await db.one<any>('SELECT dob, sex, identity_verified_at FROM users WHERE id = $1', [req.user!.id]);
  if (!u?.identity_verified_at) throw badRequest('Verify your identity (Aadhaar or ABHA) first');
  const elig = checkEligibility({ age: u.dob ? ageYears(u.dob) : 30, sex: u.sex ?? 'M', weightKg: b.weightKg, answers: b.answers as never, firstTime: true });
  const temp = !elig.permanent && elig.nextEligibleDate ? elig.nextEligibleDate : null;
  const existing = await donorFor(req.user!.id);
  if (existing) {
    await db.query(
      `UPDATE blood_donors SET blood_group = CASE WHEN group_verified THEN blood_group ELSE $2 END, weight_kg = $3, district = $4, available_for_emergency = $5, stem_cell_registry = $6,
              temporary_deferral_until = GREATEST(coalesce(temporary_deferral_until, $7::date), $7::date), updated_at = now() WHERE id = $1`,
      [existing.id, b.bloodGroup, b.weightKg, b.district, b.availableForEmergency, b.stemCellRegistry, temp],
    );
  } else {
    await db.query(
      `INSERT INTO blood_donors(user_id, donor_no, blood_group, weight_kg, district, available_for_emergency, stem_cell_registry, temporary_deferral_until, deferral_reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [req.user!.id, await nextCode('BD'), b.bloodGroup, b.weightKg, b.district, b.availableForEmergency, b.stemCellRegistry, temp, temp ? elig.reasons.join('; ') : null],
    );
  }
  await audit(actorOf(req), existing ? 'blood.donor_updated' : 'blood.donor_registered', 'user', req.user!.id, { group: b.bloodGroup, stemCell: b.stemCellRegistry });
  res.status(existing ? 200 : 201).json({ eligibility: elig });
});

bloodRouter.post('/appointments', requireAuth, requireCitizen, async (req, res) => {
  const b = parse(z.object({ bankId: z.string().uuid().optional(), campId: z.string().uuid().optional(), slotAt: z.string().datetime({ offset: true }).optional(), type: z.enum(['WHOLE_BLOOD', 'PLATELET_APHERESIS', 'PLASMA_APHERESIS']).default('WHOLE_BLOOD') }), req.body);
  const d = await donorFor(req.user!.id);
  if (!d) throw badRequest('Register as a blood donor first');
  let bankId = b.bankId;
  let slot = b.slotAt ? new Date(b.slotAt) : null;
  if (b.campId) {
    const c = await db.one<any>(`SELECT * FROM blood_camps WHERE id = $1 AND status = 'SCHEDULED'`, [b.campId]);
    if (!c) throw notFound('Camp');
    const booked = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM blood_appointments WHERE camp_id = $1 AND status <> 'CANCELLED'`, [c.id]);
    if ((booked?.n ?? 0) >= c.capacity) throw conflict('This camp is fully booked');
    bankId = c.bank_id;
    slot = slot ?? new Date(c.starts_at);
  }
  if (!bankId || !slot) throw badRequest('Choose a camp, or a blood centre and a time');
  if (slot.getTime() < Date.now() - 60_000) throw badRequest('Choose a future time');
  const elig = eligibilityFor(d, { type: b.type, on: slot });
  if (!elig.eligible) throw badRequest(elig.permanent ? 'You are not eligible to donate' : `You can donate from ${elig.nextEligibleDate}`, elig.reasons);
  const dup = await db.one(`SELECT id FROM blood_appointments WHERE donor_id = $1 AND status = 'BOOKED' AND slot_at > now()`, [d.id]);
  if (dup) throw conflict('You already have an upcoming appointment');
  const a = await db.one<any>(`INSERT INTO blood_appointments(donor_id, bank_id, camp_id, slot_at, type) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [d.id, bankId, b.campId ?? null, slot.toISOString(), b.type]);
  await audit(actorOf(req), 'blood.appointment_booked', 'blood_appointment', a.id, { bankId, campId: b.campId ?? null });
  res.status(201).json(a);
});

bloodRouter.post('/appointments/:id/cancel', requireAuth, requireCitizen, async (req, res) => {
  const d = await donorFor(req.user!.id);
  const a = await db.one<any>(`UPDATE blood_appointments SET status = 'CANCELLED' WHERE id = $1 AND donor_id = $2 AND status = 'BOOKED' RETURNING id`, [req.params.id, d?.id ?? null]);
  if (!a) throw notFound('Appointment');
  res.json({ ok: true });
});

bloodRouter.post('/appeals/:id/respond', requireAuth, requireCitizen, async (req, res) => {
  const { response } = parse(z.object({ response: z.enum(['COMING', 'UNAVAILABLE']) }), req.body);
  const d = await donorFor(req.user!.id);
  if (!d) throw badRequest('Register as a blood donor first');
  const ap = await db.one<any>(`SELECT * FROM blood_appeals WHERE id = $1 AND status = 'OPEN'`, [req.params.id]);
  if (!ap) throw notFound('Open appeal');
  await db.query(`INSERT INTO blood_appeal_responses(appeal_id, donor_id, response) VALUES ($1,$2,$3) ON CONFLICT (appeal_id, donor_id) DO UPDATE SET response = $3, created_at = now()`, [ap.id, d.id, response]);
  if (response === 'COMING') await notifyOrgRoles(ap.bank_id, ['BLOOD_BANK_OFFICER'], { type: 'blood', severity: 'info', title: `A ${d.blood_group} donor is coming for appeal ${ap.blood_group}`, link: '/staff/blood?tab=appeals' });
  res.json({ ok: true });
});

bloodRouter.get('/donations/:id/certificate.pdf', requireAuth, requireCitizen, async (req, res) => {
  const d = await donorFor(req.user!.id);
  const dn = await db.one<any>(`SELECT dn.*, o.name AS bank_name FROM blood_donations dn JOIN organizations o ON o.id = dn.bank_id WHERE dn.id = $1 AND dn.donor_id = $2`, [req.params.id, d?.id ?? null]);
  if (!dn || !d) throw notFound('Donation');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="blood-donation-${dn.donation_no}.pdf"`);
  const doc = new PDFDocument({ size: 'A5', layout: 'landscape', margin: 40 });
  doc.pipe(res);
  doc.rect(20, 20, doc.page.width - 40, doc.page.height - 40).lineWidth(1.5).stroke('#b42318');
  doc.fillColor('#b42318').fontSize(10).text(`PEER ORGAN INDIA · BLOOD DONATION · ${config.stateName.toUpperCase()}`, { align: 'center' });
  doc.moveDown(0.8).fillColor('#111').fontSize(22).text('Certificate of appreciation', { align: 'center' });
  doc.moveDown(0.8).fontSize(12).text(`${d.name} donated blood (${DONATION_TYPES[dn.type as DonationType].label.toLowerCase()}, ${dn.volume_ml} ml)`, { align: 'center' });
  doc.text(`at ${dn.bank_name} on ${new Date(dn.collected_at).toDateString()}.`, { align: 'center' });
  doc.moveDown(0.6).text(`Donor ID ${d.donor_no} · Blood group ${d.blood_group} · Donation ${dn.donation_no}`, { align: 'center' });
  doc.moveDown(1).fontSize(10).fillColor('#555').text('One donation can help up to three patients. Thank you.', { align: 'center' });
  doc.end();
});

// ===================================================================== blood centre (staff)
bloodRouter.get('/bank/dashboard', requireAuth, requireStaff, requirePerm('blood.bank', 'blood.read'), async (req, res) => {
  const all = isStateWide(req);
  const org = req.user!.orgId;
  const scope = (col: string) => (all ? 'true' : `${col} = '${org}'`); // org is a server-side uuid
  const stock = await db.query<any>(`SELECT blood_group, component, count(*)::int AS n FROM blood_units WHERE status = 'AVAILABLE' AND expires_at > now() AND ${scope('bank_id')} GROUP BY 1, 2`);
  const expiring = await db.query<any>(
    `SELECT id, unit_no, blood_group, component, expires_at FROM blood_units WHERE status = 'AVAILABLE' AND expires_at BETWEEN now() AND now() + interval '3 days' AND ${scope('bank_id')} ORDER BY expires_at LIMIT 50`,
  );
  const n = async (sql: string) => (await db.one<{ n: number }>(sql))?.n ?? 0;
  const monthly = await db.query<any>(
    `WITH m AS (SELECT to_char(date_trunc('month', now()) - (k || ' months')::interval, 'YYYY-MM') AS month FROM generate_series(0, 11) k)
     SELECT m.month,
       (SELECT count(*)::int FROM blood_donations d WHERE to_char(d.collected_at, 'YYYY-MM') = m.month AND ${scope('d.bank_id')}) AS collected,
       (SELECT count(*)::int FROM blood_units u WHERE u.status = 'ISSUED' AND to_char(u.issued_at, 'YYYY-MM') = m.month AND ${scope('u.bank_id')}) AS issued,
       (SELECT count(*)::int FROM blood_units u WHERE u.status IN ('EXPIRED','DISCARDED') AND to_char(u.expires_at, 'YYYY-MM') = m.month AND ${scope('u.bank_id')}) AS wasted
     FROM m ORDER BY m.month`,
  );
  const LOW: Record<string, number> = { 'O+': 12, 'B+': 12, 'A+': 10, 'AB+': 4, 'O-': 3, 'B-': 3, 'A-': 2, 'AB-': 1, 'Oh+': 1, 'Oh-': 0 };
  const prbcByGroup = Object.fromEntries(BLOOD_GROUPS_EXT.map((g) => [g, stock.filter((s) => s.blood_group === g && (s.component === 'PRBC' || s.component === 'WHOLE_BLOOD')).reduce((a, r) => a + r.n, 0)]));
  res.json({
    stock,
    lowStock: BLOOD_GROUPS_EXT.filter((g) => prbcByGroup[g] < LOW[g]).map((g) => ({ group: g, redCells: prbcByGroup[g], threshold: LOW[g] })),
    expiring,
    quarantine: await n(`SELECT count(*)::int AS n FROM blood_donations WHERE status = 'QUARANTINE' AND ${scope('bank_id')}`),
    pendingRequests: await n(`SELECT count(*)::int AS n FROM blood_requests WHERE status IN ('PENDING','PARTIAL') AND (${all} OR bank_id = '${org}' OR bank_id IS NULL)`),
    todayAppointments: await db.query(
      `SELECT a.id, a.slot_at, a.type, a.status, u.name, d.blood_group, d.donor_no FROM blood_appointments a JOIN blood_donors d ON d.id = a.donor_id JOIN users u ON u.id = d.user_id
        WHERE a.slot_at::date = current_date AND a.status = 'BOOKED' AND ${scope('a.bank_id')} ORDER BY a.slot_at`,
    ),
    openAppeals: await n(`SELECT count(*)::int AS n FROM blood_appeals WHERE status = 'OPEN' AND ${scope('bank_id')}`),
    monthly,
    licence: all ? null : await licenceOf(org!),
    storage: await db.query(`SELECT id, name, kind, status, last_temp_c, last_reading_at, min_c, max_c FROM blood_storage WHERE ${scope('bank_id')} ORDER BY kind, name`),
    openExcursions: await n(`SELECT count(*)::int AS n FROM blood_storage_excursions WHERE status = 'OPEN' AND ${scope('bank_id')}`),
    openLookbacks: await n(`SELECT count(*)::int AS n FROM blood_lookbacks WHERE status = 'OPEN' AND ${scope('bank_id')}`),
    crossmatchPending: await n(`SELECT count(*)::int AS n FROM blood_requests WHERE crossmatch_pending AND ${scope('bank_id')}`),
    activeTransfers: await n(`SELECT count(*)::int AS n FROM blood_transfers WHERE status IN ('REQUESTED','DISPATCHED') AND (${all} OR from_bank = '${org}' OR to_bank = '${org}')`),
    awaitingGrouping: await n(`SELECT count(*)::int AS n FROM blood_donations WHERE status = 'QUARANTINE' AND (grouping IS NULL OR grouping->>'group' IS NULL) AND ${scope('bank_id')}`),
    qc: await (async () => {
      const prepared = await n(`SELECT count(*)::int AS n FROM blood_units WHERE prepared_at >= date_trunc('month', now()) AND ${scope('bank_id')}`);
      const done = await n(`SELECT count(*)::int AS n FROM blood_qc WHERE tested_at >= date_trunc('month', now()) AND ${scope('bank_id')}`);
      return { prepared, required: qcRequired(prepared), done };
    })(),
    programmeDue: await n(`SELECT count(*)::int AS n FROM blood_programme_patients WHERE active AND next_due_at <= current_date + 7 AND (${all} OR bank_id = '${org}' OR bank_id IS NULL)`),
  });
});

bloodRouter.get('/bank/donors', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 3) return void res.json([]);
  const rows = await db.query<any>(
    `SELECT d.id, d.donor_no, d.blood_group, d.group_verified, d.weight_kg, d.district, d.total_donations, d.last_whole_blood_at, d.last_apheresis_at, d.permanent_deferral, d.temporary_deferral_until, u.name, u.phone, u.dob, u.sex
       FROM blood_donors d JOIN users u ON u.id = d.user_id WHERE d.donor_no ILIKE $1 OR u.phone = $2 OR u.name ILIKE $1 ORDER BY u.name LIMIT 20`,
    [`%${q}%`, q],
  );
  // The reason for a permanent deferral is confidential; staff only see that one exists.
  res.json(rows.map((r) => ({ ...r, permanent_deferral: !!r.permanent_deferral, eligibility: eligibilityFor({ ...r, permanent_deferral: r.permanent_deferral ? 'deferred' : null }) })));
});

/** Record a collection: pre-donation checks are re-validated on the server. */
bloodRouter.post('/bank/donations', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const bank = bankOf(req);
  const b = parse(
    z.object({
      donorId: z.string().uuid(),
      type: z.enum(['WHOLE_BLOOD', 'PLATELET_APHERESIS', 'PLASMA_APHERESIS']),
      volumeMl: z.number().int().min(200).max(650),
      bagNo: z.string().min(3).max(40),
      campId: z.string().uuid().optional(),
      appointmentId: z.string().uuid().optional(),
      preScreening: z.object({ hb: z.number().min(5).max(22), weightKg: z.number().min(30).max(250), systolic: z.number().int().min(70).max(220), diastolic: z.number().int().min(40).max(140), pulse: z.number().int().min(40).max(160), tempC: z.number().min(34).max(41) }),
      answers: answersSchema,
      donationMode: z.enum(['VOLUNTARY', 'REPLACEMENT']).default('VOLUNTARY'),
    }),
    req.body,
  );
  await assertLicensed(bank);
  const d = await db.one<any>(`SELECT d.*, u.dob, u.sex, u.id AS uid FROM blood_donors d JOIN users u ON u.id = d.user_id WHERE d.id = $1`, [b.donorId]);
  if (!d) throw notFound('Donor');
  const ps = b.preScreening;
  const elig = eligibilityFor({ ...d, weight_kg: ps.weightKg }, { type: b.type, hb: ps.hb, answers: b.answers });
  const vitals: string[] = [];
  if (ps.systolic > 180 || ps.systolic < 100 || ps.diastolic > 100 || ps.diastolic < 60) vitals.push('Blood pressure outside 100–180 / 60–100 mmHg');
  if (ps.pulse < 60 || ps.pulse > 100) vitals.push('Pulse outside 60–100 per minute');
  if (ps.tempC > 37.5) vitals.push('Temperature above 37.5 °C');
  if (b.type === 'WHOLE_BLOOD' && b.volumeMl > 350 && ps.weightKg < 55) vitals.push('450 ml collection needs at least 55 kg body weight');
  if (!elig.eligible || vitals.length) throw badRequest('Donor is not eligible to donate now', [...elig.reasons, ...vitals]);
  const donation = await db.tx(async () => {
    const dn = await db.one<any>(
      `INSERT INTO blood_donations(donation_no, donor_id, bank_id, camp_id, type, volume_ml, bag_no, pre_screening, collected_by, din, donation_mode) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [await nextCode('BDN'), d.id, bank, b.campId ?? null, b.type, b.volumeMl, b.bagNo, JSON.stringify(ps), req.user!.id, await assignDin(bank), b.donationMode],
    );
    await db.query(
      `UPDATE blood_donors SET total_donations = total_donations + 1, weight_kg = $2,
              last_whole_blood_at = CASE WHEN $3 THEN now() ELSE last_whole_blood_at END, last_apheresis_at = CASE WHEN $3 THEN last_apheresis_at ELSE now() END, updated_at = now() WHERE id = $1`,
      [d.id, ps.weightKg, b.type === 'WHOLE_BLOOD'],
    );
    if (b.appointmentId) await db.query(`UPDATE blood_appointments SET status = 'ATTENDED' WHERE id = $1 AND donor_id = $2`, [b.appointmentId, d.id]);
    const group = d.blood_group;
    // Apheresis products are created at collection; whole blood is split later (or kept whole).
    if (b.type !== 'WHOLE_BLOOD') {
      const comp: Component = b.type === 'PLATELET_APHERESIS' ? 'SDP' : 'FFP';
      await db.query(`INSERT INTO blood_units(unit_no, donation_id, bank_id, component, blood_group, volume_ml, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' days')::interval)`, [
        `${dn.donation_no}-${comp}`, dn.id, bank, comp, group, b.volumeMl, String(COMPONENTS[comp].shelfDays),
      ]);
    }
    return dn;
  });
  await audit(actorOf(req), 'blood.collected', 'blood_donation', donation.id, { type: b.type, volume: b.volumeMl, din: donation.din, mode: b.donationMode });
  await notifyUsers([d.uid], { type: 'blood', title: 'Thank you for donating blood', body: 'Your donation is being tested. You will be told if anything needs your attention.', link: '/me' });
  res.status(201).json(donation);
});

bloodRouter.post('/bank/donations/:id/components', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const bank = bankOf(req);
  const { components } = parse(z.object({ components: z.array(componentEnum).min(1).max(4) }), req.body);
  const dn = await db.one<any>(`SELECT dn.*, d.blood_group FROM blood_donations dn JOIN blood_donors d ON d.id = dn.donor_id WHERE dn.id = $1`, [req.params.id]);
  if (!dn) throw notFound('Donation');
  if (dn.bank_id !== bank) throw forbidden();
  if (dn.type !== 'WHOLE_BLOOD') throw badRequest('Only whole blood is separated into components');
  const exists = await db.one(`SELECT 1 FROM blood_units WHERE donation_id = $1`, [dn.id]);
  if (exists) throw conflict('Components already prepared for this donation');
  if ((Date.now() - new Date(dn.collected_at).getTime()) / 3_600_000 > 8 && components.some((c) => c === 'FFP' || c === 'PLATELETS' || c === 'CRYO')) throw badRequest('Plasma and platelets must be separated within 8 hours of collection');
  const vol: Record<string, number> = { WHOLE_BLOOD: dn.volume_ml, PRBC: Math.round(dn.volume_ml * 0.6), FFP: 200, PLATELETS: 50, CRYO: 20, SDP: 250 };
  const status = dn.status === 'RELEASED' ? 'AVAILABLE' : dn.status === 'DISCARDED' ? 'DISCARDED' : 'QUARANTINE';
  for (const c of components)
    await db.query(`INSERT INTO blood_units(unit_no, donation_id, bank_id, component, blood_group, volume_ml, prepared_at, expires_at, status) VALUES ($1,$2,$3,$4,$5,$6, now(), $7::timestamptz + ($8 || ' days')::interval, $9)`, [
      `${dn.donation_no}-${c}`, dn.id, bank, c, dn.blood_group, vol[c], dn.collected_at, String(COMPONENTS[c].shelfDays), status,
    ]);
  await audit(actorOf(req), 'blood.components_prepared', 'blood_donation', dn.id, { components });
  res.status(201).json({ ok: true });
});

/** TTI screening results: release on all non-reactive, otherwise discard and confidentially defer. */
bloodRouter.post('/bank/donations/:id/screening', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const bank = bankOf(req);
  const r = z.enum(['NONREACTIVE', 'REACTIVE']);
  const results: Record<(typeof TTI_TESTS)[number], 'NONREACTIVE' | 'REACTIVE'> = parse(z.object({ hiv: r, hbv: r, hcv: r, syphilis: r, malaria: r }), req.body);
  const dn = await db.one<any>(`SELECT dn.*, d.user_id FROM blood_donations dn JOIN blood_donors d ON d.id = dn.donor_id WHERE dn.id = $1`, [req.params.id]);
  if (!dn) throw notFound('Donation');
  if (dn.bank_id !== bank) throw forbidden();
  if (dn.status !== 'QUARANTINE' || TTI_TESTS.every((t) => dn.screening?.[t])) throw conflict('Screening already recorded');
  const reactive = TTI_TESTS.filter((t) => (results as Record<string, string>)[t] === 'REACTIVE');
  const state = await db.tx(async () => {
    await db.query(`UPDATE blood_donations SET screening = $2, status = CASE WHEN $3 THEN 'DISCARDED' ELSE status END WHERE id = $1`, [dn.id, JSON.stringify({ ...results, testedAt: new Date().toISOString(), testedBy: req.user!.id }), reactive.length > 0]);
    if (reactive.length) {
      await db.query(`UPDATE blood_units SET status = 'DISCARDED', discard_reason = 'Reactive TTI screening' WHERE donation_id = $1`, [dn.id]);
      // Confidential: the donor is deferred and invited for counselling; the reason is never shown to other staff.
      await db.query(`UPDATE blood_donors SET permanent_deferral = $2, available_for_emergency = false, updated_at = now() WHERE id = $1`, [dn.donor_id, `Reactive ${reactive.join(', ')} on ${new Date().toISOString().slice(0, 10)}`]);
      await startLookback(actorOf(req), dn, reactive);
      return 'DISCARDED';
    }
    return releaseIfReady(dn.id);
  });
  await audit(actorOf(req), 'blood.screened', 'blood_donation', dn.id, { reactive: reactive.length > 0, state });
  if (reactive.length) await notifyUsers([dn.user_id], { type: 'blood', severity: 'warning', title: 'Please contact your blood centre', body: 'A follow up on your recent donation is needed. This is confidential.', link: '/me' });
  res.json({ status: state });
});

bloodRouter.get('/bank/donations', requireAuth, requireStaff, requirePerm('blood.bank', 'blood.read'), async (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  res.json(
    await db.query(
      `SELECT dn.id, dn.donation_no, dn.din, dn.type, dn.volume_ml, dn.bag_no, dn.collected_at, dn.status, dn.donation_mode, dn.grouping, dn.hold_reason, (dn.screening ? 'hiv') AS screened,
              d.donor_no, d.blood_group, u.name AS donor_name,
              (SELECT json_agg(json_build_object('component', x.component, 'status', x.status)) FROM blood_units x WHERE x.donation_id = dn.id) AS units
         FROM blood_donations dn JOIN blood_donors d ON d.id = dn.donor_id JOIN users u ON u.id = d.user_id
        WHERE ($1::boolean OR dn.bank_id = $2) AND ($3::text IS NULL OR dn.status = $3) ORDER BY dn.collected_at DESC LIMIT 200`,
      [isStateWide(req), req.user!.orgId, status],
    ),
  );
});

bloodRouter.get('/bank/inventory', requireAuth, requireStaff, requirePerm('blood.bank', 'blood.read'), async (req, res) => {
  const q = parse(z.object({ status: z.string().optional(), group: z.string().optional(), component: z.string().optional() }), req.query);
  res.json(
    await db.query(
      `SELECT u.id, u.unit_no, u.component, u.blood_group, u.volume_ml, u.prepared_at, u.expires_at, u.status, u.discard_reason, u.hold_reason, u.irradiated_at, u.leukoreduced, u.returned_at,
              dn.din, dn.collected_at, o.name AS bank_name
         FROM blood_units u JOIN organizations o ON o.id = u.bank_id JOIN blood_donations dn ON dn.id = u.donation_id
        WHERE ($1::boolean OR u.bank_id = $2) AND u.status = coalesce($3, 'AVAILABLE') AND ($4::text IS NULL OR u.blood_group = $4) AND ($5::text IS NULL OR u.component = $5)
        ORDER BY u.expires_at LIMIT 500`,
      [isStateWide(req), req.user!.orgId, q.status ?? null, q.group ?? null, q.component ?? null],
    ),
  );
});

bloodRouter.post('/bank/units/:id/discard', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().min(5).max(300) }), req.body);
  const u = await db.one<any>(`UPDATE blood_units SET status = 'DISCARDED', discard_reason = $3 WHERE id = $1 AND bank_id = $2 AND status IN ('AVAILABLE','QUARANTINE','RESERVED') RETURNING id`, [req.params.id, bankOf(req), reason]);
  if (!u) throw notFound('Unit');
  await audit(actorOf(req), 'blood.unit_discarded', 'blood_unit', u.id, { reason });
  res.json({ ok: true });
});

// ----- camps
bloodRouter.get('/bank/camps', requireAuth, requireStaff, requirePerm('blood.bank', 'blood.read'), async (req, res) => {
  res.json(
    await db.query(
      `SELECT c.*, (SELECT count(*)::int FROM blood_appointments a WHERE a.camp_id = c.id AND a.status <> 'CANCELLED') AS booked,
              (SELECT count(*)::int FROM blood_donations d WHERE d.camp_id = c.id) AS collected
         FROM blood_camps c WHERE $1::boolean OR c.bank_id = $2 ORDER BY c.starts_at DESC LIMIT 100`,
      [isStateWide(req), req.user!.orgId],
    ),
  );
});

bloodRouter.post('/bank/camps', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const b = parse(z.object({ title: z.string().min(3).max(140), organiser: z.string().max(140).optional(), venue: z.string().min(3).max(200), district: z.string().min(2).max(80), startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }), capacity: z.number().int().min(10).max(2000) }), req.body);
  if (new Date(b.endsAt) <= new Date(b.startsAt)) throw badRequest('Camp must end after it starts');
  const c = await db.one<any>(`INSERT INTO blood_camps(bank_id, title, organiser, venue, district, starts_at, ends_at, capacity) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [bankOf(req), b.title, b.organiser ?? null, b.venue, b.district, b.startsAt, b.endsAt, b.capacity]);
  await audit(actorOf(req), 'blood.camp_created', 'blood_camp', c.id, { title: b.title });
  res.status(201).json(c);
});

bloodRouter.post('/bank/camps/:id/status', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['COMPLETED', 'CANCELLED']) }), req.body);
  const c = await db.one<any>(`UPDATE blood_camps SET status = $3 WHERE id = $1 AND bank_id = $2 RETURNING id`, [req.params.id, bankOf(req), status]);
  if (!c) throw notFound('Camp');
  if (status === 'CANCELLED') await db.query(`UPDATE blood_appointments SET status = 'CANCELLED' WHERE camp_id = $1 AND status = 'BOOKED'`, [c.id]);
  res.json({ ok: true });
});

// ----- appeals (emergency donor call outs)
bloodRouter.get('/bank/appeals', requireAuth, requireStaff, requirePerm('blood.bank', 'blood.read'), async (req, res) => {
  res.json(
    await db.query(
      `SELECT ap.*, (SELECT count(*)::int FROM blood_appeal_responses r WHERE r.appeal_id = ap.id AND r.response = 'COMING') AS coming
         FROM blood_appeals ap WHERE $1::boolean OR ap.bank_id = $2 ORDER BY ap.status = 'OPEN' DESC, ap.created_at DESC LIMIT 50`,
      [isStateWide(req), req.user!.orgId],
    ),
  );
});

bloodRouter.post('/bank/appeals', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const bank = bankOf(req);
  const b = parse(z.object({ bloodGroup: groupEnum, unitsNeeded: z.number().int().min(1).max(50), district: z.string().min(2).max(80), message: z.string().min(10).max(500) }), req.body);
  const groups = donorGroupsFor(b.bloodGroup);
  // Eligible, available donors of compatible groups in the district (Bombay appeals go state wide).
  const donors = await db.query<any>(
    `SELECT d.*, u.id AS uid, u.phone, u.dob, u.sex FROM blood_donors d JOIN users u ON u.id = d.user_id
      WHERE d.available_for_emergency AND d.permanent_deferral IS NULL AND d.blood_group = ANY($1) AND ($2::boolean OR d.district = $3)`,
    [groups, b.bloodGroup.startsWith('Oh'), b.district],
  );
  const eligible = donors.filter((d) => eligibilityFor(d).eligible);
  const ap = await db.one<any>(`INSERT INTO blood_appeals(bank_id, blood_group, units_needed, district, message, notified, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [bank, b.bloodGroup, b.unitsNeeded, b.district, b.message, eligible.length, req.user!.id]);
  await notifyUsers(eligible.map((d) => d.uid), { type: 'blood', severity: 'warning', title: `Urgent: ${b.bloodGroup} blood needed in ${b.district}`, body: b.message, link: '/me' });
  for (const d of eligible) if (d.phone) await sms.send(d.phone, `Peer Organ India: ${b.bloodGroup} blood is urgently needed near you. Open the app to respond.`).catch(() => {});
  await audit(actorOf(req), 'blood.appeal_sent', 'blood_appeal', ap.id, { group: b.bloodGroup, notified: eligible.length });
  res.status(201).json(ap);
});

bloodRouter.post('/bank/appeals/:id/close', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const ap = await db.one<any>(`UPDATE blood_appeals SET status = 'CLOSED', closed_at = now() WHERE id = $1 AND bank_id = $2 AND status = 'OPEN' RETURNING id`, [req.params.id, bankOf(req)]);
  if (!ap) throw notFound('Open appeal');
  res.json({ ok: true });
});

// ===================================================================== hospital requests
bloodRouter.get('/requests', requireAuth, requireStaff, async (req, res) => {
  if (!hasPerm(req, 'blood.request') && !hasPerm(req, 'blood.bank') && !hasPerm(req, 'blood.read')) throw forbidden();
  const org = req.user!.orgId;
  const bankView = hasPerm(req, 'blood.bank');
  res.json(
    await db.query(
      `SELECT r.*, h.name AS hospital_name, b.name AS bank_name, u.name AS requested_by_name FROM blood_requests r JOIN organizations h ON h.id = r.hospital_id
         LEFT JOIN organizations b ON b.id = r.bank_id LEFT JOIN users u ON u.id = r.created_by
        WHERE $1::boolean OR r.hospital_id = $2 OR ($3::boolean AND (r.bank_id = $2 OR r.bank_id IS NULL))
        ORDER BY r.status IN ('PENDING','PARTIAL') DESC, CASE r.urgency WHEN 'EMERGENCY' THEN 0 WHEN 'URGENT' THEN 1 ELSE 2 END, r.created_at DESC LIMIT 200`,
      [isStateWide(req), org, bankView],
    ),
  );
});

bloodRouter.post('/requests', requireAuth, requireStaff, requirePerm('blood.request'), async (req, res) => {
  const b = parse(
    z.object({ patientRef: z.string().min(2).max(60), patientBloodGroup: groupEnum, component: componentEnum, units: z.number().int().min(1).max(20), urgency: z.enum(['ROUTINE', 'URGENT', 'EMERGENCY']), indication: z.string().min(3).max(300), bankId: z.string().uuid().optional(), requiredBy: z.string().datetime({ offset: true }).optional(), specialRequirements: z.array(requirementEnum).max(2).default([]) }),
    req.body,
  );
  const r = await db.one<any>(
    `INSERT INTO blood_requests(request_no, hospital_id, bank_id, patient_ref, patient_blood_group, component, units, urgency, indication, required_by, created_by, special_requirements) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [await nextCode('BR'), req.user!.orgId, b.bankId ?? null, b.patientRef, b.patientBloodGroup, b.component, b.units, b.urgency, b.indication, b.requiredBy ?? null, req.user!.id, b.specialRequirements],
  );
  await audit(actorOf(req), 'blood.requested', 'blood_request', r.id, { component: b.component, units: b.units, urgency: b.urgency });
  const targets = b.bankId ? await usersWithRoles(b.bankId, ['BLOOD_BANK_OFFICER']) : await usersWithRoles(null, ['BLOOD_BANK_OFFICER']);
  await notifyUsers(targets, { type: 'blood', severity: b.urgency === 'EMERGENCY' ? 'critical' : 'warning', title: `${b.urgency === 'EMERGENCY' ? 'EMERGENCY ' : ''}blood request: ${b.units} × ${COMPONENTS[b.component].label} (${b.patientBloodGroup})`, link: '/staff/blood?tab=requests' }, { sms: b.urgency === 'EMERGENCY' });
  res.status(201).json(r);
});

/** Compatible available units for a request, nearest expiry first (first expiry, first out). */
bloodRouter.get('/requests/:id/compatible', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const r = await db.one<any>('SELECT * FROM blood_requests WHERE id = $1', [req.params.id]);
  if (!r) throw notFound('Request');
  const emergency = req.query.emergency === '1';
  const groupConfirmed = req.query.groupConfirmed === '1';
  const units = await db.query<any>(`SELECT id, unit_no, blood_group, component, expires_at, irradiated_at, leukoreduced FROM blood_units WHERE bank_id = $1 AND status = 'AVAILABLE' AND expires_at > now() AND component = $2 ORDER BY expires_at`, [bankOf(req), r.component]);
  const ok = units.filter(
    (u) =>
      (emergency ? !emergencyUnitBlocker(r.component, u.blood_group, r.patient_blood_group, groupConfirmed) : componentCompatible(r.component, u.blood_group, r.patient_blood_group)) &&
      !meetsRequirements(u, r.special_requirements ?? []),
  );
  // Prefer identical group, then compatible
  ok.sort((a, b) => Number(b.blood_group === r.patient_blood_group) - Number(a.blood_group === r.patient_blood_group) || new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime());
  res.json(ok);
});

bloodRouter.post('/requests/:id/issue', requireAuth, requireStaff, requirePerm('blood.bank'), async (req, res) => {
  const bank = bankOf(req);
  const { unitIds, crossmatch, emergency } = parse(
    z.object({
      unitIds: z.array(z.string().uuid()).min(1).max(20),
      crossmatch: z.enum(['COMPATIBLE', 'NOT_REQUIRED', 'EMERGENCY_UNCROSSMATCHED']),
      emergency: z.object({ authorisedBy: z.string().min(3).max(120), groupConfirmed: z.boolean() }).optional(),
    }),
    req.body,
  );
  await assertLicensed(bank);
  const result = await db.tx(async () => {
    const r = await db.one<any>('SELECT * FROM blood_requests WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!r) throw notFound('Request');
    if (!['PENDING', 'PARTIAL'].includes(r.status)) throw conflict('Request is closed');
    if (r.bank_id && r.bank_id !== bank) throw forbidden('Request is assigned to another blood centre');
    const remaining = r.units - r.units_issued;
    if (unitIds.length > remaining) throw badRequest(`Only ${remaining} more unit(s) are needed`);
    const redCells = r.component === 'PRBC' || r.component === 'WHOLE_BLOOD';
    const isEmergency = crossmatch === 'EMERGENCY_UNCROSSMATCHED';
    if (isEmergency) {
      if (r.urgency !== 'EMERGENCY') throw badRequest('Uncrossmatched blood can only be released for an EMERGENCY request');
      if (!emergency) throw badRequest('Name the doctor who authorised emergency release');
      if (!redCells) throw badRequest('Emergency release applies to red cells; plasma and platelets do not need a crossmatch');
    } else if (redCells && crossmatch !== 'COMPATIBLE') throw badRequest('Red cells need a compatible crossmatch before issue');
    const units = await db.query<any>(`SELECT * FROM blood_units WHERE id = ANY($1) AND bank_id = $2 FOR UPDATE`, [unitIds, bank]);
    if (units.length !== unitIds.length) throw badRequest('Some units were not found in your stock');
    for (const u of units) {
      if (u.status !== 'AVAILABLE') throw conflict(`Unit ${u.unit_no} is ${u.status.toLowerCase()}`);
      if (new Date(u.expires_at) <= new Date()) throw conflict(`Unit ${u.unit_no} has expired`);
      if (u.component !== r.component) throw badRequest(`Unit ${u.unit_no} is ${u.component}, request is for ${r.component}`);
      if (!componentCompatible(r.component, u.blood_group, r.patient_blood_group)) throw badRequest(`Unit ${u.unit_no} (${u.blood_group}) is not compatible with ${r.patient_blood_group}`);
      if (isEmergency) {
        const why = emergencyUnitBlocker(r.component, u.blood_group, r.patient_blood_group, emergency!.groupConfirmed);
        if (why) throw badRequest(`Unit ${u.unit_no}: ${why}`);
      }
      const missing = meetsRequirements(u, r.special_requirements ?? []);
      if (missing) throw badRequest(`Unit ${u.unit_no} cannot be used: the patient ${missing}`);
    }
    await db.query(`UPDATE blood_units SET status = 'ISSUED', issued_at = now(), request_id = $2, crossmatch = $3 WHERE id = ANY($1)`, [unitIds, r.id, isEmergency ? 'PENDING_AFTER_EMERGENCY_RELEASE' : crossmatch]);
    const issued = r.units_issued + unitIds.length;
    const done = issued >= r.units;
    await db.query(
      `UPDATE blood_requests SET units_issued = $2, status = $3, bank_id = $4, updated_at = now(),
              emergency_release = emergency_release OR $5, crossmatch_pending = crossmatch_pending OR $5, emergency_authorised_by = coalesce($6, emergency_authorised_by) WHERE id = $1`,
      [r.id, issued, done ? 'ISSUED' : 'PARTIAL', bank, isEmergency, emergency?.authorisedBy ?? null],
    );
    // Regular transfusion programme: the next visit is planned from today.
    if (done && r.programme_patient_id)
      await db.query(`UPDATE blood_programme_patients SET last_transfusion_at = now(), next_due_at = current_date + interval_days WHERE id = $1`, [r.programme_patient_id]);
    return { r, issued, isEmergency };
  });
  await audit(actorOf(req), result.isEmergency ? 'blood.emergency_release' : 'blood.issued', 'blood_request', result.r.id, { units: unitIds.length, crossmatch, authorisedBy: emergency?.authorisedBy ?? null });
  if (result.isEmergency) await notifyState({ type: 'blood', severity: 'warning', title: `Emergency uncrossmatched release: ${unitIds.length} unit(s) for ${result.r.request_no}`, link: '/staff/blood?tab=requests' });
  await notifyOrgRoles(result.r.hospital_id, ['TRANSPLANT_COORDINATOR', 'ICU_PHYSICIAN', 'TRANSPLANT_SURGEON'], { type: 'blood', title: `Blood issued for ${result.r.patient_ref}: ${unitIds.length} unit(s)`, link: '/staff/blood?tab=requests' });
  res.json({ issued: result.issued });
});

bloodRouter.post('/requests/:id/close', requireAuth, requireStaff, async (req, res) => {
  const { status, notes } = parse(z.object({ status: z.enum(['CANCELLED', 'REJECTED']), notes: z.string().min(3).max(300) }), req.body);
  const r = await db.one<any>('SELECT * FROM blood_requests WHERE id = $1', [req.params.id]);
  if (!r) throw notFound('Request');
  const mineAsHospital = r.hospital_id === req.user!.orgId && hasPerm(req, 'blood.request');
  const mineAsBank = hasPerm(req, 'blood.bank') && (!r.bank_id || r.bank_id === req.user!.orgId);
  if (status === 'CANCELLED' ? !mineAsHospital : !mineAsBank) throw forbidden();
  if (!['PENDING', 'PARTIAL'].includes(r.status)) throw conflict('Request is closed');
  await db.query(`UPDATE blood_requests SET status = $2, notes = $3, updated_at = now() WHERE id = $1`, [r.id, status, notes]);
  await audit(actorOf(req), `blood.request_${status.toLowerCase()}`, 'blood_request', r.id, { notes });
  res.json({ ok: true });
});

// ===================================================================== haemovigilance
bloodRouter.get('/haemovigilance', requireAuth, requireStaff, requirePerm('blood.haemovigilance', 'blood.read'), async (req, res) => {
  res.json(await db.query(`SELECT h.*, o.name AS org_name, u.name AS reported_by_name FROM haemovigilance h JOIN organizations o ON o.id = h.org_id LEFT JOIN users u ON u.id = h.reported_by WHERE $1::boolean OR h.org_id = $2 ORDER BY h.created_at DESC LIMIT 100`, [isStateWide(req), req.user!.orgId]));
});

bloodRouter.post('/haemovigilance', requireAuth, requireStaff, requirePerm('blood.haemovigilance'), async (req, res) => {
  const b = parse(z.object({ kind: z.enum(['DONOR_REACTION', 'TRANSFUSION_REACTION']), unitNo: z.string().max(60).optional(), donationNo: z.string().max(60).optional(), severity: z.enum(['MILD', 'MODERATE', 'SEVERE']), description: z.string().min(10).max(1000) }), req.body);
  const unit = b.unitNo ? await db.one<any>('SELECT id FROM blood_units WHERE unit_no = $1', [b.unitNo]) : null;
  const dn = b.donationNo ? await db.one<any>('SELECT id FROM blood_donations WHERE donation_no = $1', [b.donationNo]) : null;
  if (b.unitNo && !unit) throw notFound('Unit');
  if (b.donationNo && !dn) throw notFound('Donation');
  const h = await db.one<any>(`INSERT INTO haemovigilance(kind, org_id, donation_id, unit_id, severity, description, reported_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [b.kind, req.user!.orgId, dn?.id ?? null, unit?.id ?? null, b.severity, b.description, req.user!.id]);
  await audit(actorOf(req), 'blood.haemovigilance', 'haemovigilance', h.id, { kind: b.kind, severity: b.severity });
  if (b.severity === 'SEVERE') await notifyUsers(await usersWithRoles(null, ['SOTTO_OFFICER']), { type: 'blood', severity: 'critical', title: `Severe ${b.kind === 'DONOR_REACTION' ? 'donor' : 'transfusion'} reaction reported`, link: '/staff/blood?tab=haemovigilance' });
  res.status(201).json(h);
});

/** Background job: mark units past their expiry. */
export async function expireBloodUnits() {
  const rows = await db.query<{ id: string }>(`UPDATE blood_units SET status = 'EXPIRED' WHERE status IN ('AVAILABLE','QUARANTINE','RESERVED') AND expires_at <= now() RETURNING id`);
  return rows.length;
}
