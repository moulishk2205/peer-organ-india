import { Router, type Request } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, HttpError, notFound, parse } from '../lib/errors.js';
import { actorOf, assertOrgAccess, hasPerm, isStateWide, requireAuth, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { allowCall, documentReadingAllowed, generate, llmEnabled, LlmError, llmModel, parseJson, redact } from '../integrations/gemini.js';
import { navFor } from '../ai/knowledge.js';
import {
  briefingFallback, checkForm10Record, checkForm8Record, compareFormToRecord, extractCaseRules, extractedCaseSchema, formReadingSchema, mergeExtraction, scrubNames,
  type BriefingFact, type ExtractedCase, type Finding,
} from '../ai/assist.js';
import { workspaceCounts } from './analytics.js';

/**
 * AI assist features: ICU notes → donor-case form, statutory form checker, and the daily briefing.
 * Each one works without Gemini (rules only) and gets better with it. People confirm every result.
 */
export const aiAssistRouter = Router();
const key = (req: Request) => req.user?.id ?? `ip:${req.ip}`;

// ===================================================================== ICU notes → donor case
aiAssistRouter.post('/extract-case', requireAuth, requireStaff, requirePerm('donor.create'), async (req, res) => {
  const { notes } = parse(z.object({ notes: z.string().min(10).max(4000) }), req.body);
  if (!allowCall(`extract:${key(req)}`, 15)) throw new HttpError(429, 'Please wait a moment before extracting again.', 'RATE_LIMITED');
  // Names and record numbers never leave the server; the form keeps them local.
  const clean = redact(scrubNames(notes));
  const rules = extractCaseRules(clean);
  let model: ExtractedCase | null = null;
  let source: 'gemini' | 'rules' = 'rules';
  let notice: string | null = null;
  if (llmEnabled()) {
    const system = `You read free-text ICU notes about a ventilated patient who may be a potential organ donor in India, and fill a structured form.
Only use what is written. If something is not stated, return null. Never guess blood group, age or GCS.
"causeOfDeath" is a short clinical phrase for the cause of irreversible brain injury (e.g. "Road traffic accident with traumatic brain injury", "Spontaneous intracranial haemorrhage").
"isMlc" is true for road accidents, assault, falls under suspicious circumstances, burns, poisoning, hanging, or when police are involved.
"flags" lists up to 8 short facts a coordinator must notice: vasopressors, diabetes insipidus, infections, positive virology, abnormal organ function, missing tests.
Return JSON: {"age": int|null, "sex": "M"|"F"|"O"|null, "gcs": int|null, "bloodGroup": "O+"|"O-"|"A+"|"A-"|"B+"|"B-"|"AB+"|"AB-"|null, "heightCm": number|null, "weightKg": number|null, "causeOfDeath": string|null, "isMlc": boolean|null, "flags": string[]}`;
    try {
      const raw = await generate({ feature: 'extract_case', actor: actorOf(req), system, turns: [{ role: 'user', text: clean }], json: true, maxTokens: 3000, temperature: 0 });
      const parsed = extractedCaseSchema.safeParse(parseJson(raw));
      if (parsed.success) { model = parsed.data; source = 'gemini'; } else notice = 'The AI reply was not usable, so only pattern matching was used.';
    } catch (e) {
      notice = e instanceof LlmError ? 'The AI service is unavailable, so only pattern matching was used.' : 'The AI reply was not usable, so only pattern matching was used.';
    }
  } else notice = 'Generative AI is not configured; values were read with pattern matching.';
  const merged = mergeExtraction(rules, model);
  await audit(actorOf(req), 'ai.extract_case', null, null, { source, fields: Object.keys(merged.fields).filter((k) => k !== 'flags' && (merged.fields as any)[k] != null).length });
  res.json({ ...merged, source, model: source === 'gemini' ? llmModel() : null, notice, sentText: clean });
});

// ===================================================================== statutory form checker
aiAssistRouter.post('/check-form', requireAuth, requireStaff, requirePerm('document.verify', 'document.upload', 'donor.read'), async (req, res) => {
  const { documentId } = parse(z.object({ documentId: z.string().uuid() }), req.body);
  const doc = await db.one<any>(`SELECT * FROM documents WHERE id = $1`, [documentId]);
  if (!doc) throw notFound('Document');
  if (doc.entity_type !== 'donor_case' || !['FORM_10_BRAIN_STEM_DEATH', 'FORM_8_FAMILY_CONSENT'].includes(doc.doc_type)) throw badRequest('The checker reads Form 10 (brainstem death) and Form 8 (family consent) on donor cases');
  const c = await db.one<any>(`SELECT * FROM donor_cases WHERE id = $1`, [doc.entity_id]);
  if (!c) throw notFound('Case');
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  if (!allowCall(`form:${key(req)}`, 10)) throw new HttpError(429, 'Please wait a moment before checking again.', 'RATE_LIMITED');

  const tests = await db.query<any>(`SELECT test_no, performed_at, result, board FROM brain_death_tests WHERE case_id = $1 ORDER BY test_no`, [c.id]);
  const members = [...new Set(tests.flatMap((t) => t.board as string[]))];
  const roles = Object.fromEntries((await db.query<any>(`SELECT id, roles FROM users WHERE id = ANY($1)`, [members])).map((u) => [u.id, u.roles]));
  const organs = (await db.query<any>(`SELECT organ FROM case_organs WHERE case_id = $1`, [c.id])).map((o) => o.organ);
  const record: Finding[] = doc.doc_type === 'FORM_10_BRAIN_STEM_DEATH' ? checkForm10Record(tests, roles) : checkForm8Record(c.family ?? {}, organs);

  let reading: { read: boolean; reason?: string; extracted?: unknown; findings: Finding[]; model?: string } = { read: false, findings: [] };
  if (!llmEnabled()) reading.reason = 'Generative AI is not configured, so only the case record was checked.';
  else if (!documentReadingAllowed()) reading.reason = 'Reading uploaded forms is switched off on this server (it sends identifiable content to the AI service). Only the case record was checked.';
  else if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(doc.mime)) reading.reason = `This file type (${doc.mime}) cannot be read.`;
  else {
    const file = path.join(config.storageDir, path.basename(doc.storage_key));
    if (!fs.existsSync(file)) reading.reason = 'The file is missing from storage.';
    else {
      const system = `You read a scanned Indian statutory transplant form (THOTA Rules 2014): Form 10 (certificate of brain-stem death by the Board of Medical Experts) or Form 8 (declaration and consent by the person lawfully in possession of the body).
Extract only what is written. Use null when absent or unreadable; list unreadable items in "illegible" and missing signatures in "signaturesMissing" by ROLE only (e.g. "Neurologist", "Person giving consent"), never by name.
Times: ISO 8601 with +05:30 if a date and time are written. Return JSON:
{"formType": string|null, "donorAge": int|null, "donorSex": string|null, "test1At": string|null, "test2At": string|null, "boardMembers": [{"name": string, "designation": string|null, "signed": boolean|null}], "consentingRelation": string|null, "organsListed": string[], "signaturesMissing": string[], "illegible": string[]}`;
      try {
        const raw = await generate({
          feature: 'check_form', actor: actorOf(req), system, json: true, maxTokens: 4000, temperature: 0,
          turns: [{ role: 'user', text: `This upload is filed as ${doc.doc_type}.`, files: [{ mimeType: doc.mime, data: fs.readFileSync(file).toString('base64') }] }],
        });
        const parsed = formReadingSchema.safeParse(parseJson(raw));
        if (!parsed.success) reading.reason = 'The form could not be read reliably. Check it by hand.';
        else {
          // Names read from the form are used for comparison only and are not stored or returned.
          const { boardMembers, ...rest } = parsed.data;
          // Belt and braces: strip any personal name the model still put into free-text lists.
          const clean = (xs?: string[]) => (xs ?? []).map((x) => redact(scrubNames(x)).replace(/\[name\]\s*\(?([^)]*)\)?/g, (_, r) => r.trim() || 'a Board member'));
          const safe = { ...parsed.data, signaturesMissing: clean(parsed.data.signaturesMissing), illegible: clean(parsed.data.illegible) };
          reading = { read: true, model: llmModel(), extracted: { ...rest, signaturesMissing: safe.signaturesMissing, illegible: safe.illegible, boardMembers: (boardMembers ?? []).map((m) => ({ designation: m.designation ?? null, signed: m.signed ?? null })) }, findings: compareFormToRecord(safe, { age: c.age, sex: c.sex, tests, organs }, doc.doc_type) };
        }
      } catch {
        reading.reason = 'The AI service is unavailable right now; only the case record was checked.';
      }
    }
  }
  const all = [...record, ...reading.findings];
  const errors = all.filter((f) => f.severity === 'error').length;
  await audit(actorOf(req), 'ai.check_form', 'document', doc.id, { docType: doc.doc_type, read: reading.read, errors });
  res.json({ docType: doc.doc_type, record, reading, summary: errors ? `${errors} problem${errors > 1 ? 's' : ''} to resolve before verification` : 'No problems found. A person must still verify the original.' });
});

