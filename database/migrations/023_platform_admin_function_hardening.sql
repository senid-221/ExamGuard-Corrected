-- Platform Admin function hardening.
-- Keeps the dedicated platform app grant used by the API's server-side bootstrap
-- and authenticated password-change routes. Does not alter existing admin rows.

BEGIN;

CREATE OR REPLACE FUNCTION public.examguard_platform_bootstrap_admin(
  p_email text,
  p_full_name text,
  p_password_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  admin_row public.users%ROWTYPE;
BEGIN
  -- Serialize simultaneous API starts so only one can create the first admin.
  PERFORM pg_catalog.pg_advisory_xact_lock(20261223, 1401);

  IF p_email IS NULL OR btrim(p_email) = ''
     OR p_full_name IS NULL OR btrim(p_full_name) = ''
     OR p_password_hash IS NULL OR btrim(p_password_hash) = '' THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_BOOTSTRAP_INPUT_REQUIRED'
      USING ERRCODE = '22023';
  END IF;

  -- Bootstrap is intentionally one-time. Existing Platform Admin accounts
  -- (active or inactive) are preserved and never overwritten.
  IF EXISTS (
    SELECT 1
    FROM public.users
    WHERE role::text = 'platform_admin'
  ) THEN
    RETURN jsonb_build_object(
      'created', false,
      'reason', 'platform_admin_already_exists'
    );
  END IF;

  INSERT INTO public.users (
    institution_id,
    email,
    full_name,
    role,
    password_hash,
    is_active,
    must_change_password
  )
  VALUES (
    NULL,
    lower(btrim(p_email)),
    btrim(p_full_name),
    'platform_admin',
    p_password_hash,
    true,
    true
  )
  RETURNING * INTO admin_row;

  RETURN jsonb_build_object(
    'created', true,
    'id', admin_row.id,
    'email', admin_row.email
  );
END
$function$;

ALTER FUNCTION public.examguard_platform_bootstrap_admin(text, text, text)
  OWNER TO examguard_platform_owner;

REVOKE ALL
  ON FUNCTION public.examguard_platform_bootstrap_admin(text, text, text)
  FROM PUBLIC;

-- Required by the API startup bootstrap, which reads credentials only from
-- server-side environment variables and calls this function once at startup.
GRANT EXECUTE
  ON FUNCTION public.examguard_platform_bootstrap_admin(text, text, text)
  TO examguard_platform_app;


CREATE OR REPLACE FUNCTION public.examguard_platform_change_admin_password(
  p_actor_id uuid,
  p_password_hash text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF p_actor_id IS NULL
     OR p_password_hash IS NULL
     OR btrim(p_password_hash) = '' THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_PASSWORD_INPUT_REQUIRED'
      USING ERRCODE = '22023';
  END IF;

  -- The API verifies the signed-in Platform Admin and current password before
  -- calling this function. The update remains restricted to that active admin.
  UPDATE public.users
  SET
    password_hash = p_password_hash,
    must_change_password = false
  WHERE id = p_actor_id
    AND role::text = 'platform_admin'
    AND is_active = true;

  RETURN FOUND;
END
$function$;

ALTER FUNCTION public.examguard_platform_change_admin_password(uuid, text)
  OWNER TO examguard_platform_owner;

REVOKE ALL
  ON FUNCTION public.examguard_platform_change_admin_password(uuid, text)
  FROM PUBLIC;

-- Required by the authenticated /change-password API route using platformPool.
GRANT EXECUTE
  ON FUNCTION public.examguard_platform_change_admin_password(uuid, text)
  TO examguard_platform_app;

COMMIT;
