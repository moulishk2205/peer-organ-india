# Architecture and workflow

## 1. End-to-end workflow

### A. Onboarding and trust
1. **Hospital applies** (`/hospitals/apply`). It provides its HFR ID (checked against the Health Facility Registry), THOTA registration and expiry, location, the organs it is licensed for, and an administrator contact.
2. **SOTTO approves.** A one-time invitation is issued to the hospital administrator. Suspending a hospital immediately revokes all of its sessions.
3. **The administrator invites staff** and assigns roles. Clinicians must give an HPR ID, which is verified. Roles are never self-selected.
4. **Staff sign in** with email, a 12+ character password, and a TOTP authenticator app. MFA is mandatory in production.
5. **Citizens sign in** with a mobile OTP and then complete Aadhaar or ABHA e-KYC. Only the last 4 digits and a peppered hash of the Aadhaar number are stored.
6. **Pledge (Form 7).** The citizen chooses organs and tissues, adds a family nominee, and can record faith and last-rites preferences. A digitally signed PDF certificate is issued with a QR code that links to public verification.

### B. Deceased donation
| Step | Who | System behaviour |
|---|---|---|
| ICU alert | ICU physician | Creates the case (`TN-DC-…`). Coordinators, the board and SOTTO are notified. |
| Brain-stem death tests | Board member | Board of 4 distinct, HPR-verified members, none from the transplant team. Two tests at least 6 h apart, with all reflexes and the apnoea test recorded (Form 10). |
| Family consent | Coordinator | Pledge lookup. Consent or refusal (Form 8), the organs consented, the counsellor, and faith/last-rites preferences (e.g. release before sunset). |
| Online signatures | Board, family, coordinator | **Form 10**: the four Board members sign in the app, each re-confirming with their password or authenticator code. **Form 8**: the family member gets a personal SMS link (24 h), reads the form on their phone and signs with a mobile OTP or Aadhaar eSign; the coordinator signs as witness. The form content is frozen when the request starts (SHA-256 of a canonical JSON snapshot) and every signature attests to that hash. When the last person signs, a signed PDF is filed on the case for second-person verification, and the family can download their copy. Declines and expiry close the request and alert the coordinator. |
| Work-up | Coordinator, HLA lab | Blood group, HLA A/B/DR, virology, labs, comorbidities. Police clearance for MLC cases. |
| Pre-allocation checklist | System | Allocation is blocked until both tests are confirmed, consent is granted, typing is complete, and statutory documents are **verified by a second person**. |
| Allocation | Coordinator / SOTTO | Rule filters, then policy points, then the AI line item. A ranked list with an explanation is stored with its policy version. |
| Offers | System → recipient hospitals | Timed offers, sent by SMS and in-app. Declines need a reason code. On expiry the offer moves to the next candidate. **Fast-track**: when the AI predicts a high non-utilisation risk, or after N declines, parallel offers go out. |
| Crossmatch | Recipient HLA lab | A positive result re-opens allocation automatically. |
| Cross-clamp | Donor coordinator | Starts the viability clock for every organ. |
| Transport | Logistics | Road, green corridor, air or rail options with ETAs, checked against remaining viability. A green-corridor request alerts SOTTO. |
| Custody | Everyone who handles the box | A QR label is sealed. Each hand-off is scanned (holder, temperature, seal). IoT boxes post telemetry. Out-of-range readings raise critical alerts. |
| Receipt and transplant | Recipient hospital | Receipt can only be scanned by the recipient hospital. Transplant cannot be recorded without a negative crossmatch. |
| Follow-up | Surgeon | Outcomes at day 7/30/90/180/365. These feed future model retraining. |
| Gratitude | Patient → coordinator → donor family | Anonymous letter, moderated before it is shared. |
| No in-state taker | System | The organ is escalated to ROTTO/NOTTO through an adapter and SOTTO is alerted. |

