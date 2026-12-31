-- BRANDEX NEXUS CMS 2.0 — Neon PostgreSQL Schema
-- Run once against your Neon database (e.g. psql "$DATABASE_URL" -f db/schema.sql)
-- Enforces unique references, payment-gate invariants, immutable audit logs,
-- zero REC/case-opening fee policy, and indexes for paginated/targeted queries.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Users & RBAC
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  uid           TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  title         TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'associate', 'finance', 'viewer')),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  photo_url     TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_role_active ON users (role, active);

-- ---------------------------------------------------------------------------
-- 2. Clients
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clients (
  id            TEXT PRIMARY KEY,
  client_code   TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  company_name  TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL DEFAULT '',
  phone         TEXT NOT NULL DEFAULT '',
  city          TEXT NOT NULL DEFAULT '',
  country       TEXT NOT NULL DEFAULT '',
  address       TEXT NOT NULL DEFAULT '',
  drive_folder_id       TEXT NOT NULL DEFAULT '',
  default_s1_fee        NUMERIC(14, 2) CHECK (default_s1_fee IS NULL OR default_s1_fee >= 0),
  default_s2_fee        NUMERIC(14, 2) CHECK (default_s2_fee IS NULL OR default_s2_fee >= 0),
  default_s3_fee        NUMERIC(14, 2) CHECK (default_s3_fee IS NULL OR default_s3_fee >= 0),
  default_s4_fee        NUMERIC(14, 2) CHECK (default_s4_fee IS NULL OR default_s4_fee >= 0),
  default_delivery_fee  NUMERIC(14, 2) CHECK (default_delivery_fee IS NULL OR default_delivery_fee >= 0),
  custom_service_rates  JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes                 TEXT NOT NULL DEFAULT '',
  owner_id              TEXT NOT NULL REFERENCES users(uid) ON UPDATE CASCADE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_client_code_format CHECK (client_code ~ '^[A-Za-z0-9_-]{2,40}$')
);

CREATE INDEX IF NOT EXISTS idx_clients_name ON clients (LOWER(name), id);
CREATE INDEX IF NOT EXISTS idx_clients_city ON clients (LOWER(city));

