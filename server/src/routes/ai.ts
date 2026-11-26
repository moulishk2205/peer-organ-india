import { Router, type Request } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { badRequest, forbidden, HttpError, notFound, parse } from '../lib/errors.js';
import { actorOf, assertOrgAccess, hasPerm, isStateWide, requireAuth, requirePerm, requireStaff } from '../auth/session.js';
import { allowCall, generate, llmEnabled, llmModel, LlmError, parseJson, redact } from '../integrations/gemini.js';
import { KNOWLEDGE, navFor } from '../ai/knowledge.js';
import { buildInsights } from '../ai/insights.js';
import { predictGraft, FEATURE_LABELS } from '../ai/features.js';
import { buildContext } from '../allocation/service.js';
import { manualSchema, ruleChecks } from './allocation.js';
import { ageYears, hlaMismatches, yearsSince } from '../domain/medical.js';
import { estimate } from '../domain/logistics.js';

export const aiRouter = Router();

const LANG = { en: 'English', ta: 'Tamil' } as const;
const fail = (e: unknown) => {
  if (e instanceof LlmError) throw new HttpError(503, e.message, 'AI_UNAVAILABLE');
  throw e;
};
const limitKey = (req: Request) => req.user?.id ?? `ip:${req.ip}`;

aiRouter.get('/status', (_req, res) => {
  res.json({ enabled: llmEnabled(), model: llmEnabled() ? llmModel() : null, provider: 'Google Gemini' });
});

// ---------------------------------------------------------------- assistant
/**
 * Navigation & help assistant for everyone (public visitors, citizens, staff). It knows the
 * platform from a curated knowledge base, the user's role and (for staff) their workload counts.
 * It can suggest navigation actions, but only to pages that the user is allowed to open.
 */