### C. Living donation and paired exchange
1. Pair registration: relationship category (near relative / spouse / other), nationality, and an optional donor Aadhaar hash used to detect repeat donors.
2. Automatic integrity flags: unrelated donor, foreign national, donor under 21, the same donor in several pairs (HIGH), shared contact numbers.
3. Statutory documents are verified, and only then can an Authorisation Committee hearing be scheduled.
4. The committee decision needs at least 3 members. A video reference is required for unrelated donors. Approval is blocked while HIGH flags are open.
5. Incompatible approved pairs join the **state exchange pool**. The solver finds the best set of 2- and 3-way swaps (maximum transplants, then maximum predicted graft survival). A second SOTTO officer must approve before the hospitals are notified.

### D. Organs and tissues
- Organs: kidney, liver, heart, lungs, pancreas, intestine, hands (vascularised composite allograft, 6 h) and uterus (8 h; the engine requires a female donor and a female recipient). Hands and uterus have no AI points line because there is no outcome model for them yet.
- Tissues: cornea, skin, heart valves, bone, blood vessels, tendons, cartilage and amniotic membrane. Citizens pledge them from the donor card.
- Living donation: kidney, partial liver and uterus.

### E. Blood donation (`server/src/routes/blood.ts`, `routes/blood-ops.ts`, `domain/blood.ts`, `domain/blood-lab.ts`, `blood/service.ts`)
Blood centres are organisations of type `BLOOD_BANK`, run by users with the `BLOOD_BANK_OFFICER` role.

| Step | Who | What the platform enforces |
|---|---|---|
| Find blood | Public | Stock per centre and group, shown as available / low / out. No donor data. |
| Check eligibility | Public | NBTC rules: age 18 to 65, weight 45 / 50 kg, intervals (90 days men, 120 days women, 48 h apheresis), deferral questionnaire. |
| Register and book | Citizen (e-KYC verified) | Consent required; one upcoming slot; camp capacity; eligibility checked on the slot date. |
| Collect | Blood centre | Pre-donation check: Hb ≥ 12.5 g/dL, BP, pulse, temperature, weight; donation interval re-checked; bag number recorded. |
| Separate | Blood centre | Red cells, plasma, platelets, cryo; plasma and platelets only within 8 h of collection. Expiry set per component. |
| Test | Blood centre | HIV, HBV, HCV, syphilis, malaria. Units stay in quarantine until all are non-reactive. A reactive result discards every unit and confidentially defers the donor. |
| Request | Hospital staff | Patient reference, group, component, units, urgency, indication. |
| Issue | Blood centre | Only compatible, unexpired, released units, identical group first and first expiry first out; red cells need a compatible crossmatch. Row locks stop double issue. |
| Appeal | Blood centre | Notifies eligible compatible donors in the district by app and SMS; Bombay (Oh) appeals go state wide. |
| Haemovigilance | Blood centre and hospitals | Donor and transfusion reactions; severe reports alert the State. |
| Expiry | System job | Expired units are marked every tick. |
| Group | Blood centre | Forward (anti-A, anti-B, anti-D) and reverse (A, B, O cells) grouping plus antibody screen. Units are released only when screening is clear **and** the group is confirmed. A forward/reverse discrepancy, or a result that differs from a verified donor group, holds the units. A positive antibody screen discards plasma-rich components. Bombay (Oh) is recognised from anti-H. |
| Label | Blood centre | Each donation gets an ISBT 128 donation identification number (facility code + year + sequence, ISO 7064 Mod 37-2 check character) and a printable Code 128 label per unit. |
| Process | Blood centre | Irradiation (red cells within 14 days of collection; expiry becomes min(original, irradiation + 14 days, collection + 28 days)) and pre-storage leukoreduction (within 48 hours). Requests may require either; issue enforces it. |
| Emergency release | Blood centre | For EMERGENCY requests only, a named doctor can authorise uncrossmatched red cells: O negative unless the patient's group is confirmed on a current sample; Bombay patients only Bombay. The crossmatch is recorded afterwards; incompatible alerts the hospital to stop and files a severe haemovigilance report. |
| Return | Blood centre | Issued units without a transfusion record come back to stock if returned within 30 minutes or kept in a validated box with the seal intact; thawed plasma never. |
| Storage | Probes and staff | Fridges 2–6 °C, platelet agitators 20–24 °C, plasma freezers −30 °C or colder. An out of range reading opens an excursion, holds every unit stored in that kind of equipment and alerts by SMS; a medical officer releases or discards after it is back in range. Probes silent for 30 minutes are flagged offline. |
| Transfer | Two blood centres | Request → dispatch (units go IN_TRANSIT) → receive with a cold chain check (accepted into stock or discarded). |
| Lookback | System, blood centre, hospitals | A reactive result opens a lookback on the donor's donations in the previous 365 days: units in any stock are RECALLED; transfused units ask the receiving hospital to follow up the patient. Hospitals never see the donor or the marker; the lookback closes only after every follow up is recorded. |
| QC | Blood centre | 1% of components prepared each month (at least 4) are tested against DGHS specifications (haematocrit, platelet count and pH, factor VIII, fibrinogen). |
| Transfuse | Hospital | Bedside record with a two-person check; a unit crossmatched for another patient is refused. Vitals before and after, volume, outcome; a reaction is filed to haemovigilance and linked to the unit. |
| Programme | Hospital, blood centre | Thalassaemia, sickle cell, aplastic anaemia: interval, units per visit, phenotype, leukoreduced (and irradiated if needed). Each issued visit plans the next. |
| Report and comply | System, blood centre, State | Hourly e-RaktKosh stock publishing (mock adapter until NHM / C-DAC credentials), annual return (JSON or CSV), donor reminders once eligible again, and the blood centre drug licence: collection and issue are blocked once it lapses; the State records renewals. |

