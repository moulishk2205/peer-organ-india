import { beforeAll, describe, expect, it } from 'vitest';
import { boot, H, type Ctx } from './helpers.js';
import {
  briefingFallback, plural, checkForm10Record, checkForm8Record, compareFormToRecord, extractCaseRules, forecastActions, forecastStock, mergeExtraction, scrubNames,
} from '../src/ai/assist.js';

const NOTE = `Mr. Ravi Shankar, 34 y/M, MRD no: MRD-99812, RTA on bike last night, CT: diffuse axonal injury with SAH.
GCS 3 (E1VTM1) off sedation 24h. Pupils fixed and dilated. On noradrenaline 0.2. Urine output 400 ml/h, suspect DI.
Blood group B +ve. Wt 70 kg, ht 172 cm. Creat 1.1. Police informed, MLC registered. Contact 98765 43210.`;

describe('ICU notes extraction (rules)', () => {
  it('removes names and record numbers before anything else happens', () => {
    const s = scrubNames(NOTE);
    expect(s).not.toContain('Ravi Shankar');
    expect(s).not.toContain('MRD-99812');
    expect(s).toContain('[name]');
  });
  it('reads the form fields and the clinical flags', () => {
    const r = extractCaseRules(NOTE);
    expect(r).toMatchObject({ age: 34, sex: 'M', gcs: 3, bloodGroup: 'B+', heightCm: 172, weightKg: 70, isMlc: true });
    expect(r.causeOfDeath).toMatch(/Road traffic accident/);
    expect(r.flags).toEqual(expect.arrayContaining(['On vasopressor or inotrope support', 'Possible diabetes insipidus', 'Absent brainstem reflexes noted', 'Creatinine 1.1 mg/dL']));
  });
  it('leaves fields empty instead of guessing', () => {
    const r = extractCaseRules('Patient deeply comatose after a fall at home.');
    expect(r.age).toBeUndefined();
    expect(r.bloodGroup).toBeUndefined();
    expect(r.causeOfDeath).toMatch(/Fall/);
  });
  it('model values fill gaps; disagreements are reported for review', () => {
    const m = mergeExtraction({ age: 34, gcs: 3, flags: ['a'] }, { age: 43, gcs: 3, bloodGroup: 'O+', flags: ['b'] });
    expect(m.fields).toMatchObject({ age: 43, gcs: 3, bloodGroup: 'O+' });
    expect(m.disagreed).toEqual(['age']);
    expect(m.agreed).toEqual(['gcs']);
    expect(m.fields.flags).toEqual(['b', 'a']);
  });
  it('a rule flag the model already covers in its own words is dropped', () => {
    const m = mergeExtraction({ flags: ['On vasopressor or inotrope support', 'Creatinine 1.1 mg/dL'] }, { flags: ['On noradrenaline 0.2 mcg/kg/min'] });
    expect(m.fields.flags).toEqual(['On noradrenaline 0.2 mcg/kg/min', 'Creatinine 1.1 mg/dL']);
  });
});

describe('statutory form checks', () => {
  const h = (n: number) => new Date(Date.now() - n * 3600_000).toISOString();
  const board = ['a', 'b', 'c', 'd'];
  it('Form 10: six hour gap, four members, nobody from the transplant team', () => {
    const ok = checkForm10Record([{ test_no: 1, performed_at: h(16), result: 'CONFIRMED', board }, { test_no: 2, performed_at: h(9), result: 'CONFIRMED', board }], {});
    expect(ok.every((f) => f.severity === 'ok')).toBe(true);
    const short = checkForm10Record([{ test_no: 1, performed_at: h(7), result: 'CONFIRMED', board }, { test_no: 2, performed_at: h(3), result: 'CONFIRMED', board }], {});
    expect(short.find((f) => f.severity === 'error')?.text).toMatch(/only 4.0 hours apart/);
    const team = checkForm10Record([{ test_no: 1, performed_at: h(16), result: 'CONFIRMED', board }, { test_no: 2, performed_at: h(9), result: 'CONFIRMED', board }], { a: ['TRANSPLANT_SURGEON'] });
    expect(team.some((f) => /transplant team/.test(f.text) && f.severity === 'error')).toBe(true);
    expect(checkForm10Record([{ test_no: 1, performed_at: h(7), result: 'CONFIRMED', board }], {})[0].text).toMatch(/second/);
  });
  it('Form 8: consent recorded and covering every organ on the case', () => {
    const fam = { decision: 'GRANTED', relationship: 'Wife', organsConsented: ['KIDNEY', 'LIVER'], recordedAt: '2026-11-07T10:00:00Z' };
    expect(checkForm8Record(fam, ['KIDNEY']).every((f) => f.severity === 'ok')).toBe(true);
    expect(checkForm8Record(fam, ['KIDNEY', 'HEART']).some((f) => /heart/.test(f.text) && f.severity === 'error')).toBe(true);
    expect(checkForm8Record({}, ['KIDNEY'])[0].severity).toBe('error');
  });
  it('compares what is written on the form with the record', () => {
    const t1 = new Date('2026-11-07T02:00:00Z');
    const rec = { age: 52, sex: 'F', tests: [{ test_no: 1, performed_at: t1 }], organs: [] };
    const f = compareFormToRecord({ donorAge: 25, donorSex: 'Female', test1At: '2026-11-07T07:30:00+05:30', test2At: '2026-11-07T12:00:00+05:30', boardMembers: [{ name: 'x', signed: true }, { name: 'y', signed: true }, { name: 'z', signed: false }] }, rec, 'FORM_10_BRAIN_STEM_DEATH');
    const errors = f.filter((x) => x.severity === 'error').map((x) => x.text).join(' | ');
    expect(errors).toMatch(/Age on the form is 25/);
    expect(errors).toMatch(/4.5 hours apart/);
    expect(errors).toMatch(/Only 2 Board signature/);
  });
});

