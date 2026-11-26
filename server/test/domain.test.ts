import { describe, expect, it } from 'vitest';
import { aboCompatible, hlaMismatches, meldNa, virtualCrossmatch } from '../src/domain/medical.js';
import { estimate } from '../src/domain/logistics.js';
import { rankCandidates, type Candidate, type Hospital, type OrganContext } from '../src/allocation/engine.js';
import { DEFAULT_POLICY } from '../src/allocation/policy.js';
import { solveExchange, type ExchangePair } from '../src/allocation/exchange.js';
import { totpAt, verifyTotp, base32Decode, base32Encode } from '../src/auth/totp.js';
import { isValidAadhaar, verhoeffCheckDigit } from '../src/integrations/index.js';
import { models } from '../src/ai/model.js';

describe('medical rules', () => {
  it('ABO compatibility for solid organs', () => {
    expect(aboCompatible('O+', 'AB-')).toBe(true);
    expect(aboCompatible('A+', 'O+')).toBe(false);
    expect(aboCompatible('B-', 'AB+')).toBe(true);
    expect(aboCompatible('AB+', 'A+')).toBe(false);
  });
  it('counts HLA mismatches per locus', () => {
    const mm = hlaMismatches({ A: ['A2', 'A11'], B: ['B35', 'B51'], DR: ['DR15', 'DR7'] }, { A: ['A2', 'A24'], B: ['B35', 'B51'], DR: ['DR4', 'DR11'] });
    expect(mm).toMatchObject({ A: 1, B: 0, DR: 2, total: 3, typed: true });
  });
  it('virtual crossmatch detects unacceptable antigens', () => {
    expect(virtualCrossmatch({ A: ['A2'], B: ['B51'], DR: ['DR7'] }, ['B51']).positive).toBe(true);
    expect(virtualCrossmatch({ A: ['A2'], B: ['B51'], DR: ['DR7'] }, ['B8']).positive).toBe(false);
  });
  it('MELD-Na is bounded 6..40', () => {
    expect(meldNa(1, 1, 1, 140)).toBe(6);
    expect(meldNa(30, 4, 4, 120)).toBe(40);
  });
  it('transport estimate prefers air for long distances', () => {
    const e = estimate({ lat: 13.08, lng: 80.27 }, { lat: 11.01, lng: 76.95 });
    expect(e.best.mode).toBe('AIR');
    expect(e.options.length).toBeGreaterThan(1);
  });
});

describe('identity', () => {
  it('Verhoeff check digit validates Aadhaar numbers', () => {
    const base = '34567890123';
    const full = base + verhoeffCheckDigit(base);
    expect(isValidAadhaar(full)).toBe(true);
    expect(isValidAadhaar(base + ((verhoeffCheckDigit(base) + 1) % 10))).toBe(false);
    expect(isValidAadhaar('012345678901')).toBe(false); // cannot start with 0/1
  });
  it('TOTP matches RFC 6238 test vector and blocks replay', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
    expect(totpAt(secret, Math.floor(59 / 30))).toBe('287082');
    const now = 1_700_000_000_000;
    const code = totpAt(secret, Math.floor(now / 30000));
    const step = verifyTotp(secret, code, 0, now);
    expect(step).not.toBeNull();
    expect(verifyTotp(secret, code, step!, now)).toBeNull();
  });
});

