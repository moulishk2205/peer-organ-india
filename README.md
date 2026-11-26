<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.svg">
  <img alt="Peer Organ India: four viability clocks run down at different speeds (heart 6 hours, lungs 8, liver 12, kidney 36) and each organ is placed before its window closes" src=".github/assets/banner-dark.svg" width="100%">
</picture>

<h3>One secure network for every organ, every hospital, every clock.</h3>

<p>
When a brain-dead donor is identified in an Indian ICU, every organ starts a clock.<br>
Today much of the work between hospitals still runs on <b>phone calls, spreadsheets and paper forms</b>.<br>
<b>Peer Organ India</b> replaces that phone chain, from the first ICU alert to follow-up years after the transplant.
</p>

<p>
<a href="#explainable-allocation"><img alt="THOTA 1994 and Rules 2014" src="https://img.shields.io/badge/THOTA-1994%20%2B%20Rules%202014-19c3a3?labelColor=111111"></a>
<a href="#explainable-allocation"><img alt="NOTTO aligned" src="https://img.shields.io/badge/NOTTO-aligned-19c3a3?labelColor=111111"></a>
<a href="#languages"><img alt="English and Tamil" src="https://img.shields.io/badge/UI-English%20%2B%20%E0%AE%A4%E0%AE%AE%E0%AE%BF%E0%AE%B4%E0%AF%8D-f5b544?labelColor=111111"></a>
<a href="#testing"><img alt="321 automated tests" src="https://img.shields.io/badge/tests-225%20server%20%C2%B7%2023%20web%20%C2%B7%2073%20e2e-19c3a3?logo=vitest&logoColor=white&labelColor=111111"></a>
<br>
<a href="#architecture"><img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black&labelColor=111111"></a>
<a href="#architecture"><img alt="Node and Express 5" src="https://img.shields.io/badge/Express-5-ffffff?logo=express&logoColor=white&labelColor=111111"></a>
<a href="#architecture"><img alt="PostgreSQL 16" src="https://img.shields.io/badge/PostgreSQL-16%20%2F%20PGlite-4169E1?logo=postgresql&logoColor=white&labelColor=111111"></a>
<a href="#ai-that-advises-never-decides"><img alt="XGBoost" src="https://img.shields.io/badge/XGBoost-explainable-ff6b5e?labelColor=111111"></a>
<a href="#security-and-privacy"><img alt="DPDP Act 2023" src="https://img.shields.io/badge/DPDP%20Act-2023-a3a3a3?labelColor=111111"></a>
<a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-19c3a3?labelColor=111111"></a>
</p>

<p>
<a href="#the-clock"><b>The clock</b></a> ·
<a href="#one-donor-end-to-end"><b>Journey</b></a> ·
<a href="#explainable-allocation"><b>Allocation</b></a> ·
<a href="#the-network"><b>Map</b></a> ·
<a href="#inside-the-platform"><b>Tour</b></a> ·
<a href="#quick-start"><b>Quick start</b></a> ·
<a href="#security-and-privacy"><b>Security</b></a>
</p>

<img alt="The landing page, scroll-scrubbed: a heart turns under the scroll, then dissolves into its own cells and becomes a kidney, a liver and lungs, each with its viability window, until the finale: one donor, up to eight lives" src=".github/assets/organ-journey.gif" width="100%">

<sub>The landing page, scrolled: <b>each organ turns, dissolves into its own cells and becomes the next</b>, ending on <i>one donor, up to eight lives</i>.</sub>

</div>

