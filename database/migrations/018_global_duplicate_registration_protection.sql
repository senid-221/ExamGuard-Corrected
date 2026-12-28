-- Enforce global uniqueness for institutional and user identities.
-- A school's own institution_admin may use the same email as that school's
-- contact email. The same email must not be shared with another institution.
-- Abort instead of deleting or silently merging existing records.
DO $$
BEGIN
  IF EXISTS (
    SELECT lower(btrim(email)) FROM public.users
    WHERE email IS NOT NULL AND btrim(email) <> ''
    GROUP BY lower(btrim(email)) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate user emails already exist. Resolve them before applying migration 018.';
  END IF;

  IF EXISTS (
    SELECT upper(btrim(sdms_code)) FROM public.users
    WHERE role::text = 'student' AND sdms_code IS NOT NULL AND btrim(sdms_code) <> ''
    GROUP BY upper(btrim(sdms_code)) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate student SDMS codes already exist. Resolve them before applying migration 018.';
  END IF;

  IF EXISTS (
    SELECT lower(btrim(name)) FROM public.institutions
    GROUP BY lower(btrim(name)) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate institution names already exist. Resolve them before applying migration 018.';
  END IF;

  IF EXISTS (
    SELECT lower(btrim(contact_email)) FROM public.institutions
    WHERE contact_email IS NOT NULL AND btrim(contact_email) <> ''
    GROUP BY lower(btrim(contact_email)) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate institution contact emails already exist. Resolve them before applying migration 018.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.institutions i
      ON lower(btrim(u.email)) = lower(btrim(i.contact_email))
    WHERE u.email IS NOT NULL
      AND i.contact_email IS NOT NULL
      AND (u.institution_id IS DISTINCT FROM i.id OR u.role::text <> 'institution_admin')
  ) THEN
    RAISE EXCEPTION 'An email is already used by a user outside the institution that owns that contact email. Resolve it before applying migration 018.';
  END IF;
END;
$$;

-- One email may belong to only one account across every role and institution.
-- NULLIF keeps blank email values out of the unique index without a partial
-- predicate (which PostgreSQL requires to be IMMUTABLE).
CREATE UNIQUE INDEX IF NOT EXISTS users_email_normalized_unique
  ON public.users (NULLIF(lower(btrim(email)), ''));

-- SDMS identifiers are globally unique for student accounts. CASE keeps
-- non-student rows out of the unique index without a partial predicate.
CREATE UNIQUE INDEX IF NOT EXISTS students_sdms_code_global_unique
  ON public.users (
    (CASE
      WHEN role = 'student'::public.user_role
        THEN NULLIF(upper(btrim(sdms_code)), '')
      ELSE NULL
    END)
  );

-- Prevent registering the same school again with a spacing/case variation.
CREATE UNIQUE INDEX IF NOT EXISTS institutions_name_normalized_unique
  ON public.institutions (lower(btrim(name)));

-- The same institutional contact email cannot register another institution.
CREATE UNIQUE INDEX IF NOT EXISTS institutions_contact_email_normalized_unique
  ON public.institutions (NULLIF(lower(btrim(contact_email)), ''));

-- The bulk import inserts the class_id on each new student record.
GRANT INSERT (class_id) ON TABLE public.users TO examguard_app;

-- IT Teachers can replace the encrypted reference photo.
GRANT UPDATE (
  encrypted_photo, iv, auth_tag, mime_type, photo_sha256,
  consent_recorded_at, captured_at
) ON TABLE public.student_identity_photos TO examguard_app;

-- Enforce cross-table email uniqueness while allowing the institution's own
-- institution_admin to share its contact email. Advisory locking protects
-- concurrent registrations using the same normalized email.
CREATE OR REPLACE FUNCTION public.examguard_enforce_global_registration_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  normalized_email text;
  owning_institution_id uuid;
  duplicate_found boolean;
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    normalized_email := lower(btrim(NEW.email));
    owning_institution_id := NEW.institution_id;
  ELSE
    normalized_email := lower(btrim(NEW.contact_email));
    owning_institution_id := NEW.id;
  END IF;

  IF normalized_email IS NULL OR normalized_email = '' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(normalized_email, 0));

  IF TG_TABLE_NAME = 'users' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.institutions i
      WHERE lower(btrim(i.contact_email)) = normalized_email
        AND (
          i.id IS DISTINCT FROM owning_institution_id
          OR NEW.role::text <> 'institution_admin'
        )
    ) INTO duplicate_found;
  ELSE
    SELECT EXISTS (
      SELECT 1
      FROM public.users u
      WHERE lower(btrim(u.email)) = normalized_email
        AND (
          u.institution_id IS DISTINCT FROM owning_institution_id
          OR u.role::text <> 'institution_admin'
        )
    ) INTO duplicate_found;
  END IF;

  IF duplicate_found THEN
    RAISE EXCEPTION 'This email address is already registered outside its owning institution.'
      USING ERRCODE = '23505',
            CONSTRAINT = 'global_registration_email_unique';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.examguard_enforce_global_registration_email()
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_enforce_global_registration_email() FROM PUBLIC;

DROP TRIGGER IF EXISTS users_global_registration_email_guard ON public.users;
CREATE TRIGGER users_global_registration_email_guard
  BEFORE INSERT OR UPDATE OF email, institution_id ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.examguard_enforce_global_registration_email();

DROP TRIGGER IF EXISTS institutions_global_registration_email_guard ON public.institutions;
CREATE TRIGGER institutions_global_registration_email_guard
  BEFORE INSERT OR UPDATE OF contact_email ON public.institutions
  FOR EACH ROW
  EXECUTE FUNCTION public.examguard_enforce_global_registration_email();
