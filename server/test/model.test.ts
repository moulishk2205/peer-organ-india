import { describe, expect, it } from 'vitest';
import { models } from '../src/ai/model.js';
import { buildInsights } from '../src/ai/insights.js';
import { rankCandidates, type Candidate, type Hospital, type OrganContext } from '../src/allocation/engine.js';
import { DEFAULT_POLICY } from '../src/allocation/policy.js';
import { solveExchange, type ExchangePair } from '../src/allocation/exchange.js';
import { aboCompatible, virtualCrossmatch, BLOOD_GROUPS } from '../src/domain/medical.js';
import { prng } from './helpers.js';

/** Property-based tests: invariants checked over thousands of seeded random inputs. */
const rnd = prng(20261106);
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
const real = (lo: number, hi: number) => lo + rnd() * (hi - lo);
const HLA_A = ['A1', 'A2', 'A3', 'A11', 'A24', 'A26', 'A33', 'A68'];
const HLA_B = ['B7', 'B8', 'B15', 'B35', 'B40', 'B44', 'B51', 'B52', 'B57'];
const HLA_DR = ['DR1', 'DR3', 'DR4', 'DR7', 'DR11', 'DR13', 'DR15'];
const two = (a: string[]) => [pick(a), pick(a)];
const hla = () => ({ A: two(HLA_A), B: two(HLA_B), DR: two(HLA_DR) });
const ORG = ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS', 'INTESTINE'];

function graftX(): Record<string, number> {
  const organ = pick(ORG);
  const oh = Object.fromEntries(ORG.map((o) => [`organ_${o.toLowerCase()}`, +(o === organ)]));
  return {
    ...oh, donor_age: int(2, 80), recipient_age: int(2, 75), hla_mm_a: int(0, 2), hla_mm_b: int(0, 2), hla_mm_dr: int(0, 2), abo_identical: int(0, 1), cpra: int(0, 100),
    cold_ischemia_h: real(0.5, 40), donor_creatinine: real(0.4, 6), donor_diabetes: int(0, 1), donor_hypertension: int(0, 1), donor_cva: int(0, 1), donor_bmi: real(15, 42), donor_hcv: int(0, 1),
    size_ratio: real(0.5, 2), recipient_dialysis_years: real(0, 12), recipient_diabetes: int(0, 1), recipient_meld: organ === 'LIVER' ? int(6, 40) : 0, recipient_prev_transplants: int(0, 2), donor_female: int(0, 1), recipient_female: int(0, 1),
  };
}

describe('XGBoost models: monotonic and bounded', () => {
  const g = models.graft!;
  const u = models.util!;
  it('loads both models', () => {
    expect(g).not.toBeNull();
    expect(u).not.toBeNull();
  });
  it('graft survival never rises when donor age, HLA mismatches, ischaemia, creatinine or prior transplants rise', () => {
    const steps: [string, number, number][] = [['donor_age', 1, 80], ['hla_mm_a', 1, 2], ['hla_mm_b', 1, 2], ['hla_mm_dr', 1, 2], ['cold_ischemia_h', 2, 40], ['donor_creatinine', 0.3, 6], ['recipient_prev_transplants', 1, 2], ['donor_hcv', 1, 1], ['donor_diabetes', 1, 1], ['donor_hypertension', 1, 1]];
    let checks = 0;
    for (let i = 0; i < 400; i++) {
      const x = graftX();
      const p = g.predict(x);
      expect(p).toBeGreaterThan(0);
      expect(p).toBeLessThan(1);
      for (const [f, d, max] of steps) {
        if (x[f] >= max) continue;
        const y = { ...x, [f]: Math.min(max, x[f] + d) };
        expect(g.predict(y), `${f} ${x[f]}→${y[f]}`).toBeLessThanOrEqual(p + 1e-9);
        checks++;
      }
    }
    expect(checks).toBeGreaterThan(2000);
  });
  it('non-utilisation risk rises with declines and age, falls with remaining viability and candidates', () => {
    for (let i = 0; i < 400; i++) {
      const organ = pick(ORG);
      const x: Record<string, number> = {
        ...Object.fromEntries(ORG.map((o) => [`organ_${o.toLowerCase()}`, +(o === organ)])),
        donor_age: int(2, 79), donor_creatinine: real(0.4, 6), donor_diabetes: int(0, 1), donor_hypertension: int(0, 1), donor_cva: int(0, 1), donor_bmi: real(15, 45), donor_hcv: int(0, 1),
        declines_so_far: int(0, 8), viability_remaining_frac: real(0.02, 0.9), compatible_candidates: real(0, 300),
      };
      const p = u.predict(x);
      expect(p).toBeGreaterThan(0);
      expect(p).toBeLessThan(1);
      expect(u.predict({ ...x, declines_so_far: x.declines_so_far + 1 })).toBeGreaterThanOrEqual(p - 1e-9);
      expect(u.predict({ ...x, donor_age: x.donor_age + 1 })).toBeGreaterThanOrEqual(p - 1e-9);
      expect(u.predict({ ...x, viability_remaining_frac: Math.min(1, x.viability_remaining_frac + 0.1) })).toBeLessThanOrEqual(p + 1e-9);
      expect(u.predict({ ...x, compatible_candidates: x.compatible_candidates + 20 })).toBeLessThanOrEqual(p + 1e-9);
    }
  });
  it('explanations are finite and ranked by absolute effect', () => {
    for (let i = 0; i < 100; i++) {
      const e = g.explain(graftX());
      for (let k = 1; k < e.contributions.length; k++) expect(Math.abs(e.contributions[k - 1].effect)).toBeGreaterThanOrEqual(Math.abs(e.contributions[k].effect));
      for (const c of e.contributions) expect(Number.isFinite(c.effect)).toBe(true);
    }
  });
});

