-- Align kiosk audit events with institution-scoped audit records.
-- Safe for both the legacy actor_id/details layout and the newer schema.
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_audit_events' AND column_name='actor_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_audit_events' AND column_name='actor_user_id'
  ) THEN
    ALTER TABLE public.kiosk_audit_events RENAME COLUMN actor_id TO actor_user_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_audit_events' AND column_name='details'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_audit_events' AND column_name='metadata'
  ) THEN
    ALTER TABLE public.kiosk_audit_events RENAME COLUMN details TO metadata;
  END IF;
END
$$;

ALTER TABLE public.kiosk_audit_events
  ADD COLUMN IF NOT EXISTS institution_id uuid,
  ADD COLUMN IF NOT EXISTS severity text NOT NULL DEFAULT 'info',
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.kiosk_audit_events AS event
SET institution_id = COALESCE(
  event.institution_id,
  (SELECT device.institution_id FROM public.kiosk_devices AS device WHERE device.id=event.device_id),
  (SELECT device.institution_id
   FROM public.kiosk_sessions AS session
   JOIN public.kiosk_devices AS device ON device.id=session.device_id
   WHERE session.id=event.session_id),
  (SELECT app_user.institution_id FROM public.users AS app_user WHERE app_user.id=event.actor_user_id),
  CASE
    WHEN event.metadata->>'institutionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN (event.metadata->>'institutionId')::uuid
    ELSE NULL
  END
)
WHERE event.institution_id IS NULL;

DO $$
DECLARE unresolved_count bigint;
BEGIN
  SELECT count(*) INTO unresolved_count
  FROM public.kiosk_audit_events
  WHERE institution_id IS NULL;

  IF unresolved_count > 0 THEN
    RAISE EXCEPTION
      'KIOSK_AUDIT_TENANT_BACKFILL_REQUIRED: % legacy rows have no institution mapping',
      unresolved_count;
  END IF;
END
$$;

ALTER TABLE public.kiosk_audit_events
  ALTER COLUMN institution_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.kiosk_audit_events'::regclass
      AND conname='kiosk_audit_events_institution_id_fkey'
  ) THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_events_institution_id_fkey
      FOREIGN KEY (institution_id) REFERENCES public.institutions(id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.kiosk_audit_events'::regclass
      AND conname='kiosk_audit_events_severity_check'
  ) THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_events_severity_check
      CHECK (severity IN ('info','warning','critical'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS kiosk_audit_events_institution_created_idx
  ON public.kiosk_audit_events(institution_id,created_at DESC);

COMMIT;
