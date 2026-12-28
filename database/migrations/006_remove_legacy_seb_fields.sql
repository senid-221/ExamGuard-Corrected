-- Remove legacy SEB fields. ExamGuard uses its own browser-based protections.
ALTER TABLE examinations DROP COLUMN IF EXISTS seb_required;
ALTER TABLE examinations DROP COLUMN IF EXISTS seb_config_key;
ALTER TABLE exam_attempts DROP COLUMN IF EXISTS seb_verified;