## 2. System design

```
Browser (React SPA) ──HTTPS──▶ Caddy ──▶ Node.js API (Express)
     ▲  Server-Sent Events                 │  ├─ auth (sessions, TOTP, OTP, e-KYC adapters)
     └─────────────────────────────────────┤  ├─ domain (THOTA rules, ABO/HLA, MELD, logistics)
                                           │  ├─ allocation engine + offer service + exchange solver
                                           │  ├─ AI inference (XGBoost trees, in-process)
                                           │  ├─ audit (hash chain) · approvals (four-eyes) · flags
                                           │  └─ jobs (offer expiry, viability alerts, housekeeping)
                                           ▼
                                PostgreSQL 16 (or embedded PGlite in development)
```

- **One deployable unit.** The API also serves the built SPA. AI inference runs natively in Node, so the server does not need Python.
- **Transactions.** Offer acceptance locks the offer and organ rows (`SELECT … FOR UPDATE`), so two hospitals can never both win the same organ.
- **Real-time.** In-process SSE fan-out. To scale beyond one instance, use Postgres `LISTEN/NOTIFY` or Redis pub/sub (see DEPLOYMENT.md).
- **Integrations** (`server/src/integrations`). ABDM (ABHA/HPR/HFR), SMS, e-sign and NOTTO sit behind narrow interfaces with mock drivers.

## 3. Data model (main tables)

`organizations`, `users`, `sessions`, `invites`, `pledges`, `recipients`, `donor_cases`, `brain_death_tests`, `case_organs`, `policies`, `allocation_runs`, `offers`, `living_pairs`, `committee_hearings`, `exchange_runs`, `transports`, `packages`, `custody_events`, `devices`, `telemetry`, `documents`, `approvals`, `break_glass`, `notifications`, `case_messages`, `letters`, `outcomes`, `risk_flags`, `blood_donors`, `blood_camps`, `blood_appointments`, `blood_donations`, `blood_units`, `blood_requests`, `blood_appeals`, `blood_appeal_responses`, `haemovigilance`, `blood_storage`, `blood_storage_readings`, `blood_storage_excursions`, `blood_transfers`, `blood_lookbacks`, `blood_lookback_items`, `blood_qc`, `blood_transfusions`, `blood_programme_patients`, `blood_sync_log`, and `esign_requests`, `esign_signatures`, `profile_change_requests`, and `audit_log` (hash-chained).
