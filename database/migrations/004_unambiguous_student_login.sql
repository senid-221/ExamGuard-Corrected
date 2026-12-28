-- Avoid authenticating the wrong student when SDMS codes repeat across institutions.
-- Email addresses are globally unique; SDMS codes are only institution-unique.
CREATE OR REPLACE FUNCTION examguard_auth_user_by_email(input_email text)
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
     OR (
       upper(u.sdms_code) = upper(input_email)
       AND (
         SELECT count(*) FROM public.users s
         WHERE upper(s.sdms_code) = upper(input_email)
       ) = 1
     )
  LIMIT 1
$function$;
ALTER FUNCTION examguard_auth_user_by_email(text) OWNER TO examguard_auth_owner;
REVOKE ALL ON FUNCTION examguard_auth_user_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_auth_user_by_email(text) TO examguard_app;
