# Testing

Everything below runs locally. No test touches the demo database in `server/data/`; each suite makes its own throwaway database.

```bash
npm run test:all        # server + web + end-to-end, in that order
npm run test:server     # ~1 min
npm run test:web        # ~30 s
npm run test:e2e        # ~5 min, starts its own server on port 4100
node scripts/smoke.mjs  # against a running server on :4000
node scripts/load.mjs http://localhost:4000 30 25   # load test (start the server with API_RATE_LIMIT=1000000)
```

Test tooling needs Node.js 22.12 or newer (Vitest 5). Running the app itself needs Node.js 20.11 or newer.

## Results (6 November 2026, after the blood centre operations release)

| Suite | Tool | Tests | Result |
|---|---|---|---|
| Server: domain rules, allocation, AI model, AI assist, security, authorisation, workflows, API, blood, blood centre operations | Vitest 5 + Supertest, in-memory PostgreSQL (PGlite) | 225 | all pass |
| Web components and the Tamil dictionary | Vitest 5 + Testing Library + jsdom | 23 | all pass |
| End to end | Playwright (Chromium) + axe-core | 73 | all pass |
| Dependency audit | `npm audit` | | 0 vulnerabilities |

### Server (`server/test`)
- **domain**: ABO and HLA rules, virtual crossmatch, MELD-Na bounds, transport estimates, Aadhaar Verhoeff check, TOTP, the allocation engine (exclusions with reasons, tiers, explainable points, ischaemia limits, AI switch-off, no religion/caste/income fields), the paired-exchange solver.
- **model**: the exported XGBoost trees load and give stable, bounded predictions.
- **security**: CSRF header, cookie flags, security headers, lockout after failed sign ins, session expiry, MFA, rate limits, upload limits, PII redaction before Gemini.
- **authz**: every role against every protected route; hospital data isolation; citizens see only their own records.
- **workflows**: ICU alert through brain-stem death, consent, allocation, offers, decline and next offer, crossmatch, transport, custody and transplant; living donation and committee; two-person approvals; hash-chained audit.
- **ai**: assistant navigation limited to pages the user may open; match review; draft updates; behaviour when Gemini is off.
- **blood**: red cell, plasma and component compatibility including Bombay (Oh); NBTC eligibility (age, weight, haemoglobin, 90/120-day and 48-hour intervals, questionnaire deferrals); collection refused for low Hb or a short interval; quarantine until all five infection tests are clear; reactive result discards units and confidentially defers the donor; only compatible units can be issued, red cells need a crossmatch, a unit cannot be issued twice; hospital isolation for blood requests; appeals reach eligible donors; the Bombay donor sees the state-wide appeal; certificates only for your own donations; audit entries.
- **blood-ops**: grouping interpretation (concordant groups, Bombay from anti-H, forward/reverse discrepancy); ISBT 128 DIN and check character; irradiation and leukoreduction limits and the shortened expiry; QC specifications and sample size; return rules; emergency release rules. Through the API: an unverified donor's group is confirmed and a verified-group mismatch holds the units; a positive antibody screen withholds plasma only; labels print only for released units; irradiated-only requests; emergency release (EMERGENCY only, named doctor, O negative only, crossmatch afterwards, incompatible result raises a severe report); returns restocked or discarded; bedside record refuses the wrong patient and links reactions; a fridge excursion holds units and is resolved only after the fridge is back in range; transfers request → dispatch → receive; lookback recalls stock, hides the marker from hospitals and closes only after follow up; QC pass and fail; thalassaemia visit planning; annual return JSON and CSV; e-RaktKosh sync; an expired licence blocks collection and only the State can renew; donor reminders once; hospitals blocked from blood centre screens.
- **ai-assist**: name and record-number scrubbing; pattern extraction of age, sex, GCS, blood group, height, weight, cause and medicolegal status, and clinical flags, without guessing; merging with the model (gaps filled, disagreements reported, duplicate flags dropped); Form 10 record checks (6 hour gap, four members, no transplant team) and Form 8 (consent covers every organ); comparing what is written on a form with the record; the forecast (weekday averages, first-expiry-first-out losses, minimum levels) and its actions (appeal, transfer, camp); briefing wording and pluralisation. API: role permissions, hospital isolation for the form checker, role-specific briefings and the forecast for blood centres only. With Gemini mocked (`ai.test.ts`): nothing identifying is sent from notes, unusable replies fall back to rules, the PDF is sent as inline data and the checker finds the 4.5 hour gap and missing signature without returning names, and briefing links outside the user's pages are dropped.
- **esign**: the signed content is frozen (stored hash equals the hash of the snapshot); Board members sign only their own line and must re-enter their password; the last signature files a PDF with all four signers; the family signs from a link with a mobile OTP (wrong code refused), the witness signs, and the family can download the copy only once complete; Aadhaar eSign keeps only the last four digits; a decline closes the request with the reason; expired links stop working; other hospitals cannot see requests.
- **profile**: staff preferences save directly and identity fields cannot be sent that way; a hospital staff member's change is visible to and approved only by their own hospital administrator; a hospital administrator's change goes to the State and nobody approves their own; HPR IDs are verified on approval; a new work email must be unique and signs the person out. Citizens: Aadhaar shown masked and locked; a verified citizen cannot redo e-KYC; Aadhaar can be linked only once; everyday details save directly and identity fields are refused there; name and date of birth changes wait for the State authority, apply on approval and need a reason to reject; a new mobile number needs an OTP and approval signs the citizen out; one open request per field; requests can be cancelled; only SOTTO and platform admins review.
- **organs**: hands and uterus are in the organ list and policy; the uterus rule (female donor and recipient) is enforced by the engine.