describe('blood stock forecast', () => {
  const days = Array.from({ length: 56 }, (_, i) => new Date(Date.now() - (i + 1) * 86400_000).toISOString().slice(0, 10));
  it('projects a shortage when issues outpace collections and suggests an appeal', () => {
    const history = days.flatMap((d) => [{ day: d, group: 'O-', issued: 2, collected: 1 }, { day: d, group: 'O+', issued: 3, collected: 3 }]);
    const f = forecastStock(history, { 'O-': 3, 'O+': 20 }, {}, ['O-', 'O+']);
    const oneg = f.find((x) => x.group === 'O-')!;
    expect(oneg.risk).toBe('HIGH');
    expect(oneg.stockOutDay).toBeLessThanOrEqual(3);
    expect(oneg.projection).toHaveLength(7);
    expect(f.find((x) => x.group === 'O+')!.risk).toBe('LOW');
    const a = forecastActions(f, [{ district: 'Chennai', group: 'O-', eligible: 6 }], 'Chennai');
    expect(a[0]).toMatchObject({ kind: 'APPEAL', group: 'O-', district: 'Chennai' });
    const t = forecastActions(f, [], 'Chennai');
    expect(t[0].kind).toBe('TRANSFER');
  });
  it('expiring units are lost only beyond what demand will use', () => {
    const history = days.map((d) => ({ day: d, group: 'A+', issued: 2, collected: 2 }));
    const keep = forecastStock(history, { 'A+': 10 }, { 'A+': [2, 0, 0, 0, 0, 0, 0] }, ['A+'])[0];
    const lose = forecastStock(history, { 'A+': 10 }, { 'A+': [6, 0, 0, 0, 0, 0, 0] }, ['A+'])[0];
    expect(keep.projection[0]).toBeCloseTo(10, 0);
    expect(lose.projection[0]).toBeCloseTo(6, 0);
  });
});

describe('forecast minimum levels', () => {
  it('a group heading below the minimum level the centre keeps is flagged even without a stock-out', () => {
    const days = Array.from({ length: 56 }, (_, i) => new Date(Date.now() - (i + 1) * 86400_000).toISOString().slice(0, 10));
    const history = days.map((d) => ({ day: d, group: 'A-', issued: 0, collected: 0 }));
    const f = forecastStock(history, { 'A-': 1 }, {}, ['A-'], new Date(), { 'A-': 2 })[0];
    expect(f.stockOutDay).toBeNull();
    expect(f.belowMinimumDay).toBe(0);
    expect(f.risk).toBe('MEDIUM');
  });
});

