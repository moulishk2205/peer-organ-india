/**
 * Ordered, append-only schema migrations. Never edit a migration that has shipped;
 * add a new one instead. Each entry runs inside a transaction.
 */
export const migrations: { name: string; sql: string }[] = [
  {
    name: '001_core',
    sql: /* sql */ `
CREATE TABLE organizations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type          text NOT NULL CHECK (type IN ('STATE_AUTHORITY','HOSPITAL','LAB','LOGISTICS')),
  name          text NOT NULL,
  short_code    text UNIQUE,
  hfr_id        text UNIQUE,
  thota_reg_no  text,
  thota_valid_until date,
  district      text,
  city          text,
  state         text NOT NULL,
  lat           double precision,
  lng           double precision,
  address       text,
  phone         text,
  email         text,
  capabilities  jsonb NOT NULL DEFAULT '{}'::jsonb,
  status        text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE','SUSPENDED','REJECTED')),
  status_reason text,
  contact       jsonb,
  approved_by   uuid,
  approved_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid REFERENCES organizations(id),
  kind                text NOT NULL CHECK (kind IN ('STAFF','CITIZEN')),
  name                text NOT NULL,
  email               text UNIQUE,
  phone               text UNIQUE,
  password_hash       text,
  roles               text[] NOT NULL DEFAULT '{}',
  designation         text,
  hpr_id              text UNIQUE,
  hpr_verified        boolean NOT NULL DEFAULT false,
  abha_id             text UNIQUE,
  aadhaar_last4       text,
  aadhaar_token       text UNIQUE,
  identity_verified_at timestamptz,
  mfa_secret_enc      text,
  mfa_enabled         boolean NOT NULL DEFAULT false,
  mfa_last_step       bigint NOT NULL DEFAULT 0,
  status              text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('INVITED','ACTIVE','LOCKED','DISABLED')),
  failed_logins       int NOT NULL DEFAULT 0,
  locked_until        timestamptz,
  preferred_lang      text NOT NULL DEFAULT 'en',
  dob                 date,
  sex                 text,
  district            text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_login_at       timestamptz
);
CREATE INDEX users_org_idx ON users(org_id);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  mfa_passed   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  ip           text,
  user_agent   text,
  revoked_at   timestamptz
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE otp_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  destination text NOT NULL,
  purpose     text NOT NULL,
  code_hash   text NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_dest_idx ON otp_challenges(destination, purpose);

CREATE TABLE invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id),
  email       text NOT NULL,
  name        text NOT NULL,
  roles       text[] NOT NULL,
  designation text,
  hpr_id      text,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  seq          bigserial PRIMARY KEY,
  ts           timestamptz NOT NULL DEFAULT now(),
  actor_id     uuid,
  actor_org_id uuid,
  action       text NOT NULL,
  entity_type  text,
  entity_id    text,
  data         jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip           text,
  prev_hash    text NOT NULL,
  hash         text NOT NULL
);
CREATE INDEX audit_entity_idx ON audit_log(entity_type, entity_id);
CREATE INDEX audit_actor_idx ON audit_log(actor_id);

CREATE TABLE pledges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id),
  pledge_no    text NOT NULL UNIQUE,
  organs       text[] NOT NULL,
  tissues      text[] NOT NULL DEFAULT '{}',
  nominees     jsonb NOT NULL DEFAULT '[]'::jsonb,
  care_preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  status       text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  signature    jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);
CREATE UNIQUE INDEX pledges_one_active ON pledges(user_id) WHERE status = 'ACTIVE';

CREATE TABLE recipients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registry_id     text NOT NULL UNIQUE,
  hospital_id     uuid NOT NULL REFERENCES organizations(id),
  organ           text NOT NULL,
  name            text NOT NULL,
  sex             text NOT NULL CHECK (sex IN ('M','F','O')),
  dob             date NOT NULL,
  phone           text,
  abha_id         text,
  district        text,
  nationality     text NOT NULL DEFAULT 'IN',
  blood_group     text NOT NULL,
  hla             jsonb NOT NULL DEFAULT '{}'::jsonb,
  unacceptable_antigens text[] NOT NULL DEFAULT '{}',
  cpra            int NOT NULL DEFAULT 0,
  height_cm       double precision,
  weight_kg       double precision,
  listing_date    date NOT NULL DEFAULT current_date,
  dialysis_start  date,
  urgency         jsonb NOT NULL DEFAULT '{}'::jsonb,
  clinical        jsonb NOT NULL DEFAULT '{}'::jsonb,
  consents        jsonb NOT NULL DEFAULT '{}'::jsonb,
  care_preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ON_HOLD','TRANSPLANTED','REMOVED','DECEASED')),
  status_reason   text,
  linked_user_id  uuid REFERENCES users(id),
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recipients_organ_status_idx ON recipients(organ, status);
CREATE INDEX recipients_hospital_idx ON recipients(hospital_id);

CREATE TABLE donor_cases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_no         text NOT NULL UNIQUE,
  hospital_id     uuid NOT NULL REFERENCES organizations(id),
  stage           text NOT NULL DEFAULT 'ALERT' CHECK (stage IN ('ALERT','BRAIN_DEATH_TESTING','BRAIN_DEATH_CONFIRMED','FAMILY_CONSENT','WORKUP','ALLOCATION','RETRIEVAL','CLOSED','NOT_PROCEEDING')),
  stage_reason    text,
  patient_ref     text,
  donor_name      text,
  age             int NOT NULL,
  sex             text NOT NULL,
  blood_group     text,
  height_cm       double precision,
  weight_kg       double precision,
  cause_of_death  text,
  gcs             int,
  is_mlc          boolean NOT NULL DEFAULT false,
  police_clearance text NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (police_clearance IN ('NOT_REQUIRED','PENDING','GRANTED','DENIED')),
  hla             jsonb NOT NULL DEFAULT '{}'::jsonb,
  virology        jsonb NOT NULL DEFAULT '{}'::jsonb,
  labs            jsonb NOT NULL DEFAULT '{}'::jsonb,
  comorbidities   jsonb NOT NULL DEFAULT '{}'::jsonb,
  pledge_id       uuid REFERENCES pledges(id),
  family          jsonb NOT NULL DEFAULT '{}'::jsonb,
  care_preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  cross_clamp_at  timestamptz,
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE brain_death_tests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id      uuid NOT NULL REFERENCES donor_cases(id),
  test_no      int NOT NULL CHECK (test_no IN (1,2)),
  performed_at timestamptz NOT NULL,
  board        uuid[] NOT NULL,
  findings     jsonb NOT NULL,
  result       text NOT NULL CHECK (result IN ('CONFIRMED','NOT_CONFIRMED')),
  recorded_by  uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, test_no)
);

CREATE TABLE case_organs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id         uuid NOT NULL REFERENCES donor_cases(id),
  organ           text NOT NULL,
  laterality      text,
  status          text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','ALLOCATING','ACCEPTED','RETRIEVED','IN_TRANSIT','DELIVERED','TRANSPLANTED','DISCARDED','ESCALATED')),
  quality         jsonb NOT NULL DEFAULT '{}'::jsonb,
  non_util_risk   double precision,
  recipient_id    uuid REFERENCES recipients(id),
  hospital_id     uuid REFERENCES organizations(id),
  discard_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX case_organs_case_idx ON case_organs(case_id);

CREATE TABLE policies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version     int NOT NULL,
  config      jsonb NOT NULL,
  notes       text,
  active      boolean NOT NULL DEFAULT false,
  created_by  uuid REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz
);
CREATE UNIQUE INDEX policies_version_idx ON policies(version);

CREATE TABLE allocation_runs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_organ_id  uuid NOT NULL REFERENCES case_organs(id),
  policy_version int NOT NULL,
  ranked         jsonb NOT NULL,
  excluded       jsonb NOT NULL,
  fast_track     boolean NOT NULL DEFAULT false,
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE offers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id         uuid NOT NULL REFERENCES allocation_runs(id),
  case_organ_id  uuid NOT NULL REFERENCES case_organs(id),
  recipient_id   uuid NOT NULL REFERENCES recipients(id),
  hospital_id    uuid NOT NULL REFERENCES organizations(id),
  rank           int NOT NULL,
  wave           int NOT NULL DEFAULT 1,
  status         text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','DECLINED','EXPIRED','WITHDRAWN','CROSSMATCH_POSITIVE')),
  sent_at        timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  responded_at   timestamptz,
  responded_by   uuid REFERENCES users(id),
  decline_code   text,
  decline_note   text,
  crossmatch     jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX offers_status_idx ON offers(status, expires_at);
CREATE INDEX offers_hospital_idx ON offers(hospital_id, status);
CREATE INDEX offers_organ_idx ON offers(case_organ_id);

CREATE TABLE living_pairs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair_no         text NOT NULL UNIQUE,
  hospital_id     uuid NOT NULL REFERENCES organizations(id),
  recipient_id    uuid NOT NULL REFERENCES recipients(id),
  organ           text NOT NULL DEFAULT 'KIDNEY',
  donor_name      text NOT NULL,
  donor_dob       date NOT NULL,
  donor_sex       text NOT NULL,
  donor_phone     text,
  donor_blood_group text NOT NULL,
  donor_hla       jsonb NOT NULL DEFAULT '{}'::jsonb,
  donor_weight_kg double precision,
  donor_nationality text NOT NULL DEFAULT 'IN',
  donor_aadhaar_token text,
  donor_clinical  jsonb NOT NULL DEFAULT '{}'::jsonb,
  relationship    text NOT NULL,
  relation_category text NOT NULL CHECK (relation_category IN ('NEAR_RELATIVE','SPOUSE','OTHER')),
  status          text NOT NULL DEFAULT 'DOCS_PENDING' CHECK (status IN ('DOCS_PENDING','COMMITTEE_SCHEDULED','APPROVED','REJECTED','IN_EXCHANGE_POOL','EXCHANGE_MATCHED','TRANSPLANTED','WITHDRAWN')),
  compatibility   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE committee_hearings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair_id       uuid NOT NULL REFERENCES living_pairs(id),
  scheduled_at  timestamptz NOT NULL,
  venue         text,
  members       uuid[] NOT NULL DEFAULT '{}',
  video_ref     text,
  decision      text CHECK (decision IN ('APPROVED','REJECTED','DEFERRED')),
  decision_notes text,
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE exchange_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  pool_size   int NOT NULL,
  cycles      jsonb NOT NULL,
  stats       jsonb NOT NULL,
  status      text NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED','APPROVED','DISCARDED')),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz
);

CREATE TABLE transports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_organ_id  uuid NOT NULL REFERENCES case_organs(id),
  mode           text NOT NULL CHECK (mode IN ('ROAD','GREEN_CORRIDOR','AIR','RAIL')),
  from_org       uuid NOT NULL REFERENCES organizations(id),
  to_org         uuid NOT NULL REFERENCES organizations(id),
  distance_km    double precision NOT NULL,
  eta_minutes    int NOT NULL,
  status         text NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED','DISPATCHED','IN_TRANSIT','ARRIVED','CANCELLED')),
  green_corridor text NOT NULL DEFAULT 'NOT_REQUESTED' CHECK (green_corridor IN ('NOT_REQUESTED','REQUESTED','CONFIRMED','DENIED')),
  police_unit    text,
  vehicle        text,
  notes          text,
  departed_at    timestamptz,
  arrived_at     timestamptz,
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE packages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_organ_id  uuid NOT NULL UNIQUE REFERENCES case_organs(id),
  label_code     text NOT NULL UNIQUE,
  status         text NOT NULL DEFAULT 'SEALED' CHECK (status IN ('SEALED','IN_TRANSIT','RECEIVED','OPENED')),
  holder         text,
  device_id      uuid,
  temp_min_c     double precision NOT NULL DEFAULT 2,
  temp_max_c     double precision NOT NULL DEFAULT 8,
  sealed_by      uuid REFERENCES users(id),
  sealed_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE custody_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id  uuid NOT NULL REFERENCES packages(id),
  event       text NOT NULL CHECK (event IN ('SEALED','HANDOFF','RECEIVED','OPENED','EXCEPTION')),
  from_party  text,
  to_party    text,
  by_user     uuid REFERENCES users(id),
  lat         double precision,
  lng         double precision,
  temp_c      double precision,
  seal_intact boolean,
  notes       text,
  ts          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id),
  name         text NOT NULL,
  api_key_hash text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);

CREATE TABLE telemetry (
  id         bigserial PRIMARY KEY,
  package_id uuid NOT NULL REFERENCES packages(id),
  device_id  uuid REFERENCES devices(id),
  ts         timestamptz NOT NULL DEFAULT now(),
  temp_c     double precision,
  lat        double precision,
  lng        double precision,
  shock_g    double precision
);
CREATE INDEX telemetry_pkg_idx ON telemetry(package_id, ts);

CREATE TABLE documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type  text NOT NULL,
  entity_id    uuid NOT NULL,
  doc_type     text NOT NULL,
  filename     text NOT NULL,
  mime         text NOT NULL,
  size_bytes   int NOT NULL,
  sha256       text NOT NULL,
  storage_key  text NOT NULL,
  status       text NOT NULL DEFAULT 'UPLOADED' CHECK (status IN ('UPLOADED','VERIFIED','REJECTED')),
  signature    jsonb,
  uploaded_by  uuid REFERENCES users(id),
  uploaded_org uuid REFERENCES organizations(id),
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  verified_by  uuid REFERENCES users(id),
  verified_at  timestamptz,
  review_note  text
);
CREATE INDEX documents_entity_idx ON documents(entity_type, entity_id);

CREATE TABLE approvals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action_type  text NOT NULL,
  entity_type  text NOT NULL,
  entity_id    text NOT NULL,
  org_scope    uuid,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary      text NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
  decided_by   uuid REFERENCES users(id),
  decided_at   timestamptz,
  reason       text
);

CREATE TABLE break_glass (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  entity_type   text NOT NULL,
  entity_id     uuid NOT NULL,
  reason        text NOT NULL,
  granted_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  reviewed_by   uuid REFERENCES users(id),
  reviewed_at   timestamptz,
  review_outcome text
);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,
  severity   text NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
  title      text NOT NULL,
  body       text,
  link       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX notifications_user_idx ON notifications(user_id, read_at);

CREATE TABLE case_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id    uuid NOT NULL REFERENCES donor_cases(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  org_id     uuid REFERENCES organizations(id),
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE letters (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id  uuid NOT NULL REFERENCES recipients(id),
  case_id       uuid REFERENCES donor_cases(id),
  author_user   uuid REFERENCES users(id),
  body          text NOT NULL,
  language      text NOT NULL DEFAULT 'en',
  status        text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','APPROVED','REJECTED')),
  moderated_by  uuid REFERENCES users(id),
  moderated_at  timestamptz,
  moderation_note text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE outcomes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_organ_id uuid REFERENCES case_organs(id),
  living_pair_id uuid REFERENCES living_pairs(id),
  recipient_id  uuid NOT NULL REFERENCES recipients(id),
  followup_day  int NOT NULL,
  graft_functioning boolean NOT NULL,
  patient_alive boolean NOT NULL,
  creatinine    double precision,
  notes         text,
  recorded_by   uuid REFERENCES users(id),
  recorded_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE risk_flags (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type  text NOT NULL,
  entity_id    uuid NOT NULL,
  code         text NOT NULL,
  severity     text NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH')),
  details      text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_by  uuid REFERENCES users(id),
  resolved_at  timestamptz,
  resolution   text
);
CREATE INDEX risk_flags_open_idx ON risk_flags(resolved_at);

CREATE TABLE counters (
  name  text PRIMARY KEY,
  value bigint NOT NULL
);
`,
  },
  {
    name: '002_citizen_updates',
    sql: /* sql */ `
-- Updates to patients, living donors and donor families. Nothing reaches a citizen until a
-- hospital coordinator publishes it (system events only create DRAFTs for approval).
CREATE TABLE citizen_updates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audience     text NOT NULL CHECK (audience IN ('RECIPIENT','LIVING_DONOR','DONOR_FAMILY')),
  entity_id    uuid NOT NULL,
  hospital_id  uuid NOT NULL REFERENCES organizations(id),
  kind         text NOT NULL DEFAULT 'INFO' CHECK (kind IN ('INFO','ACTION','MILESTONE','URGENT')),
  title        text NOT NULL,
  body         text NOT NULL,
  status       text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','DISCARDED')),
  trigger      text,
  created_by   uuid REFERENCES users(id),
  published_by uuid REFERENCES users(id),
  published_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX citizen_updates_entity_idx ON citizen_updates(audience, entity_id, status);
CREATE INDEX citizen_updates_hospital_idx ON citizen_updates(hospital_id, status);
`,
  },
  {
    name: '003_performance_indexes',
    sql: /* sql */ `
-- Indexes for the most frequent filters (found during load testing).
CREATE INDEX IF NOT EXISTS donor_cases_hospital_stage_idx ON donor_cases(hospital_id, stage);
CREATE INDEX IF NOT EXISTS case_organs_status_idx ON case_organs(status);
CREATE INDEX IF NOT EXISTS case_organs_recipient_idx ON case_organs(recipient_id);
CREATE INDEX IF NOT EXISTS offers_recipient_status_idx ON offers(recipient_id, status);
CREATE INDEX IF NOT EXISTS offers_run_idx ON offers(run_id);
CREATE INDEX IF NOT EXISTS allocation_runs_organ_idx ON allocation_runs(case_organ_id, created_at DESC);
CREATE INDEX IF NOT EXISTS living_pairs_hospital_status_idx ON living_pairs(hospital_id, status);
CREATE INDEX IF NOT EXISTS pledges_status_idx ON pledges(status);
CREATE INDEX IF NOT EXISTS recipients_status_idx ON recipients(status);
CREATE INDEX IF NOT EXISTS recipients_phone_idx ON recipients(phone);
CREATE INDEX IF NOT EXISTS users_roles_idx ON users USING gin(roles);
CREATE INDEX IF NOT EXISTS approvals_status_idx ON approvals(status, org_scope);
CREATE INDEX IF NOT EXISTS sessions_token_idx ON sessions(token_hash);
`,
  },
  {
    name: '004_blood_donation',
    sql: /* sql */ `
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_type_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_type_check CHECK (type IN ('STATE_AUTHORITY','HOSPITAL','LAB','LOGISTICS','BLOOD_BANK'));

CREATE TABLE blood_donors (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL UNIQUE REFERENCES users(id),
  donor_no           text NOT NULL UNIQUE,
  blood_group        text NOT NULL,
  group_verified     boolean NOT NULL DEFAULT false,
  weight_kg          double precision,
  district           text,
  available_for_emergency boolean NOT NULL DEFAULT true,
  stem_cell_registry boolean NOT NULL DEFAULT false,
  permanent_deferral text,
  temporary_deferral_until date,
  deferral_reason    text,
  last_whole_blood_at timestamptz,
  last_apheresis_at  timestamptz,
  total_donations    int NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blood_donors_group_idx ON blood_donors(blood_group, district);

CREATE TABLE blood_camps (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_id    uuid NOT NULL REFERENCES organizations(id),
  title      text NOT NULL,
  organiser  text,
  venue      text NOT NULL,
  district   text NOT NULL,
  lat        double precision,
  lng        double precision,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  capacity   int NOT NULL DEFAULT 100,
  status     text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','COMPLETED','CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE blood_appointments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_id   uuid NOT NULL REFERENCES blood_donors(id),
  bank_id    uuid NOT NULL REFERENCES organizations(id),
  camp_id    uuid REFERENCES blood_camps(id),
  slot_at    timestamptz NOT NULL,
  type       text NOT NULL DEFAULT 'WHOLE_BLOOD',
  status     text NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED','ATTENDED','NO_SHOW','CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blood_appointments_bank_idx ON blood_appointments(bank_id, slot_at);

CREATE TABLE blood_donations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donation_no   text NOT NULL UNIQUE,
  donor_id      uuid NOT NULL REFERENCES blood_donors(id),
  bank_id       uuid NOT NULL REFERENCES organizations(id),
  camp_id       uuid REFERENCES blood_camps(id),
  type          text NOT NULL CHECK (type IN ('WHOLE_BLOOD','PLATELET_APHERESIS','PLASMA_APHERESIS')),
  volume_ml     int NOT NULL,
  bag_no        text NOT NULL,
  pre_screening jsonb NOT NULL DEFAULT '{}'::jsonb,
  screening     jsonb NOT NULL DEFAULT '{}'::jsonb,
  status        text NOT NULL DEFAULT 'QUARANTINE' CHECK (status IN ('QUARANTINE','RELEASED','DISCARDED')),
  collected_by  uuid REFERENCES users(id),
  collected_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blood_donations_bank_idx ON blood_donations(bank_id, collected_at);
CREATE INDEX blood_donations_donor_idx ON blood_donations(donor_id);

CREATE TABLE blood_units (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_no      text NOT NULL UNIQUE,
  donation_id  uuid NOT NULL REFERENCES blood_donations(id),
  bank_id      uuid NOT NULL REFERENCES organizations(id),
  component    text NOT NULL,
  blood_group  text NOT NULL,
  volume_ml    int NOT NULL,
  prepared_at  timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'QUARANTINE' CHECK (status IN ('QUARANTINE','AVAILABLE','RESERVED','ISSUED','EXPIRED','DISCARDED')),
  request_id   uuid,
  issued_at    timestamptz,
  discard_reason text
);
CREATE INDEX blood_units_stock_idx ON blood_units(bank_id, status, blood_group, component);
CREATE INDEX blood_units_expiry_idx ON blood_units(status, expires_at);

CREATE TABLE blood_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_no    text NOT NULL UNIQUE,
  hospital_id   uuid NOT NULL REFERENCES organizations(id),
  bank_id       uuid REFERENCES organizations(id),
  patient_ref   text NOT NULL,
  patient_blood_group text NOT NULL,
  component     text NOT NULL,
  units         int NOT NULL CHECK (units BETWEEN 1 AND 20),
  units_issued  int NOT NULL DEFAULT 0,
  urgency       text NOT NULL CHECK (urgency IN ('ROUTINE','URGENT','EMERGENCY')),
  indication    text NOT NULL,
  required_by   timestamptz,
  status        text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PARTIAL','ISSUED','CANCELLED','REJECTED')),
  notes         text,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blood_requests_status_idx ON blood_requests(status, bank_id);

CREATE TABLE blood_appeals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_id      uuid NOT NULL REFERENCES organizations(id),
  blood_group  text NOT NULL,
  units_needed int NOT NULL,
  district     text NOT NULL,
  message      text NOT NULL,
  status       text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  notified     int NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz
);

CREATE TABLE blood_appeal_responses (
  appeal_id  uuid NOT NULL REFERENCES blood_appeals(id),
  donor_id   uuid NOT NULL REFERENCES blood_donors(id),
  response   text NOT NULL CHECK (response IN ('COMING','UNAVAILABLE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (appeal_id, donor_id)
);

CREATE TABLE haemovigilance (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('DONOR_REACTION','TRANSFUSION_REACTION')),
  org_id      uuid NOT NULL REFERENCES organizations(id),
  donation_id uuid REFERENCES blood_donations(id),
  unit_id     uuid REFERENCES blood_units(id),
  severity    text NOT NULL CHECK (severity IN ('MILD','MODERATE','SEVERE')),
  description text NOT NULL,
  reported_by uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
`,
  },
  {
    name: '005_blood_operations',
    sql: /* sql */ `
-- Blood centre licences and ISBT 128 facility codes
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS drug_licence_no text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS drug_licence_valid_until date;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS isbt_fin text;

ALTER TABLE blood_donors ADD COLUMN IF NOT EXISTS last_reminder_at timestamptz;

ALTER TABLE blood_donations ADD COLUMN IF NOT EXISTS din text;
ALTER TABLE blood_donations ADD COLUMN IF NOT EXISTS grouping jsonb;
ALTER TABLE blood_donations ADD COLUMN IF NOT EXISTS donation_mode text NOT NULL DEFAULT 'VOLUNTARY';
ALTER TABLE blood_donations ADD CONSTRAINT blood_donations_mode_check CHECK (donation_mode IN ('VOLUNTARY','REPLACEMENT'));
ALTER TABLE blood_donations ADD COLUMN IF NOT EXISTS hold_reason text;
CREATE UNIQUE INDEX IF NOT EXISTS blood_donations_din_idx ON blood_donations(din) WHERE din IS NOT NULL;

ALTER TABLE blood_units DROP CONSTRAINT IF EXISTS blood_units_status_check;
ALTER TABLE blood_units ADD CONSTRAINT blood_units_status_check CHECK (status IN ('QUARANTINE','AVAILABLE','RESERVED','ISSUED','EXPIRED','DISCARDED','IN_TRANSIT','RECALLED'));
ALTER TABLE blood_units ADD COLUMN IF NOT EXISTS irradiated_at timestamptz;
ALTER TABLE blood_units ADD COLUMN IF NOT EXISTS leukoreduced boolean NOT NULL DEFAULT false;
ALTER TABLE blood_units ADD COLUMN IF NOT EXISTS hold_reason text;
ALTER TABLE blood_units ADD COLUMN IF NOT EXISTS crossmatch text;
ALTER TABLE blood_units ADD COLUMN IF NOT EXISTS returned_at timestamptz;
ALTER TABLE blood_units ADD COLUMN IF NOT EXISTS transfer_id uuid;
CREATE INDEX IF NOT EXISTS blood_units_request_idx ON blood_units(request_id);
CREATE INDEX IF NOT EXISTS blood_units_donation_idx ON blood_units(donation_id);

ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS special_requirements text[] NOT NULL DEFAULT '{}';
ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS emergency_release boolean NOT NULL DEFAULT false;
ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS emergency_authorised_by text;
ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS crossmatch_pending boolean NOT NULL DEFAULT false;
ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS units_returned int NOT NULL DEFAULT 0;
ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS programme_patient_id uuid;

-- Storage equipment and continuous temperature monitoring
CREATE TABLE blood_storage (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_id         uuid NOT NULL REFERENCES organizations(id),
  name            text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('RED_CELL_FRIDGE','PLATELET_AGITATOR','PLASMA_FREEZER')),
  min_c           double precision NOT NULL,
  max_c           double precision NOT NULL,
  device_id       text,
  status          text NOT NULL DEFAULT 'NORMAL' CHECK (status IN ('NORMAL','ALARM','OFFLINE')),
  last_temp_c     double precision,
  last_reading_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE blood_storage_readings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_id  uuid NOT NULL REFERENCES blood_storage(id),
  temp_c      double precision NOT NULL,
  alarm       boolean NOT NULL DEFAULT false,
  source      text NOT NULL DEFAULT 'DEVICE' CHECK (source IN ('DEVICE','MANUAL')),
  recorded_by uuid REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blood_storage_readings_idx ON blood_storage_readings(storage_id, recorded_at DESC);
CREATE TABLE blood_storage_excursions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_id    uuid NOT NULL REFERENCES blood_storage(id),
  bank_id       uuid NOT NULL REFERENCES organizations(id),
  started_at    timestamptz NOT NULL DEFAULT now(),
  ended_at      timestamptz,
  worst_temp_c  double precision NOT NULL,
  units_held    int NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
  decision      text CHECK (decision IN ('RELEASE','DISCARD')),
  resolution    text,
  resolved_by   uuid REFERENCES users(id),
  resolved_at   timestamptz
);

-- Stock movement between blood centres
CREATE TABLE blood_transfers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_no   text NOT NULL UNIQUE,
  from_bank     uuid NOT NULL REFERENCES organizations(id),
  to_bank       uuid NOT NULL REFERENCES organizations(id),
  blood_group   text NOT NULL,
  component     text NOT NULL,
  units         int NOT NULL CHECK (units BETWEEN 1 AND 50),
  unit_ids      uuid[] NOT NULL DEFAULT '{}',
  reason        text NOT NULL,
  status        text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','DISPATCHED','RECEIVED','REJECTED','CANCELLED')),
  notes         text,
  requested_by  uuid REFERENCES users(id),
  dispatched_by uuid REFERENCES users(id),
  received_by   uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz,
  received_at   timestamptz
);

-- Lookback: tracing earlier donations of a donor who later tests reactive
CREATE TABLE blood_lookbacks (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lookback_no         text NOT NULL UNIQUE,
  bank_id             uuid NOT NULL REFERENCES organizations(id),
  donor_id            uuid NOT NULL REFERENCES blood_donors(id),
  trigger_donation_id uuid NOT NULL REFERENCES blood_donations(id),
  markers             text[] NOT NULL,
  status              text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  closed_by           uuid REFERENCES users(id),
  closed_at           timestamptz
);
CREATE TABLE blood_lookback_items (
  lookback_id     uuid NOT NULL REFERENCES blood_lookbacks(id),
  unit_id         uuid NOT NULL REFERENCES blood_units(id),
  prior_status    text NOT NULL,
  action          text NOT NULL CHECK (action IN ('RECALLED','RECIPIENT_FOLLOW_UP','NO_ACTION')),
  hospital_id     uuid REFERENCES organizations(id),
  acknowledged_at timestamptz,
  acknowledged_by uuid REFERENCES users(id),
  outcome         text,
  PRIMARY KEY (lookback_id, unit_id)
);

-- Component quality control
CREATE TABLE blood_qc (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_id     uuid NOT NULL REFERENCES organizations(id),
  unit_id     uuid REFERENCES blood_units(id),
  component   text NOT NULL,
  results     jsonb NOT NULL,
  pass        boolean NOT NULL,
  failures    text[] NOT NULL DEFAULT '{}',
  tested_by   uuid REFERENCES users(id),
  tested_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blood_qc_bank_idx ON blood_qc(bank_id, tested_at);

-- Bedside transfusion record
CREATE TABLE blood_transfusions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id       uuid NOT NULL UNIQUE REFERENCES blood_units(id),
  request_id    uuid NOT NULL REFERENCES blood_requests(id),
  hospital_id   uuid NOT NULL REFERENCES organizations(id),
  patient_ref   text NOT NULL,
  pre_hb        double precision,
  pre_vitals    jsonb NOT NULL,
  post_vitals   jsonb,
  started_at    timestamptz NOT NULL,
  ended_at      timestamptz,
  volume_ml     int,
  outcome       text NOT NULL CHECK (outcome IN ('COMPLETED','STOPPED')),
  reaction_id   uuid REFERENCES haemovigilance(id),
  checked_by    text NOT NULL,
  recorded_by   uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Regular transfusion programme (thalassaemia, sickle cell disease, aplastic anaemia)
CREATE TABLE blood_programme_patients (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id         uuid NOT NULL REFERENCES organizations(id),
  bank_id             uuid REFERENCES organizations(id),
  patient_ref         text NOT NULL,
  condition           text NOT NULL CHECK (condition IN ('THALASSAEMIA','SICKLE_CELL','APLASTIC_ANAEMIA','HAEMOPHILIA','OTHER')),
  blood_group         text NOT NULL,
  phenotype           jsonb NOT NULL DEFAULT '{}'::jsonb,
  interval_days       int NOT NULL CHECK (interval_days BETWEEN 7 AND 90),
  units_per_visit     int NOT NULL CHECK (units_per_visit BETWEEN 1 AND 4),
  requirements        text[] NOT NULL DEFAULT '{}',
  target_pre_hb       double precision NOT NULL DEFAULT 9.5,
  last_transfusion_at timestamptz,
  next_due_at         date NOT NULL,
  active              boolean NOT NULL DEFAULT true,
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, patient_ref)
);

-- Pushes to national systems (e-RaktKosh stock)
CREATE TABLE blood_sync_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_id    uuid NOT NULL REFERENCES organizations(id),
  system     text NOT NULL,
  ok         boolean NOT NULL,
  reference  text,
  summary    jsonb,
  error      text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blood_sync_log_idx ON blood_sync_log(bank_id, created_at DESC);
`,
  },
  {
    name: '006_citizen_profile',
    sql: /* sql */ `
ALTER TABLE users ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS emergency_contact jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_sms boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS aadhaar_verified_at timestamptz;
UPDATE users SET aadhaar_verified_at = identity_verified_at WHERE aadhaar_token IS NOT NULL AND aadhaar_verified_at IS NULL;

-- Changes to verified identity details need approval by the State authority.
CREATE TABLE profile_change_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_no   text NOT NULL UNIQUE,
  user_id      uuid NOT NULL REFERENCES users(id),
  field        text NOT NULL CHECK (field IN ('name','dob','sex','phone','abha')),
  old_value    text,
  new_value    text NOT NULL,
  reason       text NOT NULL,
  phone_verified boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
  review_note  text,
  reviewed_by  uuid REFERENCES users(id),
  reviewed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX profile_change_requests_status_idx ON profile_change_requests(status, created_at);
CREATE UNIQUE INDEX profile_change_requests_one_open ON profile_change_requests(user_id, field) WHERE status = 'PENDING';
`,
  },
  {
    name: '007_online_signatures',
    sql: /* sql */ `
-- Online signing of statutory forms. A request freezes the exact form content (payload + hash);
-- every signature attests to that hash, so a later change to the case cannot alter what was signed.
CREATE TABLE esign_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_no    text NOT NULL UNIQUE,
  case_id       uuid NOT NULL REFERENCES donor_cases(id),
  form          text NOT NULL CHECK (form IN ('FORM_8','FORM_10')),
  status        text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COMPLETED','DECLINED','CANCELLED','EXPIRED')),
  payload       jsonb NOT NULL,
  payload_hash  text NOT NULL,
  document_id   uuid REFERENCES documents(id),
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  completed_at  timestamptz,
  closed_reason text
);
CREATE UNIQUE INDEX esign_requests_one_open ON esign_requests(case_id, form) WHERE status = 'PENDING';
CREATE TABLE esign_signatures (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id      uuid NOT NULL REFERENCES esign_requests(id),
  signer_kind     text NOT NULL CHECK (signer_kind IN ('FAMILY','WITNESS','BOARD')),
  position        text,
  signer_user_id  uuid REFERENCES users(id),
  signer_name     text NOT NULL,
  designation     text,
  phone           text,
  token_hash      text UNIQUE,
  token_sent_at   timestamptz,
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SIGNED','DECLINED')),
  method          text CHECK (method IN ('MOBILE_OTP','AADHAAR_ESIGN','STAFF_PASSWORD','STAFF_TOTP')),
  aadhaar_last4   text,
  signed_at       timestamptz,
  ip              text,
  user_agent      text,
  attestation     jsonb,
  declined_reason text,
  sort            int NOT NULL DEFAULT 0
);
CREATE INDEX esign_signatures_request_idx ON esign_signatures(request_id);
CREATE INDEX esign_signatures_signer_idx ON esign_signatures(signer_user_id, status);
`,
  },
  {
    name: '008_staff_profile',
    sql: /* sql */ `
-- Profile change requests also cover staff (authority) accounts: identity details are approved by
-- the hospital administrator, or by the State authority for State staff and hospital administrators.
ALTER TABLE profile_change_requests DROP CONSTRAINT IF EXISTS profile_change_requests_field_check;
ALTER TABLE profile_change_requests ADD CONSTRAINT profile_change_requests_field_check CHECK (field IN ('name','dob','sex','phone','abha','email','designation','hpr'));
ALTER TABLE profile_change_requests ADD COLUMN IF NOT EXISTS account_kind text NOT NULL DEFAULT 'CITIZEN';
ALTER TABLE profile_change_requests ADD COLUMN IF NOT EXISTS org_id uuid REFERENCES organizations(id);
ALTER TABLE profile_change_requests ADD COLUMN IF NOT EXISTS reviewer_scope text NOT NULL DEFAULT 'STATE';
`,
  },
  {
    name: '009_interface_languages',
    sql: /* sql */ `
-- The interface is offered in English and Tamil. Anyone who had chosen another language uses English.
UPDATE users SET preferred_lang = 'en' WHERE preferred_lang NOT IN ('en', 'ta');
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_preferred_lang_check;
ALTER TABLE users ADD CONSTRAINT users_preferred_lang_check CHECK (preferred_lang IN ('en', 'ta'));
`,
  },
];
