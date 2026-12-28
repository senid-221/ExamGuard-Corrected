-- Student accounts are created by an IT Teacher inside their own institution.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'it_teacher';
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS sdms_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS users_institution_sdms_code_unique
  ON users(institution_id, upper(sdms_code))
  WHERE sdms_code IS NOT NULL;

-- Replace the login lookup so students can sign in with their SDMS code.
DROP FUNCTION IF EXISTS examguard_auth_user_by_email(text);
CREATE FUNCTION examguard_auth_user_by_email(input_email text)
RETURNS TABLE (
  id uuid, email text, full_name text, role user_role,
  institution_id uuid, password_hash text, is_active boolean,
  must_change_password boolean
)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT u.id, u.email, u.full_name, u.role, u.institution_id, u.password_hash,
         u.is_active, u.must_change_password
  FROM public.users u
  WHERE lower(u.email) = lower(input_email)
     OR upper(u.sdms_code) = upper(input_email)
  LIMIT 1
$function$;
ALTER FUNCTION examguard_auth_user_by_email(text) OWNER TO examguard_auth_owner;
GRANT SELECT (sdms_code, must_change_password) ON users TO examguard_auth_owner;
REVOKE ALL ON FUNCTION examguard_auth_user_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_auth_user_by_email(text) TO examguard_app;

-- Least-privilege grants for tenant-scoped application operations.
GRANT SELECT, INSERT, UPDATE ON users TO examguard_app;
GRANT SELECT, INSERT ON audit_events TO examguard_app;
GRANT USAGE, SELECT ON SEQUENCE audit_events_id_seq TO examguard_app;
