import { db } from './index.js';
import { config } from '../config.js';
import { nextCode } from '../lib/ids.js';
import { COMPONENTS, type Component } from '../domain/blood.js';

/**
 * Blood donation demo data: four blood centres, ~170 donors, a year of collections with
 * component separation, screening, issue and expiry, camps, appointments, hospital requests,
 * an open rare-group appeal and haemovigilance reports. Deterministic and fictional.
 */
let s = 50411;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const day = 86400_000;
const iso = (ms: number) => new Date(ms).toISOString();
// Indian ABO/Rh distribution (approx.)
const GROUPS = ['B+', 'B+', 'B+', 'B+', 'O+', 'O+', 'O+', 'O+', 'A+', 'A+', 'A+', 'AB+', 'O-', 'B-', 'A-', 'AB-'];

export async function seedBlood(opts: { pw: string; hospitals: Record<string, string> }) {
  const BANKS = [
    { code: 'TNSBB', name: 'State Blood Transfusion Centre, Chennai (Demo)', district: 'Chennai', lat: 13.0732, lng: 80.2609, officer: 'bank.chennai@demo.in', officerName: 'Dr. Sumathi Rajendran' },
    { code: 'KVBB', name: 'Kovai Regional Blood Centre (Demo)', district: 'Coimbatore', lat: 11.0045, lng: 76.9616, officer: 'bank.kovai@demo.in', officerName: 'Dr. Ashok Velu' },
    { code: 'MDBB', name: 'Madurai Government Blood Centre (Demo)', district: 'Madurai', lat: 9.9312, lng: 78.1219, officer: 'bank.madurai@demo.in', officerName: 'Dr. Grace Ismail' },
    { code: 'VLBB', name: 'Vellore Fort Blood Centre (Demo)', district: 'Vellore', lat: 12.9249, lng: 79.1353, officer: 'bank.vellore@demo.in', officerName: 'Dr. Murali Chandran' },
  ];
  const banks: { id: string; district: string; officer: string; lat: number; lng: number }[] = [];
  let hpr = 500;
  for (const b of BANKS) {
    const o = await db.one<any>(
      `INSERT INTO organizations(type, name, short_code, hfr_id, district, city, state, lat, lng, address, phone, capabilities, status, approved_at)
       VALUES ('BLOOD_BANK',$1,$2,$3,$4,$4,$5,$6,$7,$8,$9,'{"blood_centre":true,"component_separation":true,"apheresis":true}','ACTIVE', now() - interval '400 days') RETURNING id`,
      [b.name, b.code, `IN33109${String(900 + banks.length).padStart(5, '0')}`, b.district, config.stateName, b.lat, b.lng, `${b.district}, ${config.stateName}`, `044-2${String(5300000 + banks.length * 1317)}`],
    );
    const u = await db.one<any>(
      `INSERT INTO users(org_id, kind, name, email, phone, password_hash, roles, designation, hpr_id, hpr_verified) VALUES ($1,'STAFF',$2,$3,$4,$5,'{BLOOD_BANK_OFFICER}','Medical Officer, Blood Centre',$6,true) RETURNING id`,
      [o.id, b.officerName, b.officer, `92000${String(hpr).padStart(5, '0')}`, opts.pw, `71-1000-2000-${4000 + hpr++}`],
    );
    banks.push({ id: o.id, district: b.district, officer: u.id, lat: b.lat, lng: b.lng });
  }

  // ---------------------------------------------------------------- donors
  const citizens = await db.query<any>(`SELECT id, phone, sex, district, dob FROM users WHERE kind = 'CITIZEN' AND dob IS NOT NULL ORDER BY created_at LIMIT 170`);
  const donors: { id: string; group: string; sex: string; district: string; uid: string }[] = [];
  const priya = await db.one<any>(`SELECT id FROM users WHERE phone = '9876543210'`);
  const rare = await db.one<any>(
    `INSERT INTO users(kind, name, phone, roles, identity_verified_at, dob, sex, district) VALUES ('CITIZEN','Rajendran Palani','9876500004','{CITIZEN}', now(), '1985-02-11','M','Chennai') RETURNING id`,
  );
  const add = async (uid: string, group: string, sex: string, district: string, extra: Partial<{ stem: boolean; verified: boolean }> = {}) => {
    const d = await db.one<any>(
      `INSERT INTO blood_donors(user_id, donor_no, blood_group, group_verified, weight_kg, district, available_for_emergency, stem_cell_registry, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() - interval '420 days') RETURNING id`,
      [uid, await nextCode('BD'), group, extra.verified ?? true, sex === 'F' ? 50 + Math.round(rnd() * 20) : 58 + Math.round(rnd() * 25), district, rnd() < 0.8, extra.stem ?? rnd() < 0.18],
    );
    donors.push({ id: d.id, group, sex, district, uid });
    return d.id as string;
  };
  if (priya) await add(priya.id, 'B+', 'F', 'Chennai', { stem: true });
  await add(rare.id, 'Oh+', 'M', 'Chennai', { stem: true });
  for (const c of citizens) {
    if (c.id === priya?.id) continue;
    const district = banks.some((b) => b.district === c.district) ? c.district : pick(banks).district;
    await add(c.id, pick(GROUPS), c.sex ?? 'M', district);
  }

  // ---------------------------------------------------------------- camps
  const campIds: { id: string; bank: string; at: number }[] = [];
  const VENUES = ['Anna University campus', 'IT park community hall', 'Government Arts College', 'Railway station concourse', 'District collectorate', 'Textile mill workers union hall', 'Temple wedding hall', 'Medical college auditorium'];
  for (let i = 0; i < 14; i++) {
    const b = banks[i % banks.length];
    // Midnight India time (UTC+5:30) of the camp day, so camps run 09:00 to 16:00 local time.
    const IST = 5.5 * 3600_000;
    const at = Math.floor((Date.now() + (i < 10 ? -(20 + i * 30) : 3 + (i - 10) * 6) * day + IST) / day) * day - IST;
    const c = await db.one<any>(
      `INSERT INTO blood_camps(bank_id, title, organiser, venue, district, starts_at, ends_at, capacity, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [b.id, `${pick(['Voluntary', 'Mega', 'World Blood Donor Day', 'Youth', 'Corporate'])} blood donation camp`, pick(['NSS unit', 'Rotary Club', 'Youth Red Cross', 'IT employees association', 'Lions Club']), pick(VENUES), b.district, iso(at + 9 * 3600_000), iso(at + 16 * 3600_000), 80 + Math.floor(rnd() * 120), at < Date.now() ? 'COMPLETED' : 'SCHEDULED'],
    );
    campIds.push({ id: c.id, bank: b.id, at });
  }

  // ---------------------------------------------------------------- donations, components, screening
  const lastWB = new Map<string, number>();
  let donationsMade = 0;
  for (let k = 0; k < 1100; k++) {
    const d = pick(donors);
    if (d.group.startsWith('Oh') && rnd() < 0.9) continue;
    const bank = banks.find((b) => b.district === d.district) ?? pick(banks);
    const apheresis = rnd() < 0.08;
    let at = Date.now() - Math.floor(rnd() < 0.45 ? rnd() * 40 : rnd() * 360) * day - Math.floor(rnd() * 8) * 3600_000;
    const gap = (d.sex === 'F' ? 120 : 90) * day;
    const prev = lastWB.get(d.id);
    if (!apheresis && prev && Math.abs(prev - at) < gap) continue;
    if (!apheresis) lastWB.set(d.id, Math.max(prev ?? 0, at));
    if (at > Date.now() - 2 * 3600_000) at = Date.now() - 3 * 3600_000;
    const reactive = rnd() < 0.012;
    const quarantine = at > Date.now() - 1.5 * day && !reactive;
    const camp = campIds.find((c) => c.bank === bank.id && Math.abs(c.at - at) < 2 * day);
    const type = apheresis ? 'PLATELET_APHERESIS' : 'WHOLE_BLOOD';
    const vol = apheresis ? 250 : rnd() < 0.7 ? 350 : 450;
    const screening = quarantine ? {} : { hiv: 'NONREACTIVE', hbv: reactive ? 'REACTIVE' : 'NONREACTIVE', hcv: 'NONREACTIVE', syphilis: 'NONREACTIVE', malaria: 'NONREACTIVE', testedAt: iso(at + 20 * 3600_000) };
    const dn = await db.one<any>(
      `INSERT INTO blood_donations(donation_no, donor_id, bank_id, camp_id, type, volume_ml, bag_no, pre_screening, screening, status, collected_by, collected_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, donation_no`,
      [await nextCode('BDN'), d.id, bank.id, camp?.id ?? null, type, vol, `BAG${100000 + k}`, JSON.stringify({ hb: +(12.6 + rnd() * 3).toFixed(1), weightKg: 60, systolic: 110 + Math.floor(rnd() * 30), diastolic: 70 + Math.floor(rnd() * 15), pulse: 68 + Math.floor(rnd() * 20), tempC: 36.6 }), JSON.stringify(screening), reactive ? 'DISCARDED' : quarantine ? 'QUARANTINE' : 'RELEASED', bank.officer, iso(at)],
    );
    donationsMade++;
    if (reactive) await db.query(`UPDATE blood_donors SET permanent_deferral = 'Reactive HBV on screening', available_for_emergency = false WHERE id = $1`, [d.id]);
    await db.query(
      `UPDATE blood_donors SET total_donations = total_donations + 1, last_whole_blood_at = CASE WHEN $2 THEN GREATEST(coalesce(last_whole_blood_at, $3::timestamptz), $3::timestamptz) ELSE last_whole_blood_at END,
              last_apheresis_at = CASE WHEN $2 THEN last_apheresis_at ELSE GREATEST(coalesce(last_apheresis_at, $3::timestamptz), $3::timestamptz) END WHERE id = $1`,
      [d.id, !apheresis, iso(at)],
    );
    const comps: Component[] = apheresis ? ['SDP'] : rnd() < 0.85 ? (rnd() < 0.5 ? ['PRBC', 'FFP', 'PLATELETS'] : ['PRBC', 'FFP']) : ['WHOLE_BLOOD'];
    if (!apheresis && rnd() < 0.08) comps.push('CRYO');
    const vols: Record<string, number> = { WHOLE_BLOOD: vol, PRBC: Math.round(vol * 0.6), FFP: 200, PLATELETS: 50, CRYO: 20, SDP: 250 };
    for (const c of comps) {
      const exp = at + COMPONENTS[c].shelfDays * day;
      let status = reactive ? 'DISCARDED' : quarantine ? 'QUARANTINE' : 'AVAILABLE';
      let issuedAt: string | null = null;
      if (status === 'AVAILABLE') {
        if (exp < Date.now()) {
          // most units are used before they expire; platelets expire most often
          const used = rnd() < (c === 'PLATELETS' || c === 'SDP' ? 0.7 : 0.9);
          status = used ? 'ISSUED' : 'EXPIRED';
          if (used) issuedAt = iso(at + Math.min(exp - at - day, (1 + rnd() * 20) * day));
        } else if (rnd() < 0.35) {
          status = 'ISSUED';
          issuedAt = iso(Math.min(Date.now() - 3600_000, at + (1 + rnd() * 6) * day));
        }
      }
      await db.query(
        `INSERT INTO blood_units(unit_no, donation_id, bank_id, component, blood_group, volume_ml, prepared_at, expires_at, status, issued_at, discard_reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [`${dn.donation_no}-${c}`, dn.id, bank.id, c, d.group, vols[c], iso(at + 4 * 3600_000), iso(exp), status, issuedAt, reactive ? 'Reactive TTI screening' : null],
      );
    }
  }

  // ---------------------------------------------------------------- stock top-up
  // Random history leaves some centres almost empty. Real centres plan collections to hold a few
  // days of red cells, so top each one up from donors who are due to donate. A- and Bombay are
  // deliberately left short so the low-stock warning and the open Bombay appeal have a reason.
  const WALK_M = ['Arjun', 'Naveen', 'Sathish', 'Farhan', 'Daniel', 'Manoj', 'Ashwin', 'Yusuf'];
  const WALK_F = ['Keerthana', 'Janani', 'Sneha', 'Nazreen', 'Priyanka', 'Swathi', 'Grace', 'Ramya'];
  const WALK_L = ['Kumar', 'Raj', 'Selvam', 'Ibrahim', 'Thomas', 'Natarajan', 'Pandian', 'Mani'];
  let walkIns = 0;
  const walkIn = async (group: string, district: string) => {
    walkIns++;
    const sex = rnd() < 0.7 ? 'M' : 'F';
    const u = await db.one<any>(
      `INSERT INTO users(kind, name, phone, roles, identity_verified_at, dob, sex, district) VALUES ('CITIZEN', $1, $2, '{CITIZEN}', now(), $3, $4, $5) RETURNING id`,
      [`${pick(sex === 'M' ? WALK_M : WALK_F)} ${pick(WALK_L)}`, `81${String(40000000 + walkIns).padStart(8, '0')}`, `${1975 + Math.floor(rnd() * 25)}-0${1 + Math.floor(rnd() * 9)}-1${Math.floor(rnd() * 9)}`, sex, district],
    );
    await add(u.id, group, sex, district);
    return donors[donors.length - 1];
  };
  const TARGET: Record<string, number> = { 'O+': 22, 'B+': 20, 'A+': 16, 'AB+': 7, 'O-': 5, 'B-': 4, 'A-': 1, 'AB-': 2 };
  for (const [bi, bank] of banks.entries()) {
    const scale = bi === 0 ? 1 : 0.6;
    for (const [g, want] of Object.entries(TARGET)) {
      const have = (await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM blood_units WHERE bank_id = $1 AND blood_group = $2 AND component IN ('PRBC','WHOLE_BLOOD') AND status = 'AVAILABLE'`, [bank.id, g]))!.n;
      let need = Math.max(0, Math.round(want * scale) - have);
      const pool = donors.filter((d) => d.group === g && d.uid !== priya?.id && d.uid !== rare.id);
      while (need > 0) {
        // Regular donors first; when none is due, a first-time donor walks in (as at most camps).
        const d = pool.shift() ?? (await walkIn(g, bank.district));
        const deferred = await db.one<{ permanent_deferral: string | null }>(`SELECT permanent_deferral FROM blood_donors WHERE id = $1`, [d.id]);
        if (deferred?.permanent_deferral) continue;
        const at = Date.now() - (3 + Math.floor(rnd() * 30)) * day - Math.floor(rnd() * 8) * 3600_000;
        const gap = (d.sex === 'F' ? 120 : 90) * day;
        const prev = lastWB.get(d.id);
        if (prev && Math.abs(prev - at) < gap) continue;
        lastWB.set(d.id, Math.max(prev ?? 0, at));
        const vol = rnd() < 0.7 ? 350 : 450;
        const dn = await db.one<any>(
          `INSERT INTO blood_donations(donation_no, donor_id, bank_id, type, volume_ml, bag_no, pre_screening, screening, status, collected_by, collected_at) VALUES ($1,$2,$3,'WHOLE_BLOOD',$4,$5,$6,$7,'RELEASED',$8,$9) RETURNING id, donation_no`,
          [await nextCode('BDN'), d.id, bank.id, vol, `BAG${200000 + donationsMade}`, JSON.stringify({ hb: +(12.8 + rnd() * 2.5).toFixed(1), weightKg: 62, systolic: 118, diastolic: 76, pulse: 74, tempC: 36.7 }), JSON.stringify({ hiv: 'NONREACTIVE', hbv: 'NONREACTIVE', hcv: 'NONREACTIVE', syphilis: 'NONREACTIVE', malaria: 'NONREACTIVE', testedAt: iso(at + 20 * 3600_000) }), bank.officer, iso(at)],
        );
        donationsMade++;
        await db.query(`UPDATE blood_donors SET total_donations = total_donations + 1, last_whole_blood_at = GREATEST(coalesce(last_whole_blood_at, $2::timestamptz), $2::timestamptz) WHERE id = $1`, [d.id, iso(at)]);
        for (const c of ['PRBC', 'FFP'] as Component[]) {
          await db.query(
            `INSERT INTO blood_units(unit_no, donation_id, bank_id, component, blood_group, volume_ml, prepared_at, expires_at, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'AVAILABLE')`,
            [`${dn.donation_no}-${c}`, dn.id, bank.id, c, g, c === 'PRBC' ? Math.round(vol * 0.6) : 200, iso(at + 4 * 3600_000), iso(at + COMPONENTS[c].shelfDays * day)],
          );
        }
        need--;
      }
    }
  }

  // ---------------------------------------------------------------- hospital requests (history + pending)
  const hosp = Object.values(opts.hospitals);
  const issued = await db.query<any>(`SELECT id, bank_id, component, blood_group, issued_at FROM blood_units WHERE status = 'ISSUED' ORDER BY issued_at`);
  for (let i = 0; i < issued.length; i += 2) {
    const group = issued.slice(i, i + 2);
    const u = group[0];
    const r = await db.one<any>(
      `INSERT INTO blood_requests(request_no, hospital_id, bank_id, patient_ref, patient_blood_group, component, units, units_issued, urgency, indication, status, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,'ISSUED',$10,$10) RETURNING id`,
      [await nextCode('BR'), pick(hosp), u.bank_id, `IP-${200000 + i}`, u.blood_group, u.component, group.length, pick(['ROUTINE', 'ROUTINE', 'URGENT', 'EMERGENCY']), pick(['Elective surgery', 'Postpartum haemorrhage', 'Thalassaemia transfusion', 'Road traffic accident', 'Dengue with thrombocytopenia', 'Chemotherapy support', 'Transplant surgery']), u.issued_at],
    );
    await db.query(`UPDATE blood_units SET request_id = $1 WHERE id = ANY($2)`, [r.id, group.map((x) => x.id)]);
  }
  const pending = [
    ['O-', 'PRBC', 2, 'EMERGENCY', 'Trauma, massive bleeding'],
    ['B+', 'PLATELETS', 4, 'URGENT', 'Dengue, platelets 18,000'],
    ['A+', 'FFP', 3, 'ROUTINE', 'Liver surgery, coagulopathy'],
    ['Oh+', 'PRBC', 1, 'URGENT', 'Bombay phenotype, scheduled surgery'],
  ] as const;
  for (const [g, c, n, urg, ind] of pending) {
    await db.query(
      `INSERT INTO blood_requests(request_no, hospital_id, bank_id, patient_ref, patient_blood_group, component, units, urgency, indication, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PENDING', now() - interval '35 minutes')`,
      [await nextCode('BR'), opts.hospitals.chennai, banks[0].id, `IP-${300000 + n}${g.length}`, g, c, n, urg, ind],
    );
  }

  // ---------------------------------------------------------------- appointments (today + upcoming) and an open appeal
  const upcoming = campIds.filter((c) => c.at > Date.now());
  for (let i = 0; i < 24; i++) {
    const d = donors[2 + i * 5];
    if (!d) break;
    const today = i < 8;
    const c = today ? null : upcoming[i % upcoming.length];
    await db.query(`INSERT INTO blood_appointments(donor_id, bank_id, camp_id, slot_at) VALUES ($1,$2,$3,$4)`, [
      d.id, today ? banks[0].id : c!.bank, c?.id ?? null, today ? iso(new Date().setHours(10 + (i % 7), 0, 0, 0)) : iso(c!.at + 10 * 3600_000),
    ]);
  }
  await db.query(
    `INSERT INTO blood_appeals(bank_id, blood_group, units_needed, district, message, notified, created_by, created_at) VALUES ($1,'Oh+',2,'Chennai','A patient with the rare Bombay blood group needs surgery this week. Only Bombay group donors can help.',3,$2, now() - interval '5 hours')`,
    [banks[0].id, banks[0].officer],
  );
  await db.query(
    `INSERT INTO haemovigilance(kind, org_id, severity, description, reported_by, created_at) VALUES
      ('DONOR_REACTION',$1,'MILD','Vasovagal reaction (dizziness) 5 minutes after donation; recovered with rest and fluids.',$2, now() - interval '12 days'),
      ('TRANSFUSION_REACTION',$3,'MODERATE','Febrile non haemolytic reaction during PRBC transfusion; transfusion stopped, unit returned for investigation.',NULL, now() - interval '40 days')`,
    [banks[0].id, banks[0].officer, opts.hospitals.chennai],
  );
  return { banks: banks.length, donors: donors.length, donations: donationsMade };
}
