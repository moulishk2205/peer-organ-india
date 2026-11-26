import { db } from '../db/index.js';
import { audit, SYSTEM_ACTOR, type Actor } from '../audit/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { DEFAULT_POLICY, policySchema, type Policy } from './policy.js';
import { rankCandidates, type Candidate, type Hospital, type OrganContext, type RankedEntry } from './engine.js';
import { predictNonUtilization } from '../ai/features.js';
import { hoursSince } from '../domain/logistics.js';
import { DECLINE_CODES, type DeclineCode, type Organ } from '../domain/medical.js';
import { broadcastChange, notifyOrgRoles, notifyState, usersWithRoles } from '../notify/notify.js';
import { notto } from '../integrations/index.js';
import { drafts } from '../services/citizenUpdates.js';

export async function getActivePolicy(): Promise<{ version: number; config: Policy }> {
  const row = await db.one<any>('SELECT version, config FROM policies WHERE active ORDER BY version DESC LIMIT 1');
  if (!row) return { version: 0, config: DEFAULT_POLICY };
  const config = policySchema.parse(row.config);
  // Organs added after a policy version was written inherit the defaults until the State edits them.
  config.organs = { ...DEFAULT_POLICY.organs, ...config.organs };
  return { version: row.version, config };
}

export async function loadHospitals(): Promise<Map<string, Hospital>> {
  const rows = await db.query<any>(`SELECT id, name, district, lat, lng, status, capabilities FROM organizations WHERE type = 'HOSPITAL'`);
  return new Map(
    rows.map((r) => [r.id, { id: r.id, name: r.name, district: r.district, lat: r.lat ?? 0, lng: r.lng ?? 0, status: r.status, organs: r.capabilities?.transplant_organs ?? [] }]),
  );
}

export function donorFactsFromCase(c: any) {
  return {
    age: c.age,
    sex: c.sex,
    bloodGroup: c.blood_group,
    weightKg: c.weight_kg,
    heightCm: c.height_cm,
    hla: c.hla ?? {},
    creatinine: c.labs?.creatinine ?? null,
    diabetes: !!c.comorbidities?.diabetes,
    hypertension: !!c.comorbidities?.hypertension,
    causeOfDeath: c.cause_of_death,
    hcvPositive: (c.virology?.hcv ?? '').toUpperCase().startsWith('POS'),
    virology: c.virology ?? {},
  };
}

async function organWithCase(caseOrganId: string) {
  const row = await db.one<any>(
    `SELECT co.*, dc.case_no, dc.hospital_id AS donor_hospital_id, dc.age, dc.sex, dc.blood_group, dc.weight_kg, dc.height_cm,
            dc.hla, dc.virology, dc.labs, dc.comorbidities, dc.cause_of_death, dc.cross_clamp_at, dc.stage,
            o.district AS donor_district, o.lat AS donor_lat, o.lng AS donor_lng, o.name AS donor_hospital_name
       FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id JOIN organizations o ON o.id = dc.hospital_id
      WHERE co.id = $1`,
    [caseOrganId],
  );
  if (!row) throw notFound('Organ');
  return row;
}

export async function loadCandidates(organ: string): Promise<Candidate[]> {
  const rows = await db.query<any>(
    `SELECT r.* FROM recipients r
      WHERE r.organ = $1 AND r.status = 'ACTIVE'
        AND NOT EXISTS (
          SELECT 1 FROM offers o JOIN case_organs co ON co.id = o.case_organ_id
           WHERE o.recipient_id = r.id AND o.status = 'ACCEPTED' AND co.status IN ('ACCEPTED','RETRIEVED','IN_TRANSIT','DELIVERED'))`,
    [organ],
  );
  return rows.map((r) => ({
    id: r.id,
    registryId: r.registry_id,
    hospitalId: r.hospital_id,
    organ: r.organ,
    status: r.status,
    bloodGroup: r.blood_group,
    hla: r.hla ?? {},
    unacceptable: r.unacceptable_antigens ?? [],
    cpra: r.cpra ?? 0,
    dob: r.dob,
    sex: r.sex,
    weightKg: r.weight_kg,
    listingDate: r.listing_date,
    dialysisStart: r.dialysis_start,
    urgency: r.urgency ?? {},
    clinical: r.clinical ?? {},
    consents: r.consents ?? {},
  }));
}

export async function buildContext(caseOrganId: string) {
  const row = await organWithCase(caseOrganId);
  const ctx: OrganContext = {
    organ: row.organ as Organ,
    donor: donorFactsFromCase(row),
    donorHospital: { id: row.donor_hospital_id, district: row.donor_district, lat: row.donor_lat ?? 0, lng: row.donor_lng ?? 0 },
    hoursSinceClamp: hoursSince(row.cross_clamp_at),
  };
  return { row, ctx };
}