> [!IMPORTANT]
> **Status:** a complete, working system running on **fictional demonstration data**. It is suitable for demos, training and pilots. Real patient use needs government integrations and approvals: see [Project status](#project-status-and-limitations).

<br>

## The clock

| Organ | Viability window | Offer response window |
|---|---|---|
| ❤️ Heart | about **6 hours** | 20 minutes |
| 🫁 Lungs | about **8 hours** | 20 minutes |
| 🟤 Liver | about **12 hours** | 30 minutes |
| 🫘 Kidney | about **36 hours** | 45 minutes |

Every response window is capped at a quarter of the remaining viability. An unanswered or declined offer moves to the next patient **automatically**, and organs at risk of going unused are fast-tracked to several centres at once. The first to accept wins, under row-level locks.

<br>

## One donor, end to end

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/journey-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/journey-light.svg">
  <img alt="Eleven steps light up in order: ICU alert, brain-stem death, family consent, donor work-up, allocation, timed offers, crossmatch, transport, chain of custody, transplant, follow-up" src=".github/assets/journey-dark.svg" width="100%">
</picture>

<details>
<summary><b>What happens at each step</b></summary>

<br>

- **ICU alert.** An ICU doctor reports a ventilated patient with GCS 3 as a potential donor. Coordinators and the brain-stem death Board are alerted at once.
- **Brain-stem death (Form 10).** The Board of four records two tests at least 6 hours apart. The system enforces the THOTA rules: four different members, none from the transplant team, verified professional registrations.
- **Family consent (Form 8).** The family signs on their own phone from an SMS link, with a one-time code or Aadhaar eSign. The coordinator signs as witness, and a signed PDF is filed with a tamper-evident fingerprint.
- **Allocation.** Medical rules decide who is eligible. Published policy points rank patients. Every ranking shows its points and the policy version, so it can be reproduced years later.
- **Timed offers.** Each offer reaches the right surgeon in the app and by SMS with a timer. Declines and silences move on automatically.
- **Crossmatch, transport and custody.** The receiving lab records the physical crossmatch. Logistics plans road, green corridor, air or rail against the viability clock. Every organ box carries a QR label scanned at each handover, with temperature and seal status; IoT cold boxes can stream telemetry.
- **After the transplant.** Hospitals record follow-ups. Coordinators publish approved updates to patients and families, and recipients can write anonymous gratitude letters to the donor family after a moderator's review.

</details>

<br>

## Explainable allocation

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/allocation-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/allocation-light.svg">
  <img alt="Five illustrative kidney candidates: two are excluded by medical rules with reasons (positive virtual crossmatch, ABO incompatible); the other three are scored line by line with the published kidney points, re-ranked, and the top candidate receives a timed offer" src=".github/assets/allocation-dark.svg" width="100%">
</picture>

The policy is **data, not code**. It lives in the `policies` table, it is versioned, and a new version becomes active only after a **second State officer approves it**. Every allocation run stores the policy version it used. The active policy is public at `GET /api/public/policy`.

```mermaid
flowchart LR
  D([Donor organ]) --> F{Hard medical filters}
  F -- "ABO incompatible · positive virtual crossmatch<br/>size out of range · infection consent missing<br/>cold-ischaemia time too long" --> X[Excluded, with the reason shown]
  F -- eligible --> T[Tiers: super-urgent and emergency first;<br/>kidneys: ABO-identical before compatible]
  T --> P[Published points, every line visible]
  P --> R[Ranked list + policy version]
  R --> O[Timed offer to the top patient]
  O -- declined or no answer --> R
```

<details>
<summary><b>The published point lines, organ by organ</b></summary>

<br>

| Line | Kidney | Liver | Heart / Lungs | Pancreas | Cornea |
|---|---|---|---|---|---|
| Waiting time | 4/yr from dialysis start (cap 32) | 1/yr (cap 5) | 2/yr (cap 10) | 2/yr (cap 12) | 5/yr (cap 50) |
| Urgency | – | 1.5 × MELD; super-urgent tier | status 1/2/3 = 60/30/5 (lungs 50/25/5) | – | emergency tier |
| HLA match | 10 × (1 − (A+B+2·DR)/8) | – | – | 4 × … | – |
| Sensitisation | cPRA ≥80: 6; ≥95: 12 | – | – | – | – |
| Paediatric (<18) | 12 | 15 | 10 | 10 | 20 |
| Age matching | 3 | – | – | – | – |
| Prior living donor | 10 | 10 | 10 | 10 | – |
| ABO identical | 2 | 2 | 2 | 2 | – |
| Same hospital / district | 3 / 1.5 | 2 / 1 | 2 / 1 | 2 / 1 | 2 / 1 |
| **AI graft survival** | 5 × P(1-yr survival) | same | same | same | off |

Ties are broken by earliest listing date, then registry ID. Full policy: [docs/ALLOCATION_POLICY.md](docs/ALLOCATION_POLICY.md).

</details>

> [!NOTE]
> **What the engine cannot see.** The candidate record passed to the allocation engine has **no religion, caste, income, gender-identity, or faith and care-preference fields**, and a unit test enforces it. Faith and family-care preferences are used only for counselling and last rites.

<br>

## The network

The demo deployment serves Tamil Nadu: the State authority, the transplant hospitals and the blood centres seeded with **fictional** data. Drag, zoom and click.

```geojson
{
  "type": "FeatureCollection",
  "features": [
    { "type": "Feature", "properties": { "title": "SOTTO · State authority (Demo)", "description": "Policy, approvals, equity analytics, integrity flags and the hash-chained audit log", "marker-color": "#f5b544", "marker-size": "large", "marker-symbol": "town-hall" }, "geometry": { "type": "Point", "coordinates": [80.2496, 13.0604] } },
    { "type": "Feature", "properties": { "title": "Chennai Central Multispeciality Hospital (Demo)", "description": "All organs · retrieval centre · HLA lab · helipad · 120 ICU beds", "marker-color": "#19c3a3", "marker-symbol": "hospital" }, "geometry": { "type": "Point", "coordinates": [80.2707, 13.0827] } },
    { "type": "Feature", "properties": { "title": "Kovai Medical Institute (Demo)", "description": "Kidney, liver, heart, cornea · HLA lab · 80 ICU beds", "marker-color": "#19c3a3", "marker-symbol": "hospital" }, "geometry": { "type": "Point", "coordinates": [76.9558, 11.0168] } },
    { "type": "Feature", "properties": { "title": "Madurai Transplant Centre (Demo)", "description": "Kidney, liver, cornea · 60 ICU beds", "marker-color": "#19c3a3", "marker-symbol": "hospital" }, "geometry": { "type": "Point", "coordinates": [78.1198, 9.9252] } },
    { "type": "Feature", "properties": { "title": "Vellore Fort Medical College Hospital (Demo)", "description": "Kidney, liver, heart, lungs, pancreas · HLA lab · 140 ICU beds", "marker-color": "#19c3a3", "marker-symbol": "hospital" }, "geometry": { "type": "Point", "coordinates": [79.1325, 12.9165] } },
    { "type": "Feature", "properties": { "title": "Rockfort General Hospital (Demo)", "description": "Kidney, cornea · 40 ICU beds", "marker-color": "#19c3a3", "marker-symbol": "hospital" }, "geometry": { "type": "Point", "coordinates": [78.7047, 10.7905] } },
    { "type": "Feature", "properties": { "title": "Salem Steel City Hospital (Demo)", "description": "Kidney · 35 ICU beds", "marker-color": "#19c3a3", "marker-symbol": "hospital" }, "geometry": { "type": "Point", "coordinates": [78.146, 11.6643] } },
    { "type": "Feature", "properties": { "title": "State Blood Transfusion Centre, Chennai (Demo)", "description": "Blood centre · ISBT 128 labels · e-RaktKosh publishing", "marker-color": "#ff6b5e", "marker-symbol": "blood-bank" }, "geometry": { "type": "Point", "coordinates": [80.2609, 13.0732] } },
    { "type": "Feature", "properties": { "title": "Kovai Regional Blood Centre (Demo)", "description": "Blood centre", "marker-color": "#ff6b5e", "marker-symbol": "blood-bank" }, "geometry": { "type": "Point", "coordinates": [76.9616, 11.0045] } },
    { "type": "Feature", "properties": { "title": "Madurai Government Blood Centre (Demo)", "description": "Blood centre", "marker-color": "#ff6b5e", "marker-symbol": "blood-bank" }, "geometry": { "type": "Point", "coordinates": [78.1219, 9.9312] } },
    { "type": "Feature", "properties": { "title": "Vellore Fort Blood Centre (Demo)", "description": "Blood centre", "marker-color": "#ff6b5e", "marker-symbol": "blood-bank" }, "geometry": { "type": "Point", "coordinates": [79.1353, 12.9249] } },
    { "type": "Feature", "properties": { "title": "Illustrative green corridor · Madurai → Chennai", "description": "A heart planned by air against its 6-hour clock; every handover scanned into the chain of custody", "stroke": "#19c3a3", "stroke-width": 3 }, "geometry": { "type": "LineString", "coordinates": [[78.1198, 9.9252], [78.7047, 10.7905], [79.1325, 12.9165], [80.2707, 13.0827]] } }
  ]
}
```

<br>

## Inside the platform

<div align="center">
<img alt="A tour of real screens: the coordinator dashboard with the AI shift briefing, ICU notes filling a donor case, the statutory form checker, analytics and equity, the blood centre's 7-day forecast, the citizen portal and the staff workspace in Tamil" src=".github/assets/platform-tour.gif" width="100%">

<sub>Real screens from the demo deployment: <b>coordinator dashboard → ICU notes to case → form checker → equity analytics → blood forecast → citizen portal → Tamil workspace</b>.</sub>
</div>

<details>
<summary><b>🫀 Deceased donation, end to end</b></summary>

<br>

**ICU alert → brain-stem death certification → family consent → donor work-up → explainable allocation → timed offers → crossmatch → transport → chain of custody → transplant → follow-up and gratitude letters.** Organs: kidney, liver, heart, lungs, pancreas, intestine, hands and uterus. Tissues: cornea, skin, heart valves, bone, blood vessels, tendons, cartilage and amniotic membrane.

</details>

<details>
<summary><b>🔁 Living donation and paired kidney exchange</b></summary>

<br>

Registration of living donor pairs, document verification, Authorisation Committee hearings (with mandatory checks for unrelated donors), integrity flags against organ trafficking, and a state-wide **paired kidney exchange** solver that finds 2- and 3-way swaps. Every exchange needs a second officer's approval.

</details>

<details>
<summary><b>🩸 A complete blood centre system</b></summary>

<br>

- **Public:** live blood stock by centre and group, upcoming donation camps, and a two-minute "can I donate?" check.
- **Donors:** registration, slot booking, eligibility tracking, certificates, and urgent appeals (Bombay group appeals reach the whole state).
- **Blood centre:** collection with a pre-donation health check, ISBT 128 donation numbers and barcode labels, component separation, mandatory infection testing with quarantine, forward and reverse grouping with antibody screening, irradiation and leukoreduction, first-expiry-first-out inventory, compatible issue, emergency uncrossmatched release, storage temperature monitoring with excursion holds, transfers, lookback, component QC, a thalassaemia programme, haemovigilance, e-RaktKosh publishing, the annual return and licence enforcement.
- **Hospitals:** blood requests, bedside transfusion records with a wrong-patient check, and reaction reporting.

</details>

<details>
<summary><b>👪 For citizens</b></summary>

<br>

A citizen portal reached with a mobile number and a one-time code: **pledge** to donate and get a verifiable donor card; **patients** follow their waiting-list journey and never see donor details or their rank; **living donors** and **donor families** see the steps that concern them; **blood donors** see history, eligibility and appeals. Identity details change only through a request the State approves, and Aadhaar is locked once verified, with only its last four digits kept.

</details>

<details>
<summary><b>🏛️ Governance for the State</b></summary>

<br>

An allocation policy editor with versioning and two-person approval, an approvals queue for irreversible actions, equity analytics (who waits and who receives, by sex and district), integrity and anti-trafficking flags, hospital onboarding and licence checks, emergency ("break glass") access with mandatory review, and a **hash-chained audit log that any officer can verify in one click**.

</details>

<br>

## AI that advises, never decides

| Feature | What it does | Where |
|---|---|---|
| Compatibility checker | XGBoost models (trained in Python, run natively in Node) estimate one-year graft survival and the risk an organ goes unused, with the reasons | **AI compatibility**, every offer |
| Clinical insights | Rule-based benefits, risks and questions for a donor and recipient pair, plus an optional Gemini review | Offers |
| ICU notes to donor case | Paste or dictate notes and the form fills itself; identifiers are stripped first, and the doctor confirms every value | **Report potential donor** |
| Statutory form checker | Flags problems in Form 10 or Form 8 (tests under 6 hours apart, missing Board signatures, organs without consent) before verification | Case **Documents** |
| Blood shortage forecast | A 7-day projection per blood group with a suggested appeal, transfer or camp | Blood centre dashboard |
| Daily briefing | A start-of-shift summary for each role | Staff dashboards |
| Jeevan assistant | Answers questions in English or Tamil and links to the pages the user may open | Every page |

- **It advises; it never decides.** Medical rules decide eligibility and published policy decides ranking. The AI adds at most a small, visible number of points, and the State can switch it off.
- **Every result names its source** (Gemini or rules), and everything works without Gemini.
- **Nothing identifying is sent.** Names, phone numbers, record numbers, Aadhaar and ABHA numbers are removed before any text reaches the model. Reading uploaded forms is off by default.

The models are trained on synthetic data and must be retrained and validated on registry outcomes before being given weight in real allocation. See the [model card](docs/MODEL_CARD.md).

<br>

## Languages

The whole interface is available in **English and தமிழ்**, including server messages, dates and the AI replies. The Tamil lives in `web/src/i18n/ta/`, a separate download that only Tamil readers load.

<details>
<summary><b>How translation works for developers</b></summary>

<br>

- The English text in the code is the key: `tr('Save')`, or `trn('{0} waiting', { 0: <b>4</b> })` when a sentence contains links or values.
- Server messages are translated on screen by matching them against the same dictionary, so the API stays in English.

```bash
npm run i18n:check -w web    # lists any English text that has no Tamil yet; the web tests fail on it too
```

To translate new text, in `web/`: `node scripts/i18n-check.mjs --write 26-new` writes the missing keys to `scripts/i18n-work/26-new.keys.txt`. Put one `index|Tamil` line per key in `26-new.ta.txt`, then run `node scripts/i18n-merge.mjs 26-new`, which checks that every placeholder survived.

</details>

<br>

## Quick start

No database to install and no Docker needed. The app runs on an embedded PostgreSQL (**PGlite**) with fictional demo data. You need [Node.js](https://nodejs.org) 20.11 or newer (22.12+ to run the tests).

```bash
npm install
```

```bash
npm run dev
```

Open **http://localhost:4000**. The first start creates the database under `server/data/`, applies the migrations and loads the demo data: 14 hospitals, 4 blood centres, staff for every role, patients, donor cases, citizens and blood stock. To start again from fresh demo data, stop the server and delete `server/data/`.

<details>
<summary><b>🔑 Demo accounts</b> (one click signs you in on the demo sign-in page)</summary>

<br>

Go to **http://localhost:4000/login** and choose **Citizen** or **Authority**. In demo mode the sign-in page lists one account per role. Every staff password is `Demo@Organ2026`. These accounts exist only in your local demo database.

| Role | Email |
|---|---|
| Transplant coordinator | `coord.chennai@demo.in` |
| Transplant surgeon | `surgeon.chennai@demo.in` |
| ICU physician | `icu.chennai@demo.in` |
| Brain-death Board member | `neuro.chennai@demo.in` |
| HLA laboratory | `lab.chennai@demo.in` |
| Logistics / police liaison | `logistics.chennai@demo.in` |
| Hospital administrator | `admin.chennai@demo.in` |
| Blood centre officer | `bank.chennai@demo.in` (also `bank.kovai`, `bank.madurai`, `bank.vellore`) |
| State (SOTTO) officers | `sotto@demo.in`, `sotto2@demo.in` |
| Authorisation Committee | `committee1@demo.in` |
| Platform administrator | `admin@demo.in` |

Citizens sign in with a mobile number; in demo mode the one-time code is shown on screen.

| Who | Mobile |
|---|---|
| Pledged organ donor, also a B+ blood donor | `9876543210` |
| Transplant patient | `9876500001` |
| Living donor in a paired exchange | `9876500002` |
| Donor family | `9876500003` |
| Rare (Bombay group) blood donor | `9876500004` |

</details>

<details>
<summary><b>🧭 Guided tour 1: a deceased donation, from ICU to transplant</b></summary>

<br>

1. **Report a donor.** As the ICU physician, open **Donor cases → Report potential donor**, paste ICU notes into **Fill from ICU notes** and press **Fill the form**. Check the highlighted fields and report the donor.
2. **Certify brain-stem death.** As the Board member, open the case, go to **Brainstem death** and record test 1. Test 2 can be recorded 6 hours later. Each member signs their own line of Form 10.
3. **Family consent.** As the coordinator, open **Consent** and choose **Send to the family for signature**. In demo mode the signing link is shown on screen: open it to see what the family sees on their phone, sign, then sign as witness.
4. **Allocate.** On a case at the Allocation stage, use **Preview ranking** to see every patient's points and the reasons others were excluded, then **Run allocation** to send the offers.
5. **Answer the offer.** As the surgeon, open **Organ offers**. Accept, or decline with a reason and watch the offer move to the next patient. **Generate review** gives an AI second reading of the match.
6. **Crossmatch, transport and custody.** The HLA lab records the crossmatch. Logistics plans transport on the **Live transport board**, then seals and labels the organ in **Chain of custody**; each handover is scanned.
7. **Transplant and follow-up.** The receiving coordinator records the transplant and follow-ups. Drafted updates wait in **Patient & family updates** for approval before any citizen sees them.

</details>

<details>
<summary><b>🧭 Tours 2 to 5: citizens, a blood centre, the State, languages</b></summary>

<br>

- **Citizens.** Sign in as the pledged donor (`9876543210`) for the donor card and **Tell my family**; as the patient (`9876500001`) to follow the waiting-list journey; as the donor family (`9876500003`) for consent, updates and gratitude letters.
- **A blood centre.** As `bank.chennai@demo.in`: the **7 day red cell forecast**, **Collect & test**, **Inventory**, **Storage** (an excursion and its decision), **Lookback**, **Quality control**, **Camps**, **Appeals** and **Reports**.
- **The State.** As `sotto@demo.in`: the **Approvals** queue (you cannot approve your own request), the **Allocation policy** editor, **Analytics & equity**, **Integrity flags**, **Emergency access** and the **Audit log** hash chain. Run the **Paired exchange** solver and approve as the second officer (`sotto2@demo.in`).
- **Languages and themes.** Use **EN / தமிழ்** in the top bar to switch the whole interface. Staff and citizen workspaces have a light and a dark theme.

</details>

**Optional: AI features with Google Gemini.** Everything works without it (the AI features fall back to rules). To turn it on, create `server/.env` with `GEMINI_API_KEY=your-key`. Never commit that file; it is already in `.gitignore`.

<br>

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    P[Public site] --- C[Citizen portal] --- S[Staff workspace]
  end
  Browser -- HTTPS, session cookie, CSRF header --> API
  subgraph Server[Node.js server]
    API[Express API] --> AL[Allocation engine]
    API --> ML[XGBoost models]
    API --> BL[Blood centre services]
    API --> ES[E-signature and PDF]
    API --> AU[Hash-chained audit]
    API --> SSE[Live notifications]
  end
  API --> DB[(PostgreSQL 16 or embedded PGlite)]
  API -. optional .-> G[Google Gemini]
  API -. mock until credentials .-> GOV[ABDM, UIDAI eSign, SMS, NOTTO, e-RaktKosh]
```

| Layer | Technology |
|---|---|
| Web app | React 19, Vite 6, React Router 7, Phosphor icons, Geist; canvas and WebGL for the landing animation |
| Server | Node.js, Express 5, TypeScript, zod validation, helmet, rate limiting |
| Database | PostgreSQL 16 in production; embedded PGlite for development and tests; SQL migrations applied on start |
| AI | XGBoost (trained in Python, evaluated natively in Node), optional Google Gemini |
| Documents | pdfkit for signed PDFs and certificates, bwip-js for ISBT 128 barcodes, QR codes for custody labels |
| Live updates | Server-Sent Events |
| Tests | Vitest, Supertest, Testing Library, Playwright, axe-core |
| Deployment | Docker, docker compose, Caddy with automatic HTTPS |

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<br>

## Security and privacy

| | |
|---|---|
| 🔐 **Identity** | Staff sign in with a work email, password and an authenticator code (required in production). Accounts exist only by invitation; roles are assigned, never self-chosen. Citizens use a mobile one-time code and can verify Aadhaar or ABHA. |
| 🧱 **Access control** | Every route checks the role's permissions. Hospitals see only their own patients; partner hospitals see donor clinical data without identity during an offer. |
| 👥 **Two-person rule** | Discarding an organ, overriding a ranking, changing policy or approving an exchange needs a second authorised officer. Nobody can approve their own request. |
| 🚨 **Emergency access** | Time-limited, alerts the State, individually reviewed. |
| ⛓️ **Audit** | Every action is written to an append-only, hash-chained log; altering any past entry breaks verification from that point on. |
| 🛡️ **Data protection** | Aadhaar numbers are never stored (only the last four digits and a keyed fingerprint). Secrets and MFA seeds are encrypted. CSRF protection, security headers and rate limits are on by default. Built in line with the DPDP Act 2023. |

More in [docs/SECURITY.md](docs/SECURITY.md) and [docs/ETHICS.md](docs/ETHICS.md).

<br>

## Testing

```bash
npm run test:all       # everything below, in order
```

| Suite | Count | Covers |
|---|---|---|
| `npm run test:server` | 225 | domain rules, allocation, AI, security, authorisation, workflows, blood, e-sign, profile |
| `npm run test:web` | 23 | components and the Tamil dictionary |
| `npm run test:e2e` | 73 | Playwright flows, roles, accessibility (axe), responsive, performance, security, Tamil |

Each suite creates its own throwaway database, so tests never touch your demo data. Details in [docs/TESTING.md](docs/TESTING.md).

<details>
<summary><b>Retrain the AI models</b></summary>

<br>

```bash
python -m venv ml/.venv
ml/.venv/bin/pip install -r ml/requirements.txt
ml/.venv/bin/python ml/train.py
```

On Windows use `ml/.venv/Scripts/` instead of `ml/.venv/bin/`.

</details>

<br>

## Production deployment

```bash
cp .env.example .env          # set DOMAIN, PUBLIC_ORIGIN, POSTGRES_PASSWORD and the three secrets
docker compose up -d --build
```

This runs PostgreSQL 16, the application and Caddy with automatic HTTPS. Migrations run on start; demo data and demo sign-in stay off; the app refuses to start without its encryption key. Then create the first State officer, who invites everyone else:

```bash
docker compose exec app node dist/db/bootstrap.js --email officer@state.gov.in --name "Dr. A. Officer"
```

<details>
<summary><b>Configuration reference</b></summary>

<br>

| Variable | Purpose | Default |
|---|---|---|
| `GEMINI_API_KEY` | Turns on the generative AI features | empty (rules only) |
| `GEMINI_MODEL` | Gemini model name | `gemini-3-flash-preview` |
| `AI_DOCUMENT_READING` | Let the form checker send uploaded forms to the model | `false` |
| `STATE_NAME`, `STATE_CODE` | The state the deployment serves | `Tamil Nadu`, `TN` |
| `ENCRYPTION_KEY`, `HASH_PEPPER`, `SIGNING_KEY` | 32-byte secrets (required in production) | generated in development |
| `DATABASE_URL` | PostgreSQL connection; when empty, the embedded database is used | empty |
| `REQUIRE_STAFF_MFA` | Require two-step verification for staff | `true` in production |
| `SEED_DEMO`, `DEMO_LOGIN` | Demo data and one-click demo sign-in | on in development, off in production |
| `ABDM_MODE`, `SMS_PROVIDER`, `NOTTO_MODE`, `ESIGN_MODE`, `ERAKTKOSH_MODE` | Government integrations | `mock` / `console` |

Generate a secret with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. The full go-live checklist (backups, monitoring, scaling, switching integrations from mock to live) is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

</details>

<br>

## Project status and limitations

Technically ready: the production image builds, runs on PostgreSQL, applies migrations safely, and all automated tests pass. **It is not yet ready for real patients.** Before that, a state would need:

- [ ] **Government integrations:** ABDM (ABHA, HPR, HFR), UIDAI e-KYC and a licensed Aadhaar eSign provider, a DLT-registered SMS provider, NOTTO and e-RaktKosh. All are mocked today.
- [ ] **Approvals:** sign-off from the Appropriate Authority and the State, and the allocation policy adopted formally.
- [ ] **Security assurance:** a penetration test by a CERT-In empanelled auditor, hosting on a MeitY-empanelled cloud with backups and disaster recovery.
- [ ] **AI validation:** retraining and validating the models on registry outcomes, and a no-training data agreement before any identifiable content reaches Gemini.
- [ ] **Scale:** live notifications need a shared message bus to run more than one app instance.
- [ ] **Content:** a native-speaker review of the Tamil legal and consent text, Tamil PDFs, and properly licensed organ photographs for the landing page.
- [ ] **A pilot** with a small group of hospitals before a state-wide launch.

<details>
<summary><b>Replacing the landing page organ images</b></summary>

<br>

The current organ photographs are third-party stock images and must be replaced before any public or commercial deployment. Put the new photo in `scrollcraft/builds/organ-journey/source/`. From that folder, run `python cutout.py` (photos smaller than 1,600 px can first be enlarged locally with `python upscale.py <organ>`, which needs `pip install spandrel` and the official `RealESRGAN_x4plus.pth` in `models/`). Copy `out/*.webp` into `web/public/organs/` and `out/hd/*.webp` into `web/public/organs/hd/`.

</details>

<details>
<summary><b>Repository layout and documentation</b></summary>

<br>

```
server/       Node.js + Express + TypeScript API: allocation engine, AI inference, blood services,
              e-signature and PDFs, migrations, demo data
web/          React + Vite single-page app: public site, citizen portal, staff workspace
  src/i18n/   Tamil dictionary
  scripts/    translation tools (extract, check, merge)
ml/           XGBoost training pipeline (exports trees that the server evaluates natively)
e2e/          Playwright end-to-end tests and screenshot scripts
scripts/      smoke test and load test
scrollcraft/  source images and tools for the landing page organ animation
deploy/       Caddy reverse-proxy configuration
docs/         architecture, security, allocation policy, model card, ethics, deployment, testing
```

- [ARCHITECTURE.md](docs/ARCHITECTURE.md): the end-to-end workflow, modules and data model
- [ALLOCATION_POLICY.md](docs/ALLOCATION_POLICY.md): how patients are ranked
- [MODEL_CARD.md](docs/MODEL_CARD.md): the AI models, their metrics and their limits
- [SECURITY.md](docs/SECURITY.md): identity, access control, audit and data protection
- [ETHICS.md](docs/ETHICS.md): fairness and non-discrimination, including religious preferences
- [DEPLOYMENT.md](docs/DEPLOYMENT.md): running it for every hospital in a state
- [TESTING.md](docs/TESTING.md): what is tested and how to run it

</details>

<br>

<div align="center">

<sub>The code is released under the <a href="LICENSE">MIT licence</a>. The organ photographs on the landing page are third-party images and are not covered by it.</sub><br>
<sub>All people, hospitals, patients and blood centres in the demo data are fictional.</sub>

</div>