aiRouter.post('/assistant', async (req, res) => {
  const b = parse(
    z.object({
      messages: z.array(z.object({ role: z.enum(['user', 'model']), text: z.string().min(1).max(2000) })).min(1).max(16),
      page: z.string().max(200).default('/'),
      lang: z.enum(['en', 'ta']).default('en'),
    }),
    req.body,
  );
  if (!allowCall(limitKey(req), req.user ? 30 : 10)) throw new HttpError(429, 'You are sending messages quickly — please wait a moment.', 'RATE_LIMITED');
  const u = req.user;
  const kind = !u ? 'ANON' : u.kind;
  const roles = u?.roles ?? [];
  const nav = navFor(kind as 'ANON' | 'CITIZEN' | 'STAFF', roles);

  let context = `The user is ${kind === 'ANON' ? 'a member of the public who is not signed in' : kind === 'CITIZEN' ? 'a signed-in citizen' : `a signed-in staff member with roles: ${roles.join(', ')}`}. They are currently on page "${b.page}".`;
  if (u?.kind === 'STAFF') {
    const all = isStateWide(req);
    const org = u.orgId;
    const n = async (sql: string, p: unknown[] = []) => (await db.one<{ n: number }>(sql, p))?.n ?? 0;
    const counts = {
      pendingOffersForTheirHospital: await n(`SELECT count(*)::int AS n FROM offers WHERE status = 'PENDING' AND ($1::boolean OR hospital_id = $2)`, [all, org]),
      openDonorCases: await n(`SELECT count(*)::int AS n FROM donor_cases WHERE stage NOT IN ('CLOSED','NOT_PROCEEDING') AND ($1::boolean OR hospital_id = $2)`, [all, org]),
      approvalsWaiting: await n(`SELECT count(*)::int AS n FROM approvals WHERE status = 'PENDING' AND requested_by <> $3 AND ($1::boolean OR org_scope = $2)`, [all, org, u.id]),
      updatesAwaitingApproval: await n(`SELECT count(*)::int AS n FROM citizen_updates WHERE status = 'DRAFT' AND ($1::boolean OR hospital_id = $2)`, [all, org]),
      organsInTransit: await n(`SELECT count(*)::int AS n FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id WHERE co.status IN ('ACCEPTED','RETRIEVED','IN_TRANSIT') AND ($1::boolean OR dc.hospital_id = $2 OR co.hospital_id = $2)`, [all, org]),
    };
    context += ` Their current workload (counts only): ${JSON.stringify(counts)}.`;
  }
  if (u?.kind === 'CITIZEN') {
    const me = await db.one<any>('SELECT phone, abha_id FROM users WHERE id = $1', [u.id]);
    const has = {
      activePledge: !!(await db.one(`SELECT 1 FROM pledges WHERE user_id = $1 AND status = 'ACTIVE'`, [u.id])),
      onWaitingList: !!(await db.one(`SELECT 1 FROM recipients WHERE linked_user_id = $1 OR (phone IS NOT NULL AND phone = $2)`, [u.id, me?.phone])),
      livingDonor: !!(await db.one(`SELECT 1 FROM living_pairs WHERE donor_phone = $1`, [me?.phone])),
      donorFamily: !!(await db.one(`SELECT 1 FROM donor_cases WHERE family->>'consenterPhone' = $1`, [me?.phone])),
      identityVerified: u.identityVerified,
    };
    context += ` What applies to them (yes/no only): ${JSON.stringify(has)}.`;
  }

  const system = `You are "Jeevan", the in-app assistant of Peer Organ India. Be warm, concise and precise; families may be grieving or anxious.
ANSWER IN ${LANG[b.lang]} (use simple words; keep medical terms in English in brackets when helpful).
Use ONLY the knowledge below and the context. If something is not covered, say so and suggest who to ask (their transplant coordinator, the hospital, or SOTTO).
Hard rules:
- You cannot see or change any patient, donor or case record. Never claim to.
- Never give personal medical advice or predict someone's chance of getting an organ; refer clinical questions to the treating team.
- Never suggest choosing or excluding donors/recipients by religion, caste, gender, income or anything non-medical; explain the law kindly if asked.
- Never ask for or repeat Aadhaar, phone numbers, passwords or OTPs.
- You may suggest up to 3 navigation actions, but ONLY using these exact paths the user may open:
${nav.map((n) => `  ${n.to} — ${n.label}`).join('\n')}
- Keep replies under 140 words unless the user asks for detail. Use short paragraphs or bullet points.
Respond as JSON: {"reply": string (markdown allowed: **bold**, bullet lists), "actions": [{"label": string, "to": string}]}.

CONTEXT: ${context}

KNOWLEDGE:
${KNOWLEDGE}`;

  try {
    const raw = await generate({
      feature: 'assistant',
      actor: actorOf(req),
      system,
      turns: b.messages.map((m) => ({ role: m.role, text: m.role === 'user' ? redact(m.text) : m.text })),
      json: true,
      maxTokens: b.lang === 'en' ? 1200 : 3000,
      temperature: 0.4,
    });
    let out: { reply: string; actions?: { label: string; to: string }[] };
    try {
      out = parseJson(raw);
    } catch {
      // Truncated or malformed JSON: recover the reply text if possible.
      const m = raw.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)/);
      let text = raw;
      if (m) {
        try {
          text = JSON.parse(`"${m[1]}"`);
        } catch {
          text = m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
        }
      }
      out = { reply: text, actions: [] };
    }
    const allowed = new Set(nav.map((n) => n.to));
    const actions = (out.actions ?? []).filter((a) => a && typeof a.to === 'string' && allowed.has(a.to)).slice(0, 3);
    res.json({ reply: String(out.reply ?? '').slice(0, 4000), actions });
  } catch (e) {
    fail(e);
  }
});

// ---------------------------------------------------------------- match review
type Facts = { organ: string; donor: any; recipient: any; citHours: number; mm: any; checks: any[]; ai: any; insights: any[]; rank?: any; nonUtilRisk?: number | null };