### End to end (`e2e/specs`)
- **landing**: meta and social tags, one primary call to action, nav anchors, FAQ, legal pages, 404, skip link.
- **Tamil interface**: the switch offers English and Tamil only and round-trips; citizen portal and staff screens render in Tamil; an English server error is shown in Tamil; Tamil pages fit a 390 px phone without horizontal scrolling.
- **organ journey**: chapters of the scroll opening appear and disappear with the scroll in both directions, with live per-organ counts; keyboard focus inside a hidden chapter scrolls it into view; with reduced motion the page shows a still sequence and no pinned stage or canvas.
- **staff-flow**: one-click demo sign in; run allocation, decline as the receiving hospital, wave 2 offer; compatibility insights; case room and timeline.
- **roles**: the menu for 8 roles, and a permission error when an admin page is opened directly.
- **citizen**: donor card and PDF certificate; patient view with no donor identifiers; living donor and donor family dashboards; OTP, e-KYC and pledge for a new citizen; wrong OTP.
- **esign (browser)**: a Board member follows the dashboard prompt and signs Form 10; the family signs Form 8 on a phone (with an accessibility scan) and focus lands on the confirmation; the coordinator witnesses and the signed PDF appears in Documents.
- **profile (browser)**: the citizen portal has its own header and no public-site menu, with impact charts; linking an Aadhaar locks it; saving an emergency contact; a name change request approved by SOTTO and then shown to the citizen.
- **ai-assist (browser)**: ICU notes fill the new-case form and mark the filled fields; the form checker flags the draft Form 10; the dashboard briefing and the remembered light / dark switch; the blood forecast with its suggested action.
- **blood operations**: the blood centre dashboard's work list and the storage excursion decision; laboratory grouping; reports with CSV, e-RaktKosh and licence; the hospital lookback (marker hidden), regular patients and the bedside wrong-patient stop.
- **blood**: Citizen/Authority sign-in switch (including keyboard); featured demo accounts are one per role, the rest are collapsed; the blood officer lands on the blood centre; public availability and eligibility; blood centre dashboard, inventory, issue dialog and donor search; a hospital can request blood but cannot open bank screens; the citizen blood tab; the Bombay donor sees the appeal.
- **a11y**: axe WCAG 2.1 AA on 14 screens; no serious or critical violations.
- **responsive**: 390 px and 768 px on public and signed-in pages; the mobile menu.
- **perf**: LCP under 2.5 s, JS and request budgets, ranking preview under 3 s.
- **security-ui**: redirects, citizens kept out of staff pages, XSS rendered as text, CSRF, cookie flags, headers.

### Load test (PostgreSQL 16 in Docker, one app instance, same laptop)

30 seconds, 25 concurrent users, a mix of public, staff, blood centre and citizen reads:

| Endpoint | p50 ms | p95 ms | p99 ms |
|---|---|---|---|
| Public stats (cached) | 11 | 17 | 26 |
| Blood availability | 35 | 47 | 59 |
| Offers / cases / waiting list | 38 | 50–53 | 63–76 |
| Blood centre dashboard | 120 | 150 | 202 |
| Citizen overview | 140 | 179 | 240 |
| Staff workspace counts | 184 | 234 | 303 |
| **All** | **42** | **200** | **234** |

9,486 requests, 0 errors, about 316 requests per second. The database, the app and the load generator shared one laptop, so a real server will do better. The workspace counts query is the slowest and is the first candidate for caching if a state has many more hospitals.

## Not covered yet
- Firefox and Safari (WebKit) runs. Only Chromium is automated.
- Visual regression screenshots.
- Real integrations (ABDM, UIDAI, SMS gateway, NOTTO, Gemini paid tier). Tests use the mock drivers.
- A penetration test by a CERT-In empanelled auditor, which is required before go-live.
- Load beyond one app instance (needs shared SSE fan-out; see DEPLOYMENT.md).