-- ---------------------------------------------------------------------------
-- 3. Cases (4-Stage Trademark / Copyright Lifecycle)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cases (
  id                    TEXT PRIMARY KEY,
  case_ref              TEXT NOT NULL UNIQUE,
  tm_number             TEXT NOT NULL DEFAULT '',
  mark_name             TEXT NOT NULL,
  mark_type             TEXT NOT NULL DEFAULT 'Word' CHECK (mark_type IN ('Word', 'Device', 'Combined', 'Copyright', 'Unknown')),
  nice_class            TEXT NOT NULL DEFAULT '',
  city                  TEXT NOT NULL DEFAULT '',
  jurisdiction          TEXT NOT NULL DEFAULT 'Pakistan IPO',
  client_id             TEXT NOT NULL REFERENCES clients(id) ON UPDATE CASCADE,
  client_name           TEXT NOT NULL DEFAULT '',
  client_code           TEXT NOT NULL DEFAULT '',
  stage                 TEXT NOT NULL CHECK (stage IN ('stage_1', 'stage_2', 'stage_3', 'stage_4', 'completed', 'stopped')),
  sub_stage             TEXT NOT NULL,
  priority              TEXT NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Normal', 'High', 'Urgent')),
  filing_date           DATE,
  internal_deadline     DATE,
  statutory_deadline    DATE,
  journal_number        TEXT NOT NULL DEFAULT '',
  journal_date          DATE,
  journal_page          TEXT NOT NULL DEFAULT '',
  tags                  TEXT[] NOT NULL DEFAULT '{}',

  drive_folder_id       TEXT NOT NULL DEFAULT '',
  service_group         TEXT NOT NULL DEFAULT 'Trademark' CHECK (service_group IN ('Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other')),
  case_series           TEXT NOT NULL DEFAULT 'N' CHECK (case_series IN ('A', 'N', 'X')),
  idempotency_key       TEXT,
  source_master_row     INTEGER,
  source_record_id      TEXT NOT NULL DEFAULT '',
  financials_verified   BOOLEAN NOT NULL DEFAULT TRUE,

  -- Payment gate totals synchronized transactionally from client ledger
  s1_fee                NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (s1_fee >= 0),
  s1_paid               NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (s1_paid >= 0),
  s1_cleared            BOOLEAN NOT NULL DEFAULT FALSE,
  s2_fee                NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (s2_fee >= 0),
  s2_paid               NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (s2_paid >= 0),
  s2_cleared            BOOLEAN NOT NULL DEFAULT FALSE,
  s3_fee                NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (s3_fee >= 0),
  s3_paid               NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (s3_paid >= 0),
  s3_cleared            BOOLEAN NOT NULL DEFAULT FALSE,
  s4_fee                NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (s4_fee >= 0),
  s4_paid               NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (s4_paid >= 0),
  s4_cleared            BOOLEAN NOT NULL DEFAULT FALSE,
  delivery_fee          NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  delivery_paid         NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (delivery_paid >= 0),
  delivery_cleared      BOOLEAN NOT NULL DEFAULT FALSE,

  -- Mandatory policy: zero REC & case opening charges
  rec_fee               NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (rec_fee = 0),
  case_opening_fee      NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (case_opening_fee = 0),

  -- Certificate & courier delivery
  delivery_confirmed    BOOLEAN NOT NULL DEFAULT FALSE,
  delivery_confirmed_at TIMESTAMPTZ,
  courier_name          TEXT NOT NULL DEFAULT '',
  delivery_tracking_no  TEXT NOT NULL DEFAULT '',
  delivered_to          TEXT NOT NULL DEFAULT '',
  certificate_number    TEXT NOT NULL DEFAULT '',
  certificate_date      DATE,

  -- Stop metadata (required reason when stopped)
  stopped_reason        TEXT NOT NULL DEFAULT '',
  stopped_at            TIMESTAMPTZ,
  stopped_by            TEXT NOT NULL DEFAULT '',

  notes                 TEXT NOT NULL DEFAULT '',
  owner_id              TEXT NOT NULL REFERENCES users(uid) ON UPDATE CASCADE,
  created_by            TEXT NOT NULL DEFAULT '',
  updated_by            TEXT NOT NULL DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_case_ref_format CHECK (case_ref ~ '^[A-Za-z0-9_-]{3,60}$'),
  CONSTRAINT chk_stopped_reason CHECK (stage <> 'stopped' OR char_length(btrim(stopped_reason)) >= 5),
  CONSTRAINT chk_import_financials_pending CHECK (financials_verified OR NOT (s1_cleared OR s2_cleared OR s3_cleared OR s4_cleared OR delivery_cleared)),
  CONSTRAINT chk_completed_gate CHECK (
    stage <> 'completed' OR (s4_cleared AND delivery_cleared AND delivery_confirmed)
  ),
  CONSTRAINT chk_tags_limit CHECK (COALESCE(array_length(tags, 1), 0) <= 10)
);