/** Builds a de-identified fact sheet (no names, IDs, hospitals or dates) for the review prompt. */
function factSheet(f: Facts) {
  return {
    organ: f.organ,
    donor: { age: f.donor.age, sex: f.donor.sex, bloodGroup: f.donor.bloodGroup, weightKg: f.donor.weightKg ?? null, creatinine: f.donor.creatinine ?? null, diabetes: !!f.donor.diabetes, hypertension: !!f.donor.hypertension, causeOfDeath: f.donor.causeOfDeath ?? null, hcvPositive: !!f.donor.hcvPositive },
    recipient: { age: f.recipient.age, sex: f.recipient.sex, bloodGroup: f.recipient.bloodGroup, weightKg: f.recipient.weightKg ?? null, cpraPercent: f.recipient.cpra ?? 0, yearsOnDialysis: f.recipient.dialysisYears ?? 0, diabetes: !!f.recipient.diabetes, meld: f.recipient.meld ?? null, previousTransplants: f.recipient.prevTransplants ?? 0, urgencyStatus: f.recipient.urgencyStatus ?? null },
    expectedColdIschaemiaHours: +f.citHours.toFixed(1),
    hlaMismatches: f.mm,
    ruleChecks: f.checks.map((c) => ({ rule: c.rule, result: c.info ? 'info' : c.warn ? 'caution' : c.pass ? 'pass' : 'FAIL', detail: c.detail })),
    xgboost: f.ai ? { predictedOneYearGraftSurvival: f.ai.probability, topFactors: f.ai.contributions.map((c: any) => ({ factor: FEATURE_LABELS[c.feature] ?? c.feature, value: c.value, effectOnProbability: c.effect })) } : null,
    ruleBasedInsights: f.insights.map((i) => `${i.kind.toUpperCase()}: ${i.title}`),
    allocationRanking: f.rank ?? null,
    organNonUtilisationRisk: f.nonUtilRisk ?? null,
  };
}

async function gatherFacts(req: Request, body: any): Promise<Facts> {
  if (body.offerId) {
    const f = await db.one<any>(
      `SELECT f.hospital_id, f.recipient_id, co.organ, co.non_util_risk, dc.age, dc.sex, dc.blood_group, dc.weight_kg, dc.height_cm, dc.hla, dc.virology, dc.labs, dc.comorbidities, dc.cause_of_death,
              r.dob, r.sex AS rsex, r.blood_group AS rbg, r.hla AS rhla, r.unacceptable_antigens, r.cpra, r.weight_kg AS rweight, r.dialysis_start, r.urgency, r.clinical, ar.ranked
         FROM offers f JOIN case_organs co ON co.id = f.case_organ_id JOIN donor_cases dc ON dc.id = co.case_id JOIN recipients r ON r.id = f.recipient_id JOIN allocation_runs ar ON ar.id = f.run_id WHERE f.id = $1`,
      [body.offerId],
    );
    if (!f) throw notFound('Offer');
    if (!isStateWide(req) && f.hospital_id !== req.user!.orgId) throw forbidden('This offer belongs to another hospital');
    const entry = (f.ranked as any[]).find((x) => x.recipientId === f.recipient_id);
    const donor = { age: f.age, sex: f.sex, bloodGroup: f.blood_group, weightKg: f.weight_kg, heightCm: f.height_cm, hla: f.hla, creatinine: f.labs?.creatinine, diabetes: f.comorbidities?.diabetes, hypertension: f.comorbidities?.hypertension, causeOfDeath: f.cause_of_death, hcvPositive: (f.virology?.hcv ?? '').startsWith('POS') };
    const recipient = { age: ageYears(f.dob), sex: f.rsex, bloodGroup: f.rbg, hla: f.rhla, cpra: f.cpra, weightKg: f.rweight, dialysisYears: f.dialysis_start ? +yearsSince(f.dialysis_start).toFixed(1) : 0, diabetes: f.clinical?.diabetes, meld: f.urgency?.meld, prevTransplants: f.clinical?.prevTransplants, urgencyStatus: f.urgency?.status };
    const checks = ruleChecks(f.organ, donor, recipient, f.unacceptable_antigens ?? []);
    const cit = entry?.expectedCitHours ?? 0;
    const ai = entry?.ai ?? predictGraft(f.organ, donor, recipient, cit);
    return {
      organ: f.organ, donor, recipient, citHours: cit, mm: hlaMismatches(donor.hla ?? {}, recipient.hla ?? {}), checks, ai,
      insights: buildInsights({ organ: f.organ, donor, recipient, citHours: cit, ai, compatible: true, nonUtilRisk: f.non_util_risk }),
      rank: entry ? { rank: entry.rank, tier: entry.tierLabel, totalPoints: entry.total, pointsBreakdown: entry.breakdown } : null,
      nonUtilRisk: f.non_util_risk,
    };
  }
  if (body.caseOrganId && body.recipientId) {
    const { row, ctx } = await buildContext(body.caseOrganId);
    await assertOrgAccess(req, row.donor_hospital_id, 'donor_case', row.case_id);
    const r = await db.one<any>('SELECT * FROM recipients WHERE id = $1', [body.recipientId]);
    if (!r) throw notFound('Recipient');
    if (r.organ !== row.organ) throw badRequest('Recipient is listed for a different organ');
    const h = await db.one<any>('SELECT lat, lng FROM organizations WHERE id = $1', [r.hospital_id]);
    const cit = ctx.hoursSinceClamp + (ctx.hoursSinceClamp ? 0 : 2) + estimate(ctx.donorHospital, h).best.etaMinutes / 60;
    const recipient = { age: ageYears(r.dob), sex: r.sex, bloodGroup: r.blood_group, hla: r.hla, cpra: r.cpra, weightKg: r.weight_kg, dialysisYears: r.dialysis_start ? +yearsSince(r.dialysis_start).toFixed(1) : 0, diabetes: r.clinical?.diabetes, meld: r.urgency?.meld, prevTransplants: r.clinical?.prevTransplants, urgencyStatus: r.urgency?.status };
    const checks = ruleChecks(row.organ, ctx.donor, recipient, r.unacceptable_antigens ?? []);
    const compatible = !checks.some((c: any) => !c.pass && !c.warn && !c.info);
    const ai = predictGraft(row.organ, ctx.donor, recipient, cit);
    return { organ: row.organ, donor: ctx.donor, recipient, citHours: cit, mm: hlaMismatches(ctx.donor.hla ?? {}, r.hla ?? {}), checks, ai, insights: buildInsights({ organ: row.organ, donor: ctx.donor, recipient, citHours: cit, ai, compatible, nonUtilRisk: row.non_util_risk }), nonUtilRisk: row.non_util_risk };
  }
  const m = parse(manualSchema, body.manual);
  const checks = ruleChecks(m.organ, m.donor, m.recipient, m.recipient.unacceptableAntigens);
  const compatible = !checks.some((c: any) => !c.pass && !c.warn && !c.info);
  const ai = predictGraft(m.organ, m.donor, m.recipient, m.citHours);
  return { organ: m.organ, donor: m.donor, recipient: m.recipient, citHours: m.citHours, mm: hlaMismatches(m.donor.hla, m.recipient.hla), checks, ai, insights: buildInsights({ organ: m.organ, donor: m.donor, recipient: m.recipient, citHours: m.citHours, ai, compatible }) };
}

