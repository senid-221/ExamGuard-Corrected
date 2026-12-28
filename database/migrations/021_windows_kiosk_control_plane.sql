-- ExamGuard managed Windows kiosk control plane (stage 1).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS kiosk_enrollment_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kiosk_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_fingerprint text NOT NULL UNIQUE,
  device_name text NOT NULL,
  windows_edition text NOT NULL,
  windows_build text NOT NULL,
  agent_version text NOT NULL,
  device_token_hash text NOT NULL,
  status text NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled','online','offline','revoked')),
  last_seen_at timestamptz,
  last_ip inet,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS kiosk_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid NOT NULL REFERENCES kiosk_devices(id) ON DELETE RESTRICT,
  attempt_id uuid NOT NULL REFERENCES exam_attempts(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'arming' CHECK (status IN ('arming','active','release_requested','released','expired','failed')),
  lease_expires_at timestamptz NOT NULL,
  release_requested_at timestamptz,
  released_at timestamptz,
  release_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (lease_expires_at > created_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS kiosk_devices_token_hash_unique_idx ON kiosk_devices(device_token_hash);
CREATE INDEX IF NOT EXISTS kiosk_devices_status_seen_idx ON kiosk_devices(status,last_seen_at DESC);
CREATE INDEX IF NOT EXISTS kiosk_sessions_device_status_idx ON kiosk_sessions(device_id,status);
CREATE INDEX IF NOT EXISTS kiosk_sessions_attempt_idx ON kiosk_sessions(attempt_id);

CREATE TABLE IF NOT EXISTS kiosk_audit_events (
  id bigserial PRIMARY KEY,
  actor_id uuid,
  device_id uuid REFERENCES kiosk_devices(id) ON DELETE SET NULL,
  session_id uuid REFERENCES kiosk_sessions(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The application login already uses the restricted examguard_app role.
-- Grant only the minimum operations required by the authenticated kiosk API.
GRANT SELECT, INSERT, UPDATE ON kiosk_enrollment_tokens TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON kiosk_devices TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON kiosk_sessions TO examguard_app;
GRANT INSERT, SELECT ON kiosk_audit_events TO examguard_app;
GRANT USAGE, SELECT ON SEQUENCE kiosk_audit_events_id_seq TO examguard_app;
