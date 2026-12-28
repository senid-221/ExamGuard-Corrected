-- ExamGuard least-privilege hardening for kiosk lifecycle tables.
-- Runtime APIs use INSERT/SELECT/UPDATE for enrollment, heartbeat, lease and
-- release workflows. Destructive cleanup is intentionally reserved for reviewed
-- maintenance/admin paths and must not be available to application runtimes.
--
-- SECURITY DEFINER kiosk functions continue to run as examguard_platform_owner;
-- this migration does not change that owner's narrowly scoped table grants.

BEGIN;

REVOKE DELETE ON TABLE
  public.kiosk_devices,
  public.kiosk_enrollment_tokens,
  public.kiosk_sessions
FROM
  PUBLIC,
  examguard_app,
  examguard_runtime,
  examguard_platform_app,
  examguard_platform_runtime;

-- Keep the intended non-destructive runtime operations explicit. These grants
-- are idempotent and preserve existing tenant RLS enforcement.
GRANT SELECT, INSERT, UPDATE ON TABLE
  public.kiosk_devices,
  public.kiosk_enrollment_tokens,
  public.kiosk_sessions
TO examguard_app;

GRANT SELECT, INSERT ON TABLE
  public.kiosk_audit_events
TO examguard_app;

-- The platform app uses SECURITY DEFINER functions for device enrollment and
-- token lookup. It does not need direct DELETE privileges on kiosk records.
GRANT SELECT, INSERT ON TABLE public.kiosk_devices TO examguard_platform_owner;
GRANT SELECT, UPDATE ON TABLE public.kiosk_enrollment_tokens TO examguard_platform_owner;
GRANT INSERT ON TABLE public.kiosk_audit_events TO examguard_platform_owner;

COMMIT;