/**
 * Gemini as a "second reader" of a match: it reads the de-identified fact sheet produced by the
 * rule engine, the XGBoost model and the insight layer, and writes a structured clinical review.
 * It never overrides the rules or the ranking and never recommends accepting or declining.
 */
aiRouter.post('/match-review', requireAuth, requireStaff, requirePerm('ai.use', 'offer.respond'), async (req, res) => {
  const b = parse(z.object({ offerId: z.string().uuid().optional(), caseOrganId: z.string().uuid().optional(), recipientId: z.string().uuid().optional(), manual: z.any().optional(), lang: z.enum(['en', 'ta']).default('en') }), req.body);
  if (!b.offerId && !(b.caseOrganId && b.recipientId) && !b.manual) throw badRequest('Provide an offer, a donor organ and recipient, or manual details');
  if (!allowCall(limitKey(req), 12)) throw new HttpError(429, 'Please wait a moment before requesting another review.', 'RATE_LIMITED');
  const facts = factSheet(await gatherFacts(req, b));
  const system = `You are a transplant decision-support reviewer embedded in an Indian state organ-allocation platform. You write for transplant surgeons and coordinators.
You receive a DE-IDENTIFIED fact sheet produced by deterministic rules, an XGBoost graft-survival model (trained on synthetic data — mention this limitation once, briefly) and a rule-based insight layer.
Your job: give a balanced second reading of this donor–recipient match. Be specific to the numbers given. Do not invent data that is not in the sheet. Use standard transplant reasoning (e.g. HLA-DR impact on kidney outcomes, cold-ischaemia effects, expanded-criteria donors, sensitisation, size matching, urgency vs. benefit, delayed graft function).
NEVER tell the team to accept or decline, never change eligibility or ranking, never reference religion, caste, income or any non-medical attribute.
Write in ${LANG[b.lang]}.
Return JSON: {"summary": string (2-3 sentences), "strengths": string[] (max 4), "risks": string[] (max 4), "mitigations": string[] (max 4, practical steps that could reduce the risks), "questionsForTeam": string[] (max 3, what to verify before deciding), "confidenceNote": string (1 sentence on data limitations)}.`;
  try {
    const raw = await generate({ feature: 'match_review', actor: actorOf(req), system, turns: [{ role: 'user', text: `FACT SHEET:\n${JSON.stringify(facts, null, 1)}` }], json: true, maxTokens: b.lang === 'en' ? 1800 : 4000, temperature: 0.2 });
    const out = parseJson<any>(raw);
    const list = (x: unknown) => (Array.isArray(x) ? x.map(String).slice(0, 4) : []);
    res.json({ model: llmModel(), summary: String(out.summary ?? ''), strengths: list(out.strengths), risks: list(out.risks), mitigations: list(out.mitigations), questionsForTeam: list(out.questionsForTeam).slice(0, 3), confidenceNote: String(out.confidenceNote ?? ''), facts });
  } catch (e) {
    fail(e);
  }
});

