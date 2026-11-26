/**
 * Logic behind the AI assist features. Everything here is deterministic and testable: the
 * rule-based extractor and form checks always run, and Gemini (when configured) only adds to
 * them. Nothing here decides eligibility, ranking or acceptance; a person reviews every result.
 */
import { z } from 'zod';
import { BLOOD_GROUPS } from '../domain/medical.js';

const day = 86400_000;

// ===================================================================== 1. ICU notes → donor case form
/** Removes names written in free clinical text (titles and "name:" labels) before it leaves the server. */
export function scrubNames(text: string): string {
  return text
    .replace(/\b(Mr|Mrs|Ms|Miss|Master|Dr|Smt|Shri|Sri|Thiru|Thirumathi|Selvi|Selvan|Baby)\.?\s+[A-Z][a-zA-Z]+(\s+[A-Z][a-zA-Z.]*){0,3}/g, '[name]')
    .replace(/\b(name|patient|pt)\s*[:\-]\s*[A-Z][a-zA-Z]+(\s+[A-Z][a-zA-Z.]*){0,3}/gi, '$1: [name]')
    .replace(/\b(MRD|IP|UHID|MRN)\s*(no\.?|number|#)?\s*[:\-]?\s*[A-Z0-9\-/]{3,}/gi, '$1 [id]');
}

export const extractedCaseSchema = z.object({
  age: z.number().int().min(0).max(100).nullable().optional(),
  sex: z.enum(['M', 'F', 'O']).nullable().optional(),
  gcs: z.number().int().min(3).max(15).nullable().optional(),
  bloodGroup: z.enum(BLOOD_GROUPS).nullable().optional(),
  heightCm: z.number().min(30).max(230).nullable().optional(),
  weightKg: z.number().min(2).max(250).nullable().optional(),
  causeOfDeath: z.string().max(160).nullable().optional(),
  isMlc: z.boolean().nullable().optional(),
  flags: z.array(z.string().max(160)).max(12).optional(),
});
export type ExtractedCase = z.infer<typeof extractedCaseSchema>;

const CAUSES: [RegExp, string][] = [
  [/\b(rta|road traffic|accident|bike|two[- ]wheeler|motorcycle|collision)\b/i, 'Road traffic accident with traumatic brain injury'],
  [/\b(fall from height|fell from|fall)\b/i, 'Fall with traumatic brain injury'],
  [/\b(assault|head injury|tbi|traumatic brain)\b/i, 'Traumatic brain injury'],
  [/\b(ich|intracranial (haemorrhage|hemorrhage|bleed)|bleed|sah|subarachnoid|haemorrhagic stroke|hemorrhagic stroke)\b/i, 'Spontaneous intracranial haemorrhage'],
  [/\b(stroke|infarct|mca territory)\b/i, 'Ischaemic stroke with brain oedema'],
  [/\b(hypoxi|cardiac arrest|drowning|hanging)\w*/i, 'Hypoxic brain injury after cardiac arrest'],
  [/\b(tumou?r|glioma|mass lesion)\b/i, 'Primary brain tumour'],
];

/** Reads the common facts out of ICU notes with patterns. Used alone without Gemini, and to cross-check it. */
export function extractCaseRules(notes: string): ExtractedCase {
  const t = notes.replace(/\s+/g, ' ');
  const out: ExtractedCase = { flags: [] };
  const age = t.match(/\b(\d{1,3})\s*(?:y(?:rs?|ears?)?\b|yo\b|-year)/i) ?? t.match(/\bage[d:]?\s*(\d{1,3})\b/i) ?? t.match(/\b(\d{1,2})\s*\/\s*[MF]\b/);
  if (age && Number(age[1]) <= 100) out.age = Number(age[1]);
  const sex = t.match(/\b\d{1,3}\s*(?:y\w*)?\s*[\/,]?\s*(M|F)\b/) ?? t.match(/\b(male|female|man|woman|boy|girl)\b/i);
  if (sex) {
    const v = sex[1].toLowerCase();
    out.sex = v === 'm' || v === 'male' || v === 'man' || v === 'boy' ? 'M' : 'F';
  }
  const gcs = t.match(/\bgcs\s*(?:of|is|=|:)?\s*(\d{1,2})/i) ?? t.match(/\bE1\s*V\s*[1T]\s*M1\b/i);
  if (gcs) out.gcs = gcs[1] ? Math.max(3, Math.min(15, Number(gcs[1]))) : 3;
  const bg = t.match(/\b(AB|A|B|O)\s*(\+ve|-ve|\+|-|pos(?:itive)?|neg(?:ative)?)(?=[\s,.;)]|$)/i);
  if (bg) out.bloodGroup = `${bg[1].toUpperCase()}${/^(\+|pos|\+ve)/i.test(bg[2]) ? '+' : '-'}` as ExtractedCase['bloodGroup'];
  const h = t.match(/\b(\d{2,3})\s*cm\b/i);
  if (h) out.heightCm = Number(h[1]);
  const w = t.match(/\b(\d{1,3}(?:\.\d)?)\s*kg\b/i);
  if (w) out.weightKg = Number(w[1]);
  for (const [re, label] of CAUSES) if (re.test(t)) { out.causeOfDeath = label; break; }
  if (/\b(mlc|medico[- ]?legal|police|fir\b|rta|road traffic|assault|hanging|poison)/i.test(t)) out.isMlc = true;
  const flags: string[] = [];
  if (/\b(noradrenaline|norepinephrine|vasopressin|adrenaline|dopamine|inotrope)/i.test(t)) flags.push('On vasopressor or inotrope support');
  if (/\b(diabetes insipidus|\bDI\b|polyuria|desmopressin|ddavp)/i.test(t)) flags.push('Possible diabetes insipidus');
  if (/\bapn(o|oe)a test\b/i.test(t)) flags.push('Apnoea test mentioned: record it in the brainstem death tests');
  if (/\b(pupils?\s*(fixed|dilated|non[- ]?reactive)|no brainstem reflex)/i.test(t)) flags.push('Absent brainstem reflexes noted');
  const creat = t.match(/\bcreat(?:inine)?\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  if (creat) flags.push(`Creatinine ${creat[1]} mg/dL`);
  if (/\b(sepsis|septic|positive culture)/i.test(t)) flags.push('Infection or sepsis mentioned: check before allocation');
  if (/\b(hbsag|hcv|hiv)\s*(\+|positive|reactive)/i.test(t)) flags.push('Positive virology mentioned');
  out.flags = flags;
  return out;
}

/** Combines the model's answer with the rules: the model fills gaps, the rules catch obvious misses. */
export function mergeExtraction(rules: ExtractedCase, model: ExtractedCase | null): { fields: ExtractedCase; agreed: string[]; disagreed: string[] } {
  if (!model) return { fields: rules, agreed: [], disagreed: [] };
  const fields: ExtractedCase = { ...rules };
  const agreed: string[] = [];
  const disagreed: string[] = [];
  for (const k of ['age', 'sex', 'gcs', 'bloodGroup', 'heightCm', 'weightKg', 'causeOfDeath', 'isMlc'] as const) {
    const m = model[k];
    const r = rules[k];
    if (m === null || m === undefined) continue;
    if (r !== undefined && r !== null && String(r) !== String(m) && k !== 'causeOfDeath') disagreed.push(k);
    else if (r !== undefined && r !== null) agreed.push(k);
    (fields as Record<string, unknown>)[k] = m;
  }
  // Keep a rule flag only when the model has not already said the same thing in its own words.
  const SAME: [RegExp, RegExp][] = [
    [/vasopressor|inotrope/i, /noradrenaline|norepinephrine|vasopressin|adrenaline|dopamine|vasopressor|inotrope/i],
    [/diabetes insipidus/i, /diabetes insipidus|\bDI\b|polyuria|desmopressin/i],
    [/brainstem reflexes/i, /brainstem|pupil|reflex/i],
    [/creatinine/i, /creatinine|creat\b/i],
    [/infection|sepsis/i, /infection|sepsis|septic|culture/i],
    [/virology/i, /virology|hbsag|hcv|hiv/i],
    [/apnoea/i, /apnoea|apnea/i],
  ];
  const modelFlags = model.flags ?? [];
  const extra = (rules.flags ?? []).filter((rf) => {
    const pair = SAME.find(([r]) => r.test(rf));
    return !pair || !modelFlags.some((mf) => pair[1].test(mf));
  });
  fields.flags = [...new Set([...modelFlags, ...extra])].slice(0, 12);
  return { fields, agreed, disagreed };
}

// ===================================================================== 2. statutory form checks
export type Finding = { severity: 'ok' | 'warn' | 'error'; text: string };

/** Form 10: two tests by the same Board of four, at least 6 hours apart, nobody from the transplant team. */
export function checkForm10Record(tests: { test_no: number; performed_at: string | Date; result: string; board: string[] }[], boardRoles: Record<string, string[]>): Finding[] {
  const f: Finding[] = [];
  const t1 = tests.find((t) => t.test_no === 1);
  const t2 = tests.find((t) => t.test_no === 2);
  if (!t1 || !t2) {
    f.push({ severity: 'error', text: `${t1 ? 'The second' : 'The first'} brainstem death test is not recorded yet` });
    return f;
  }
  const gapH = (new Date(t2.performed_at).getTime() - new Date(t1.performed_at).getTime()) / 3600_000;
  f.push(gapH >= 6 ? { severity: 'ok', text: `Tests are ${gapH.toFixed(1)} hours apart (minimum 6)` } : { severity: 'error', text: `Tests are only ${gapH.toFixed(1)} hours apart; THOTA Rules require at least 6` });
  for (const t of [t1, t2]) if (t.result !== 'CONFIRMED') f.push({ severity: 'error', text: `Test ${t.test_no} did not confirm brainstem death` });
  for (const t of [t1, t2]) {
    const members = new Set(t.board);
    if (members.size < 4) f.push({ severity: 'error', text: `Test ${t.test_no} lists ${members.size} Board member(s); four are required` });
    const team = [...members].filter((u) => (boardRoles[u] ?? []).some((r) => r === 'TRANSPLANT_SURGEON' || r === 'TRANSPLANT_COORDINATOR'));
    if (team.length) f.push({ severity: 'error', text: `Test ${t.test_no} includes a member of the transplant team` });
  }
  if (new Set(t1.board).size >= 4 && [...t1.board].sort().join() !== [...t2.board].sort().join()) f.push({ severity: 'warn', text: 'The Board differs between the two tests; confirm this was approved' });
  if (f.every((x) => x.severity === 'ok')) f.push({ severity: 'ok', text: 'Four Board members on both tests, none from the transplant team' });
  return f;
}

/** Form 8: consent recorded by the person lawfully in possession of the body. */
export function checkForm8Record(family: Record<string, any>, organsOffered: string[]): Finding[] {
  const f: Finding[] = [];
  if (family?.decision !== 'GRANTED') {
    f.push({ severity: 'error', text: family?.decision ? `Family decision on the case is ${String(family.decision).toLowerCase()}` : 'Family consent is not recorded on the case' });
    return f;
  }
  f.push({ severity: 'ok', text: `Consent recorded from the ${String(family.relationship ?? 'family').toLowerCase()} on ${String(family.recordedAt ?? '').slice(0, 10)}` });
  if (!family.relationship) f.push({ severity: 'warn', text: 'Relationship of the person who consented is not recorded' });
  const consented = new Set<string>([...(family.organsConsented ?? []), ...(family.tissuesConsented ?? [])]);
  const beyond = organsOffered.filter((o) => !consented.has(o));
  f.push(beyond.length ? { severity: 'error', text: `Organs on the case without consent: ${beyond.join(', ').toLowerCase()}` } : { severity: 'ok', text: 'Every organ on the case is covered by the consent' });
  return f;
}

export const formReadingSchema = z.object({
  formType: z.string().max(40).nullable().optional(),
  donorAge: z.number().int().min(0).max(120).nullable().optional(),
  donorSex: z.string().max(10).nullable().optional(),
  test1At: z.string().max(40).nullable().optional(),
  test2At: z.string().max(40).nullable().optional(),
  boardMembers: z.array(z.object({ name: z.string().max(80), designation: z.string().max(80).nullable().optional(), signed: z.boolean().nullable().optional() })).max(10).optional(),
  consentingRelation: z.string().max(60).nullable().optional(),
  organsListed: z.array(z.string().max(40)).max(15).optional(),
  signaturesMissing: z.array(z.string().max(120)).max(10).optional(),
  illegible: z.array(z.string().max(120)).max(10).optional(),
});
export type FormReading = z.infer<typeof formReadingSchema>;

/** Compares what is written on the uploaded form with the case record. */
export function compareFormToRecord(read: FormReading, rec: { age: number; sex: string; tests: { test_no: number; performed_at: string | Date }[]; organs: string[] }, docType: string): Finding[] {
  const f: Finding[] = [];
  if (read.donorAge !== null && read.donorAge !== undefined) f.push(Math.abs(read.donorAge - rec.age) <= 1 ? { severity: 'ok', text: `Age on the form (${read.donorAge}) matches the case` } : { severity: 'error', text: `Age on the form is ${read.donorAge}, the case says ${rec.age}` });
  if (read.donorSex) {
    const s = read.donorSex.trim().toUpperCase()[0];
    if (s && s !== rec.sex) f.push({ severity: 'error', text: `Sex on the form (${read.donorSex}) differs from the case (${rec.sex})` });
  }
  if (docType === 'FORM_10_BRAIN_STEM_DEATH') {
    const times = [read.test1At, read.test2At].map((x) => (x ? new Date(x) : null));
    for (const [i, t] of times.entries()) {
      const recT = rec.tests.find((x) => x.test_no === i + 1);
      if (!t || Number.isNaN(t.getTime())) { f.push({ severity: 'warn', text: `Time of test ${i + 1} could not be read from the form` }); continue; }
      if (recT && Math.abs(t.getTime() - new Date(recT.performed_at).getTime()) > 60 * 60_000) f.push({ severity: 'error', text: `Test ${i + 1} time on the form (${t.toISOString().slice(0, 16).replace('T', ' ')}) differs from the recorded time by more than an hour` });
    }
    if (times[0] && times[1] && !Number.isNaN(times[0].getTime()) && !Number.isNaN(times[1].getTime())) {
      const gap = (times[1].getTime() - times[0].getTime()) / 3600_000;
      if (gap < 6) f.push({ severity: 'error', text: `The form shows the tests ${gap.toFixed(1)} hours apart; at least 6 are required` });
    }
    const signed = (read.boardMembers ?? []).filter((m) => m.signed !== false).length;
    f.push(signed >= 4 ? { severity: 'ok', text: `${signed} Board signatures found on the form` } : { severity: 'error', text: `Only ${signed} Board signature(s) found; four are required` });
  }
  if (docType === 'FORM_8_FAMILY_CONSENT') {
    if (!read.consentingRelation) f.push({ severity: 'warn', text: 'The relationship of the person consenting could not be read' });
    const listed = (read.organsListed ?? []).map((o) => o.toUpperCase());
    const missing = rec.organs.filter((o) => !listed.some((l) => l.includes(o.slice(0, 4))));
    if (listed.length && missing.length) f.push({ severity: 'error', text: `Organs offered on the case but not consented on the form: ${missing.join(', ').toLowerCase()}` });
  }
  for (const m of read.signaturesMissing ?? []) f.push({ severity: 'error', text: `Missing signature: ${m}` });
  for (const m of read.illegible ?? []) f.push({ severity: 'warn', text: `Hard to read: ${m}` });
  return f;
}

// ===================================================================== 3. blood stock forecast
export type DailyRow = { day: string; group: string; issued: number; collected: number };
export type GroupForecast = { group: string; now: number; minimum: number; perDayDemand: number; perDaySupply: number; expiring7d: number; projection: number[]; daysOfCover: number | null; stockOutDay: number | null; belowMinimumDay: number | null; risk: 'HIGH' | 'MEDIUM' | 'LOW' };

/**
 * Seven-day red cell projection per group: today's usable stock, plus expected collections, minus
 * expected issues (both learnt per weekday from the last eight weeks, so weekend dips show up),
 * minus units that will expire unused. Simple, explainable and robust on small numbers.
 */
export function forecastStock(history: DailyRow[], stock: Record<string, number>, expiring: Record<string, number[]>, groups: readonly string[], today = new Date(), minimum: Record<string, number> = {}): GroupForecast[] {
  const byGroup = new Map<string, DailyRow[]>();
  for (const r of history) byGroup.set(r.group, [...(byGroup.get(r.group) ?? []), r]);
  return groups.map((g) => {
    const rows = byGroup.get(g) ?? [];
    const weekday = (d: string) => new Date(`${d}T12:00:00`).getDay();
    const mean = (key: 'issued' | 'collected', wd: number) => {
      const xs = rows.filter((r) => weekday(r.day) === wd).map((r) => r[key]);
      const all = rows.map((r) => r[key]);
      // 8 weeks of the same weekday, shrunk towards the overall daily mean when data is thin
      const overall = all.length ? all.reduce((a, b) => a + b, 0) / Math.max(56, all.length) : 0;
      return xs.length ? (xs.reduce((a, b) => a + b, 0) + overall * 2) / (Math.max(8, xs.length) + 2) : overall;
    };
    let level = stock[g] ?? 0;
    const projection: number[] = [];
    let demand = 0;
    let supply = 0;
    const min = minimum[g] ?? 0;
    let stockOutDay: number | null = level <= 0 ? 0 : null;
    let belowMinimumDay: number | null = min > 0 && level < min ? 0 : null;
    for (let i = 1; i <= 7; i++) {
      const wd = new Date(today.getTime() + i * day).getDay();
      const d = mean('issued', wd);
      const s = mean('collected', wd);
      demand += d;
      supply += s;
      // First expiry, first out: units about to expire are issued first, so only the part of
      // today's expiring stock that demand will not use is lost.
      level = Math.max(0, level + s - d - Math.max(0, (expiring[g]?.[i - 1] ?? 0) - d));
      projection.push(Math.round(level * 10) / 10);
      if (stockOutDay === null && level < 1) stockOutDay = i;
      if (belowMinimumDay === null && min > 0 && level < min) belowMinimumDay = i;
    }
    const perDayDemand = demand / 7;
    const perDaySupply = supply / 7;
    const net = perDayDemand - perDaySupply;
    const daysOfCover = net > 0.05 ? Math.round(((stock[g] ?? 0) / net) * 10) / 10 : null;
    // HIGH: runs out within 3 days. MEDIUM: runs out this week, or drops below the centre's minimum level.
    const risk: GroupForecast['risk'] = stockOutDay !== null && stockOutDay <= 3 ? 'HIGH' : stockOutDay !== null || belowMinimumDay !== null || (daysOfCover !== null && daysOfCover < 7) ? 'MEDIUM' : 'LOW';
    return { group: g, now: stock[g] ?? 0, minimum: min, belowMinimumDay, perDayDemand: Math.round(perDayDemand * 100) / 100, perDaySupply: Math.round(perDaySupply * 100) / 100, expiring7d: (expiring[g] ?? []).reduce((a, b) => a + b, 0), projection, daysOfCover, stockOutDay, risk };
  });
}

/** Turns the forecast into actions a blood centre officer can take today. */
export function forecastActions(f: GroupForecast[], donorsByDistrict: { district: string; group: string; eligible: number }[], homeDistrict: string) {
  const out: { kind: 'APPEAL' | 'CAMP' | 'TRANSFER'; group?: string; groups?: string[]; district?: string; text: string }[] = [];
  const high = f.filter((x) => x.risk === 'HIGH');
  const medium = f.filter((x) => x.risk === 'MEDIUM');
  const when = (d: number | null) => (d === 0 ? 'today' : `in ${d} day${d === 1 ? '' : 's'}`);
  for (const g of high) {
    const local = donorsByDistrict.find((d) => d.district === homeDistrict && d.group === g.group)?.eligible ?? 0;
    out.push(local >= 3
      ? { kind: 'APPEAL', group: g.group, district: homeDistrict, text: `${g.group} could run out ${when(g.stockOutDay)}. ${local} eligible ${g.group} donors in ${homeDistrict} can be asked today.` }
      : { kind: 'TRANSFER', group: g.group, text: `${g.group} could run out ${when(g.stockOutDay)} and few eligible local donors are available. Ask another blood centre for a transfer.` });
  }
  const campGroups = [...high, ...medium].map((x) => x.group);
  if (campGroups.length >= 2) {
    const score = new Map<string, number>();
    for (const d of donorsByDistrict) if (campGroups.includes(d.group)) score.set(d.district, (score.get(d.district) ?? 0) + d.eligible);
    const best = [...score.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] > 0) out.push({ kind: 'CAMP', groups: campGroups, district: best[0], text: `${campGroups.join(', ')} are trending down. ${best[0]} has the most donors of these groups who can give this week (${best[1]}): schedule a camp there.` });
    else out.push({ kind: 'CAMP', groups: campGroups, district: homeDistrict, text: `${campGroups.join(', ')} are trending down and few registered donors of these groups can give this week. Hold a camp in ${homeDistrict} to recruit new donors.` });
  }
  return out;
}

// ===================================================================== 4. daily briefing
export type BriefingFact = { key: string; n: number; text: string; link: string; tone: 'danger' | 'warn' | 'info' };

/** "organ offer(s)" → "organ offer" / "organ offers"; "family(ies)" → "family" / "families". */
export function plural(text: string, n: number) {
  return text.replace(/(\w*?)y\(ies\)/g, (_, w) => (n === 1 ? `${w}y` : `${w}ies`)).replace(/\((s|es)\)/g, (_, suf) => (n === 1 ? '' : suf));
}

/** The briefing without a language model: the facts in priority order, written plainly. */
export function briefingFallback(name: string, facts: BriefingFact[]) {
  const active = facts.filter((f) => f.n > 0);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  if (!active.length) return { headline: `${greet}, ${name.split(' ')[0]}. Nothing needs your attention right now.`, bullets: [] as { text: string; link: string }[] };
  const urgent = active.filter((f) => f.tone === 'danger');
  return {
    headline: `${greet}, ${name.split(' ')[0]}. ${urgent.length ? `${urgent.length} urgent item${urgent.length > 1 ? 's' : ''} first.` : `${active.length} item${active.length > 1 ? 's' : ''} to look at.`}`,
    bullets: active.slice(0, 6).map((f) => ({ text: `${f.n} ${plural(f.text, f.n)}`, link: f.link })),
  };
}
