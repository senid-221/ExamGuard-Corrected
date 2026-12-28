-- Institution self-registration and Platform Admin approval workflow.
-- Existing institutions remain active/pending as previously configured.
ALTER TYPE institution_status ADD VALUE IF NOT EXISTS 'rejected';

ALTER TABLE institutions
  ADD COLUMN IF NOT EXISTS contact_name TEXT,
  ADD COLUMN IF NOT EXISTS contact_phone TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS review_note TEXT;

CREATE INDEX IF NOT EXISTS institutions_status_created_idx
  ON institutions(status, created_at DESC);

-- Platform-wide operations are isolated behind SECURITY DEFINER functions.
-- The runtime app role receives EXECUTE, not direct cross-tenant table access.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'examguard_platform_app') THEN
    CREATE ROLE examguard_platform_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'examguard_platform_owner') THEN
    CREATE ROLE examguard_platform_owner NOLOGIN BYPASSRLS;
  ELSE
    ALTER ROLE examguard_platform_owner BYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO examguard_platform_owner, examguard_platform_app;
GRANT SELECT, INSERT, UPDATE ON institutions TO examguard_platform_owner;
GRANT SELECT, INSERT ON users TO examguard_platform_owner;
GRANT SELECT, INSERT ON audit_events TO examguard_platform_owner;
GRANT USAGE, SELECT ON SEQUENCE audit_events_id_seq TO examguard_platform_owner;

CREATE OR REPLACE FUNCTION examguard_register_institution(
  p_name text,
  p_slug text,
  p_contact_name text,
  p_contact_email text,
  p_contact_phone text,
  p_address text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  created institutions%ROWTYPE;
BEGIN
  INSERT INTO public.institutions
    (name, slug, status, contact_email, contact_name, contact_phone, address)
  VALUES
    (trim(p_name), p_slug, 'pending', lower(trim(p_contact_email)),
     trim(p_contact_name), nullif(trim(p_contact_phone), ''), nullif(trim(p_address), ''))
  RETURNING * INTO created;

  RETURN jsonb_build_object(
    'id', created.id, 'name', created.name, 'slug', created.slug,
    'status', created.status, 'contactEmail', created.contact_email,
    'createdAt', created.created_at
  );
END
$function$;
ALTER FUNCTION examguard_register_institution(text,text,text,text,text,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION examguard_register_institution(text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_register_institution(text,text,text,text,text,text) TO examguard_app;

CREATE OR REPLACE FUNCTION examguard_platform_list_institutions(
  p_actor_id uuid,
  p_status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = p_actor_id AND role::text = 'platform_admin' AND is_active = true
  ) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(items) ORDER BY items.created_at DESC), '[]'::jsonb)
  INTO result
  FROM (
    SELECT i.id, i.name, i.slug, i.status, i.contact_email AS "contactEmail",
           i.contact_name AS "contactName", i.contact_phone AS "contactPhone",
           i.address, i.review_note AS "reviewNote", i.created_at AS "createdAt",
           i.reviewed_at AS "reviewedAt",
           (SELECT count(*)::int FROM public.users u WHERE u.institution_id = i.id AND u.role::text = 'it_teacher') AS "itTeacherCount",
           (SELECT count(*)::int FROM public.users u WHERE u.institution_id = i.id AND u.role::text = 'teacher') AS "teacherCount",
           (SELECT count(*)::int FROM public.users u WHERE u.institution_id = i.id AND u.role::text = 'student') AS "studentCount"
    FROM public.institutions i
    WHERE p_status IS NULL OR i.status::text = p_status
  ) items;

  RETURN result;
END
$function$;
ALTER FUNCTION examguard_platform_list_institutions(uuid,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION examguard_platform_list_institutions(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_platform_list_institutions(uuid,text) TO examguard_platform_app;

CREATE OR REPLACE FUNCTION examguard_platform_approve_institution(
  p_actor_id uuid,
  p_institution_id uuid,
  p_admin_name text,
  p_admin_email text,
  p_password_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  institution_row public.institutions%ROWTYPE;
  admin_row public.users%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = p_actor_id AND role::text = 'platform_admin' AND is_active = true
  ) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO institution_row
  FROM public.institutions
  WHERE id = p_institution_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INSTITUTION_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF institution_row.status::text <> 'pending' THEN
    RAISE EXCEPTION 'INSTITUTION_NOT_PENDING' USING ERRCODE = '22023';
  END IF;

  UPDATE public.institutions
  SET status = 'active', reviewed_at = now(), reviewed_by = p_actor_id, review_note = NULL
  WHERE id = p_institution_id;

  INSERT INTO public.users
    (institution_id, email, full_name, role, password_hash, is_active, must_change_password)
  VALUES
    (p_institution_id, lower(trim(p_admin_email)), trim(p_admin_name),
     'institution_admin', p_password_hash, true, true)
  RETURNING * INTO admin_row;

  INSERT INTO public.audit_events
    (institution_id, actor_id, event_type, target_type, target_id, metadata)
  VALUES
    (p_institution_id, p_actor_id, 'institution.approved', 'institution', p_institution_id,
     jsonb_build_object('institutionName', institution_row.name, 'adminUserId', admin_row.id, 'adminEmail', admin_row.email));

  RETURN jsonb_build_object(
    'institution', jsonb_build_object('id', institution_row.id, 'name', institution_row.name, 'status', 'active'),
    'admin', jsonb_build_object('id', admin_row.id, 'fullName', admin_row.full_name, 'email', admin_row.email)
  );
END
$function$;
ALTER FUNCTION examguard_platform_approve_institution(uuid,uuid,text,text,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION examguard_platform_approve_institution(uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_platform_approve_institution(uuid,uuid,text,text,text) TO examguard_platform_app;

CREATE OR REPLACE FUNCTION examguard_platform_reject_institution(
  p_actor_id uuid,
  p_institution_id uuid,
  p_review_note text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  institution_row public.institutions%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = p_actor_id AND role::text = 'platform_admin' AND is_active = true
  ) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;

  UPDATE public.institutions
  SET status = 'rejected', reviewed_at = now(), reviewed_by = p_actor_id,
      review_note = nullif(trim(p_review_note), '')
  WHERE id = p_institution_id AND status::text = 'pending'
  RETURNING * INTO institution_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INSTITUTION_NOT_FOUND_OR_NOT_PENDING' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_events
    (institution_id, actor_id, event_type, target_type, target_id, metadata)
  VALUES
    (p_institution_id, p_actor_id, 'institution.rejected', 'institution', p_institution_id,
     jsonb_build_object('institutionName', institution_row.name, 'reviewNote', institution_row.review_note));

  RETURN jsonb_build_object('id', institution_row.id, 'name', institution_row.name, 'status', institution_row.status);
END
$function$;
ALTER FUNCTION examguard_platform_reject_institution(uuid,uuid,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION examguard_platform_reject_institution(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_platform_reject_institution(uuid,uuid,text) TO examguard_platform_app;

-- The first Platform Admin must be provisioned out-of-band by the database owner.
-- Never expose a public endpoint that can create a platform_admin account.
