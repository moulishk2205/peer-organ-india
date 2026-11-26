import { db } from '../db/index.js';
import { config } from '../config.js';
import { forbidden } from '../lib/errors.js';
import { nextCode } from '../lib/ids.js';
import { audit, SYSTEM_ACTOR, type Actor } from '../audit/audit.js';
import { notifyOrgRoles, notifyState, notifyUsers } from '../notify/notify.js';
import { eraktkosh, sms } from '../integrations/index.js';
import { ageYears } from '../domain/medical.js';
import { TTI_TESTS, checkEligibility } from '../domain/blood.js';
import { LOOKBACK_DAYS, STORAGE_KINDS, makeDin, outOfRange, type StorageKind } from '../domain/blood-lab.js';

const day = 86400_000;

// ===================================================================== licence
export async function licenceOf(bankId: string) {
  const o = await db.one<any>(`SELECT drug_licence_no, drug_licence_valid_until FROM organizations WHERE id = $1`, [bankId]);
  if (!o?.drug_licence_valid_until) return { number: o?.drug_licence_no ?? null, validUntil: null, daysLeft: null, expired: false };
  const daysLeft = Math.floor((new Date(o.drug_licence_valid_until).getTime() - Date.now()) / day) + 1;
  return { number: o.drug_licence_no, validUntil: o.drug_licence_valid_until, daysLeft, expired: daysLeft <= 0 };
}

/** A blood centre may not collect or issue blood once its licence has lapsed. */
export async function assertLicensed(bankId: string) {
  const l = await licenceOf(bankId);
  if (l.expired) throw forbidden(`The blood centre licence ${l.number ?? ''} expired on ${String(l.validUntil).slice(0, 10)}. Collection and issue are blocked until it is renewed.`);
}

// ===================================================================== ISBT 128 donation number
export async function assignDin(bankId: string): Promise<string> {
  const o = await db.one<{ isbt_fin: string | null; short_code: string | null }>(`SELECT isbt_fin, short_code FROM organizations WHERE id = $1`, [bankId]);
  const fin = o?.isbt_fin ?? 'X0000';
  const year = new Date().getFullYear();
  const row = await db.one<{ value: number }>(
    `INSERT INTO counters(name, value) VALUES ($1, 1) ON CONFLICT (name) DO UPDATE SET value = counters.value + 1 RETURNING value`,
    [`DIN-${fin}-${year}`],
  );
  return makeDin(fin, year, row!.value);
}

// ===================================================================== release
export type ReleaseState = 'RELEASED' | 'DISCARDED' | 'AWAITING_SCREENING' | 'AWAITING_GROUPING' | 'ON_HOLD';

/** Units leave quarantine only when every infection test is non-reactive and the blood group is confirmed. */
export async function releaseIfReady(donationId: string): Promise<ReleaseState> {
  const dn = await db.one<any>(`SELECT * FROM blood_donations WHERE id = $1`, [donationId]);
  if (!dn) return 'ON_HOLD';
  if (dn.status === 'RELEASED' || dn.status === 'DISCARDED') return dn.status;
  const screened = TTI_TESTS.every((t) => dn.screening?.[t]);
  if (!screened) return 'AWAITING_SCREENING';
  if (!dn.grouping?.group) return dn.grouping?.discrepancy ? 'ON_HOLD' : 'AWAITING_GROUPING';
  if (dn.hold_reason) return 'ON_HOLD';
  await db.query(`UPDATE blood_donations SET status = 'RELEASED' WHERE id = $1`, [dn.id]);
  await db.query(`UPDATE blood_units SET status = 'AVAILABLE' WHERE donation_id = $1 AND status = 'QUARANTINE' AND hold_reason IS NULL`, [dn.id]);
  return 'RELEASED';
}

// ===================================================================== lookback
/**
 * A donor has just tested reactive. Trace every unit from their donations in the previous year:
 * units still in any stock are recalled; transfused units trigger recipient follow up by the
 * hospital that received them.
 */
