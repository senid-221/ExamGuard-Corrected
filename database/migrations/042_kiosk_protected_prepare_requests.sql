-- Durable, short-lived server-side reservation for the API -> Windows Recovery prepare handshake.
-- A kiosk_sessions row is created only after the device-signed baseline acknowledgement verifies.

BEGIN;

CREATE TABLE IF NOT EXISTS public.kiosk_prepare_requests (
  session_id uuid PRIMARY KEY,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  student_id uuid NOT NULL,
  transaction_id uuid NOT NULL UNIQUE,
  command_id uuid NOT NULL UNIQUE,
  nonce_hash text NOT NULL UNIQUE,
  challenge_hash text NOT NULL,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  baseline_sha256 text,
  journal_entry_sha256 text,
  acknowledgement_sha256 text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kiosk_prepare_device_institution_fk
    FOREIGN KEY (device_id,institution_id)
    REFERENCES public.kiosk_devices(id,institution_id) ON DELETE RESTRICT,
  CONSTRAINT kiosk_prepare_attempt_institution_fk
    FOREIGN KEY (attempt_id,institution_id)
    REFERENCES public.exam_attempts(id,institution_id) ON DELETE RESTRICT,
  CONSTRAINT kiosk_prepare_student_institution_fk
    FOREIGN KEY (student_id,institution_id)
    REFERENCES public.users(id,institution_id) ON DELETE RESTRICT,
  CONSTRAINT kiosk_prepare_status_check
    CHECK (status IN ('pending','verified','failed','expired')),
  CONSTRAINT kiosk_prepare_hashes_check
    CHECK (
      nonce_hash ~ '^[a-f0-9]{64}$'
      AND challenge_hash ~ '^[a-f0-9]{64}$'
      AND (baseline_sha256 IS NULL OR baseline_sha256 ~ '^[a-f0-9]{64}$')
      AND (journal_entry_sha256 IS NULL OR journal_entry_sha256 ~ '^[a-f0-9]{64}$')
      AND (acknowledgement_sha256 IS NULL OR acknowledgement_sha256 ~ '^[a-f0-9]{64}$')
    ),
  CONSTRAINT kiosk_prepare_expiry_check CHECK (expires_at > issued_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS kiosk_prepare_one_pending_per_device
  ON public.kiosk_prepare_requests(device_id)
  WHERE status='pending';

CREATE UNIQUE INDEX IF NOT EXISTS kiosk_prepare_one_pending_per_attempt
  ON public.kiosk_prepare_requests(attempt_id)
  WHERE status='pending';

CREATE INDEX IF NOT EXISTS kiosk_prepare_institution_status_expiry_idx
  ON public.kiosk_prepare_requests(institution_id,status,expires_at);

ALTER TABLE public.kiosk_prepare_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kiosk_prepare_institution_policy ON public.kiosk_prepare_requests;
CREATE POLICY kiosk_prepare_institution_policy
  ON public.kiosk_prepare_requests
  USING (institution_id = public.app_current_institution_id())
  WITH CHECK (institution_id = public.app_current_institution_id());

GRANT SELECT, INSERT, UPDATE ON public.kiosk_prepare_requests
  TO examguard_app, examguard_runtime;

COMMIT;
