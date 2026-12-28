-- Normalize legacy kiosk tables to the tenant-scoped API contract.
-- Safe to run after migrations 013/021-025 and safe to re-run.

BEGIN;

ALTER TABLE public.kiosk_sessions
  ADD COLUMN IF NOT EXISTS institution_id uuid,
  ADD COLUMN IF NOT EXISTS student_id uuid,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS ended_at timestamptz,
  ADD COLUMN IF NOT EXISTS release_reason text,
  ADD COLUMN IF NOT EXISTS released_by uuid,
  ADD COLUMN IF NOT EXISTS emergency_release boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Legacy schemas required these columns, but the current API writes the
-- normalized replacements. Keep old columns readable without making them
-- mandatory for new device/session inserts.
DO $legacy_columns$
DECLARE
  legacy_column text;
BEGIN
  FOREACH legacy_column IN ARRAY ARRAY[
    'windows_edition','windows_build','agent_version'
  ] LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='kiosk_devices'
        AND column_name=legacy_column
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.kiosk_devices ALTER COLUMN %I DROP NOT NULL',
        legacy_column
      );
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_sessions'
      AND column_name='lease_expires_at'
  ) THEN
    ALTER TABLE public.kiosk_sessions
      ALTER COLUMN lease_expires_at DROP NOT NULL;
  END IF;
END
$legacy_columns$;

-- Backfill tenant and student identity from the authoritative exam attempt.
DO $backfill$
DECLARE
  has_lease_expiry boolean;
  has_released_at boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_sessions'
      AND column_name='lease_expires_at'
  ) INTO has_lease_expiry;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_sessions'
      AND column_name='released_at'
  ) INTO has_released_at;

  IF has_lease_expiry AND has_released_at THEN
    EXECUTE $sql$
      UPDATE public.kiosk_sessions s
      SET institution_id=COALESCE(s.institution_id,a.institution_id,d.institution_id),
          student_id=COALESCE(s.student_id,a.student_id),
          started_at=COALESCE(s.started_at,s.created_at,now()),
          expires_at=COALESCE(s.expires_at,s.lease_expires_at),
          ended_at=COALESCE(s.ended_at,s.released_at)
      FROM public.exam_attempts a
       , public.kiosk_devices d
      WHERE a.id=s.attempt_id AND d.id=s.device_id
    $sql$;
  ELSIF has_lease_expiry THEN
    EXECUTE $sql$
      UPDATE public.kiosk_sessions s
      SET institution_id=COALESCE(s.institution_id,a.institution_id,d.institution_id),
          student_id=COALESCE(s.student_id,a.student_id),
          started_at=COALESCE(s.started_at,s.created_at,now()),
          expires_at=COALESCE(s.expires_at,s.lease_expires_at)
      FROM public.exam_attempts a
       , public.kiosk_devices d
      WHERE a.id=s.attempt_id AND d.id=s.device_id
    $sql$;
  ELSIF has_released_at THEN
    EXECUTE $sql$
      UPDATE public.kiosk_sessions s
      SET institution_id=COALESCE(s.institution_id,a.institution_id,d.institution_id),
          student_id=COALESCE(s.student_id,a.student_id),
          started_at=COALESCE(s.started_at,s.created_at,now()),
          expires_at=COALESCE(s.expires_at,COALESCE(s.created_at,now()) + interval '1 hour'),
          ended_at=COALESCE(s.ended_at,s.released_at)
      FROM public.exam_attempts a
       , public.kiosk_devices d
      WHERE a.id=s.attempt_id AND d.id=s.device_id
    $sql$;
  ELSE
    UPDATE public.kiosk_sessions s
    SET institution_id=COALESCE(s.institution_id,a.institution_id,d.institution_id),
        student_id=COALESCE(s.student_id,a.student_id),
        started_at=COALESCE(s.started_at,s.created_at,now()),
        expires_at=COALESCE(s.expires_at,COALESCE(s.created_at,now()) + interval '1 hour')
    FROM public.exam_attempts a, public.kiosk_devices d
    WHERE a.id=s.attempt_id AND d.id=s.device_id;
  END IF;
END
$backfill$;

DO $validate$
DECLARE
  missing_count bigint;
BEGIN
  SELECT count(*) INTO missing_count
  FROM public.kiosk_sessions
  WHERE institution_id IS NULL OR student_id IS NULL
     OR started_at IS NULL OR expires_at IS NULL;

  IF missing_count > 0 THEN
    RAISE EXCEPTION
      'KIOSK_SESSION_BACKFILL_REQUIRED: % sessions have no valid institution, student, start, or expiry mapping',
      missing_count;
  END IF;
