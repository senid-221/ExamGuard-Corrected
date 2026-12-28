-- Store one immutable LocalSystem acknowledgement verification key per enrolled kiosk device.
-- Initial registration is authenticated by the device bearer token. Key rotation is
-- deliberately excluded from this endpoint and requires a separate admin workflow.

BEGIN;

ALTER TABLE public.kiosk_devices
  ADD COLUMN IF NOT EXISTS ack_public_key_pem text,
  ADD COLUMN IF NOT EXISTS ack_public_key_fingerprint text,
  ADD COLUMN IF NOT EXISTS ack_public_key_registered_at timestamptz;

DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.kiosk_devices'::regclass
      AND conname='kiosk_devices_ack_public_key_fingerprint_check'
  ) THEN
    ALTER TABLE public.kiosk_devices
      ADD CONSTRAINT kiosk_devices_ack_public_key_fingerprint_check
      CHECK (
        ack_public_key_fingerprint IS NULL
        OR ack_public_key_fingerprint ~ '^[a-f0-9]{64}$'
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.kiosk_devices'::regclass
      AND conname='kiosk_devices_ack_public_key_pair_check'
  ) THEN
    ALTER TABLE public.kiosk_devices
      ADD CONSTRAINT kiosk_devices_ack_public_key_pair_check
      CHECK (
        (ack_public_key_pem IS NULL
          AND ack_public_key_fingerprint IS NULL
          AND ack_public_key_registered_at IS NULL)
        OR
        (ack_public_key_pem IS NOT NULL
          AND length(ack_public_key_pem) BETWEEN 64 AND 8192
          AND ack_public_key_fingerprint IS NOT NULL
          AND ack_public_key_registered_at IS NOT NULL)
      );
  END IF;
END
$constraints$;

GRANT UPDATE (
  ack_public_key_pem,
  ack_public_key_fingerprint,
  ack_public_key_registered_at,
  updated_at
) ON public.kiosk_devices TO examguard_app, examguard_runtime;

COMMIT;
