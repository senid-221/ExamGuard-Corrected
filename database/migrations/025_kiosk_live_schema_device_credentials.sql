-- Align the kiosk API with the institution-scoped live schema.
-- Device credentials are stored as one-way hashes; enrollment and credential lookup
-- are exposed only through narrowly scoped SECURITY DEFINER functions.

BEGIN;

ALTER TABLE public.kiosk_devices
  ADD COLUMN IF NOT EXISTS device_token_hash text,
  ADD COLUMN IF NOT EXISTS operating_system text,
  ADD COLUMN IF NOT EXISTS device_status text;

ALTER TABLE public.kiosk_enrollment_tokens
  ADD COLUMN IF NOT EXISTS used_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

-- Preserve legacy kiosk metadata while exposing the normalized API contract.
DO $compat$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_enrollment_tokens'
      AND column_name='consumed_at'
  ) THEN
    EXECUTE 'UPDATE public.kiosk_enrollment_tokens
             SET used_at=COALESCE(used_at,consumed_at)
             WHERE consumed_at IS NOT NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_devices'
      AND column_name='windows_edition'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='kiosk_devices'
        AND column_name='windows_build'
    ) AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='kiosk_devices'
        AND column_name='agent_version'
    ) THEN
      EXECUTE $sql$
        UPDATE public.kiosk_devices
        SET operating_system=concat_ws(' · ',windows_edition,
          'Build ' || windows_build,'Agent ' || agent_version)
        WHERE operating_system IS NULL OR btrim(operating_system)=''
      $sql$;
    ELSIF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='kiosk_devices'
        AND column_name='windows_build'
    ) THEN
      EXECUTE $sql$
        UPDATE public.kiosk_devices
        SET operating_system=concat_ws(' · ',windows_edition,'Build ' || windows_build)
        WHERE operating_system IS NULL OR btrim(operating_system)=''
      $sql$;
    ELSE
      EXECUTE $sql$
        UPDATE public.kiosk_devices
        SET operating_system=windows_edition
        WHERE operating_system IS NULL OR btrim(operating_system)=''
      $sql$;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_devices'
      AND column_name='status'
  ) THEN
    EXECUTE $sql$
      UPDATE public.kiosk_devices
      SET device_status=CASE lower(status::text)
        WHEN 'online' THEN 'active'
        WHEN 'offline' THEN 'active'
        WHEN 'enrolled' THEN 'pending'
        WHEN 'revoked' THEN 'revoked'
        WHEN 'disabled' THEN 'disabled'
        WHEN 'active' THEN 'active'
        WHEN 'pending' THEN 'pending'
        ELSE COALESCE(device_status,'pending')
      END
      WHERE device_status IS NULL
    $sql$;
  END IF;
END
$compat$;

UPDATE public.kiosk_devices
SET operating_system=COALESCE(NULLIF(btrim(operating_system),''),'Windows (legacy device)')
WHERE operating_system IS NULL OR btrim(operating_system)='';

UPDATE public.kiosk_devices
SET device_status=COALESCE(device_status,'pending')
WHERE device_status IS NULL;

ALTER TABLE public.kiosk_devices
  ALTER COLUMN operating_system SET DEFAULT 'Windows (legacy device)',
  ALTER COLUMN operating_system SET NOT NULL,
  ALTER COLUMN device_status SET DEFAULT 'pending',
  ALTER COLUMN device_status SET NOT NULL;

DO $device_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.kiosk_devices'::regclass
      AND conname='kiosk_devices_device_status_check'
  ) THEN
    ALTER TABLE public.kiosk_devices
      ADD CONSTRAINT kiosk_devices_device_status_check
      CHECK (device_status IN ('pending','active','disabled','revoked'));
  END IF;
END
$device_check$;

CREATE UNIQUE INDEX IF NOT EXISTS kiosk_devices_device_token_hash_unique
  ON public.kiosk_devices(device_token_hash)
  WHERE device_token_hash IS NOT NULL;

-- The SECURITY DEFINER owner gets only the table rights needed by these two
-- enrollment/device-lookup functions. Tenant API reads and writes remain under RLS.
GRANT SELECT, INSERT ON public.kiosk_devices TO examguard_platform_owner;
GRANT SELECT, UPDATE ON public.kiosk_enrollment_tokens TO examguard_platform_owner;
GRANT INSERT ON public.kiosk_audit_events TO examguard_platform_owner;

DO $do$
BEGIN
  IF to_regclass('public.kiosk_audit_events_id_seq') IS NOT NULL THEN
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.kiosk_audit_events_id_seq TO examguard_platform_owner';
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.examguard_kiosk_enroll_device(
  p_enrollment_token_hash text,
  p_device_fingerprint text,
  p_device_name text,
  p_operating_system text,
  p_device_token_hash text
) RETURNS TABLE(device_id uuid, institution_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_token_id uuid;
  v_institution_id uuid;
  v_device_id uuid;
BEGIN
  IF p_enrollment_token_hash IS NULL OR p_device_fingerprint IS NULL
     OR p_device_name IS NULL OR p_operating_system IS NULL
     OR p_device_token_hash IS NULL THEN
    RAISE EXCEPTION 'KIOSK_ENROLLMENT_INPUT_REQUIRED'
      USING ERRCODE = '22023';
  END IF;

  SELECT token.id, token.institution_id
    INTO v_token_id, v_institution_id
  FROM public.kiosk_enrollment_tokens AS token
  WHERE token.token_hash = p_enrollment_token_hash
    AND token.used_at IS NULL
    AND token.revoked_at IS NULL
    AND token.expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'KIOSK_ENROLLMENT_TOKEN_INVALID_OR_EXPIRED'
      USING ERRCODE = '28000';
  END IF;

  INSERT INTO public.kiosk_devices (
    institution_id, device_name, device_fingerprint, operating_system,
    device_status, device_token_hash, last_seen_at
  )
  VALUES (
    v_institution_id, btrim(p_device_name), btrim(p_device_fingerprint),
    btrim(p_operating_system), 'active', p_device_token_hash, now()
  )
  RETURNING id INTO v_device_id;

  UPDATE public.kiosk_enrollment_tokens
  SET used_at = now()
  WHERE id = v_token_id
    AND used_at IS NULL
    AND revoked_at IS NULL;

  INSERT INTO public.kiosk_audit_events (
    institution_id, device_id, actor_user_id, event_type,
    severity, description, metadata
  )
  VALUES (
    v_institution_id, v_device_id, NULL, 'device_enrolled',
    'info', 'Kiosk device enrolled',
    jsonb_build_object(
      'deviceName', btrim(p_device_name),
      'operatingSystem', btrim(p_operating_system)
    )
  );

  RETURN QUERY SELECT v_device_id, v_institution_id;
END
$function$;

ALTER FUNCTION public.examguard_kiosk_enroll_device(text, text, text, text, text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_kiosk_enroll_device(text, text, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_kiosk_enroll_device(text, text, text, text, text)
  TO examguard_app;

CREATE OR REPLACE FUNCTION public.examguard_kiosk_device_by_token(
  p_device_token_hash text
) RETURNS TABLE(device_id uuid, institution_id uuid, device_token_hash text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT device.id, device.institution_id, device.device_token_hash
  FROM public.kiosk_devices AS device
  WHERE device.device_token_hash = p_device_token_hash
    AND device.device_status = 'active'
  LIMIT 1
$function$;

ALTER FUNCTION public.examguard_kiosk_device_by_token(text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_kiosk_device_by_token(text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_kiosk_device_by_token(text)
  TO examguard_app;

COMMIT;