/** Preview ranking without persisting (used by the compatibility checker and "what-if" views). */
export async function previewRanking(caseOrganId: string) {
  const { ctx } = await buildContext(caseOrganId);
  const policy = await getActivePolicy();
  return { policyVersion: policy.version, ...rankCandidates(ctx, await loadCandidates(ctx.organ), await loadHospitals(), policy.config) };
}

async function nonUtilRisk(row: any, ctx: OrganContext, candidates: number) {
  const declines = await db.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM offers WHERE case_organ_id = $1 AND status IN ('DECLINED','EXPIRED','CROSSMATCH_POSITIVE')`,
    [row.id],
  );
  const r = predictNonUtilization(ctx.organ, ctx.donor, { declines: declines?.n ?? 0, hoursElapsed: ctx.hoursSinceClamp, candidates });
  return { risk: r?.probability ?? null, explanation: r, declines: declines?.n ?? 0 };
}

export async function runAllocation(caseOrganId: string, actor: Actor) {
  const { row, ctx } = await buildContext(caseOrganId);
  if (!['ALLOCATION', 'RETRIEVAL'].includes(row.stage)) throw badRequest('The donor case must be in the ALLOCATION stage (brain-stem death certified, consent and documents verified).');
  if (!['AVAILABLE', 'ESCALATED'].includes(row.status)) throw conflict(`Organ is already ${row.status.toLowerCase()}`);
  const policy = await getActivePolicy();
  const result = rankCandidates(ctx, await loadCandidates(ctx.organ), await loadHospitals(), policy.config);
  const risk = await nonUtilRisk(row, ctx, result.ranked.length);
  const op = policy.config.organs[ctx.organ];
  const fastTrack = risk.risk !== null && risk.risk >= op.fastTrack.riskThreshold;

  const run = await db.tx(async () => {
    const run = await db.one<any>(
      `INSERT INTO allocation_runs(case_organ_id, policy_version, ranked, excluded, fast_track, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`,
      [caseOrganId, policy.version, JSON.stringify(result.ranked), JSON.stringify(result.excluded), fastTrack, actor.userId],
    );
    await db.query(`UPDATE case_organs SET status = 'ALLOCATING', non_util_risk = $2, quality = quality || $3::jsonb, updated_at = now() WHERE id = $1`, [
      caseOrganId,
      risk.risk,
      JSON.stringify({ nonUtilExplanation: risk.explanation }),
    ]);
    return run;
  });
  await audit(actor, 'allocation.run', 'case_organ', caseOrganId, {
    runId: run.id,
    policyVersion: policy.version,
    candidates: result.ranked.length,
    excluded: result.excluded.length,
    top: result.ranked.slice(0, 5).map((r) => r.registryId),
    nonUtilRisk: risk.risk,
    fastTrack,
  });
  await dispatchOffers(caseOrganId, actor);
  return { runId: run.id, ...result, nonUtilRisk: risk.risk, fastTrack };
}

/** Sends the next wave of offers for an organ (one at a time, or several in parallel when fast-tracked). */
export async function dispatchOffers(caseOrganId: string, actor: Actor = SYSTEM_ACTOR) {
  const { row, ctx } = await buildContext(caseOrganId);
  if (row.status !== 'ALLOCATING') return { sent: 0 };
  const pending = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM offers WHERE case_organ_id = $1 AND status = 'PENDING'`, [caseOrganId]);
  if ((pending?.n ?? 0) > 0) return { sent: 0 };
  const run = await db.one<any>('SELECT * FROM allocation_runs WHERE case_organ_id = $1 ORDER BY created_at DESC LIMIT 1', [caseOrganId]);
  if (!run) return { sent: 0 };
  const policy = await getActivePolicy();
  const op = policy.config.organs[ctx.organ];
  const ranked: RankedEntry[] = run.ranked;
  const offered = new Set((await db.query<{ recipient_id: string }>('SELECT recipient_id FROM offers WHERE run_id = $1', [run.id])).map((o) => o.recipient_id));
  // Skip candidates who have since become ineligible (transplanted, on hold, accepted elsewhere).
  const stillEligible = new Set((await loadCandidates(ctx.organ)).map((c) => c.id));
  const remaining = ranked.filter((r) => !offered.has(r.recipientId) && stillEligible.has(r.recipientId));

  const risk = await nonUtilRisk(row, ctx, remaining.length);
  const fastTrack = run.fast_track || (risk.risk ?? 0) >= op.fastTrack.riskThreshold || risk.declines >= op.fastTrack.afterDeclines;
  await db.query('UPDATE case_organs SET non_util_risk = $2 WHERE id = $1', [caseOrganId, risk.risk]);

  const hoursLeft = op.maxCitHours - ctx.hoursSinceClamp;
  if (remaining.length === 0 || hoursLeft <= 0) {
    await db.query(`UPDATE case_organs SET status = 'ESCALATED', updated_at = now() WHERE id = $1`, [caseOrganId]);
    const ref = await notto.escalate({ caseNo: row.case_no, organ: row.organ, bloodGroup: row.blood_group, hoursLeft: Math.max(0, hoursLeft) });
    await audit(actor, 'allocation.escalated', 'case_organ', caseOrganId, { reason: remaining.length === 0 ? 'NO_REMAINING_CANDIDATES' : 'VIABILITY_EXPIRED', reference: ref.reference });
    await notifyState({ type: 'escalation', severity: 'critical', title: `${row.organ} from ${row.case_no} escalated to ROTTO/NOTTO`, body: `No in-state recipient accepted. Ref ${ref.reference}`, link: `/staff/cases/${row.case_id}` }, { sms: true });
    return { sent: 0, escalated: true };
  }

  const waveNo = ((await db.one<{ w: number }>('SELECT coalesce(max(wave),0)::int AS w FROM offers WHERE case_organ_id = $1', [caseOrganId]))?.w ?? 0) + 1;
  const batch = remaining.slice(0, fastTrack ? op.fastTrack.parallelOffers : 1);
  const windowMin = Math.max(5, Math.min(op.offerWindowMin, Math.floor((hoursLeft * 60) / 4)));
  for (const r of batch) {
    const offer = await db.one<any>(
      `INSERT INTO offers(run_id, case_organ_id, recipient_id, hospital_id, rank, wave, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' minutes')::interval) RETURNING id`,
      [run.id, caseOrganId, r.recipientId, r.hospitalId, r.rank, waveNo, String(windowMin)],
    );
    await audit(actor, 'offer.sent', 'offer', offer.id, { caseOrganId, recipient: r.registryId, hospitalId: r.hospitalId, rank: r.rank, wave: waveNo, fastTrack, windowMin });
    await notifyOrgRoles(
      r.hospitalId,
      ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'],
      {
        type: 'offer',
        severity: 'critical',
        title: `${row.organ} offer for ${r.registryId} — respond within ${windowMin} min`,
        body: `Donor ${row.case_no} (${ctx.donor.bloodGroup}, ${ctx.donor.age}y). Rank #${r.rank}${fastTrack ? ' · fast-track parallel offer' : ''}.`,
        link: `/staff/offers/${offer.id}`,
      },
      { sms: true },
    );
  }
  await broadcastChange(await usersWithRoles(row.donor_hospital_id, ['TRANSPLANT_COORDINATOR', 'ICU_PHYSICIAN']), 'case', row.case_id);
  return { sent: batch.length, fastTrack, wave: waveNo };
}