describe('briefing without a language model', () => {
  it('greets, puts urgent items first and says when nothing is waiting', () => {
    const b = briefingFallback('Anitha', [{ key: 'offers', n: 2, text: 'offers waiting', link: '/staff/offers', tone: 'danger' }, { key: 'x', n: 0, text: 'none', link: '/x', tone: 'info' }]);
    expect(b.headline).toMatch(/Anitha\. 1 urgent item first/);
    expect(b.bullets).toEqual([{ text: '2 offers waiting', link: '/staff/offers' }]);
    expect(briefingFallback('Anitha', []).headline).toMatch(/Nothing needs your attention/);
  });
  it('pluralises the fact text', () => {
    expect(plural('organ offer(s) waiting', 1)).toBe('organ offer waiting');
    expect(plural('organ offer(s) waiting', 3)).toBe('organ offers waiting');
    expect(plural('family(ies) to counsel', 1)).toBe('family to counsel');
    expect(plural('family(ies) to counsel', 2)).toBe('families to counsel');
    expect(plural('crossmatch(es) pending', 2)).toBe('crossmatches pending');
  });
});

describe('AI assist API (Gemini not configured)', () => {
  let ctx: Ctx;
  beforeAll(async () => {
    ctx = await boot();
  }, 180_000);

  it('notes → case falls back to pattern matching and never echoes names', async () => {
    const icu = await ctx.login('icu.chennai@demo.in');
    const r = await icu.post('/api/ai/extract-case').set(H).send({ notes: NOTE });
    expect(r.status).toBe(200);
    expect(r.body.source).toBe('rules');
    expect(r.body.fields).toMatchObject({ age: 34, gcs: 3, bloodGroup: 'B+' });
    expect(r.body.sentText).not.toContain('Ravi Shankar');
    expect(r.body.sentText).not.toContain('98765 43210');
    const lab = await ctx.login('lab.chennai@demo.in');
    expect((await lab.post('/api/ai/extract-case').set(H).send({ notes: NOTE })).status).toBe(403);
  });

  it('form checker reads the case record and finds the missing second test', async () => {
    const doc = await ctx.one<any>(`SELECT d.id FROM documents d JOIN donor_cases c ON c.id = d.entity_id WHERE c.patient_ref = 'SSCH-77120' AND d.doc_type = 'FORM_10_BRAIN_STEM_DEATH'`);
    const salem = await ctx.login('coord.salem@demo.in');
    const r = await salem.post('/api/ai/check-form').set(H).send({ documentId: doc.id });
    expect(r.status).toBe(200);
    expect(r.body.record.some((f: any) => f.severity === 'error' && /second/.test(f.text))).toBe(true);
    expect(r.body.reading.read).toBe(false);
    expect(r.body.reading.reason).toMatch(/not configured/);
    // another hospital cannot check this hospital's documents
    const chennai = await ctx.login('coord.chennai@demo.in');
    expect((await chennai.post('/api/ai/check-form').set(H).send({ documentId: doc.id })).status).toBe(403);
  });

  it('form checker passes the completed case', async () => {
    const doc = await ctx.one<any>(`SELECT d.id FROM documents d JOIN donor_cases c ON c.id = d.entity_id WHERE c.patient_ref = 'MRD-458812' AND d.doc_type = 'FORM_10_BRAIN_STEM_DEATH'`);
    const r = await (await ctx.login('coord.chennai@demo.in')).post('/api/ai/check-form').set(H).send({ documentId: doc.id });
    expect(r.body.record.every((f: any) => f.severity === 'ok')).toBe(true);
    expect(r.body.summary).toMatch(/No problems/);
  });

  it('briefing is role specific and links only to allowed pages', async () => {
    const coord = await ctx.login('coord.chennai@demo.in');
    const b = (await coord.get('/api/ai/briefing').set(H)).body;
    expect(b.source).toBe('rules');
    expect(b.headline).toMatch(/Anitha/);
    expect(b.facts.some((f: any) => f.key === 'consent')).toBe(true);
    const bank = (await (await ctx.login('bank.chennai@demo.in')).get('/api/ai/briefing').set(H)).body;
    expect(bank.facts.some((f: any) => f.key === 'excursion')).toBe(true);
    expect(bank.facts.some((f: any) => f.key === 'offers')).toBe(false);
    const citizen = await ctx.citizen('9876543210');
    expect((await citizen.get('/api/ai/briefing').set(H)).status).toBe(403);
  });

  it('blood forecast covers every group and turns risks into actions', async () => {
    const bank = await ctx.login('bank.chennai@demo.in');
    const f = (await bank.get('/api/blood/bank/forecast').set(H)).body;
    expect(f.groups).toHaveLength(8);
    for (const g of f.groups) expect(g.projection).toHaveLength(7);
    expect(Array.isArray(f.actions)).toBe(true);
    expect(f.method).toMatch(/8 weeks/);
    const coord = await ctx.login('coord.chennai@demo.in');
    expect((await coord.get('/api/blood/bank/forecast').set(H)).status).toBe(403);
  });
});
