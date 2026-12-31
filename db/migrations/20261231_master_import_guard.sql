-- Apply to an isolated branch first. No existing rows are deleted, and
-- existing manually-created cases keep their current financial behavior.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS drive_folder_id TEXT NOT NULL DEFAULT '';
ALTER TABLE cases ADD COLUMN IF NOT EXISTS drive_folder_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source_master_row INTEGER,
  ADD COLUMN IF NOT EXISTS source_record_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS financials_verified BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_mark_type_check;
ALTER TABLE cases ADD CONSTRAINT cases_mark_type_check CHECK (mark_type IN ('Word', 'Device', 'Combined', 'Copyright', 'Unknown'));
ALTER TABLE cases DROP CONSTRAINT IF EXISTS chk_import_financials_pending;
ALTER TABLE cases ADD CONSTRAINT chk_import_financials_pending CHECK (financials_verified OR NOT (s1_cleared OR s2_cleared OR s3_cleared OR s4_cleared OR delivery_cleared));
