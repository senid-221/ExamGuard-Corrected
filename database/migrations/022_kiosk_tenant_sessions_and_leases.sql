-- Tenant-bound Windows kiosk sessions with signed, bounded device leases.
ALTER TABLE kiosk_enrollment_tokens
  ADD COLUMN IF NOT EXISTS institution_id uuid REFERENCES institutions(id) ON DELETE CASCADE;
ALTER TABLE kiosk_devices
  ADD COLUMN IF NOT EXISTS institution_id uuid REFERENCES institutions(id) ON DELETE CASCADE;
ALTER TABLE kiosk_sessions
  ADD COLUMN IF NOT EXISTS agent_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS agent_process_id integer;

CREATE INDEX IF NOT EXISTS kiosk_devices_institution_status_idx
  ON kiosk_devices(institution_id,status,last_seen_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_sessions_one_live_attempt_idx
  ON kiosk_sessions(attempt_id)
  WHERE status IN ('arming','active','release_requested');

-- Enrollment records must be scoped to a specific institution.

GRANT SELECT, INSERT, UPDATE ON kiosk_enrollment_tokens TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON kiosk_devices TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON kiosk_sessions TO examguard_app;
GRANT INSERT, SELECT ON kiosk_audit_events TO examguard_app;
