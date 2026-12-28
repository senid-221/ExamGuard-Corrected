-- Bootstrap the first Platform Admin from deployment environment variables.
-- The dedicated platform runtime can execute this narrow function only.
GRANT UPDATE ON users TO examguard_platform_owner;

CREATE OR REPLACE FUNCTION examguard_platform_bootstrap_admin(
  p_email text,
  p_full_name text,
  p_password_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  admin_row public.users%ROWTYPE;
BEGIN
  IF EXISTS (SELECT 1 FROM public.users WHERE role::text = 'platform_admin') THEN
    RETURN jsonb_build_object('created', false, 'reason', 'platform_admin_already_exists');
  END IF;

  INSERT INTO public.users
    (institution_id, email, full_name, role, password_hash, is_active, must_change_password)
  VALUES
    (NULL, lower(trim(p_email)), trim(p_full_name), 'platform_admin', p_password_hash, true, true)
  RETURNING * INTO admin_row;

  RETURN jsonb_build_object('created', true, 'id', admin_row.id, 'email', admin_row.email);
END
$function$;
ALTER FUNCTION examguard_platform_bootstrap_admin(text,text,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION examguard_platform_bootstrap_admin(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_platform_bootstrap_admin(text,text,text) TO examguard_platform_app;

CREATE OR REPLACE FUNCTION examguard_platform_change_admin_password(
  p_actor_id uuid,
  p_password_hash text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  UPDATE public.users
  SET password_hash = p_password_hash, must_change_password = false
  WHERE id = p_actor_id AND role::text = 'platform_admin' AND is_active = true;
  RETURN FOUND;
END
$function$;
ALTER FUNCTION examguard_platform_change_admin_password(uuid,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION examguard_platform_change_admin_password(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_platform_change_admin_password(uuid,text) TO examguard_platform_app;