CREATE INDEX IF NOT EXISTS idx_cases_updated_at ON cases (updated_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_cases_stage_sub ON cases (stage, sub_stage);
CREATE INDEX IF NOT EXISTS idx_cases_client_id ON cases (client_id);
CREATE INDEX IF NOT EXISTS idx_cases_tm_digits ON cases (regexp_replace(tm_number, '\D', '', 'g'));
CREATE INDEX IF NOT EXISTS idx_cases_journal_number ON cases (journal_number) WHERE journal_number <> '';
CREATE INDEX IF NOT EXISTS idx_cases_statutory_deadline ON cases (statutory_deadline) WHERE stage NOT IN ('completed', 'stopped') AND statutory_deadline IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cases_internal_deadline ON cases (internal_deadline) WHERE stage NOT IN ('completed', 'stopped') AND internal_deadline IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cases_tags_gin ON cases USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_cases_mark_search ON cases (LOWER(mark_name));
CREATE UNIQUE INDEX IF NOT EXISTS uq_cases_idempotency_key ON cases (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cases_service_group ON cases (service_group, stage);
CREATE INDEX IF NOT EXISTS idx_cases_series_ref ON cases (case_series, case_ref);

-- ---------------------------------------------------------------------------
-- 4. Case Operational Plans (Checklist & Action Dates)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS case_plans (
  case_id             TEXT PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
  case_ref            TEXT NOT NULL,
  task                TEXT NOT NULL DEFAULT '',
  disposition         TEXT NOT NULL DEFAULT 'Active',
  pending_with        TEXT NOT NULL DEFAULT '',
  applicant_type      TEXT NOT NULL DEFAULT '',
  next_action         TEXT NOT NULL DEFAULT '',
  action_date         DATE,
  follow_up_date      DATE,
  legal_deadline_date DATE,
  checklist           JSONB NOT NULL DEFAULT '{}'::jsonb,
  owner_id            TEXT NOT NULL REFERENCES users(uid) ON UPDATE CASCADE,
  updated_by          TEXT NOT NULL DEFAULT '',
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- 5. Ledger (Financial Source of Truth)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ledger_entries (
  id              TEXT PRIMARY KEY,
  case_id         TEXT NOT NULL REFERENCES cases(id) ON UPDATE CASCADE,
  case_ref        TEXT NOT NULL,
  ledger_type     TEXT NOT NULL DEFAULT 'client' CHECK (ledger_type IN ('client')),
  category        TEXT NOT NULL CHECK (category IN ('S1', 'S2', 'S3', 'S4', 'DELIVERY', 'OTHER')),
  service_group   TEXT NOT NULL DEFAULT 'Trademark' CHECK (service_group IN ('Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other')),
  entry_kind      TEXT NOT NULL CHECK (entry_kind IN ('request', 'receipt', 'disbursement', 'adjustment')),
  amount          NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
  status          TEXT NOT NULL CHECK (status IN ('pending', 'partial', 'cleared', 'void')),
  receipt_number  TEXT NOT NULL DEFAULT '',
  payment_method  TEXT NOT NULL DEFAULT '',
  party_id        TEXT NOT NULL DEFAULT '',
  party_name      TEXT NOT NULL DEFAULT '',
  reference_note  TEXT NOT NULL DEFAULT '',
  recorded_by     TEXT NOT NULL DEFAULT '',
  entry_date      DATE NOT NULL DEFAULT CURRENT_DATE,
  idempotency_key TEXT UNIQUE,
  owner_id        TEXT NOT NULL REFERENCES users(uid) ON UPDATE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate non-void receipt numbers on the same case
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_case_receipt
  ON ledger_entries (case_id, LOWER(receipt_number))
  WHERE receipt_number <> '' AND status <> 'void';

CREATE INDEX IF NOT EXISTS idx_ledger_case_id ON ledger_entries (case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_created_at ON ledger_entries (created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_ledger_cat_status ON ledger_entries (category, entry_kind, status);
CREATE INDEX IF NOT EXISTS idx_ledger_service_group ON ledger_entries (service_group, created_at DESC);

-- 5b. Multi-case Client Payments & Explicit Allocations
CREATE TABLE IF NOT EXISTS client_payments (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL REFERENCES clients(id) ON UPDATE CASCADE,
  client_name       TEXT NOT NULL DEFAULT '',
  receipt_number    TEXT NOT NULL DEFAULT '',
  amount            NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  allocated_amount  NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (allocated_amount >= 0),
  unapplied_amount  NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (unapplied_amount >= 0),
  payment_method    TEXT NOT NULL DEFAULT '',
  payment_date      DATE NOT NULL DEFAULT CURRENT_DATE,
  reference_note    TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'cleared' CHECK (status IN ('cleared', 'void')),
  idempotency_key   TEXT UNIQUE,
  recorded_by       TEXT NOT NULL DEFAULT '',
  owner_id          TEXT NOT NULL REFERENCES users(uid) ON UPDATE CASCADE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_client_payment_sum CHECK (allocated_amount + unapplied_amount = amount)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_client_payments_receipt
  ON client_payments (client_id, LOWER(receipt_number))
  WHERE receipt_number <> '' AND status <> 'void';

CREATE INDEX IF NOT EXISTS idx_client_payments_client ON client_payments (client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id              TEXT PRIMARY KEY,
  payment_id      TEXT NOT NULL REFERENCES client_payments(id) ON DELETE CASCADE,
  case_id         TEXT NOT NULL REFERENCES cases(id) ON UPDATE CASCADE,
  case_ref        TEXT NOT NULL,
  category        TEXT NOT NULL CHECK (category IN ('S1', 'S2', 'S3', 'S4', 'DELIVERY', 'OTHER')),
  service_group   TEXT NOT NULL DEFAULT 'Trademark' CHECK (service_group IN ('Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other')),
  amount          NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  ledger_entry_id TEXT REFERENCES ledger_entries(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_alloc_payment ON payment_allocations (payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_alloc_case ON payment_allocations (case_id);

-- ---------------------------------------------------------------------------
-- 6. Oppositions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS oppositions (
  id                  TEXT PRIMARY KEY,
  case_id             TEXT NOT NULL REFERENCES cases(id) ON UPDATE CASCADE,
  case_ref            TEXT NOT NULL,
  opponent_name       TEXT NOT NULL,
  opponent_counsel    TEXT NOT NULL DEFAULT '',
  notice_number       TEXT NOT NULL DEFAULT '',
  notice_date         DATE,
  statutory_deadline  DATE,
  hearing_date        DATE,
  extension_until     DATE,
  status              TEXT NOT NULL CHECK (status IN (
                        'active', 'response_filed', 'evidence_stage',
                        'extension_requested', 'hearing_scheduled',
                        'dismissed', 'sustained', 'settled'
                      )),
  response_summary    TEXT NOT NULL DEFAULT '',
  evidence_notes      TEXT NOT NULL DEFAULT '',
  outcome_notes       TEXT NOT NULL DEFAULT '',
  owner_id            TEXT NOT NULL REFERENCES users(uid) ON UPDATE CASCADE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oppositions_case_id ON oppositions (case_id);
CREATE INDEX IF NOT EXISTS idx_oppositions_status_due ON oppositions (status, statutory_deadline);

-- ---------------------------------------------------------------------------
-- 7. Journals (Auto-matching Trade Marks Journal Entries)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS journals (
  id                TEXT PRIMARY KEY,
  journal_number    TEXT NOT NULL,
  publish_date      DATE,
  tm_number         TEXT NOT NULL DEFAULT '',
  mark_name         TEXT NOT NULL,
  nice_class        TEXT NOT NULL DEFAULT '',
  applicant_name    TEXT NOT NULL DEFAULT '',
  page_number       TEXT NOT NULL DEFAULT '',
  matched_case_id   TEXT REFERENCES cases(id) ON DELETE SET NULL,
  matched_case_ref  TEXT NOT NULL DEFAULT '',
  match_confidence  SMALLINT NOT NULL DEFAULT 0 CHECK (match_confidence BETWEEN 0 AND 100),
  match_status      TEXT NOT NULL CHECK (match_status IN ('unmatched', 'suggested', 'confirmed', 'dismissed')),
  notes             TEXT NOT NULL DEFAULT '',
  owner_id          TEXT NOT NULL REFERENCES users(uid) ON UPDATE CASCADE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate journal imports for the same journal # + TM/mark
CREATE UNIQUE INDEX IF NOT EXISTS uq_journals_entry
  ON journals (
    LOWER(journal_number),
    COALESCE(NULLIF(regexp_replace(tm_number, '\D', '', 'g'), ''), LOWER(mark_name))
  );

CREATE INDEX IF NOT EXISTS idx_journals_created_at ON journals (created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_journals_match_status ON journals (match_status);

-- ---------------------------------------------------------------------------
-- 8. Documents (Private Object Storage Metadata — NO Base64 in PostgreSQL!)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
  id              TEXT PRIMARY KEY,
  case_id         TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  case_ref        TEXT NOT NULL,
  stage           TEXT NOT NULL,
  sub_stage       TEXT NOT NULL DEFAULT '',
  category        TEXT NOT NULL,
  file_name       TEXT NOT NULL,
  mime_type       TEXT NOT NULL DEFAULT 'application/octet-stream',
  file_size       BIGINT NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  storage_backend TEXT NOT NULL DEFAULT 'r2' CHECK (storage_backend IN ('r2', 'external')),
  object_key      TEXT NOT NULL DEFAULT '', -- Private R2 object key (e.g. cases/<caseId>/<uuid>.<ext>)
  sha256_hex      TEXT NOT NULL DEFAULT '',
  external_url    TEXT NOT NULL DEFAULT '',
  template_code   TEXT NOT NULL DEFAULT '' CHECK (template_code IN ('', 'TM-1', 'TM-48')),
  notes           TEXT NOT NULL DEFAULT '',
  uploaded_by     TEXT NOT NULL DEFAULT '',
  owner_id        TEXT NOT NULL REFERENCES users(uid) ON UPDATE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_doc_storage CHECK (
    (storage_backend = 'r2' AND object_key <> '')
    OR (storage_backend = 'external' AND external_url ~ '^https?://.+')
  )
);

CREATE INDEX IF NOT EXISTS idx_documents_case_id ON documents (case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_category ON documents (category);
CREATE INDEX IF NOT EXISTS idx_documents_created_at ON documents (created_at DESC, id);

-- ---------------------------------------------------------------------------
-- 9. Strictly Immutable Audit Logs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id                TEXT PRIMARY KEY,
  case_id           TEXT,
  case_ref          TEXT NOT NULL DEFAULT '',
  module            TEXT NOT NULL,
  action            TEXT NOT NULL,
  summary           TEXT NOT NULL,
  field_changed     TEXT NOT NULL DEFAULT '',
  previous_value    TEXT NOT NULL DEFAULT '',
  new_value         TEXT NOT NULL DEFAULT '',
  correction_reason TEXT NOT NULL DEFAULT '',
  actor_uid         TEXT NOT NULL,
  actor_name        TEXT NOT NULL DEFAULT '',
  actor_email       TEXT NOT NULL DEFAULT '',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_case_id ON audit_logs (case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs (created_at DESC, id);

CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is strictly append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_no_update ON audit_logs;
CREATE TRIGGER trg_audit_no_update
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- ---------------------------------------------------------------------------
-- 10. Saved Views, Settings & Notifications
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS saved_views (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  is_shared   BOOLEAN NOT NULL DEFAULT FALSE,
  filters     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saved_views_user ON saved_views (user_id, is_shared);

CREATE TABLE IF NOT EXISTS system_settings (
  id                    TEXT PRIMARY KEY CHECK (id = 'workspace'),
  firm_name             TEXT NOT NULL DEFAULT 'BRANDEX LAW ASSOCIATE',
  currency              TEXT NOT NULL DEFAULT 'PKR',
  default_s1_fee        NUMERIC(14, 2) NOT NULL DEFAULT 18000 CHECK (default_s1_fee >= 0),
  default_s2_fee        NUMERIC(14, 2) NOT NULL DEFAULT 22000 CHECK (default_s2_fee >= 0),
  default_s3_fee        NUMERIC(14, 2) NOT NULL DEFAULT 30000 CHECK (default_s3_fee >= 0),
  default_s4_fee        NUMERIC(14, 2) NOT NULL DEFAULT 25000 CHECK (default_s4_fee >= 0),
  default_delivery_fee  NUMERIC(14, 2) NOT NULL DEFAULT 2500 CHECK (default_delivery_fee >= 0),
  deadline_warning_days INT NOT NULL DEFAULT 14 CHECK (deadline_warning_days BETWEEN 1 AND 365),
  google_sheets_url     TEXT NOT NULL DEFAULT '',
  drive_folder_url      TEXT NOT NULL DEFAULT '',
  updated_by            TEXT NOT NULL DEFAULT '',
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO system_settings (id) VALUES ('workspace') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS notifications (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  case_id      TEXT,
  case_ref     TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL,
  severity     TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  title        TEXT NOT NULL,
  message      TEXT NOT NULL,
  is_statutory BOOLEAN NOT NULL DEFAULT FALSE,
  read         BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications (user_id, read, created_at DESC);