// ===================================================================== daily briefing
const cache = new Map<string, { at: number; body: unknown }>();

async function briefingFacts(req: Request): Promise<BriefingFact[]> {
  const roles = req.user!.roles;
  const has = (...r: string[]) => roles.some((x) => r.includes(x));
  const all = isStateWide(req);
  const org = req.user!.orgId;
  const facts: BriefingFact[] = [];
  const add = (on: boolean, f: BriefingFact) => { if (on) facts.push(f); };
  const one = async (sql: string, p: unknown[]) => (await db.one<{ n: number }>(sql, p))?.n ?? 0;
  if (!has('BLOOD_BANK_OFFICER') || roles.length > 1) {
    const w = await workspaceCounts(req);
    const nearLimit = await one(
      `SELECT count(*)::int AS n FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id WHERE co.status IN ('ALLOCATING','ACCEPTED','RETRIEVED','IN_TRANSIT') AND co.quality->>'viabilityAlert' IN ('low','expired') AND ($1::boolean OR dc.hospital_id = $2 OR co.hospital_id = $2)`,
      [all, org],
    );
    const newCases = await one(`SELECT count(*)::int AS n FROM donor_cases WHERE created_at > now() - interval '24 hours' AND ($1::boolean OR hospital_id = $2)`, [all, org]);
    add(true, { key: 'viability', n: nearLimit, text: 'organ(s) close to or past their viability time limit', link: '/staff/logistics', tone: 'danger' });
    add(has('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'SOTTO_OFFICER'), { key: 'offers', n: w.pendingOffers, text: 'organ offer(s) waiting for a decision', link: '/staff/offers', tone: 'danger' });
    add(has('HLA_LAB', 'TRANSPLANT_COORDINATOR'), { key: 'xm', n: w.pendingCrossmatches, text: 'crossmatch(es) waiting for a result', link: '/staff/offers', tone: 'danger' });
    add(has('ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD', 'TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'), { key: 'tests', n: w.awaitingTests, text: 'potential donor(s) awaiting brainstem death tests', link: '/staff/cases', tone: 'warn' });
    add(has('TRANSPLANT_COORDINATOR'), { key: 'consent', n: w.awaitingConsent, text: 'family(ies) to counsel for consent', link: '/staff/cases', tone: 'warn' });
    add(true, { key: 'sign', n: w.pendingSignatures, text: 'form(s) waiting for your signature', link: '/staff', tone: 'danger' });
    add(true, { key: 'new', n: newCases, text: 'new potential donor case(s) in the last 24 hours', link: '/staff/cases', tone: 'info' });
    add(has('LOGISTICS', 'TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'), { key: 'transit', n: w.inTransit, text: 'organ(s) between acceptance and transplant', link: '/staff/logistics', tone: 'info' });
    add(has('TRANSPLANT_COORDINATOR', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER'), { key: 'approvals', n: w.pendingApprovals, text: "action(s) waiting for a second person's approval", link: '/staff/approvals', tone: 'warn' });
    add(has('TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'), { key: 'updates', n: w.pendingUpdates, text: 'patient or family update(s) waiting for approval', link: '/staff/updates', tone: 'info' });
    add(all, { key: 'escalated', n: w.escalated, text: 'organ(s) escalated to the regional or national network', link: '/staff/cases', tone: 'danger' });
    add(all, { key: 'flags', n: w.openFlags, text: 'open integrity flag(s)', link: '/staff/admin/flags', tone: 'warn' });
    add(has('HOSPITAL_ADMIN', 'SOTTO_OFFICER'), { key: 'bg', n: w.unreviewedBreakGlass, text: 'emergency access use(s) to review', link: '/staff/admin/break-glass', tone: 'warn' });
  }
  if (has('BLOOD_BANK_OFFICER', 'SOTTO_OFFICER')) {
    const scope = all ? 'true' : `bank_id = '${org}'`;
    add(true, { key: 'excursion', n: await one(`SELECT count(*)::int AS n FROM blood_storage_excursions WHERE status = 'OPEN' AND ${scope}`, []), text: 'blood storage temperature excursion(s) to decide on', link: '/staff/blood?tab=storage', tone: 'danger' });
    add(true, { key: 'xmpending', n: await one(`SELECT count(*)::int AS n FROM blood_requests WHERE crossmatch_pending AND ${scope}`, []), text: 'emergency blood release(s) awaiting crossmatch', link: '/staff/blood?tab=requests', tone: 'danger' });
    add(true, { key: 'bloodreq', n: await one(`SELECT count(*)::int AS n FROM blood_requests WHERE status IN ('PENDING','PARTIAL') AND (${all} OR bank_id = $1 OR bank_id IS NULL)`, [org]), text: 'hospital blood request(s) open', link: '/staff/blood?tab=requests', tone: 'warn' });
    add(true, { key: 'lookback', n: await one(`SELECT count(*)::int AS n FROM blood_lookbacks WHERE status = 'OPEN' AND ${scope}`, []), text: 'open blood lookback(s)', link: '/staff/blood?tab=lookback', tone: 'warn' });
  }
  if (has('TRANSPLANT_COORDINATOR', 'HOSPITAL_ADMIN')) {
    add(true, { key: 'lbfollow', n: await one(`SELECT count(*)::int AS n FROM blood_lookback_items WHERE hospital_id = $1 AND action = 'RECIPIENT_FOLLOW_UP' AND acknowledged_at IS NULL`, [org]), text: 'patient(s) to follow up after a blood lookback', link: '/staff/blood?tab=lookback', tone: 'danger' });
  }
  const order = { danger: 0, warn: 1, info: 2 };
  return facts.sort((a, b) => order[a.tone] - order[b.tone] || b.n - a.n);
}

aiAssistRouter.get('/briefing', requireAuth, requireStaff, async (req, res) => {
  const refresh = req.query.refresh === '1';
  const lang: 'en' | 'ta' = req.query.lang === 'ta' ? 'ta' : 'en';
  const ck = `${req.user!.id}:${lang}`;
  const hit = cache.get(ck);
  if (hit && !refresh && Date.now() - hit.at < 15 * 60_000) return void res.json(hit.body);
  const facts = await briefingFacts(req);
  const name = (await db.one<{ name: string }>('SELECT name FROM users WHERE id = $1', [req.user!.id]))?.name ?? 'there';
  const first = name.replace(/^(Dr|Insp|Mr|Ms|Mrs|Justice \(Retd\))\.?\s+/, '').split(' ')[0];
  const fallback = briefingFallback(first, facts);
  let body: any = { ...fallback, firstName: first, source: 'rules', generatedAt: new Date().toISOString(), facts };
  const active = facts.filter((f) => f.n > 0);
  if (llmEnabled() && active.length && (refresh ? allowCall(`brief:${ck}`, 4) : true)) {
    const allowed = new Set(navFor('STAFF', req.user!.roles).map((n) => n.to.split('?')[0]).concat(['/staff/blood']));
    const system = `You write the start-of-shift briefing for a ${req.user!.roles.map((r) => r.toLowerCase().replace(/_/g, ' ')).join(' / ')} on a state organ and blood transplant network in India.
Use ONLY the counts given. Lead with what is most time-critical (organ viability, pending offers, blood safety). Calm, direct, no exclamation marks, no invented numbers, no names of patients.
Write the headline and bullets in ${lang === 'ta' ? 'Tamil (Tamil script, simple words; keep numbers as digits and keep acronyms such as ICU, HLA or SOTTO in English)' : 'English'}.
Return JSON: {"headline": string (one sentence, max 160 chars, starting with a greeting that uses the first name "${first}"), "bullets": [{"text": string (max 120 chars, include the number), "link": string (copy the link of the fact it is about)}] (max 5, most urgent first)}`;
    try {
      const raw = await generate({ feature: 'briefing', actor: actorOf(req), system, turns: [{ role: 'user', text: JSON.stringify(active.map(({ n, text, link, tone }) => ({ n, text, link, urgency: tone }))) }], json: true, maxTokens: 2500, temperature: 0.3 });
      const out = parseJson<{ headline?: string; bullets?: { text?: string; link?: string }[] }>(raw);
      const bullets = (out.bullets ?? [])
        .filter((b) => b.text && b.link && allowed.has(String(b.link).split('?')[0]))
        .slice(0, 5)
        .map((b) => ({ text: redact(String(b.text)).slice(0, 160), link: String(b.link) }));
      if (out.headline && bullets.length) body = { headline: redact(String(out.headline)).slice(0, 200), bullets, firstName: first, source: 'gemini', model: llmModel(), generatedAt: new Date().toISOString(), facts };
    } catch {
      /* keep the rule-based briefing */
    }
  }
  cache.set(ck, { at: Date.now(), body });
  res.json(body);
});

export const _forTests = { clearBriefingCache: () => cache.clear(), hasPerm };
