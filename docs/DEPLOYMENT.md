# Deploying for every hospital in a state

## 1. Infrastructure
- **Hosting:** a MeitY-empanelled cloud region in India (or the State Data Centre). A single `docker compose` stack runs PostgreSQL 16, the application and Caddy (automatic HTTPS).
- **Sizing:** a state has roughly 50–150 transplant and retrieval hospitals and a few thousand staff. 2 vCPU / 4 GB for the app and 2 vCPU / 8 GB for managed PostgreSQL is ample. Allocation runs in milliseconds over tens of thousands of waiting-list records.
- **High availability:** use managed PostgreSQL with automatic failover and point-in-time recovery. To run more than one app instance, move the SSE fan-out (`server/src/notify/notify.ts`) to Postgres `LISTEN/NOTIFY` or Redis, and make sure the job runner (`server/src/jobs.ts`) runs in only one instance (use `pg_try_advisory_lock`).
- **Backups:** daily encrypted database dumps, plus the `/data` volume (uploaded documents). Test a restore every quarter.
- **Monitoring:** `/api/health` for uptime checks; ship container logs to your SIEM; alert on 5xx rates and job failures.

## 2. Configuration
1. `cp .env.example .env`, set `DOMAIN`, `PUBLIC_ORIGIN`, `POSTGRES_PASSWORD`, and generate `ENCRYPTION_KEY`, `HASH_PEPPER` and `SIGNING_KEY`.
2. Set `STATE_NAME` and `STATE_CODE`. Identifiers then read like `KA-DC-2026-000001`.
3. `docker compose up -d --build`. Migrations run automatically on start.
4. Create the first SOTTO officer. There is no public sign-up for staff by design:
   ```bash
   docker compose exec app node dist/db/bootstrap.js --email officer@state.gov.in --name "Dr. A. Officer"
   ```
   This creates the State authority, activates policy v1, and prints a one-time invitation link. The officer then approves hospital applications, and each hospital administrator invites their own staff.

## 3. Integrations to switch from mock to live
| Adapter (`server/src/integrations`) | What to obtain |
|---|---|
| ABDM: ABHA, HPR, HFR (`ABDM_MODE`) | ABDM sandbox, then production client credentials (the ABDM certification process) |
| SMS / WhatsApp (`SMS_PROVIDER`) | A DLT-registered sender ID and templates (TRAI) |
| e-Sign | An Aadhaar eSign ASP, or class-3 DSC tokens for statutory forms |
| NOTTO escalation (`NOTTO_MODE`) | NOTTO / ROTTO API access, or a documented manual hand-off |
| Traffic police (green corridor) | A state police control-room contact. Notifications already go to SOTTO and logistics roles. |

## 4. Go-live checklist
- [ ] Legal review of form numbering and wording against the state's THOTA notifications (`server/src/domain/medical.ts → DOC_TYPES`).
- [ ] SOTTO signs off allocation policy v1 (Policy screen; two officers).
- [ ] AI weight set to **0** until the models are retrained on registry outcomes (see MODEL_CARD.md).
- [ ] VAPT by a CERT-In empanelled auditor; fix findings; incident-response runbook.
- [ ] DPDP Act: privacy notice, consent text, data retention schedule, grievance officer.
- [ ] Training: one session per role, with the demo environment (`SEED_DEMO=true`) used as a sandbox.
- [ ] Pilot with 3–5 hospitals for 4–8 weeks, running in parallel with the current process; then onboard by district.
- [ ] Keep a paper/phone fallback procedure for outages; data entered afterwards is reconciled and audited.