// ---------------------------------------------------------------- drafting & translation for citizen updates
aiRouter.post('/draft-update', requireAuth, requireStaff, requirePerm('letters.moderate'), async (req, res) => {
  const b = parse(z.object({ audience: z.enum(['RECIPIENT', 'LIVING_DONOR', 'DONOR_FAMILY']), kind: z.enum(['INFO', 'ACTION', 'MILESTONE', 'URGENT']).default('INFO'), facts: z.string().min(5).max(1500), lang: z.enum(['en', 'ta']).default('en') }), req.body);
  if (!allowCall(limitKey(req), 20)) throw new HttpError(429, 'Please wait a moment.', 'RATE_LIMITED');
  const who = { RECIPIENT: 'a patient on the transplant waiting list (or after transplant)', LIVING_DONOR: 'a living organ donor', DONOR_FAMILY: 'the family of a deceased organ donor, who may be grieving' }[b.audience];
  const system = `You write short, compassionate, plain-language messages from an Indian transplant hospital to ${who}. Write in ${LANG[b.lang]}.
Rules: never mention or hint at donor identity, the other family, hospital of the other party, or anything not in the facts; no medical promises; no names; if the message requires action, say clearly what to do; 40–110 words.
Return JSON {"title": string (max 80 chars), "body": string}.`;
  try {
    const raw = await generate({ feature: 'draft_update', actor: actorOf(req), system, turns: [{ role: 'user', text: `Message type: ${b.kind}. Facts the coordinator wants to share: ${redact(b.facts)}` }], json: true, maxTokens: 600, temperature: 0.5 });
    const out = parseJson<{ title: string; body: string }>(raw);
    res.json({ title: String(out.title ?? '').slice(0, 140), body: String(out.body ?? '').slice(0, 2000) });
  } catch (e) {
    fail(e);
  }
});

aiRouter.post('/translate', requireAuth, requireStaff, requirePerm('letters.moderate'), async (req, res) => {
  const b = parse(z.object({ title: z.string().max(140).default(''), body: z.string().min(1).max(2000), target: z.enum(['en', 'ta']) }), req.body);
  if (!allowCall(limitKey(req), 20)) throw new HttpError(429, 'Please wait a moment.', 'RATE_LIMITED');
  const system = `Translate the hospital message into ${LANG[b.target]} for an ordinary family reader. Keep meaning exact, tone warm, medical terms understandable. Return JSON {"title": string, "body": string}.`;
  try {
    const raw = await generate({ feature: 'translate', actor: actorOf(req), system, turns: [{ role: 'user', text: JSON.stringify({ title: b.title, body: redact(b.body) }) }], json: true, maxTokens: 900, temperature: 0.1 });
    const out = parseJson<{ title: string; body: string }>(raw);
    res.json({ title: String(out.title ?? '').slice(0, 140), body: String(out.body ?? '').slice(0, 2000) });
  } catch (e) {
    fail(e);
  }
});

