-- Exam timing, integrity events and one-hour account lockout.
ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked_until TIMESTAMPTZ;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS violation_count INTEGER NOT NULL DEFAULT 0 CHECK (violation_count >= 0);
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS last_violation_at TIMESTAMPTZ;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS ended_reason TEXT;
CREATE INDEX IF NOT EXISTS users_blocked_until_idx ON users(blocked_until) WHERE blocked_until IS NOT NULL;

-- Login lookup exposes lock status without allowing the app role to bypass tenant RLS.
DROP FUNCTION IF EXISTS examguard_auth_user_by_email(text);
CREATE FUNCTION examguard_auth_user_by_email(input_email text)
RETURNS TABLE (
  id uuid, email text, full_name text, role user_role,
  institution_id uuid, password_hash text, is_active boolean,
  must_change_password boolean, blocked_until timestamptz
)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT u.id, u.email, u.full_name, u.role, u.institution_id, u.password_hash,
         u.is_active, u.must_change_password, u.blocked_until
  FROM public.users u
  WHERE lower(u.email) = lower(input_email)
     OR (
       upper(u.sdms_code) = upper(input_email)
       AND (SELECT count(*) FROM public.users s WHERE upper(s.sdms_code) = upper(input_email)) = 1
     )
  LIMIT 1
$function$;
ALTER FUNCTION examguard_auth_user_by_email(text) OWNER TO examguard_auth_owner;
GRANT SELECT (blocked_until) ON users TO examguard_auth_owner;
REVOKE ALL ON FUNCTION examguard_auth_user_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_auth_user_by_email(text) TO examguard_app;
GRANT SELECT, UPDATE ON exam_attempts TO examguard_app;
GRANT SELECT ON examinations TO examguard_app;
GRANT SELECT, UPDATE ON users TO examguard_app;
GRANT SELECT, INSERT ON audit_events TO examguard_app;
