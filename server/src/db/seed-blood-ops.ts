import { db } from './index.js';
import { nextCode } from '../lib/ids.js';
import { SYSTEM_ACTOR } from '../audit/audit.js';
import { makeDin, STORAGE_KINDS, type StorageKind } from '../domain/blood-lab.js';
import { startLookback } from '../blood/service.js';

/**
 * Demo data for blood centre operations: licences and ISBT 128 numbers, laboratory grouping,
 * storage equipment with 24 hours of temperature readings and one excursion awaiting a decision,
 * transfers between centres, a lookback, component QC, bedside transfusion records, a
 * thalassaemia programme, an emergency release awaiting crossmatch and e-RaktKosh sync history.
 */
let s = 77031;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const day = 86400_000;
const iso = (ms: number) => new Date(ms).toISOString();

export async function seedBloodOps(opts: { hospitals: Record<string, string> }) {
  const banks = await db.query<any>(`SELECT o.id, o.short_code, o.district, u.id AS officer FROM organizations o JOIN users u ON u.org_id = o.id AND 'BLOOD_BANK_OFFICER' = ANY(u.roles) WHERE o.type = 'BLOOD_BANK' ORDER BY o.created_at, o.name`);
  const byCode = Object.fromEntries(banks.map((b) => [b.short_code, b]));
  const chennai = byCode.TNSBB;
  const hospChennai = opts.hospitals.chennai;
  const coord = (await db.one<any>(`SELECT id FROM users WHERE email = 'coord.chennai@demo.in'`))?.id ?? null;

  // ------------------------------------------------------------- licences and ISBT facility numbers
  const LIC: Record<string, [string, number]> = { TNSBB: ['T9901', 640], KVBB: ['T9902', 410], MDBB: ['T9903', 230], VLBB: ['T9904', 52] };
  for (const b of banks) {
    const [fin, days] = LIC[b.short_code] ?? ['T9999', 365];
    await db.query(`UPDATE organizations SET isbt_fin = $2, drug_licence_no = $3, drug_licence_valid_until = current_date + $4::int WHERE id = $1`, [b.id, fin, `28C/TN/${b.short_code}/${2019 + (days % 5)}`, days]);
  }

  // ------------------------------------------------------------- eight weeks of realistic issue history at the state centre
  // A city centre issues red cells every day; demand for O-, B- and A- outpaces their collections,
  // which is what the shortage forecast should pick up.
  const RATE: Record<string, number> = { 'O+': 1.6, 'B+': 1.4, 'A+': 1.0, 'AB+': 0.35, 'O-': 0.55, 'B-': 0.35, 'A-': 0.3, 'AB-': 0.1 };
  const pools = new Map<string, string[]>();
  for (const g of Object.keys(RATE)) pools.set(g, (await db.query<any>(`SELECT id FROM blood_donors WHERE blood_group = $1 AND permanent_deferral IS NULL`, [g])).map((r) => r.id));
  const hospList = Object.values(opts.hospitals);
  for (let dAgo = 56; dAgo >= 1; dAgo--) {
    const dayStart = Date.now() - dAgo * day;
    const weekend = [0, 6].includes(new Date(dayStart).getDay());
    for (const [g, rate] of Object.entries(RATE)) {
      const pool = pools.get(g) ?? [];
      if (!pool.length) continue;
      const lam = rate * (weekend ? 0.6 : 1.15);
      let n = 0;
      for (let k = 0, p = Math.exp(-lam), sum = p, u = rnd(); u > sum && k < 8; ) { k++; p *= lam / k; sum += p; n = k; }
      if (!n) continue;
      const issuedAt = dayStart + (8 + Math.floor(rnd() * 12)) * 3600_000;
      const r = await db.one<any>(
        `INSERT INTO blood_requests(request_no, hospital_id, bank_id, patient_ref, patient_blood_group, component, units, units_issued, urgency, indication, status, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,'PRBC',$6,$6,$7,$8,'ISSUED',$9,$9) RETURNING id`,
        [await nextCode('BR'), hospList[Math.floor(rnd() * hospList.length)], chennai.id, `IP-H${String(dAgo).padStart(2, '0')}${g.replace(/[+-]/, '')}${n}`, g, n, rnd() < 0.2 ? 'EMERGENCY' : rnd() < 0.5 ? 'URGENT' : 'ROUTINE', ['Elective surgery', 'Road traffic accident', 'Postpartum haemorrhage', 'Chemotherapy support', 'Dengue with bleeding', 'Gastrointestinal bleed'][Math.floor(rnd() * 6)], iso(issuedAt - 3600_000)],
      );
      for (let k = 0; k < n; k++) {
        const collected = issuedAt - (3 + Math.floor(rnd() * 20)) * day;
        // Rh negative units are often collected elsewhere and transferred in.
        const others = banks.filter((b) => b.id !== chennai.id);
        const from = g.endsWith('-') && rnd() < 0.6 ? others[Math.floor(rnd() * others.length)] : chennai;
        const dn = await db.one<any>(
          `INSERT INTO blood_donations(donation_no, donor_id, bank_id, type, volume_ml, bag_no, pre_screening, screening, status, collected_by, collected_at, donation_mode)
           VALUES ($1,$2,$3,'WHOLE_BLOOD',350,$4,'{}','{"hiv":"NONREACTIVE","hbv":"NONREACTIVE","hcv":"NONREACTIVE","syphilis":"NONREACTIVE","malaria":"NONREACTIVE"}','RELEASED',$5,$6,'VOLUNTARY') RETURNING id, donation_no`,
          [await nextCode('BDN'), pool[Math.floor(rnd() * pool.length)], from.id, `BAG7${dAgo}${k}${g.length}`, from.officer, iso(collected)],
        );
        await db.query(
          `INSERT INTO blood_units(unit_no, donation_id, bank_id, component, blood_group, volume_ml, prepared_at, expires_at, status, request_id, issued_at, crossmatch) VALUES ($1,$2,$3,'PRBC',$4,210,$5,$6,'ISSUED',$7,$8,'COMPATIBLE')`,
          [`${dn.donation_no}-PRBC`, dn.id, chennai.id, g, iso(collected + 4 * 3600_000), iso(collected + 42 * day), r.id, iso(issuedAt)],
        );
      }
    }
  }

  // ------------------------------------------------------------- DINs, donation mode and laboratory grouping
  const dons = await db.query<any>(`SELECT dn.id, dn.collected_at, o.isbt_fin FROM blood_donations dn JOIN organizations o ON o.id = dn.bank_id ORDER BY dn.collected_at`);
  const counters = new Map<string, number>();
  for (const d of dons) {
    const year = new Date(d.collected_at).getFullYear();
    const key = `DIN-${d.isbt_fin}-${year}`;
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    await db.query(`UPDATE blood_donations SET din = $2, donation_mode = $3 WHERE id = $1`, [d.id, makeDin(d.isbt_fin, year, n), rnd() < 0.07 ? 'REPLACEMENT' : 'VOLUNTARY']);
  }
  for (const [k, v] of counters) await db.query(`INSERT INTO counters(name, value) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET value = GREATEST(counters.value, $2)`, [k, v]);
  // Reactions consistent with each donor's group; half of the donations still in quarantine are grouped.
  await db.query(
    `UPDATE blood_donations dn SET grouping = jsonb_build_object(
        'antiA', g.abo IN ('A','AB'), 'antiB', g.abo IN ('B','AB'), 'antiD', g.bg LIKE '%+',
        'aCells', g.abo IN ('B','O','Oh'), 'bCells', g.abo IN ('A','O','Oh'), 'oCells', g.abo = 'Oh', 'antibodyScreen', 'NEGATIVE',
        'group', g.bg, 'forward', CASE WHEN g.abo = 'Oh' THEN 'O' ELSE g.abo END, 'reverse', CASE WHEN g.abo = 'Oh' THEN 'O' ELSE g.abo END, 'discrepancy', NULL,
        'testedAt', to_char(dn.collected_at + interval '16 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
       FROM (SELECT d.id, d.blood_group AS bg, CASE WHEN d.blood_group LIKE 'Oh%' THEN 'Oh' ELSE regexp_replace(d.blood_group, '[+-]', '') END AS abo FROM blood_donors d) g
      WHERE g.id = dn.donor_id AND (dn.status <> 'QUARANTINE' OR right(dn.donation_no, 1)::int % 2 = 0)`,
  );

  // ------------------------------------------------------------- special processing on recent red cells
  await db.query(`UPDATE blood_units SET leukoreduced = true WHERE component IN ('PRBC','PLATELETS','SDP') AND status = 'AVAILABLE' AND (substring(unit_no from '([0-9]{6})-')::int % 3 = 0)`);
  const irr = await db.query<any>(
    `SELECT u.id, dn.collected_at FROM blood_units u JOIN blood_donations dn ON dn.id = u.donation_id WHERE u.bank_id = $1 AND u.component = 'PRBC' AND u.blood_group = 'A+' AND u.status = 'AVAILABLE' AND dn.collected_at > now() - interval '12 days' ORDER BY u.expires_at DESC LIMIT 3`,
    [chennai.id],
  );
  for (const u of irr) {
    const at = new Date(u.collected_at).getTime() + day;
    await db.query(`UPDATE blood_units SET irradiated_at = $2, leukoreduced = true, expires_at = LEAST(expires_at, $3::timestamptz) WHERE id = $1`, [u.id, iso(at), iso(Math.min(at + 14 * day, new Date(u.collected_at).getTime() + 28 * day))]);
  }

  // ------------------------------------------------------------- storage equipment, readings, one excursion
  const EQUIP: [string, StorageKind][] = [['Blood bank refrigerator 1', 'RED_CELL_FRIDGE'], ['Platelet incubator', 'PLATELET_AGITATOR'], ['Deep freezer −40 °C', 'PLASMA_FREEZER']];
  for (const b of banks) {
    for (const [name, kind] of EQUIP) {
      const k = STORAGE_KINDS[kind];
      const st = await db.one<any>(`INSERT INTO blood_storage(bank_id, name, kind, min_c, max_c, device_id, created_at) VALUES ($1,$2,$3,$4,$5,$6, now() - interval '400 days') RETURNING id`, [b.id, name, kind, k.minC, k.maxC, `PROBE-${b.short_code}-${kind.slice(0, 3)}`]);
      const mid = kind === 'PLASMA_FREEZER' ? -40 : (k.minC + k.maxC) / 2;
      const spread = kind === 'PLASMA_FREEZER' ? 3 : (k.maxC - k.minC) * 0.4;
      const excursion = b.short_code === 'TNSBB' && kind === 'PLATELET_AGITATOR';
      let last = mid;
      for (let i = 48; i >= 0; i--) {
        const at = Date.now() - i * 30 * 60_000;
        let t = +(mid + (rnd() - 0.5) * spread).toFixed(1);
        if (excursion && i >= 5 && i <= 6) t = i === 6 ? 25.6 : 26.3; // agitator overheated for about an hour, 3 hours ago
        const alarm = t < k.minC || t > k.maxC;
        await db.query(`INSERT INTO blood_storage_readings(storage_id, temp_c, alarm, recorded_at) VALUES ($1,$2,$3,$4)`, [st.id, t, alarm, iso(at)]);
        last = t;
      }
      await db.query(`UPDATE blood_storage SET last_temp_c = $2, last_reading_at = now(), status = 'NORMAL' WHERE id = $1`, [st.id, last]);
      if (excursion) {
        const held = await db.query(`UPDATE blood_units SET status = 'QUARANTINE', hold_reason = 'Temperature excursion: Platelet incubator' WHERE bank_id = $1 AND status = 'AVAILABLE' AND component IN ('PLATELETS','SDP') RETURNING id`, [b.id]);
        await db.query(`INSERT INTO blood_storage_excursions(storage_id, bank_id, started_at, ended_at, worst_temp_c, units_held) VALUES ($1,$2, now() - interval '3 hours', now() - interval '2 hours', 26.3, $3)`, [st.id, b.id, held.length]);
      }
      if (b.short_code === 'MDBB' && kind === 'RED_CELL_FRIDGE')
        await db.query(
          `INSERT INTO blood_storage_excursions(storage_id, bank_id, started_at, ended_at, worst_temp_c, units_held, status, decision, resolution, resolved_by, resolved_at)
           VALUES ($1,$2, now() - interval '19 days', now() - interval '19 days' + interval '25 minutes', 7.2, 31, 'RESOLVED', 'RELEASE', 'Door left ajar during stock count for 25 minutes; core temperature of test bag stayed below 6 °C. Units released.', $3, now() - interval '19 days' + interval '2 hours')`,
          [st.id, b.id, b.officer],
        );
    }
  }

  // ------------------------------------------------------------- transfers
  const kovai = byCode.KVBB;
  const madurai = byCode.MDBB;
  await db.query(
    `INSERT INTO blood_transfers(transfer_no, from_bank, to_bank, blood_group, component, units, reason, status, requested_by, created_at) VALUES ($1,$2,$3,'O-','PRBC',2,'O negative stock exhausted after a road traffic accident; two theatres waiting.','REQUESTED',$4, now() - interval '50 minutes')`,
    [await nextCode('BT'), chennai.id, kovai.id, kovai.officer],
  );
  const inbound = await db.query<any>(`SELECT id FROM blood_units WHERE bank_id = $1 AND status = 'AVAILABLE' AND component = 'PRBC' AND blood_group = 'B-' ORDER BY expires_at DESC LIMIT 2`, [madurai.id]);
  if (inbound.length) {
    const t = await db.one<any>(
      `INSERT INTO blood_transfers(transfer_no, from_bank, to_bank, blood_group, component, units, unit_ids, reason, status, requested_by, dispatched_by, created_at, dispatched_at)
       VALUES ($1,$2,$3,'B-','PRBC',$4,$5,'Low B negative stock before scheduled cardiac surgery.','DISPATCHED',$6,$7, now() - interval '5 hours', now() - interval '2 hours') RETURNING id`,
      [await nextCode('BT'), madurai.id, chennai.id, inbound.length, inbound.map((u) => u.id), chennai.officer, madurai.officer],
    );
    await db.query(`UPDATE blood_units SET status = 'IN_TRANSIT', transfer_id = $2 WHERE id = ANY($1)`, [inbound.map((u) => u.id), t.id]);
  }
  await db.query(
    `INSERT INTO blood_transfers(transfer_no, from_bank, to_bank, blood_group, component, units, reason, status, requested_by, dispatched_by, received_by, notes, created_at, dispatched_at, received_at)
     VALUES ($1,$2,$3,'AB-','FFP',3,'AB plasma for massive transfusion protocol.','RECEIVED',$4,$5,$4,'Cold chain intact. −34 °C on arrival.', now() - interval '26 days', now() - interval '26 days' + interval '1 hour', now() - interval '26 days' + interval '5 hours')`,
    [await nextCode('BT'), chennai.id, byCode.VLBB.id, byCode.VLBB.officer, chennai.officer],
  );

  // ------------------------------------------------------------- lookback (a regular donor now reactive for HBV)
  const prior = await db.one<any>(
    `SELECT u.id, dn.donor_id FROM blood_units u JOIN blood_donations dn ON dn.id = u.donation_id JOIN blood_requests r ON r.id = u.request_id JOIN blood_donors d ON d.id = dn.donor_id
      WHERE u.status = 'ISSUED' AND r.hospital_id = $1 AND dn.bank_id = $2 AND dn.collected_at > now() - interval '200 days' AND dn.collected_at < now() - interval '100 days' AND d.permanent_deferral IS NULL
      ORDER BY dn.collected_at DESC LIMIT 1`,
    [hospChennai, chennai.id],
  );
  if (prior) {
    const dn = await db.one<any>(
      `INSERT INTO blood_donations(donation_no, donor_id, bank_id, type, volume_ml, bag_no, pre_screening, screening, status, collected_by, collected_at, din, grouping)
       VALUES ($1,$2,$3,'WHOLE_BLOOD',350,'BAG999001',$4,$5,'DISCARDED',$6, now() - interval '6 days', $7, NULL) RETURNING *`,
      [
        await nextCode('BDN'), prior.donor_id, chennai.id, JSON.stringify({ hb: 13.6, weightKg: 66, systolic: 122, diastolic: 80, pulse: 74, tempC: 36.8 }),
        JSON.stringify({ hiv: 'NONREACTIVE', hbv: 'REACTIVE', hcv: 'NONREACTIVE', syphilis: 'NONREACTIVE', malaria: 'NONREACTIVE', testedAt: iso(Date.now() - 5 * day) }),
        chennai.officer, makeDin('T9901', new Date().getFullYear(), 900001),
      ],
    );
    await db.query(`INSERT INTO blood_units(unit_no, donation_id, bank_id, component, blood_group, volume_ml, expires_at, status, discard_reason) SELECT $1, $2, $3, 'PRBC', blood_group, 210, now() + interval '36 days', 'DISCARDED', 'Reactive TTI screening' FROM blood_donors WHERE id = $4`, [`${dn.donation_no}-PRBC`, dn.id, chennai.id, prior.donor_id]);
    await db.query(`UPDATE blood_donors SET permanent_deferral = 'Reactive hbv', available_for_emergency = false WHERE id = $1`, [prior.donor_id]);
    await startLookback(SYSTEM_ACTOR, dn, ['hbv']);
    await db.query(`UPDATE blood_lookbacks SET created_at = now() - interval '5 days'`);
  }

  // ------------------------------------------------------------- component quality control
  for (const b of banks) {
    for (let m = 0; m < 4; m++) {
      for (const [comp, gen] of [
        ['PRBC', () => ({ haematocrit: +(55 + rnd() * 12).toFixed(1), hbPerUnit: +(42 + rnd() * 14).toFixed(1) })],
        ['PLATELETS', () => ({ plateletCount: +(4.6 + rnd() * 3).toFixed(2), pH: +(6.5 + rnd() * 0.8).toFixed(2) })],
        ['FFP', () => ({ factorVIII: +(0.72 + rnd() * 0.5).toFixed(2) })],
        ['CRYO', () => ({ factorVIII: Math.round(85 + rnd() * 50), fibrinogen: Math.round(160 + rnd() * 120) })],
      ] as [string, () => Record<string, number>][]) {
        const n = comp === 'CRYO' ? 1 : 4;
        for (let k = 0; k < n; k++) {
          const at = Date.now() - (m * 30 + 2 + Math.floor(rnd() * 25)) * day;
          if (m === 0 && at < new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime()) continue;
          const vals = gen();
          if (b.short_code === 'KVBB' && comp === 'PLATELETS' && m === 1 && k === 0) vals.plateletCount = 3.9; // one failure to show the alert
          const fails = Object.entries(vals).filter(([key, v]) => (key === 'plateletCount' && v < 4.5) || (key === 'pH' && v < 6.4)).map(([key, v]) => `${key} ${v} below specification`);
          await db.query(`INSERT INTO blood_qc(bank_id, component, results, pass, failures, tested_by, tested_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [b.id, comp, JSON.stringify(vals), fails.length === 0, fails, b.officer, iso(at)]);
        }
      }
    }
  }

  // ------------------------------------------------------------- bedside transfusion records (most issued units at the Chennai hospital)
  const given = await db.query<any>(
    `SELECT u.id, u.request_id, u.issued_at, u.component, r.patient_ref, r.urgency FROM blood_units u JOIN blood_requests r ON r.id = u.request_id
      WHERE u.status = 'ISSUED' AND r.hospital_id = $1 AND u.issued_at > now() - interval '120 days' AND NOT EXISTS (SELECT 1 FROM blood_transfusions t WHERE t.unit_id = u.id) ORDER BY u.issued_at`,
    [hospChennai],
  );
  for (const [i, u] of given.entries()) {
    if (i % 6 === 5) continue; // a few without a record yet
    const start = new Date(u.issued_at).getTime() + (20 + Math.floor(rnd() * 60)) * 60_000;
    const mins = u.component === 'PRBC' ? 150 + Math.floor(rnd() * 60) : 30 + Math.floor(rnd() * 30);
    const v = () => ({ temp: +(36.6 + rnd() * 0.6).toFixed(1), pulse: 72 + Math.floor(rnd() * 20), systolic: 108 + Math.floor(rnd() * 25), diastolic: 68 + Math.floor(rnd() * 14), resp: 14 + Math.floor(rnd() * 5) });
    await db.query(
      `INSERT INTO blood_transfusions(unit_id, request_id, hospital_id, patient_ref, pre_hb, pre_vitals, post_vitals, started_at, ended_at, volume_ml, outcome, checked_by, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'COMPLETED',$11,$12)`,
      [u.id, u.request_id, hospChennai, u.patient_ref, u.component === 'PRBC' ? +(6.4 + rnd() * 1.8).toFixed(1) : null, JSON.stringify(v()), JSON.stringify(v()), iso(start), iso(start + mins * 60_000), u.component === 'PRBC' ? 210 + Math.floor(rnd() * 40) : 50 + Math.floor(rnd() * 200), 'Staff Nurse R. Devi and Dr. K. Prasad', coord],
    );
  }

  // ------------------------------------------------------------- regular transfusion programme (thalassaemia day care)
  const PROG: [string, string, string, number, number, number][] = [
    ['THAL-0112', 'THALASSAEMIA', 'B+', 21, 2, -1],
    ['THAL-0118', 'THALASSAEMIA', 'O+', 21, 2, 2],
    ['THAL-0131', 'THALASSAEMIA', 'A+', 28, 1, 5],
    ['THAL-0147', 'THALASSAEMIA', 'B+', 21, 2, 11],
    ['SCD-0021', 'SICKLE_CELL', 'O+', 42, 1, 16],
    ['AA-0007', 'APLASTIC_ANAEMIA', 'AB+', 14, 1, 3],
  ];
  for (const [ref, cond, g, every, units, dueIn] of PROG) {
    await db.query(
      `INSERT INTO blood_programme_patients(hospital_id, bank_id, patient_ref, condition, blood_group, phenotype, interval_days, units_per_visit, requirements, target_pre_hb, last_transfusion_at, next_due_at, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,9.5, now() - ($10 || ' days')::interval, current_date + $11::int, $12, now() - interval '600 days')`,
      [hospChennai, chennai.id, ref, cond, g, JSON.stringify(cond === 'THALASSAEMIA' ? { C: true, c: true, E: false, e: true, K: false } : {}), every, units, cond === 'APLASTIC_ANAEMIA' ? ['LEUKOREDUCED', 'IRRADIATED'] : ['LEUKOREDUCED'], String(every - dueIn), dueIn, coord],
    );
  }

  // ------------------------------------------------------------- emergency release waiting for its crossmatch, and a request needing irradiated blood
  const oneg = await db.one<any>(`SELECT id FROM blood_units WHERE bank_id = $1 AND status = 'AVAILABLE' AND component = 'PRBC' AND blood_group = 'O-' ORDER BY expires_at LIMIT 1`, [chennai.id]);
  if (oneg) {
    const r = await db.one<any>(
      `INSERT INTO blood_requests(request_no, hospital_id, bank_id, patient_ref, patient_blood_group, component, units, units_issued, urgency, indication, status, emergency_release, emergency_authorised_by, crossmatch_pending, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,'IP-ER-5531','A+','PRBC',1,1,'EMERGENCY','Postpartum haemorrhage, uncrossmatched O negative released','ISSUED',true,'Dr. Fathima Basha (ICU)',true,$4, now() - interval '25 minutes', now() - interval '20 minutes') RETURNING id`,
      [await nextCode('BR'), hospChennai, chennai.id, coord],
    );
    await db.query(`UPDATE blood_units SET status = 'ISSUED', issued_at = now() - interval '20 minutes', request_id = $2, crossmatch = 'PENDING_AFTER_EMERGENCY_RELEASE' WHERE id = $1`, [oneg.id, r.id]);
  }
  await db.query(
    `INSERT INTO blood_requests(request_no, hospital_id, bank_id, patient_ref, patient_blood_group, component, units, urgency, indication, status, special_requirements, created_by, created_at)
     VALUES ($1,$2,$3,'IP-BMT-2207','A+','PRBC',2,'URGENT','Allogeneic stem cell transplant recipient, Hb 6.9','PENDING','{IRRADIATED,LEUKOREDUCED}',$4, now() - interval '70 minutes')`,
    [await nextCode('BR'), hospChennai, chennai.id, coord],
  );

  // ------------------------------------------------------------- e-RaktKosh sync history; avoid a burst of reminders on first start
  for (const b of banks)
    for (let h = 6; h >= 1; h--)
      await db.query(`INSERT INTO blood_sync_log(bank_id, system, ok, reference, summary, created_at) VALUES ($1,'E_RAKTKOSH',true,$2,$3, now() - ($4 || ' hours')::interval)`, [b.id, `ERK-${b.short_code}-${Date.now() - h * 3600_000}`, JSON.stringify({ units: 0, lines: 0 }), String(h)]);
  await db.query(`UPDATE blood_donors SET last_reminder_at = now()`);
}