export async function startLookback(actor: Actor, donation: { id: string; donor_id: string; bank_id: string; collected_at: string }, markers: string[]) {
  const units = await db.query<any>(
    `SELECT u.id, u.unit_no, u.status, u.bank_id, r.hospital_id
       FROM blood_units u JOIN blood_donations d ON d.id = u.donation_id LEFT JOIN blood_requests r ON r.id = u.request_id
      WHERE d.donor_id = $1 AND d.id <> $2 AND d.collected_at >= $3::timestamptz - ($4 || ' days')::interval`,
    [donation.donor_id, donation.id, donation.collected_at, String(LOOKBACK_DAYS)],
  );
  if (!units.length) return null;
  const lb = await db.one<any>(
    `INSERT INTO blood_lookbacks(lookback_no, bank_id, donor_id, trigger_donation_id, markers) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [await nextCode('LB'), donation.bank_id, donation.donor_id, donation.id, markers],
  );
  const hospitals = new Set<string>();
  const banks = new Set<string>();
  for (const u of units) {
    let action = 'NO_ACTION';
    if (['AVAILABLE', 'QUARANTINE', 'RESERVED', 'IN_TRANSIT'].includes(u.status)) {
      action = 'RECALLED';
      banks.add(u.bank_id);
      await db.query(`UPDATE blood_units SET status = 'RECALLED', discard_reason = $2 WHERE id = $1`, [u.id, `Lookback ${lb.lookback_no}`]);
    } else if (u.status === 'ISSUED' && u.hospital_id) {
      action = 'RECIPIENT_FOLLOW_UP';
      hospitals.add(u.hospital_id);
    }
    await db.query(`INSERT INTO blood_lookback_items(lookback_id, unit_id, prior_status, action, hospital_id) VALUES ($1,$2,$3,$4,$5)`, [lb.id, u.id, u.status, action, action === 'RECIPIENT_FOLLOW_UP' ? u.hospital_id : null]);
  }
  for (const b of banks) await notifyOrgRoles(b, ['BLOOD_BANK_OFFICER'], { type: 'blood', severity: 'critical', title: `Lookback ${lb.lookback_no}: units recalled from your stock`, link: '/staff/blood?tab=lookback' });
  // Hospitals learn which unit and patient need follow up, never the donor's identity or result.
  for (const h of hospitals) await notifyOrgRoles(h, ['TRANSPLANT_COORDINATOR', 'HOSPITAL_ADMIN'], { type: 'blood', severity: 'critical', title: `Blood lookback ${lb.lookback_no}: a patient who received blood needs follow up`, link: '/staff/blood?tab=lookback' }, { sms: true });
  await notifyState({ type: 'blood', severity: 'warning', title: `Blood lookback ${lb.lookback_no} opened (${units.length} earlier units traced)`, link: '/staff/blood?tab=lookback' });
  await audit(actor, 'blood.lookback_opened', 'blood_lookback', lb.id, { units: units.length, recalled: [...banks].length, hospitals: hospitals.size });
  return lb;
}

// ===================================================================== storage temperature
/** Records a reading; an out of range reading opens an excursion and holds the units that equipment stores. */
export async function recordStorageReading(actor: Actor, storageId: string, tempC: number, source: 'DEVICE' | 'MANUAL', userId: string | null = null) {
  const s = await db.one<any>(`SELECT * FROM blood_storage WHERE id = $1`, [storageId]);
  if (!s) return null;
  const kind = s.kind as StorageKind;
  const alarm = tempC < s.min_c || tempC > s.max_c;
  await db.query(`INSERT INTO blood_storage_readings(storage_id, temp_c, alarm, source, recorded_by) VALUES ($1,$2,$3,$4,$5)`, [s.id, tempC, alarm, source, userId]);
  await db.query(`UPDATE blood_storage SET last_temp_c = $2, last_reading_at = now(), status = $3 WHERE id = $1`, [s.id, tempC, alarm ? 'ALARM' : 'NORMAL']);
  const open = await db.one<any>(`SELECT * FROM blood_storage_excursions WHERE storage_id = $1 AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1`, [s.id]);
  if (alarm && !open) {
    const reason = `Temperature excursion: ${s.name}`;
    const held = await db.query(
      `UPDATE blood_units SET status = 'QUARANTINE', hold_reason = $3 WHERE bank_id = $1 AND status = 'AVAILABLE' AND component = ANY($2) RETURNING id`,
      [s.bank_id, STORAGE_KINDS[kind].components, reason],
    );
    const ex = await db.one<any>(`INSERT INTO blood_storage_excursions(storage_id, bank_id, worst_temp_c, units_held) VALUES ($1,$2,$3,$4) RETURNING id`, [s.id, s.bank_id, tempC, held.length]);
    await notifyOrgRoles(s.bank_id, ['BLOOD_BANK_OFFICER'], { type: 'blood', severity: 'critical', title: `${s.name} is at ${tempC} °C (allowed ${s.min_c} to ${s.max_c} °C). ${held.length} units held.`, link: '/staff/blood?tab=storage' }, { sms: true });
    await audit(actor, 'blood.storage_excursion', 'blood_storage', s.id, { tempC, held: held.length, excursion: ex!.id });
  } else if (alarm && open) {
    const worse = Math.abs(tempC - (tempC > s.max_c ? s.max_c : s.min_c)) > Math.abs(open.worst_temp_c - (open.worst_temp_c > s.max_c ? s.max_c : s.min_c));
    if (worse) await db.query(`UPDATE blood_storage_excursions SET worst_temp_c = $2 WHERE id = $1`, [open.id, tempC]);
  } else if (!alarm && open) {
    await db.query(`UPDATE blood_storage_excursions SET ended_at = now() WHERE id = $1`, [open.id]);
  }
  return { alarm };
}

/** Background: equipment whose monitor has stopped reporting is flagged. */
export async function storageWatch() {
  const stale = await db.query<any>(
    `UPDATE blood_storage SET status = 'OFFLINE' WHERE device_id IS NOT NULL AND status <> 'OFFLINE' AND last_reading_at < now() - interval '30 minutes' RETURNING id, bank_id, name`,
  );
  for (const s of stale) await notifyOrgRoles(s.bank_id, ['BLOOD_BANK_OFFICER'], { type: 'blood', severity: 'warning', title: `${s.name}: no temperature reading for 30 minutes. Check the monitor and record a manual reading.`, link: '/staff/blood?tab=storage' });
}

/** Development only: stands in for the IoT temperature probes so the demo shows live readings. */
export async function simulateStorageProbes() {
  if (config.isProd) return;
  const rows = await db.query<any>(`SELECT id, kind, min_c, max_c FROM blood_storage WHERE device_id IS NOT NULL AND (last_reading_at IS NULL OR last_reading_at < now() - interval '5 minutes')`);
  for (const s of rows) {
    const mid = (s.min_c + s.max_c) / 2;
    const t = +(mid + (Math.random() - 0.5) * (s.max_c - s.min_c) * 0.5).toFixed(1);
    if (!outOfRange(s.kind, t)) await recordStorageReading(SYSTEM_ACTOR, s.id, t, 'DEVICE');
  }
}

// ===================================================================== donor reminders
/** Tells donors once when they become eligible to give whole blood again. */
export async function donorReminders() {
  const rows = await db.query<any>(
    `SELECT d.*, u.id AS uid, u.phone, u.dob, u.sex FROM blood_donors d JOIN users u ON u.id = d.user_id
      WHERE d.permanent_deferral IS NULL AND d.last_whole_blood_at IS NOT NULL AND (d.last_reminder_at IS NULL OR d.last_reminder_at < d.last_whole_blood_at)
        AND d.last_whole_blood_at < now() - interval '89 days'`,
  );
  let sent = 0;
  for (const d of rows) {
    const e = checkEligibility({ age: d.dob ? ageYears(d.dob) : 30, sex: d.sex ?? 'M', weightKg: d.weight_kg, lastWholeBloodAt: d.last_whole_blood_at, lastApheresisAt: d.last_apheresis_at, temporaryDeferralUntil: d.temporary_deferral_until });
    if (!e.eligible) continue;
    await notifyUsers([d.uid], { type: 'blood', title: 'You can donate blood again', body: 'Thank you for donating before. Book a slot at a camp or blood centre near you.', link: '/me?tab=blood' });
    if (d.phone) await sms.send(d.phone, 'Peer Organ India: you are eligible to donate blood again. Book a slot in the app.').catch(() => {});
    await db.query(`UPDATE blood_donors SET last_reminder_at = now() WHERE id = $1`, [d.id]);
    sent++;
  }
  return sent;
}

// ===================================================================== e-RaktKosh
export async function syncERaktKosh(bankId?: string) {
  const banks = await db.query<any>(`SELECT id, short_code, drug_licence_no FROM organizations WHERE type = 'BLOOD_BANK' AND status = 'ACTIVE' AND ($1::uuid IS NULL OR id = $1)`, [bankId ?? null]);
  const out = [];
  for (const b of banks) {
    const stock = await db.query<any>(`SELECT blood_group AS group, component, count(*)::int AS units FROM blood_units WHERE bank_id = $1 AND status = 'AVAILABLE' AND expires_at > now() GROUP BY 1, 2`, [b.id]);
    try {
      const r = await eraktkosh.pushStock({ centreCode: b.short_code ?? b.id.slice(0, 8), licenceNo: b.drug_licence_no, stock, at: new Date().toISOString() });
      await db.query(`INSERT INTO blood_sync_log(bank_id, system, ok, reference, summary) VALUES ($1,'E_RAKTKOSH',true,$2,$3)`, [b.id, r.reference, JSON.stringify({ units: r.units, lines: stock.length })]);
      out.push({ bankId: b.id, ok: true, reference: r.reference });
    } catch (e) {
      await db.query(`INSERT INTO blood_sync_log(bank_id, system, ok, error) VALUES ($1,'E_RAKTKOSH',false,$2)`, [b.id, (e as Error).message]);
      out.push({ bankId: b.id, ok: false, error: (e as Error).message });
    }
  }
  return out;
}