export async function respondToOffer(offerId: string, actor: Actor & { roles: string[] }, input: { accept: boolean; code?: DeclineCode; note?: string }) {
  const result = await db.tx(async () => {
    const offer = await db.one<any>('SELECT * FROM offers WHERE id = $1 FOR UPDATE', [offerId]);
    if (!offer) throw notFound('Offer');
    if (offer.hospital_id !== actor.orgId) throw forbidden('This offer was made to another hospital');
    if (offer.status !== 'PENDING') throw conflict(`Offer is already ${offer.status.toLowerCase()}`);
    if (new Date(offer.expires_at) < new Date()) throw conflict('Offer has expired');
    const organ = await db.one<any>('SELECT * FROM case_organs WHERE id = $1 FOR UPDATE', [offer.case_organ_id]);
    if (input.accept) {
      if (organ.status !== 'ALLOCATING') throw conflict('Organ has already been placed');
      const recipient = await db.one<any>('SELECT status FROM recipients WHERE id = $1', [offer.recipient_id]);
      if (recipient?.status !== 'ACTIVE') throw conflict('Recipient is no longer active on the waiting list');
      const policy = await getActivePolicy();
      const needXm = policy.config.organs[organ.organ]?.requirePhysicalCrossmatch;
      await db.query(`UPDATE offers SET status = 'ACCEPTED', responded_at = now(), responded_by = $2, crossmatch = $3 WHERE id = $1`, [
        offerId,
        actor.userId,
        JSON.stringify(needXm ? { required: true, status: 'PENDING' } : { required: false }),
      ]);
      await db.query(`UPDATE case_organs SET status = 'ACCEPTED', recipient_id = $2, hospital_id = $3, updated_at = now() WHERE id = $1`, [organ.id, offer.recipient_id, offer.hospital_id]);
      const withdrawn = await db.query<any>(
        `UPDATE offers SET status = 'WITHDRAWN', responded_at = now() WHERE case_organ_id = $1 AND status = 'PENDING' AND id <> $2 RETURNING id, hospital_id`,
        [organ.id, offerId],
      );
      return { offer, organ, accepted: true, withdrawn, needXm };
    }
    if (!input.code || !(input.code in DECLINE_CODES)) throw badRequest('A decline reason code is required');
    if (input.code === 'OTHER' && !input.note) throw badRequest('Please explain the reason for declining');
    await db.query(`UPDATE offers SET status = 'DECLINED', responded_at = now(), responded_by = $2, decline_code = $3, decline_note = $4 WHERE id = $1`, [
      offerId,
      actor.userId,
      input.code,
      input.note ?? null,
    ]);
    return { offer, organ, accepted: false, withdrawn: [] as any[], needXm: false };
  });

  await audit(actor, result.accepted ? 'offer.accepted' : 'offer.declined', 'offer', offerId, {
    caseOrganId: result.organ.id,
    code: input.code ?? null,
    note: input.note ?? null,
  });
  const caseRow = await db.one<any>('SELECT id, case_no, hospital_id FROM donor_cases WHERE id = $1', [result.organ.case_id]);
  if (result.accepted) {
    for (const w of result.withdrawn) {
      await notifyOrgRoles(w.hospital_id, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'], { type: 'offer', title: `Offer withdrawn — ${result.organ.organ} placed with another centre`, link: `/staff/offers/${w.id}` });
    }
    await notifyOrgRoles(caseRow.hospital_id, ['TRANSPLANT_COORDINATOR', 'LOGISTICS'], {
      type: 'offer',
      severity: 'warning',
      title: `${result.organ.organ} from ${caseRow.case_no} accepted`,
      body: result.needXm ? 'Physical crossmatch pending. Plan retrieval and transport.' : 'Plan retrieval and transport.',
      link: `/staff/cases/${caseRow.id}`,
    });
    const rh = await db.one<any>('SELECT phone FROM organizations WHERE id = $1', [result.offer.hospital_id]);
    await drafts.offerAccepted(result.offer.recipient_id, result.offer.hospital_id, rh?.phone ?? null);
    if (result.needXm) {
      await notifyOrgRoles(result.offer.hospital_id, ['HLA_LAB'], { type: 'crossmatch', severity: 'critical', title: `Crossmatch required — ${result.organ.organ} for recipient`, link: `/staff/offers/${offerId}` });
    }
  } else {
    await dispatchOffers(result.organ.id, actor);
  }
  return { accepted: result.accepted };
}

export async function recordCrossmatch(offerId: string, actor: Actor, input: { result: 'NEGATIVE' | 'POSITIVE'; method: string; note?: string }) {
  const offer = await db.one<any>('SELECT * FROM offers WHERE id = $1', [offerId]);
  if (!offer) throw notFound('Offer');
  if (offer.status !== 'ACCEPTED' || !offer.crossmatch?.required) throw conflict('No crossmatch is pending for this offer');
  if (actor.orgId !== offer.hospital_id) throw forbidden('Only the recipient centre laboratory can record this crossmatch');
  const xm = { required: true, status: input.result, method: input.method, note: input.note ?? null, recordedBy: actor.userId, recordedAt: new Date().toISOString() };
  if (input.result === 'NEGATIVE') {
    await db.query('UPDATE offers SET crossmatch = $2 WHERE id = $1', [offerId, JSON.stringify(xm)]);
  } else {
    await db.tx(async () => {
      await db.query(`UPDATE offers SET crossmatch = $2, status = 'CROSSMATCH_POSITIVE' WHERE id = $1`, [offerId, JSON.stringify(xm)]);
      await db.query(`UPDATE case_organs SET status = 'ALLOCATING', recipient_id = NULL, hospital_id = NULL, updated_at = now() WHERE id = $1`, [offer.case_organ_id]);
    });
  }
  await audit(actor, 'crossmatch.recorded', 'offer', offerId, { result: input.result, method: input.method });
  if (input.result === 'POSITIVE') await dispatchOffers(offer.case_organ_id, actor);
  return xm;
}

/** Background job: expire unanswered offers and move to the next candidates. */
export async function expireOffers() {
  const expired = await db.query<any>(`UPDATE offers SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at < now() RETURNING id, case_organ_id, hospital_id`);
  const organs = new Set<string>();
  for (const o of expired) {
    organs.add(o.case_organ_id);
    await audit(SYSTEM_ACTOR, 'offer.expired', 'offer', o.id, { caseOrganId: o.case_organ_id, hospitalId: o.hospital_id });
    await notifyOrgRoles(o.hospital_id, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'], { type: 'offer', severity: 'warning', title: 'An organ offer expired without a response', link: `/staff/offers/${o.id}` });
  }
  for (const id of organs) await dispatchOffers(id);
  return expired.length;
}
