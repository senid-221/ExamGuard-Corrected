-- Remove the unintended RLS bypass attribute from the application login role.
-- examguard_runtime inherits ordinary table grants from examguard_app, but it
-- must remain subject to the tenant policies on kiosk and other RLS-protected
-- tables. The dedicated SECURITY DEFINER owner is intentionally unchanged.
BEGIN;

DO $migration$
DECLARE
  v_bypass_rls boolean;
BEGIN
  SELECT rolbypassrls
    INTO v_bypass_rls
  FROM pg_catalog.pg_roles
  WHERE rolname = 'examguard_runtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EXPECTED_RUNTIME_ROLE_MISSING: examguard_runtime';
  END IF;

  IF v_bypass_rls THEN
    EXECUTE 'ALTER ROLE examguard_runtime NOBYPASSRLS';
  END IF;

  SELECT rolbypassrls
    INTO v_bypass_rls
  FROM pg_catalog.pg_roles
  WHERE rolname = 'examguard_runtime';

  IF v_bypass_rls THEN
    RAISE EXCEPTION 'RUNTIME_ROLE_STILL_BYPASSES_RLS: examguard_runtime';
  END IF;
END
$migration$;

COMMIT;
