# AI model card

There are two gradient-boosted tree models (XGBoost 3.0, 220 trees, depth 4, with monotone constraints). They are trained in `ml/train.py` and exported as JSON tree dumps. The Node server evaluates them natively and reproduces XGBoost's own predictions to within 1e-7 (checked during training and again by the unit tests).

## 1. Graft survival (`graft_survival.json`)
- **Predicts:** the probability that the graft is functioning at 1 year, for a donor–recipient–logistics combination (kidney, liver, heart, lungs, pancreas, intestine).
- **Features (27):** organ type, donor age, recipient age, HLA-A/B/DR mismatches, ABO-identical flag, cPRA, expected cold-ischaemia hours, donor creatinine, diabetes, hypertension, stroke as cause of death, BMI, HCV, donor/recipient weight ratio, years on dialysis, recipient diabetes, MELD, previous transplants, donor and recipient sex.
- **Monotone constraints:** survival never increases with donor age, DR or B mismatches, ischaemia time, donor creatinine, previous transplants, donor HCV, diabetes or hypertension.
- **Held-out metrics (12,000 cases):** AUC **0.676**, Brier 0.163. Calibration is close to the diagonal: predicted 0.85 vs observed 0.85, and 0.66 vs 0.67. The AUC is deliberately realistic; published donor-risk indices score about 0.60–0.70.
- **Use:** shown in the AI compatibility checker and on every ranked candidate together with its top contributing factors. In allocation it adds at most **5 points out of roughly 50–100**, and the state can set it to zero.

## 2. Non-utilisation risk (`non_utilization.json`)
- **Predicts:** the probability that an offered organ is never transplanted.
- **Features (16):** organ, donor age, creatinine, diabetes, hypertension, stroke, BMI, HCV, declines so far, fraction of the viability window remaining, number of compatible candidates.
- **Held-out metrics (6,000 cases):** AUC **0.737**, Brier 0.143, well calibrated.
- **Use:** triggers **fast-track parallel offers** when it crosses the policy threshold, so that hard-to-place organs are not lost.

## Data provenance — read this before clinical use
India has no public patient-level transplant outcome registry yet. Both models are trained on **synthetic data**. The generator encodes published risk relationships: KDRI-style donor factors, the dominant effect of HLA-DR mismatch, cold-ischaemia penalties, MELD, sensitisation and size mismatch. That makes the whole pipeline work end to end with clinically sensible behaviour. **It is not evidence of real-world accuracy.**

Before the AI weight is raised above zero in a live deployment:
1. Get de-identified outcome data under a NOTTO/SOTTO data-sharing agreement. The platform's own `outcomes` table collects this from day one.
2. Retrain with the same script (swap the generator for a loader). Validate on a temporal hold-out and audit calibration and AUC separately for each organ, sex, age band and district.
3. Publish the new model card. The SOTTO then activates the new AI weight through the two-person policy process.

## Explanations
Each prediction comes with per-feature effects (the change in probability when a feature is replaced by the population mean). These are shown as signed bars in the UI.

## Not used
Religion, caste, income, faith or care preferences, and location beyond the logistics estimate. None of these appear in either model.

## 3. Generative AI (Google Gemini) — optional
Configured with `GEMINI_API_KEY` / `GEMINI_MODEL` in `server/.env` (default `gemini-3-flash-preview`). All calls go through `server/src/integrations/gemini.ts`.

| Feature | Who | What Gemini sees | What it returns |
|---|---|---|---|
| **Jeevan assistant** (chat on every page) | Visitors, citizens, staff | Curated knowledge base (`server/src/ai/knowledge.ts`), user's role, page, workload *counts* (staff) or yes/no flags (citizens); user text after PII redaction | Answer in English / Hindi / Tamil + up to 3 navigation actions, validated against the pages that user may open |
| **AI clinical review** (compatibility checker, offers) | Coordinators, surgeons, labs, SOTTO | De-identified fact sheet: ages, sexes, blood groups, HLA mismatch counts, cPRA, labs, ischaemia time, rule results, XGBoost prediction + factors, rule-based insights | Summary, strengths, risks, mitigations, questions to verify |
| **Draft & translate updates** | Coordinators | Facts typed by the coordinator (redacted) | Title + body for review before publishing |
| **ICU notes → donor case** (new case page, typed or dictated) | ICU physicians, coordinators | The notes after removing names (titles and "name:" labels), record numbers, phone, email, Aadhaar and ABHA | Age, sex, GCS, blood group, height, weight, cause of brain injury, medicolegal flag and points to notice. Merged with a pattern-matching extractor that always runs; disagreements are shown. Values only pre-fill the form; the doctor submits |
| **Statutory form checker** (Form 10, Form 8 on a case) | Coordinators, hospital admins, SOTTO | The uploaded PDF or image. **This is identifiable** (names, signatures) and is only sent where the data is fictional (demo, training) or where `AI_DOCUMENT_READING=true` under a no-training agreement (paid tier or Vertex AI) | What is written (age, sex, test times, signatures, organs consented). Compared with the case record: test gap under 6 hours, missing Board signatures, times that differ from the record, organs without consent. A rule check of the record always runs. Names read from the form are neither stored nor returned |
| **Daily briefing** (staff dashboard, blood centre) | All staff | Counts only, for the user's role and scope (pending offers, organs near their time limit, approvals, blood excursions, lookbacks…) and the user's first name | One headline and up to 5 linked points. Links are kept only if they point to pages the user may open; otherwise the rule-based briefing is shown |

Budgets: the default model reasons before answering and that counts against its output limit, so structured replies use 2,500–4,000 output tokens; replies that fail validation fall back to the rules.

## 4. Blood shortage forecast (statistical, no generative AI)
Per blood group, a 7-day projection of red cell units: today's usable stock, plus expected collections, minus expected issues, minus units that will expire unused. Expected collections and issues are weekday averages of the last 8 weeks, shrunk towards the overall daily mean when data is thin. Collections count only what the centre's own donors gave (transfers in are not plannable supply). Units about to expire are assumed issued first (first expiry, first out), so only expiry beyond that day's demand is counted as loss.

Risk: **high** if the group runs out within 3 days; **medium** if it runs out this week or falls below the centre's minimum level (the same levels as the low stock alert); otherwise low. Actions: an appeal when at least 3 eligible local donors of that group exist, otherwise a transfer request; a camp in the district with the most donors of the falling groups who can give within the week. Limits: does not model surgery schedules, seasonal outbreaks (dengue) or festivals; officers should treat it as a prompt, not a plan.

Guardrails: Gemini never decides eligibility, ranking or acceptance and is instructed never to recommend accepting or declining; it never receives names, record IDs, phone, Aadhaar/ABHA or hospital identities; responses are bounded and validated; every call is audited (`ai.llm_call`: feature, model, token counts — no content); per-user rate limits; graceful fallback when unavailable. On Gemini's free tier Google may use prompts to improve its products — use a paid key (or Vertex AI in an Indian region under a data-processing agreement) for production.