describe('allocation engine invariants', () => {
  const hospitals = new Map<string, Hospital>(
    Array.from({ length: 6 }, (_, i) => [`h${i}`, { id: `h${i}`, name: `H${i}`, district: pick(['Chennai', 'Madurai', 'Salem']), lat: real(8.5, 13.2), lng: real(76.9, 80.3), status: i === 5 ? 'SUSPENDED' : 'ACTIVE', organs: ['KIDNEY', 'LIVER', 'HEART', 'LUNGS'] }]),
  );
  const candidate = (i: number, organ: string): Candidate => ({
    id: `r${i}`, registryId: `R${String(i).padStart(4, '0')}`, hospitalId: `h${int(0, 5)}`, organ, status: rnd() < 0.9 ? 'ACTIVE' : 'ON_HOLD', bloodGroup: pick(BLOOD_GROUPS), hla: hla(),
    unacceptable: rnd() < 0.25 ? [pick(HLA_A), pick(HLA_B), pick(HLA_DR)] : [], cpra: int(0, 99), dob: `${int(1950, 2018)}-0${int(1, 9)}-1${int(0, 9)}`, sex: pick(['M', 'F']), weightKg: real(20, 100),
    listingDate: `20${int(19, 25)}-0${int(1, 9)}-1${int(0, 9)}`, dialysisStart: organ === 'KIDNEY' ? `20${int(15, 24)}-0${int(1, 9)}-0${int(1, 9)}` : null,
    urgency: organ === 'LIVER' ? { meld: int(6, 40), ...(rnd() < 0.05 ? { status: 'SUPER_URGENT' } : {}) } : organ === 'HEART' || organ === 'LUNGS' ? { status: pick(['1', '2', '3']) } : {},
    clinical: { diabetes: rnd() < 0.3, prevTransplants: int(0, 1), priorLivingDonor: rnd() < 0.05 }, consents: { hcvPositiveDonor: rnd() < 0.2 },
  });
  const ctx = (organ: string): OrganContext => ({
    organ: organ as OrganContext['organ'],
    donor: { age: int(5, 75), sex: pick(['M', 'F']), bloodGroup: pick(BLOOD_GROUPS), weightKg: real(30, 95), heightCm: real(140, 190), hla: hla(), creatinine: real(0.5, 3), diabetes: rnd() < 0.1, hypertension: rnd() < 0.3, causeOfDeath: pick(['Trauma', 'Stroke']), virology: { hiv: 'NEG', hbsag: 'NEG', hcv: rnd() < 0.1 ? 'POS' : 'NEG' } },
    donorHospital: { id: 'h0', district: 'Chennai', lat: 13.08, lng: 80.27 },
    hoursSinceClamp: rnd() < 0.5 ? 0 : real(0, 4),
  });
  const NOW = new Date('2026-11-06T10:00:00Z');

  it('never ranks an ineligible patient, and every point is accounted for', () => {
    let ranked = 0;
    for (let t = 0; t < 120; t++) {
      const organ = pick(['KIDNEY', 'LIVER', 'HEART', 'LUNGS']);
      const cx = ctx(organ);
      const cands = Array.from({ length: 50 }, (_, i) => candidate(i, organ));
      const r = rankCandidates(cx, cands, hospitals, DEFAULT_POLICY, NOW);
      const active = cands.filter((x) => x.status === 'ACTIVE');
      expect(r.ranked.length + r.excluded.length).toBe(active.length);
      r.ranked.forEach((e, i) => {
        const cand = cands.find((x) => x.id === e.recipientId)!;
        expect(e.rank).toBe(i + 1);
        expect(aboCompatible(cx.donor.bloodGroup, cand.bloodGroup)).toBe(true);
        if (DEFAULT_POLICY.organs[organ].requireNegativeVirtualCrossmatch) expect(virtualCrossmatch(cx.donor.hla, cand.unacceptable).positive, `${organ} ${e.registryId}`).toBe(false);
        expect(e.hospitalId).not.toBe('h5'); // suspended hospital
        if (cx.donor.virology.hcv === 'POS') expect(cand.consents.hcvPositiveDonor).toBe(true);
        expect(Math.abs(Object.values(e.breakdown).reduce((a, b) => a + b, 0) - e.total)).toBeLessThan(0.05);
        expect(e.breakdown.aiGraftSurvival ?? 0).toBeLessThanOrEqual(DEFAULT_POLICY.organs[organ].points.aiWeight + 1e-9);
        if (i > 0) expect(r.ranked[i - 1].tier).toBeLessThanOrEqual(e.tier);
        if (i > 0 && r.ranked[i - 1].tier === e.tier) expect(r.ranked[i - 1].total).toBeGreaterThanOrEqual(e.total);
      });
      for (const ex of r.excluded) expect(ex.reasons.length).toBeGreaterThan(0);
      ranked += r.ranked.length;
    }
    expect(ranked).toBeGreaterThan(500);
  });

  it('is deterministic, and switching AI off only removes the AI line', () => {
    for (let t = 0; t < 40; t++) {
      const organ = pick(['KIDNEY', 'LIVER']);
      const cx = ctx(organ);
      const cands = Array.from({ length: 40 }, (_, i) => candidate(i, organ));
      const a = rankCandidates(cx, cands, hospitals, DEFAULT_POLICY, NOW);
      const b = rankCandidates(cx, cands, hospitals, DEFAULT_POLICY, NOW);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      const off = rankCandidates(cx, cands, hospitals, { ...DEFAULT_POLICY, aiEnabled: false }, NOW);
      expect(new Set(off.ranked.map((x) => x.recipientId))).toEqual(new Set(a.ranked.map((x) => x.recipientId)));
      for (const e of off.ranked) {
        const on = a.ranked.find((x) => x.recipientId === e.recipientId)!;
        const { aiGraftSurvival: _ai, ...rest } = on.breakdown;
        expect(e.breakdown).toEqual(rest);
        expect(e.ai).toBeNull();
      }
    }
  });

  it('allocates a uterus only from a female donor to a female recipient', () => {
    const uh = new Map<string, Hospital>([['u0', { id: 'u0', name: 'U0', district: 'Chennai', lat: 13.08, lng: 80.27, status: 'ACTIVE', organs: ['UTERUS'] }]]);
    for (let t = 0; t < 40; t++) {
      const cx = { ...ctx('UTERUS'), donorHospital: { id: 'u0', district: 'Chennai', lat: 13.08, lng: 80.27 } };
      cx.donor = { ...cx.donor, sex: t % 2 ? 'F' : 'M' };
      const cands = Array.from({ length: 20 }, (_, i) => ({ ...candidate(i, 'UTERUS'), hospitalId: 'u0', sex: i % 2 ? 'F' : 'M', unacceptable: [] }));
      const r = rankCandidates(cx, cands, uh, DEFAULT_POLICY, NOW);
      if (cx.donor.sex === 'M') expect(r.ranked).toEqual([]);
      for (const e of r.ranked) expect(cands.find((x) => x.id === e.recipientId)!.sex).toBe('F');
      for (const ex of r.excluded.filter((x) => cands.find((c2) => c2.id === x.recipientId)!.sex === 'M' || cx.donor.sex === 'M')) expect(ex.reasons.join(' ')).toMatch(/female donor and a female recipient/);
    }
  });

  it('has an active policy entry for every allocatable organ', () => {
    for (const o of ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS', 'INTESTINE', 'CORNEA', 'HANDS', 'UTERUS']) expect(DEFAULT_POLICY.organs[o], o).toBeTruthy();
  });

  it('cannot be influenced by non-medical attributes', () => {
    const cx = ctx('KIDNEY');
    const cands = Array.from({ length: 30 }, (_, i) => candidate(i, 'KIDNEY'));
    const base = rankCandidates(cx, cands, hospitals, DEFAULT_POLICY, NOW);
    const tagged = cands.map((x, i) => ({ ...x, religion: i % 2 ? 'A' : 'B', caste: 'X', income: i * 1000, carePreferences: { faith: 'Any' } }) as Candidate);
    expect(JSON.stringify(rankCandidates(cx, tagged, hospitals, DEFAULT_POLICY, NOW))).toBe(JSON.stringify(base));
  });
});

describe('paired exchange solver', () => {
  const pair = (i: number): ExchangePair => ({ id: `p${i}`, pairNo: `P${i}`, hospitalId: 'h', donorBloodGroup: pick(BLOOD_GROUPS), donorHla: hla(), donorAge: int(25, 65), recipientBloodGroup: pick(BLOOD_GROUPS), recipientHla: hla(), recipientUnacceptable: rnd() < 0.3 ? [pick(HLA_B)] : [], recipientAge: int(18, 70) });
  const ok = (d: ExchangePair, r: ExchangePair) => aboCompatible(d.donorBloodGroup, r.recipientBloodGroup) && !virtualCrossmatch(d.donorHla, r.recipientUnacceptable).positive;

  /** Brute force optimum: enumerate every 2/3-cycle and every disjoint combination. */
  function bruteForce(pairs: ExchangePair[]) {
    const n = pairs.length;
    const cyc: number[][] = [];
    for (let a = 0; a < n; a++)
      for (let b = 0; b < n; b++) {
        if (b === a) continue;
        if (a < b && ok(pairs[a], pairs[b]) && ok(pairs[b], pairs[a])) cyc.push([a, b]);
        for (let c2 = 0; c2 < n; c2++) if (a < b && a < c2 && c2 !== b && ok(pairs[a], pairs[b]) && ok(pairs[b], pairs[c2]) && ok(pairs[c2], pairs[a])) cyc.push([a, b, c2]);
      }
    let best = 0;
    const rec = (k: number, used: Set<number>, count: number) => {
      best = Math.max(best, count);
      for (let i = k; i < cyc.length; i++) {
        if (cyc[i].some((v) => used.has(v))) continue;
        const u2 = new Set(used);
        cyc[i].forEach((v) => u2.add(v));
        rec(i + 1, u2, count + cyc[i].length);
      }
    };
    rec(0, new Set(), 0);
    return best;
  }

  it('never reuses a pair, keeps cycles at most 3, uses only compatible transfers, and is optimal on small pools', () => {
    for (let t = 0; t < 60; t++) {
      const pairs = Array.from({ length: int(2, 9) }, (_, i) => pair(i));
      const r = solveExchange(pairs, () => 1);
      const used = r.cycles.flatMap((c) => c.pairs);
      expect(new Set(used).size).toBe(used.length);
      expect(r.stats.transplants).toBe(used.length);
      const byId = new Map(pairs.map((p) => [p.id, p]));
      for (const c of r.cycles) {
        expect(c.size).toBeGreaterThanOrEqual(2);
        expect(c.size).toBeLessThanOrEqual(3);
        c.pairs.forEach((pid, i) => expect(ok(byId.get(pid)!, byId.get(c.pairs[(i + 1) % c.size])!)).toBe(true));
      }
      expect(r.stats.optimal).toBe(true);
      expect(r.stats.transplants).toBe(bruteForce(pairs));
    }
  });
  it('handles a large pool within its time budget', () => {
    const pairs = Array.from({ length: 120 }, (_, i) => pair(i));
    const t0 = Date.now();
    const r = solveExchange(pairs, () => 1, { timeMs: 1500 });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(new Set(r.cycles.flatMap((c) => c.pairs)).size).toBe(r.stats.transplants);
  });
});

describe('clinical insights', () => {
  it('never mention religion, caste or income, and every item is labelled', () => {
    for (let i = 0; i < 300; i++) {
      const organ = pick(ORG);
      const items = buildInsights({
        organ,
        donor: { age: int(5, 80), sex: pick(['M', 'F']), bloodGroup: pick(BLOOD_GROUPS), hla: hla(), weightKg: real(20, 100), creatinine: real(0.4, 4), diabetes: rnd() < 0.2, hypertension: rnd() < 0.3, causeOfDeath: pick(['Stroke', 'Trauma']), hcvPositive: rnd() < 0.1 },
        recipient: { age: int(2, 75), sex: pick(['M', 'F']), bloodGroup: pick(BLOOD_GROUPS), hla: hla(), cpra: int(0, 100), weightKg: real(15, 100), dialysisYears: real(0, 10), diabetes: rnd() < 0.3, meld: int(6, 40), prevTransplants: int(0, 2), urgencyStatus: pick(['1', '2', 'SUPER_URGENT', undefined]) },
        citHours: real(0.5, 30),
        ai: rnd() < 0.7 ? { probability: rnd(), contributions: [{ feature: 'donor_age', value: 60, effect: -0.05 }] } : null,
        compatible: rnd() < 0.8,
        nonUtilRisk: rnd(),
      });
      expect(items.length).toBeLessThanOrEqual(12);
      for (const it2 of items) {
        expect(['pro', 'con', 'consider']).toContain(it2.kind);
        expect(['rule', 'ai']).toContain(it2.basis);
        expect(`${it2.title} ${it2.detail}`).not.toMatch(/religio|caste|income|hindu|muslim|christian|faith/i);
        expect(`${it2.title} ${it2.detail}`).not.toMatch(/\b(accept|decline) (this|the) (offer|organ)\b/i);
      }
    }
  });
});
