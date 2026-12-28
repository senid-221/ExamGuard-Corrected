-- Scope kiosk row-level security policies to the application roles that use them.
-- The platform owner remains a non-login, audited SECURITY DEFINER owner and
-- intentionally bypasses RLS only inside reviewed database functions.
-- Runtime and app roles remain subject to tenant isolation.

BEGIN;

DO $roles$
DECLARE
  v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['examguard_app', 'examguard_runtime'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role
    ) THEN
      RAISE EXCEPTION 'EXPECTED_APPLICATION_ROLE_MISSING: %', v_role;
    END IF;

    IF (
      SELECT rolbypassrls
      FROM pg_catalog.pg_roles
      WHERE rolname = v_role
    ) THEN
      RAISE EXCEPTION 'APPLICATION_ROLE_MUST_NOT_BYPASS_RLS: %', v_role;
    END IF;
  END LOOP;
END
$roles$;

-- This helper only reads transaction-local tenant context. Keep execution
-- available to the two application roles that evaluate tenant RLS policies,
-- but do not expose it to every database role through PUBLIC.
REVOKE ALL
  ON FUNCTION public.app_current_institution_id()
  FROM PUBLIC;

GRANT EXECUTE
  ON FUNCTION public.app_current_institution_id()
  TO examguard_app, examguard_runtime;

-- Recreate kiosk policies with explicit role targets instead of PUBLIC.
-- RLS remains enabled but is not FORCEd: reviewed SECURITY DEFINER functions
-- owned by examguard_platform_owner are the only intended privileged path.
DROP POLICY IF EXISTS kiosk_devices_institution_policy
  ON public.kiosk_devices;
CREATE POLICY kiosk_devices_institution_policy
  ON public.kiosk_devices
  FOR ALL
  TO examguard_app, examguard_runtime
  USING (institution_id = public.app_current_institution_id())
  WITH CHECK (institution_id = public.app_current_institution_id());

DROP POLICY IF EXISTS kiosk_enrollment_tokens_institution_policy
  ON public.kiosk_enrollment_tokens;
CREATE POLICY kiosk_enrollment_tokens_institution_policy
  ON public.kiosk_enrollment_tokens
  FOR ALL
  TO examguard_app, examguard_runtime
  USING (institution_id = public.app_current_institution_id())
  WITH CHECK (institution_id = public.app_current_institution_id());

DROP POLICY IF EXISTS kiosk_sessions_institution_policy
  ON public.kiosk_sessions;
CREATE POLICY kiosk_sessions_institution_policy
  ON public.kiosk_sessions
  FOR ALL
  TO examguard_app, examguard_runtime
  USING (institution_id = public.app_current_institution_id())
  WITH CHECK (institution_id = public.app_current_institution_id());

DROP POLICY IF EXISTS kiosk_audit_events_institution_policy
  ON public.kiosk_audit_events;
CREATE POLICY kiosk_audit_events_institution_policy
  ON public.kiosk_audit_events
  FOR ALL
  TO examguard_app, examguard_runtime
  USING (institution_id = public.app_current_institution_id())
  WITH CHECK (institution_id = public.app_current_institution_id());

-- Fail the migration if any kiosk policy is still PUBLIC or has an unexpected
-- role target, or if the tenant helper remains executable by PUBLIC.
DO $verify$
DECLARE
  v_policy_count integer;
BEGIN
  SELECT count(*)
    INTO v_policy_count
  FROM pg_catalog.pg_policy p
  JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN (
      'kiosk_devices',
      'kiosk_enrollment_tokens',
      'kiosk_sessions',
      'kiosk_audit_events'
    )
    AND p.polname = c.relname || '_institution_policy'
    AND NOT (0 = ANY(p.polroles))
    AND cardinality(p.polroles) = 2
    AND (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'examguard_app') = ANY(p.polroles)
    AND (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'examguard_runtime') = ANY(p.polroles);

  IF v_policy_count <> 4 THEN
    RAISE EXCEPTION 'KIOSK_RLS_POLICY_ROLE_SCOPE_VERIFICATION_FAILED: % of 4 policies verified',
      v_policy_count;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc f
    CROSS JOIN LATERAL aclexplode(
      COALESCE(f.proacl, acldefault('f', f.proowner))
    ) a
    WHERE f.oid = 'public.app_current_institution_id()'::regprocedure
      AND a.grantee = 0
      AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'TENANT_CONTEXT_FUNCTION_STILL_EXECUTABLE_BY_PUBLIC';
  END IF;

  IF NOT has_function_privilege(
       'examguard_app',
       'public.app_current_institution_id()',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'examguard_runtime',
       'public.app_current_institution_id()',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'APPLICATION_ROLE_CANNOT_EXECUTE_TENANT_CONTEXT_FUNCTION';
  END IF;
END
$verify$;

COMMIT;
