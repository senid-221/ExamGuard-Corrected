-- Windows Kiosk device enrollment and session persistence.
-- Apply after database/migrations/012_exam_integrity_signals.sql.
-- This migration creates the tables queried by apps/api/src/kiosk.ts.

CREATE TABLE IF NOT EXISTS kiosk_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL UNIQUE,
  device_name TEXT NOT NULL,
  windows_edition TEXT NOT NULL,
  windows_build TEXT NOT NULL,
  agent_version TEXT NOT NULL,
  device_token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'online'
    CHECK (status IN ('online', 'offline', 'revoked')),
  last_seen_at TIMESTAMPTZ,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  last_ip INET,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kiosk_devices_institution_status_idx
  ON kiosk_devices(institution_id, status);
CREATE INDEX IF NOT EXISTS kiosk_devices_last_seen_idx
  ON kiosk_devices(last_seen_at DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS kiosk_enrollment_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kiosk_enrollment_tokens_expiry_idx
  ON kiosk_enrollment_tokens(expires_at)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS kiosk_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id UUID NOT NULL REFERENCES kiosk_devices(id) ON DELETE RESTRICT,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'arming'
    CHECK (status IN ('arming', 'active', 'release_requested', 'released')),
  lease_expires_at TIMESTAMPTZ NOT NULL,
  release_requested_at TIMESTAMPTZ,
  release_reason TEXT,
  released_at TIMESTAMPTZ,
  agent_started_at TIMESTAMPTZ,
  agent_process_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kiosk_sessions_device_status_idx
  ON kiosk_sessions(device_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS kiosk_sessions_attempt_idx
  ON kiosk_sessions(attempt_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_sessions_one_open_per_attempt_idx
  ON kiosk_sessions(attempt_id)
  WHERE status IN ('arming', 'active', 'release_requested');

CREATE TABLE IF NOT EXISTS kiosk_audit_events (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  device_id UUID REFERENCES kiosk_devices(id) ON DELETE SET NULL,
  session_id UUID REFERENCES kiosk_sessions(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kiosk_audit_events_created_at_idx
  ON kiosk_audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS kiosk_audit_events_device_idx
  ON kiosk_audit_events(device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS kiosk_audit_events_session_idx
  ON kiosk_audit_events(session_id, created_at DESC);
