-- BRANDEX NEXUS CMS 2.0 — Additive Workflow Integration Migration
-- Target: Isolated preview branch FIRST. Do NOT apply to the live blank production DB without separate approval.
-- Fully additive: zero existing rows deleted or mutated; existing constraints preserved.

-- 1. Client-specific fee schedule & custom service rates (Trademark, Copyright, NTN/Tax, Company/SECP, Other)
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS default_s1_fee NUMERIC(14, 2) CHECK (default_s1_fee IS NULL OR default_s1_fee >= 0),
  ADD COLUMN IF NOT EXISTS default_s2_fee NUMERIC(14, 2) CHECK (default_s2_fee IS NULL OR default_s2_fee >= 0),
  ADD COLUMN IF NOT EXISTS default_s3_fee NUMERIC(14, 2) CHECK (default_s3_fee IS NULL OR default_s3_fee >= 0),
  ADD COLUMN IF NOT EXISTS default_s4_fee NUMERIC(14, 2) CHECK (default_s4_fee IS NULL OR default_s4_fee >= 0),
  ADD COLUMN IF NOT EXISTS default_delivery_fee NUMERIC(14, 2) CHECK (default_delivery_fee IS NULL OR default_delivery_fee >= 0),
  ADD COLUMN IF NOT EXISTS custom_service_rates JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Service group categorization, A/N/X reference series, and idempotent case creation on cases
ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS service_group TEXT NOT NULL DEFAULT 'Trademark',
  ADD COLUMN IF NOT EXISTS case_series TEXT NOT NULL DEFAULT 'N',
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

ALTER TABLE cases DROP CONSTRAINT IF EXISTS chk_cases_service_group;
ALTER TABLE cases ADD CONSTRAINT chk_cases_service_group
  CHECK (service_group IN ('Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other'));

ALTER TABLE cases DROP CONSTRAINT IF EXISTS chk_cases_series;
ALTER TABLE cases ADD CONSTRAINT chk_cases_series
  CHECK (case_series IN ('A', 'N', 'X'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_cases_idempotency_key
  ON cases (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cases_service_group ON cases (service_group, stage);
CREATE INDEX IF NOT EXISTS idx_cases_series_ref ON cases (case_series, case_ref);

-- 3. Service group column on ledger_entries for grouped reporting
ALTER TABLE ledger_entries
  ADD COLUMN IF NOT EXISTS service_group TEXT NOT NULL DEFAULT 'Trademark';

ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS chk_ledger_service_group;
ALTER TABLE ledger_entries ADD CONSTRAINT chk_ledger_service_group
  CHECK (service_group IN ('Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other'));

CREATE INDEX IF NOT EXISTS idx_ledger_service_group ON ledger_entries (service_group, created_at DESC);

-- 4. Multi-case single-receipt client payments & explicit allocations (unapplied credit kept separately)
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

-- Prevent duplicate non-void receipt numbers for the same client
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

-- 5. Optional template tag on documents (TM-1 / TM-48 generated records)
ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS template_code TEXT NOT NULL DEFAULT '';
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_template_code;
ALTER TABLE documents ADD CONSTRAINT chk_documents_template_code
  CHECK (template_code IN ('', 'TM-1', 'TM-48'));