END
$validate$;

-- Convert the legacy session states to the single lifecycle used by the API.
DO $status$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid='public.kiosk_sessions'::regclass
      AND contype='c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.kiosk_sessions DROP CONSTRAINT %I',constraint_name);
  END LOOP;
END
$status$;

UPDATE public.kiosk_sessions
SET status=CASE lower(status::text)
  WHEN 'arming' THEN 'active'
  WHEN 'release_requested' THEN 'released'
  WHEN 'failed' THEN 'revoked'
  ELSE lower(status::text)
END;

ALTER TABLE public.kiosk_sessions
  ALTER COLUMN institution_id SET NOT NULL,
  ALTER COLUMN student_id SET NOT NULL,
  ALTER COLUMN started_at SET NOT NULL,
  ALTER COLUMN expires_at SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'active';

ALTER TABLE public.kiosk_sessions
  ADD CONSTRAINT kiosk_sessions_status_check
  CHECK (status IN ('active','completed','released','expired','revoked'));

CREATE INDEX IF NOT EXISTS kiosk_sessions_institution_status_idx
  ON public.kiosk_sessions(institution_id,status,created_at DESC);

-- Composite unique keys make tenant-bound foreign keys enforceable by PostgreSQL.
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_devices_id_institution_id_uidx
  ON public.kiosk_devices(id,institution_id);
CREATE UNIQUE INDEX IF NOT EXISTS exam_attempts_id_institution_id_uidx
  ON public.exam_attempts(id,institution_id);
CREATE UNIQUE INDEX IF NOT EXISTS users_id_institution_id_uidx
  ON public.users(id,institution_id);
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_sessions_id_institution_id_uidx
  ON public.kiosk_sessions(id,institution_id);

DO $foreign_keys$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_sessions'::regclass AND conname='kiosk_sessions_device_id_institution_id_fkey') THEN
    ALTER TABLE public.kiosk_sessions
      ADD CONSTRAINT kiosk_sessions_device_id_institution_id_fkey
      FOREIGN KEY (device_id,institution_id)
      REFERENCES public.kiosk_devices(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_sessions'::regclass AND conname='kiosk_session_attempt_institution_fk') THEN
    ALTER TABLE public.kiosk_sessions
      ADD CONSTRAINT kiosk_session_attempt_institution_fk
      FOREIGN KEY (attempt_id,institution_id)
      REFERENCES public.exam_attempts(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_sessions'::regclass AND conname='kiosk_session_student_institution_fk') THEN
    ALTER TABLE public.kiosk_sessions
      ADD CONSTRAINT kiosk_session_student_institution_fk
      FOREIGN KEY (student_id,institution_id)
      REFERENCES public.users(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_sessions'::regclass AND conname='kiosk_sessions_released_by_fkey') THEN
    ALTER TABLE public.kiosk_sessions
      ADD CONSTRAINT kiosk_sessions_released_by_fkey
      FOREIGN KEY (released_by) REFERENCES public.users(id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_audit_events'::regclass AND conname='kiosk_audit_actor_institution_fk') THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_actor_institution_fk
      FOREIGN KEY (actor_user_id,institution_id)
      REFERENCES public.users(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_audit_events'::regclass AND conname='kiosk_audit_device_institution_fk') THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_device_institution_fk
      FOREIGN KEY (device_id,institution_id)
      REFERENCES public.kiosk_devices(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_audit_events'::regclass AND conname='kiosk_audit_session_institution_fk') THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_session_institution_fk
      FOREIGN KEY (session_id,institution_id)
      REFERENCES public.kiosk_sessions(id,institution_id) ON DELETE RESTRICT;
  END IF;
END
$foreign_keys$;

-- Tenant RLS is enabled but deliberately not FORCEd: privileged audited
-- SECURITY DEFINER functions have a separate, reviewed owner role.
DO $rls$
DECLARE
  v_table_name text;
  v_policy_name text;
BEGIN
  FOREACH v_table_name IN ARRAY ARRAY[
    'kiosk_devices','kiosk_enrollment_tokens','kiosk_sessions','kiosk_audit_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',v_table_name);
    v_policy_name := v_table_name || '_institution_policy';
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=v_table_name AND policyname=v_policy_name
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (institution_id=public.app_current_institution_id()) WITH CHECK (institution_id=public.app_current_institution_id())',
        v_policy_name,v_table_name
      );
    END IF;
  END LOOP;
END
$rls$;

COMMIT;