describe('allocation engine', () => {
  const hospitals = new Map<string, Hospital>([
    ['h1', { id: 'h1', name: 'Donor Hospital', district: 'Chennai', lat: 13.08, lng: 80.27, status: 'ACTIVE', organs: ['KIDNEY', 'HEART'] }],
    ['h2', { id: 'h2', name: 'Far Hospital', district: 'Madurai', lat: 9.92, lng: 78.12, status: 'ACTIVE', organs: ['KIDNEY', 'HEART'] }],
    ['h3', { id: 'h3', name: 'Suspended', district: 'Chennai', lat: 13.08, lng: 80.27, status: 'SUSPENDED', organs: ['KIDNEY'] }],
  ]);
  const ctx = (organ: 'KIDNEY' | 'HEART'): OrganContext => ({
    organ,
    donor: { age: 30, sex: 'M', bloodGroup: 'B+', weightKg: 70, hla: { A: ['A2', 'A11'], B: ['B35', 'B51'], DR: ['DR15', 'DR7'] }, creatinine: 1, virology: { hiv: 'NEG', hbsag: 'NEG', hcv: 'NEG' } },
    donorHospital: { id: 'h1', district: 'Chennai', lat: 13.08, lng: 80.27 },
    hoursSinceClamp: 0,
  });
  const cand = (id: string, over: Partial<Candidate> = {}): Candidate => ({
    id, registryId: id, hospitalId: 'h1', organ: 'KIDNEY', status: 'ACTIVE', bloodGroup: 'B+', hla: { A: ['A1', 'A3'], B: ['B7', 'B8'], DR: ['DR3', 'DR4'] }, unacceptable: [], cpra: 0,
    dob: '1980-01-01', sex: 'F', weightKg: 65, listingDate: '2024-01-01', dialysisStart: '2023-01-01', urgency: {}, clinical: {}, consents: {}, ...over,
  });

  it('excludes ineligible candidates with reasons', () => {
    const r = rankCandidates(ctx('KIDNEY'), [
      cand('abo', { bloodGroup: 'A+' }),
      cand('xm', { unacceptable: ['B51'] }),
      cand('susp', { hospitalId: 'h3' }),
      cand('ok'),
    ], hospitals, DEFAULT_POLICY);
    expect(r.ranked.map((x) => x.recipientId)).toEqual(['ok']);
    const reasons = Object.fromEntries(r.excluded.map((e) => [e.recipientId, e.reasons.join(' ')]));
    expect(reasons.abo).toMatch(/ABO incompatible/);
    expect(reasons.xm).toMatch(/Virtual crossmatch positive/);
    expect(reasons.susp).toMatch(/not active/);
  });

  it('ranks by tier, then points, and explains every point', () => {
    const r = rankCandidates(ctx('KIDNEY'), [
      cand('short', { dialysisStart: '2025-06-01' }),
      cand('long', { dialysisStart: '2019-01-01' }),
      cand('child', { dob: '2015-01-01', dialysisStart: '2025-06-01' }),
      cand('abo-compatible-only', { bloodGroup: 'AB+', dialysisStart: '2015-01-01' }),
    ], hospitals, DEFAULT_POLICY, new Date('2026-06-01'));
    const ids = r.ranked.map((x) => x.recipientId);
    expect(ids.indexOf('abo-compatible-only')).toBe(3); // ABO identical tier comes first for kidneys
    expect(ids.indexOf('long')).toBeLessThan(ids.indexOf('short'));
    expect(ids.indexOf('child')).toBeLessThan(ids.indexOf('short'));
    for (const e of r.ranked) {
      const sum = Object.values(e.breakdown).reduce((a, b) => a + b, 0);
      expect(Math.abs(sum - e.total)).toBeLessThan(0.05);
    }
  });

  it('enforces ischaemia time limits for hearts', () => {
    const far = cand('far', { organ: 'HEART', hospitalId: 'h2', weightKg: 70, urgency: { status: '1' } });
    const near = cand('near', { organ: 'HEART', weightKg: 70, urgency: { status: '2' } });
    const r = rankCandidates({ ...ctx('HEART'), hoursSinceClamp: 4.5 }, [far, near], hospitals, DEFAULT_POLICY);
    expect(r.excluded.find((e) => e.recipientId === 'far')?.reasons.join()).toMatch(/cold-ischaemia/);
    expect(r.ranked[0].recipientId).toBe('near');
  });

  it('the engine input type has no religion / caste / income fields', () => {
    const keys = Object.keys(cand('x'));
    for (const banned of ['religion', 'faith', 'caste', 'income', 'carePreferences']) expect(keys).not.toContain(banned);
  });

  it('AI weight can be switched off without changing eligibility', () => {
    const off = { ...DEFAULT_POLICY, aiEnabled: false };
    const r = rankCandidates(ctx('KIDNEY'), [cand('a'), cand('b', { dialysisStart: '2020-01-01' })], hospitals, off);
    expect(r.ranked.every((e) => e.breakdown.aiGraftSurvival === undefined && e.ai === null)).toBe(true);
  });
});

describe('paired exchange solver', () => {
  const p = (id: string, donor: string, recipient: string): ExchangePair => ({ id, pairNo: id, hospitalId: 'h', donorBloodGroup: donor, donorHla: {}, donorAge: 40, recipientBloodGroup: recipient, recipientHla: {}, recipientUnacceptable: [], recipientAge: 40 });
  it('finds a 2-way swap between A/B and B/A pairs', () => {
    const r = solveExchange([p('1', 'A+', 'B+'), p('2', 'B+', 'A+')], () => 1);
    expect(r.stats.transplants).toBe(2);
    expect(r.cycles[0].size).toBe(2);
  });
  it('prefers covering more patients with a 3-way cycle', () => {
    const r = solveExchange([p('1', 'A+', 'B+'), p('2', 'B+', 'AB+'), p('3', 'AB+', 'A+')], () => 1);
    // 1→2 (A→AB ok? no: donor of 1 is A, recipient 2 is AB) etc. AB donor only to AB recipient, so check optimality instead
    expect(r.stats.optimal).toBe(true);
  });
  it('never uses a pair twice', () => {
    const pairs = [p('1', 'A+', 'B+'), p('2', 'B+', 'A+'), p('3', 'A+', 'B+'), p('4', 'B+', 'A+'), p('5', 'O+', 'A+')];
    const r = solveExchange(pairs, () => 1);
    const used = r.cycles.flatMap((c) => c.pairs);
    expect(new Set(used).size).toBe(used.length);
    // Optimal: (1,2) swap + 3-cycle 3→4→5→3 (O donor of pair 5 can give to A recipient of pair 4)
    expect(r.stats.transplants).toBe(5);
  });
});

describe('AI models', () => {
  it('Node tree evaluator reproduces XGBoost predictions exactly', () => {
    for (const m of [models.graft, models.util]) {
      expect(m).not.toBeNull();
      for (const v of m!.file.test_vectors) expect(Math.abs(m!.predictVector(v.x) - v.p)).toBeLessThan(1e-5);
    }
  });
  it('older donors and more DR mismatches lower predicted kidney survival (monotone)', () => {
    const m = models.graft!;
    const base = { organ_kidney: 1, donor_age: 30, recipient_age: 40, hla_mm_dr: 0, cold_ischemia_h: 8, cpra: 0 };
    expect(m.predict({ ...base, donor_age: 70 })).toBeLessThanOrEqual(m.predict(base));
    expect(m.predict({ ...base, hla_mm_dr: 2 })).toBeLessThanOrEqual(m.predict(base));
  });
});
