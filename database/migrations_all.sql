-- ExamGuard consolidated migrations 002-022
-- DEPRECATED PARTIAL BUNDLE: this historical snapshot does not include all current migrations. Do not use for new deployments. Run `npm run build` and apply the generated `dist/database/migrations_all.sql` only to a NEW database after `database/schema.sql`.
-- Existing databases must apply only migrations not already recorded in their deployment history.
-- Apply only after database/schema.sql has been applied.
-- Do not run if any of these migrations have already been applied.


-- SOURCE: database/migrations/002_tenant_row_level_security.sql
-- Apply after the initial schema. The application DB role must not own these tables
-- and must not have BYPASSRLS. Each tenant-scoped request must use withTenant().
CREATE OR REPLACE FUNCTION app_current_institution_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.institution_id', true), '')::uuid
$$;

ALTER TABLE subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE subjects FORCE ROW LEVEL SECURITY;
CREATE POLICY subjects_tenant_isolation ON subjects
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_tenant_isolation ON users
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());

ALTER TABLE question_banks ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_banks FORCE ROW LEVEL SECURITY;
CREATE POLICY question_banks_tenant_isolation ON question_banks
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());

ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions FORCE ROW LEVEL SECURITY;
CREATE POLICY questions_tenant_isolation ON questions
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());

ALTER TABLE examinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE examinations FORCE ROW LEVEL SECURITY;
CREATE POLICY examinations_tenant_isolation ON examinations
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());

ALTER TABLE exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY exam_attempts_tenant_isolation ON exam_attempts
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_events_tenant_isolation ON audit_events
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());

ALTER TABLE exam_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_questions FORCE ROW LEVEL SECURITY;
CREATE POLICY exam_questions_tenant_isolation ON exam_questions
  USING (EXISTS (
    SELECT 1 FROM examinations e
    WHERE e.id = exam_questions.exam_id
      AND e.institution_id = app_current_institution_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM examinations e
    WHERE e.id = exam_questions.exam_id
      AND e.institution_id = app_current_institution_id()
  ));

ALTER TABLE attempt_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE attempt_answers FORCE ROW LEVEL SECURITY;
CREATE POLICY attempt_answers_tenant_isolation ON attempt_answers
  USING (EXISTS (
    SELECT 1 FROM exam_attempts a
    WHERE a.id = attempt_answers.attempt_id
      AND a.institution_id = app_current_institution_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM exam_attempts a
    WHERE a.id = attempt_answers.attempt_id
      AND a.institution_id = app_current_institution_id()
  ));

-- Institutions are isolated by their own primary key.
ALTER TABLE institutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE institutions FORCE ROW LEVEL SECURITY;
CREATE POLICY institutions_tenant_isolation ON institutions
  USING (id = app_current_institution_id())
  WITH CHECK (id = app_current_institution_id());

-- IMPORTANT: platform-wide administration requires a separately reviewed privileged
-- service/connection and explicit audit logging. Never set tenant IDs from client input.

-- Authentication needs a narrowly scoped cross-tenant email lookup. Run this migration
-- with a database administrator. The runtime login role receives EXECUTE only.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'examguard_auth_owner') THEN
    CREATE ROLE examguard_auth_owner NOLOGIN BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'examguard_app') THEN
    CREATE ROLE examguard_app NOLOGIN;
  END IF;
END $$;
GRANT SELECT (id, email, full_name, role, institution_id, password_hash, is_active)
  ON users TO examguard_auth_owner;
CREATE OR REPLACE FUNCTION examguard_auth_user_by_email(input_email text)
RETURNS TABLE (
  id uuid, email text, full_name text, role user_role,
  institution_id uuid, password_hash text, is_active boolean
)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT u.id, u.email, u.full_name, u.role, u.institution_id, u.password_hash, u.is_active
  FROM public.users u
  WHERE lower(u.email) = lower(input_email)
  LIMIT 1
$function$;
ALTER FUNCTION examguard_auth_user_by_email(text) OWNER TO examguard_auth_owner;
REVOKE ALL ON FUNCTION examguard_auth_user_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION examguard_auth_user_by_email(text) TO examguard_app;
-- Grant the login role membership in examguard_app, and use that login role in DATABASE_URL.


-- SOURCE: database/migrations/003_student_accounts.sql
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


-- SOURCE: database/migrations/004_unambiguous_student_login.sql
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


-- SOURCE: database/migrations/005_exam_timing_integrity_lockout.sql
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


-- SOURCE: database/migrations/006_remove_legacy_seb_fields.sql
-- Remove legacy SEB fields. ExamGuard uses its own browser-based protections.
ALTER TABLE examinations DROP COLUMN IF EXISTS seb_required;
ALTER TABLE examinations DROP COLUMN IF EXISTS seb_config_key;
ALTER TABLE exam_attempts DROP COLUMN IF EXISTS seb_verified;


-- SOURCE: database/migrations/007_student_exam_delivery_grants.sql
-- Least-privilege grants required by the student exam delivery endpoints.
-- RLS policies from migration 002 continue to enforce institution boundaries.
GRANT SELECT ON questions TO examguard_app;
GRANT SELECT ON exam_questions TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON attempt_answers TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON exam_attempts TO examguard_app;


-- SOURCE: database/migrations/008_student_identity_photos.sql
-- Encrypted student identity photos captured by the school's IT Teacher.
CREATE TABLE IF NOT EXISTS student_identity_photos (
  student_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  encrypted_photo BYTEA NOT NULL,
  iv BYTEA NOT NULL,
  auth_tag BYTEA NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  photo_sha256 TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consent_recorded_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE student_identity_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_identity_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY student_identity_photos_tenant_isolation ON student_identity_photos
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
GRANT INSERT, SELECT ON student_identity_photos TO examguard_app;


-- SOURCE: database/migrations/009_identity_match_teacher_review.sql
-- Human-reviewed identity checks. Never store camera frames or face embeddings.
CREATE TABLE IF NOT EXISTS student_identity_match_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  match_result TEXT NOT NULL CHECK (match_result IN ('possible_match','uncertain','possible_mismatch','no_face','multiple_faces','model_error')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','needs_rescan')),
  teacher_id UUID REFERENCES users(id) ON DELETE SET NULL,
  teacher_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  UNIQUE (attempt_id)
);
ALTER TABLE student_identity_match_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_identity_match_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY student_identity_match_reviews_tenant_isolation
  ON student_identity_match_reviews
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
GRANT SELECT, INSERT, UPDATE ON student_identity_match_reviews TO examguard_app;


-- SOURCE: database/migrations/010_teacher_marks_export_grants.sql
-- Read access needed by teacher marks exports. RLS continues to enforce tenant isolation.
GRANT SELECT ON examinations, users, exam_attempts, questions, exam_questions TO examguard_app;


-- SOURCE: database/migrations/011_ai_grading_reviews.sql
-- AI grading suggestions are stored separately until a teacher approves them.
CREATE TABLE IF NOT EXISTS ai_grading_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  suggested_score NUMERIC(10,2) NOT NULL CHECK (suggested_score >= 0),
  max_score NUMERIC(10,2) NOT NULL CHECK (max_score >= 0),
  question_results JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  model TEXT NOT NULL,
  teacher_id UUID REFERENCES users(id) ON DELETE SET NULL,
  teacher_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  UNIQUE(attempt_id)
);
CREATE INDEX IF NOT EXISTS ai_grading_reviews_institution_status_idx
  ON ai_grading_reviews(institution_id, status, created_at DESC);


-- SOURCE: database/migrations/012_exam_integrity_signals.sql
-- Camera-derived integrity signals contain metadata only, never camera frames.
CREATE TABLE IF NOT EXISTS exam_integrity_signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('no_face','multiple_faces','gaze_away','head_turned_away')),
  confidence NUMERIC(4,3) NOT NULL DEFAULT 0 CHECK (confidence >= 0 AND confidence <= 1),
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS exam_integrity_signals_tenant_time_idx
  ON exam_integrity_signals(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS exam_integrity_signals_attempt_idx
  ON exam_integrity_signals(attempt_id, created_at DESC);


-- SOURCE: database/migrations/013_institution_registration_approval.sql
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


-- SOURCE: database/migrations/014_platform_admin_env_bootstrap.sql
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


-- SOURCE: database/migrations/015_classes_and_subclasses.sql
CREATE TABLE IF NOT EXISTS institution_classes (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
 grade SMALLINT NOT NULL CHECK(grade BETWEEN 1 AND 6),
 section CHAR(1), name TEXT NOT NULL,
 parent_id UUID REFERENCES institution_classes(id) ON DELETE CASCADE,
 created_by UUID REFERENCES users(id) ON DELETE SET NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK((parent_id IS NULL AND section IS NULL AND name='S'||grade::text) OR (parent_id IS NOT NULL AND section BETWEEN 'A' AND 'Z' AND name='S'||grade::text||section)),
 UNIQUE(institution_id,name)
);
CREATE INDEX IF NOT EXISTS institution_classes_tenant_idx ON institution_classes(institution_id,grade);
ALTER TABLE users ADD COLUMN IF NOT EXISTS class_id UUID REFERENCES institution_classes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS users_class_id_idx ON users(class_id) WHERE class_id IS NOT NULL;
ALTER TABLE institution_classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE institution_classes FORCE ROW LEVEL SECURITY;
CREATE POLICY institution_classes_tenant_isolation ON institution_classes USING(institution_id=public.app_current_institution_id()) WITH CHECK(institution_id=public.app_current_institution_id());
GRANT SELECT,INSERT ON institution_classes TO examguard_app;
GRANT SELECT(class_id) ON users TO examguard_app;
GRANT UPDATE(class_id) ON users TO examguard_app;


-- SOURCE: database/migrations/016_teacher_proctor_signal_reviews.sql
-- Teacher decisions are stored separately from the automated signal.
ALTER TABLE public.exam_integrity_signals
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','confirmed','dismissed')),
  ADD COLUMN IF NOT EXISTS review_note TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS exam_integrity_signals_review_queue_idx
  ON public.exam_integrity_signals(institution_id, review_status, created_at DESC);

GRANT UPDATE (review_status, review_note, reviewed_by, reviewed_at)
  ON TABLE public.exam_integrity_signals TO examguard_app;


-- SOURCE: database/migrations/017_student_identity_photo_update.sql
-- Allow IT Teachers to replace a student's encrypted reference photo.
GRANT UPDATE (encrypted_photo, iv, auth_tag, mime_type, photo_sha256, consent_recorded_at, captured_at)
  ON TABLE public.student_identity_photos TO examguard_app;


-- SOURCE: database/migrations/018_global_duplicate_registration_protection.sql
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


-- SOURCE: database/migrations/019_teacher_camera_reconnect_requests.sql
-- Include camera-loss events in the metadata-only integrity event constraint.
ALTER TABLE public.exam_integrity_signals
  DROP CONSTRAINT IF EXISTS exam_integrity_signals_event_type_check;
ALTER TABLE public.exam_integrity_signals
  ADD CONSTRAINT exam_integrity_signals_event_type_check
  CHECK (event_type IN ('no_face','multiple_faces','gaze_away','head_turned_away','camera_lost'));

-- Teacher-initiated camera recovery requests. Students may only acknowledge
-- a request for their own active attempt; camera access remains browser-controlled.
CREATE TABLE IF NOT EXISTS public.exam_camera_reconnect_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','declined','completed','expired')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  camera_restored_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS exam_camera_reconnect_one_pending_per_attempt
  ON public.exam_camera_reconnect_requests(attempt_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS exam_camera_reconnect_tenant_student_idx
  ON public.exam_camera_reconnect_requests(institution_id, student_id, requested_at DESC);

GRANT SELECT, INSERT, UPDATE
  ON TABLE public.exam_camera_reconnect_requests TO examguard_app;


-- SOURCE: database/migrations/020_teacher_live_exam_control_center.sql
-- Live presence and auditable teacher actions for active examinations.
CREATE TABLE IF NOT EXISTS public.exam_attempt_presence (
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  attempt_id UUID PRIMARY KEY REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  camera_healthy BOOLEAN NOT NULL DEFAULT false,
  fullscreen_active BOOLEAN NOT NULL DEFAULT false,
  page_visible BOOLEAN NOT NULL DEFAULT true
);

CREATE INDEX IF NOT EXISTS exam_attempt_presence_tenant_seen_idx
  ON public.exam_attempt_presence(institution_id, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS public.exam_teacher_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  action_type TEXT NOT NULL CHECK (action_type IN ('warning','end_exam')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS exam_teacher_actions_attempt_time_idx
  ON public.exam_teacher_actions(institution_id, attempt_id, created_at DESC);

CREATE INDEX IF NOT EXISTS exam_teacher_actions_tenant_time_idx
  ON public.exam_teacher_actions(institution_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON TABLE public.exam_attempt_presence TO examguard_app;
GRANT SELECT, INSERT ON TABLE public.exam_teacher_actions TO examguard_app;


-- SOURCE: database/migrations/021_windows_kiosk_control_plane.sql
-- ExamGuard managed Windows kiosk control plane (stage 1).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS kiosk_enrollment_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kiosk_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_fingerprint text NOT NULL UNIQUE,
  device_name text NOT NULL,
  windows_edition text NOT NULL,
  windows_build text NOT NULL,
  agent_version text NOT NULL,
  device_token_hash text NOT NULL,
  status text NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled','online','offline','revoked')),
  last_seen_at timestamptz,
  last_ip inet,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS kiosk_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid NOT NULL REFERENCES kiosk_devices(id) ON DELETE RESTRICT,
  attempt_id uuid NOT NULL REFERENCES exam_attempts(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'arming' CHECK (status IN ('arming','active','release_requested','released','expired','failed')),
  lease_expires_at timestamptz NOT NULL,
  release_requested_at timestamptz,
  released_at timestamptz,
  release_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (lease_expires_at > created_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS kiosk_devices_token_hash_unique_idx ON kiosk_devices(device_token_hash);
CREATE INDEX IF NOT EXISTS kiosk_devices_status_seen_idx ON kiosk_devices(status,last_seen_at DESC);
CREATE INDEX IF NOT EXISTS kiosk_sessions_device_status_idx ON kiosk_sessions(device_id,status);
CREATE INDEX IF NOT EXISTS kiosk_sessions_attempt_idx ON kiosk_sessions(attempt_id);

CREATE TABLE IF NOT EXISTS kiosk_audit_events (
  id bigserial PRIMARY KEY,
  actor_id uuid,
  device_id uuid REFERENCES kiosk_devices(id) ON DELETE SET NULL,
  session_id uuid REFERENCES kiosk_sessions(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The application login already uses the restricted examguard_app role.
-- Grant only the minimum operations required by the authenticated kiosk API.
GRANT SELECT, INSERT, UPDATE ON kiosk_enrollment_tokens TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON kiosk_devices TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON kiosk_sessions TO examguard_app;
GRANT INSERT, SELECT ON kiosk_audit_events TO examguard_app;
GRANT USAGE, SELECT ON SEQUENCE kiosk_audit_events_id_seq TO examguard_app;


-- SOURCE: database/migrations/022_kiosk_tenant_sessions_and_leases.sql
-- Tenant-bound Windows kiosk sessions with signed, bounded device leases.
ALTER TABLE kiosk_enrollment_tokens
  ADD COLUMN IF NOT EXISTS institution_id uuid REFERENCES institutions(id) ON DELETE CASCADE;
ALTER TABLE kiosk_devices
  ADD COLUMN IF NOT EXISTS institution_id uuid REFERENCES institutions(id) ON DELETE CASCADE;
ALTER TABLE kiosk_sessions
  ADD COLUMN IF NOT EXISTS agent_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS agent_process_id integer;

CREATE INDEX IF NOT EXISTS kiosk_devices_institution_status_idx
  ON kiosk_devices(institution_id,status,last_seen_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_sessions_one_live_attempt_idx
  ON kiosk_sessions(attempt_id)
  WHERE status IN ('arming','active','release_requested');

-- Enrollment records must be scoped to a specific institution.

GRANT SELECT, INSERT, UPDATE ON kiosk_enrollment_tokens TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON kiosk_devices TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON kiosk_sessions TO examguard_app;
GRANT INSERT, SELECT ON kiosk_audit_events TO examguard_app;

-- Align kiosk audit events with institution-scoped audit records.
-- Safe for both the legacy actor_id/details layout and the newer schema.
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_audit_events' AND column_name='actor_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_audit_events' AND column_name='actor_user_id'
  ) THEN
    ALTER TABLE public.kiosk_audit_events RENAME COLUMN actor_id TO actor_user_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_audit_events' AND column_name='details'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_audit_events' AND column_name='metadata'
  ) THEN
    ALTER TABLE public.kiosk_audit_events RENAME COLUMN details TO metadata;
  END IF;
END
$$;

ALTER TABLE public.kiosk_audit_events
  ADD COLUMN IF NOT EXISTS institution_id uuid,
  ADD COLUMN IF NOT EXISTS severity text NOT NULL DEFAULT 'info',
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.kiosk_audit_events AS event
SET institution_id = COALESCE(
  event.institution_id,
  (SELECT device.institution_id FROM public.kiosk_devices AS device WHERE device.id=event.device_id),
  (SELECT device.institution_id
   FROM public.kiosk_sessions AS session
   JOIN public.kiosk_devices AS device ON device.id=session.device_id
   WHERE session.id=event.session_id),
  (SELECT app_user.institution_id FROM public.users AS app_user WHERE app_user.id=event.actor_user_id),
  CASE
    WHEN event.metadata->>'institutionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN (event.metadata->>'institutionId')::uuid
    ELSE NULL
  END
)
WHERE event.institution_id IS NULL;

DO $$
DECLARE unresolved_count bigint;
BEGIN
  SELECT count(*) INTO unresolved_count
  FROM public.kiosk_audit_events
  WHERE institution_id IS NULL;

  IF unresolved_count > 0 THEN
    RAISE EXCEPTION
      'KIOSK_AUDIT_TENANT_BACKFILL_REQUIRED: % legacy rows have no institution mapping',
      unresolved_count;
  END IF;
END
$$;

ALTER TABLE public.kiosk_audit_events
  ALTER COLUMN institution_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.kiosk_audit_events'::regclass
      AND conname='kiosk_audit_events_institution_id_fkey'
  ) THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_events_institution_id_fkey
      FOREIGN KEY (institution_id) REFERENCES public.institutions(id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.kiosk_audit_events'::regclass
      AND conname='kiosk_audit_events_severity_check'
  ) THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_events_severity_check
      CHECK (severity IN ('info','warning','critical'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS kiosk_audit_events_institution_created_idx
  ON public.kiosk_audit_events(institution_id,created_at DESC);

COMMIT;


-- SOURCE: database/migrations/025_kiosk_live_schema_device_credentials.sql
-- Align the kiosk API with the institution-scoped live schema.
-- Device credentials are stored as one-way hashes; enrollment and credential lookup
-- are exposed only through narrowly scoped SECURITY DEFINER functions.

BEGIN;

ALTER TABLE public.kiosk_devices
  ADD COLUMN IF NOT EXISTS device_token_hash text;

CREATE UNIQUE INDEX IF NOT EXISTS kiosk_devices_device_token_hash_unique
  ON public.kiosk_devices(device_token_hash)
  WHERE device_token_hash IS NOT NULL;

-- The SECURITY DEFINER owner gets only the table rights needed by these two
-- enrollment/device-lookup functions. Tenant API reads and writes remain under RLS.
GRANT SELECT, INSERT ON public.kiosk_devices TO examguard_platform_owner;
GRANT SELECT, UPDATE ON public.kiosk_enrollment_tokens TO examguard_platform_owner;
GRANT INSERT ON public.kiosk_audit_events TO examguard_platform_owner;

DO $do$
BEGIN
  IF to_regclass('public.kiosk_audit_events_id_seq') IS NOT NULL THEN
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.kiosk_audit_events_id_seq TO examguard_platform_owner';
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.examguard_kiosk_enroll_device(
  p_enrollment_token_hash text,
  p_device_fingerprint text,
  p_device_name text,
  p_operating_system text,
  p_device_token_hash text
) RETURNS TABLE(device_id uuid, institution_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_token_id uuid;
  v_institution_id uuid;
  v_device_id uuid;
BEGIN
  IF p_enrollment_token_hash IS NULL OR p_device_fingerprint IS NULL
     OR p_device_name IS NULL OR p_operating_system IS NULL
     OR p_device_token_hash IS NULL THEN
    RAISE EXCEPTION 'KIOSK_ENROLLMENT_INPUT_REQUIRED'
      USING ERRCODE = '22023';
  END IF;

  SELECT token.id, token.institution_id
    INTO v_token_id, v_institution_id
  FROM public.kiosk_enrollment_tokens AS token
  WHERE token.token_hash = p_enrollment_token_hash
    AND token.used_at IS NULL
    AND token.revoked_at IS NULL
    AND token.expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'KIOSK_ENROLLMENT_TOKEN_INVALID_OR_EXPIRED'
      USING ERRCODE = '28000';
  END IF;

  INSERT INTO public.kiosk_devices (
    institution_id, device_name, device_fingerprint, operating_system,
    device_status, device_token_hash, last_seen_at
  )
  VALUES (
    v_institution_id, btrim(p_device_name), btrim(p_device_fingerprint),
    btrim(p_operating_system), 'active', p_device_token_hash, now()
  )
  RETURNING id INTO v_device_id;

  UPDATE public.kiosk_enrollment_tokens
  SET used_at = now()
  WHERE id = v_token_id
    AND used_at IS NULL
    AND revoked_at IS NULL;

  INSERT INTO public.kiosk_audit_events (
    institution_id, device_id, actor_user_id, event_type,
    severity, description, metadata
  )
  VALUES (
    v_institution_id, v_device_id, NULL, 'device_enrolled',
    'info', 'Kiosk device enrolled',
    jsonb_build_object(
      'deviceName', btrim(p_device_name),
      'operatingSystem', btrim(p_operating_system)
    )
  );

  RETURN QUERY SELECT v_device_id, v_institution_id;
END
$function$;

ALTER FUNCTION public.examguard_kiosk_enroll_device(text, text, text, text, text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_kiosk_enroll_device(text, text, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_kiosk_enroll_device(text, text, text, text, text)
  TO examguard_app;

CREATE OR REPLACE FUNCTION public.examguard_kiosk_device_by_token(
  p_device_token_hash text
) RETURNS TABLE(device_id uuid, institution_id uuid, device_token_hash text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT device.id, device.institution_id, device.device_token_hash
  FROM public.kiosk_devices AS device
  WHERE device.device_token_hash = p_device_token_hash
    AND device.device_status = 'active'
  LIMIT 1
$function$;

ALTER FUNCTION public.examguard_kiosk_device_by_token(text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_kiosk_device_by_token(text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_kiosk_device_by_token(text)
  TO examguard_app;

COMMIT;

-- SOURCE: database/migrations/026_kiosk_api_schema_alignment.sql
-- Normalize legacy kiosk tables to the tenant-scoped API contract.
-- Safe to run after migrations 013/021-025 and safe to re-run.

BEGIN;

ALTER TABLE public.kiosk_sessions
  ADD COLUMN IF NOT EXISTS institution_id uuid,
  ADD COLUMN IF NOT EXISTS student_id uuid,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS ended_at timestamptz,
  ADD COLUMN IF NOT EXISTS release_reason text,
  ADD COLUMN IF NOT EXISTS released_by uuid,
  ADD COLUMN IF NOT EXISTS emergency_release boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Legacy schemas required these columns, but the current API writes the
-- normalized replacements. Keep old columns readable without making them
-- mandatory for new device/session inserts.
DO $legacy_columns$
DECLARE
  legacy_column text;
BEGIN
  FOREACH legacy_column IN ARRAY ARRAY[
    'windows_edition','windows_build','agent_version'
  ] LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='kiosk_devices'
        AND column_name=legacy_column
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.kiosk_devices ALTER COLUMN %I DROP NOT NULL',
        legacy_column
      );
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_sessions'
      AND column_name='lease_expires_at'
  ) THEN
    ALTER TABLE public.kiosk_sessions
      ALTER COLUMN lease_expires_at DROP NOT NULL;
  END IF;
END
$legacy_columns$;

-- Backfill tenant and student identity from the authoritative exam attempt.
DO $backfill$
DECLARE
  has_lease_expiry boolean;
  has_released_at boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_sessions'
      AND column_name='lease_expires_at'
  ) INTO has_lease_expiry;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kiosk_sessions'
      AND column_name='released_at'
  ) INTO has_released_at;

  IF has_lease_expiry AND has_released_at THEN
    EXECUTE $sql$
      UPDATE public.kiosk_sessions s
      SET institution_id=COALESCE(s.institution_id,a.institution_id,d.institution_id),
          student_id=COALESCE(s.student_id,a.student_id),
          started_at=COALESCE(s.started_at,s.created_at,now()),
          expires_at=COALESCE(s.expires_at,s.lease_expires_at),
          ended_at=COALESCE(s.ended_at,s.released_at)
      FROM public.exam_attempts a
       , public.kiosk_devices d
      WHERE a.id=s.attempt_id AND d.id=s.device_id
    $sql$;
  ELSIF has_lease_expiry THEN
    EXECUTE $sql$
      UPDATE public.kiosk_sessions s
      SET institution_id=COALESCE(s.institution_id,a.institution_id,d.institution_id),
          student_id=COALESCE(s.student_id,a.student_id),
          started_at=COALESCE(s.started_at,s.created_at,now()),
          expires_at=COALESCE(s.expires_at,s.lease_expires_at)
      FROM public.exam_attempts a
       , public.kiosk_devices d
      WHERE a.id=s.attempt_id AND d.id=s.device_id
    $sql$;
  ELSIF has_released_at THEN
    EXECUTE $sql$
      UPDATE public.kiosk_sessions s
      SET institution_id=COALESCE(s.institution_id,a.institution_id,d.institution_id),
          student_id=COALESCE(s.student_id,a.student_id),
          started_at=COALESCE(s.started_at,s.created_at,now()),
          expires_at=COALESCE(s.expires_at,COALESCE(s.created_at,now()) + interval '1 hour'),
          ended_at=COALESCE(s.ended_at,s.released_at)
      FROM public.exam_attempts a
       , public.kiosk_devices d
      WHERE a.id=s.attempt_id AND d.id=s.device_id
    $sql$;
  ELSE
    UPDATE public.kiosk_sessions s
    SET institution_id=COALESCE(s.institution_id,a.institution_id,d.institution_id),
        student_id=COALESCE(s.student_id,a.student_id),
        started_at=COALESCE(s.started_at,s.created_at,now()),
        expires_at=COALESCE(s.expires_at,COALESCE(s.created_at,now()) + interval '1 hour')
    FROM public.exam_attempts a, public.kiosk_devices d
    WHERE a.id=s.attempt_id AND d.id=s.device_id;
  END IF;
END
$backfill$;

DO $validate$
DECLARE
  missing_count bigint;
BEGIN
  SELECT count(*) INTO missing_count
  FROM public.kiosk_sessions
  WHERE institution_id IS NULL OR student_id IS NULL
     OR started_at IS NULL OR expires_at IS NULL;

  IF missing_count > 0 THEN
    RAISE EXCEPTION
      'KIOSK_SESSION_BACKFILL_REQUIRED: % sessions have no valid institution, student, start, or expiry mapping',
      missing_count;
  END IF;
END
$validate$;

-- Convert the legacy session states to the single lifecycle used by the API.
DO $status$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid='public.kiosk_sessions'::regclass
      AND contype='c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.kiosk_sessions DROP CONSTRAINT %I',constraint_name);
  END LOOP;
END
$status$;

UPDATE public.kiosk_sessions
SET status=CASE lower(status::text)
  WHEN 'arming' THEN 'active'
  WHEN 'release_requested' THEN 'released'
  WHEN 'failed' THEN 'revoked'
  ELSE lower(status::text)
END;

ALTER TABLE public.kiosk_sessions
  ALTER COLUMN institution_id SET NOT NULL,
  ALTER COLUMN student_id SET NOT NULL,
  ALTER COLUMN started_at SET NOT NULL,
  ALTER COLUMN expires_at SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'active';

ALTER TABLE public.kiosk_sessions
  ADD CONSTRAINT kiosk_sessions_status_check
  CHECK (status IN ('active','completed','released','expired','revoked'));

CREATE INDEX IF NOT EXISTS kiosk_sessions_institution_status_idx
  ON public.kiosk_sessions(institution_id,status,created_at DESC);

-- Composite unique keys make tenant-bound foreign keys enforceable by PostgreSQL.
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_devices_id_institution_id_uidx
  ON public.kiosk_devices(id,institution_id);
CREATE UNIQUE INDEX IF NOT EXISTS exam_attempts_id_institution_id_uidx
  ON public.exam_attempts(id,institution_id);
CREATE UNIQUE INDEX IF NOT EXISTS users_id_institution_id_uidx
  ON public.users(id,institution_id);
CREATE UNIQUE INDEX IF NOT EXISTS kiosk_sessions_id_institution_id_uidx
  ON public.kiosk_sessions(id,institution_id);

DO $foreign_keys$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_sessions'::regclass AND conname='kiosk_sessions_device_id_institution_id_fkey') THEN
    ALTER TABLE public.kiosk_sessions
      ADD CONSTRAINT kiosk_sessions_device_id_institution_id_fkey
      FOREIGN KEY (device_id,institution_id)
      REFERENCES public.kiosk_devices(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_sessions'::regclass AND conname='kiosk_session_attempt_institution_fk') THEN
    ALTER TABLE public.kiosk_sessions
      ADD CONSTRAINT kiosk_session_attempt_institution_fk
      FOREIGN KEY (attempt_id,institution_id)
      REFERENCES public.exam_attempts(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_sessions'::regclass AND conname='kiosk_session_student_institution_fk') THEN
    ALTER TABLE public.kiosk_sessions
      ADD CONSTRAINT kiosk_session_student_institution_fk
      FOREIGN KEY (student_id,institution_id)
      REFERENCES public.users(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_sessions'::regclass AND conname='kiosk_sessions_released_by_fkey') THEN
    ALTER TABLE public.kiosk_sessions
      ADD CONSTRAINT kiosk_sessions_released_by_fkey
      FOREIGN KEY (released_by) REFERENCES public.users(id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_audit_events'::regclass AND conname='kiosk_audit_actor_institution_fk') THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_actor_institution_fk
      FOREIGN KEY (actor_user_id,institution_id)
      REFERENCES public.users(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_audit_events'::regclass AND conname='kiosk_audit_device_institution_fk') THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_device_institution_fk
      FOREIGN KEY (device_id,institution_id)
      REFERENCES public.kiosk_devices(id,institution_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.kiosk_audit_events'::regclass AND conname='kiosk_audit_session_institution_fk') THEN
    ALTER TABLE public.kiosk_audit_events
      ADD CONSTRAINT kiosk_audit_session_institution_fk
      FOREIGN KEY (session_id,institution_id)
      REFERENCES public.kiosk_sessions(id,institution_id) ON DELETE RESTRICT;
  END IF;
END
$foreign_keys$;

-- Tenant RLS is enabled but deliberately not FORCEd: privileged audited
-- SECURITY DEFINER functions have a separate, reviewed owner role.
DO $rls$
DECLARE
  v_table_name text;
  v_policy_name text;
BEGIN
  FOREACH v_table_name IN ARRAY ARRAY[
    'kiosk_devices','kiosk_enrollment_tokens','kiosk_sessions','kiosk_audit_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',v_table_name);
    v_policy_name := v_table_name || '_institution_policy';
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=v_table_name AND policyname=v_policy_name
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (institution_id=public.app_current_institution_id()) WITH CHECK (institution_id=public.app_current_institution_id())',
        v_policy_name,v_table_name
      );
    END IF;
  END LOOP;
END
$rls$;

COMMIT;


-- SOURCE: database/migrations/032_teacher_workspace_read_grants.sql
-- Least-privilege read access for Teacher Exam Preparation. RLS continues
-- to restrict both tables to the transaction-local institution context.
BEGIN;
GRANT SELECT ON TABLE public.subjects, public.institutions TO examguard_app;
DO $verify$
BEGIN
  IF NOT has_table_privilege('examguard_app', 'public.subjects', 'SELECT')
     OR NOT has_table_privilege('examguard_app', 'public.institutions', 'SELECT')
     OR NOT has_table_privilege('examguard_runtime', 'public.subjects', 'SELECT')
     OR NOT has_table_privilege('examguard_runtime', 'public.institutions', 'SELECT') THEN
    RAISE EXCEPTION 'TEACHER_WORKSPACE_READ_GRANTS_VERIFICATION_FAILED';
  END IF;
END
$verify$;
-- Rwanda national curriculum subject catalogue, based on Ministerial Order No. 001/MINEDUC/2026.
-- Existing institutions are backfilled here; future institutions are seeded on first teacher workspace load.
GRANT INSERT ON public.subjects TO examguard_runtime;
INSERT INTO public.subjects (institution_id, name, code)
SELECT i.id, c.name, c.code
FROM public.institutions i
CROSS JOIN (VALUES
  ('Kinyarwanda', 'RW-KINYARWANDA'),
  ('Rwanda Sign Language', 'RW-SIGN-LANGUAGE'),
  ('English', 'RW-ENGLISH'),
  ('French', 'RW-FRENCH'),
  ('Kiswahili', 'RW-KISWAHILI'),
  ('Mathematics', 'RW-MATHEMATICS'),
  ('Basic Mathematics', 'RW-BASIC-MATHS'),
  ('Social Studies and Religious Education', 'RW-SOCIAL-RELIGIOUS'),
  ('Science and Elementary Technology (SET)', 'RW-SET'),
  ('Creative Arts (Fine Arts and Music)', 'RW-CREATIVE-ARTS'),
  ('Physical Education and Sports', 'RW-PE-SPORTS'),
  ('Co-curricular Activities', 'RW-CO-CURRICULAR'),
  ('Physics', 'RW-PHYSICS'),
  ('Chemistry', 'RW-CHEMISTRY'),
  ('Biology and Health Sciences', 'RW-BIOLOGY-HEALTH'),
  ('Geography and Environment', 'RW-GEOGRAPHY-ENV'),
  ('Geography', 'RW-GEOGRAPHY'),
  ('History and Citizenship', 'RW-HISTORY-CITIZENSHIP'),
  ('History', 'RW-HISTORY'),
  ('Entrepreneurship', 'RW-ENTREPRENEURSHIP'),
  ('Information and Communication Technology (ICT)', 'RW-ICT'),
  ('Religion and Ethics', 'RW-RELIGION-ETHICS'),
  ('Music, Dance and Drama', 'RW-MUSIC-DANCE-DRAMA'),
  ('Fine Arts and Crafts', 'RW-FINE-ARTS-CRAFTS'),
  ('Home Sciences', 'RW-HOME-SCIENCES'),
  ('Farming (Agriculture and Animal Husbandry)', 'RW-FARMING'),
  ('Psychology', 'RW-PSYCHOLOGY'),
  ('Literature in English', 'RW-LITERATURE-ENGLISH'),
  ('Economics', 'RW-ECONOMICS'),
  ('General and Religious Studies', 'RW-GENERAL-RELIGIOUS'),
  ('Financial Accounting', 'RW-FINANCIAL-ACCOUNTING'),
  ('Management Accounting', 'RW-MANAGEMENT-ACCOUNTING'),
  ('Taxation', 'RW-TAXATION'),
  ('Auditing', 'RW-AUDITING'),
  ('General Studies and Communication Skills', 'RW-GENERAL-COMMS'),
  ('Mathematics for Accounting', 'RW-MATHS-ACCOUNTING'),
  ('ICT in Accounting', 'RW-ICT-ACCOUNTING'),
  ('Fundamentals of Nursing', 'RW-NURSING-FUNDAMENTALS'),
  ('Clinical Attachment', 'RW-CLINICAL-ATTACHMENT'),
  ('Holiday Clinical Placement', 'RW-CLINICAL-PLACEMENT'),
  ('Ethics and Professional Code of Conduct', 'RW-PROFESSIONAL-ETHICS'),
  ('Medical Pathologies and Infectious Diseases', 'RW-MEDICAL-PATHOLOGIES'),
  ('Surgical Pathologies', 'RW-SURGICAL-PATHOLOGIES'),
  ('Pharmacology', 'RW-PHARMACOLOGY'),
  ('Maternal and Child Health', 'RW-MATERNAL-CHILD-HEALTH'),
  ('Citizenship', 'RW-CITIZENSHIP')
) AS c(name, code)
ON CONFLICT (institution_id, code) DO NOTHING;
COMMIT;


-- SOURCE: database/migrations/033_platform_textbook_library.sql
-- Central, platform-managed textbook catalog shared across all institutions.
-- Platform Admin uploads and manages source PDFs; teachers receive read-only access.
BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_textbooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 220),
  subject_name text NOT NULL CHECK (length(btrim(subject_name)) BETWEEN 2 AND 160),
  subject_code text,
  grade_level text,
  publisher text,
  edition text,
  source_platform text NOT NULL DEFAULT 'REB e-Learning',
  source_url text,
  curriculum_version text,
  unit_topics text,
  file_name text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/pdf' CHECK (mime_type = 'application/pdf'),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 12582912),
  file_data bytea NOT NULL,
  is_published boolean NOT NULL DEFAULT true,
  uploaded_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_textbooks_catalog_idx
  ON public.platform_textbooks (is_published, lower(subject_name), grade_level, title);
CREATE INDEX IF NOT EXISTS platform_textbooks_source_idx
  ON public.platform_textbooks (source_platform, curriculum_version);

ALTER TABLE public.platform_textbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_textbooks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_textbooks_teacher_read ON public.platform_textbooks;
CREATE POLICY platform_textbooks_teacher_read
  ON public.platform_textbooks
  FOR SELECT TO examguard_app
  USING (is_published = true);

GRANT SELECT ON public.platform_textbooks TO examguard_app;
GRANT SELECT ON public.users TO examguard_platform_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_textbooks TO examguard_platform_owner;
GRANT INSERT ON public.audit_events TO examguard_platform_owner;

CREATE OR REPLACE FUNCTION public.examguard_platform_list_textbooks(p_actor_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_actor_id AND role::text='platform_admin' AND is_active=true) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'title', title, 'subjectName', subject_name, 'subjectCode', subject_code,
    'gradeLevel', grade_level, 'publisher', publisher, 'edition', edition,
    'sourcePlatform', source_platform, 'sourceUrl', source_url,
    'curriculumVersion', curriculum_version, 'unitTopics', unit_topics,
    'fileName', file_name, 'fileSizeBytes', file_size_bytes,
    'isPublished', is_published, 'createdAt', created_at
  ) ORDER BY lower(subject_name), title), '[]'::jsonb)
  INTO v_result
  FROM public.platform_textbooks;
  RETURN v_result;
END
$function$;
ALTER FUNCTION public.examguard_platform_list_textbooks(uuid) OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_list_textbooks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_list_textbooks(uuid) TO examguard_platform_app;

CREATE OR REPLACE FUNCTION public.examguard_platform_add_textbook(
  p_actor_id uuid, p_title text, p_subject_name text, p_subject_code text,
  p_grade_level text, p_publisher text, p_edition text, p_source_platform text,
  p_source_url text, p_curriculum_version text, p_unit_topics text,
  p_file_name text, p_file_size_bytes integer, p_file_data bytea
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_actor_id AND role::text='platform_admin' AND is_active=true) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_title IS NULL OR length(btrim(p_title)) < 2
     OR p_subject_name IS NULL OR length(btrim(p_subject_name)) < 2
     OR p_file_name IS NULL OR p_file_size_bytes IS NULL
     OR p_file_size_bytes < 1 OR p_file_size_bytes > 12582912
     OR p_file_data IS NULL OR octet_length(p_file_data) <> p_file_size_bytes
     OR substring(p_file_data FROM 1 FOR 5) <> convert_to('%PDF-', 'UTF8') THEN
    RAISE EXCEPTION 'INVALID_TEXTBOOK_UPLOAD' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.platform_textbooks(
    title, subject_name, subject_code, grade_level, publisher, edition,
    source_platform, source_url, curriculum_version, unit_topics,
    file_name, file_size_bytes, file_data, uploaded_by
  ) VALUES (
    btrim(p_title), btrim(p_subject_name), nullif(btrim(p_subject_code), ''),
    nullif(btrim(p_grade_level), ''), nullif(btrim(p_publisher), ''),
    nullif(btrim(p_edition), ''), coalesce(nullif(btrim(p_source_platform), ''), 'REB e-Learning'),
    nullif(btrim(p_source_url), ''), nullif(btrim(p_curriculum_version), ''),
    nullif(btrim(p_unit_topics), ''), btrim(p_file_name), p_file_size_bytes, p_file_data, p_actor_id
  ) RETURNING id INTO v_id;
  INSERT INTO public.audit_events(institution_id, actor_id, event_type, target_type, target_id, metadata)
  VALUES (NULL, p_actor_id, 'platform_textbook_uploaded', 'platform_textbook', v_id,
          jsonb_build_object('title', btrim(p_title), 'subject', btrim(p_subject_name), 'fileName', btrim(p_file_name)));
  RETURN v_id;
END
$function$;
ALTER FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,integer,bytea)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,integer,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,integer,bytea)
  TO examguard_platform_app;

CREATE OR REPLACE FUNCTION public.examguard_platform_delete_textbook(p_actor_id uuid, p_textbook_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_actor_id AND role::text='platform_admin' AND is_active=true) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  DELETE FROM public.platform_textbooks WHERE id=p_textbook_id;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_events(institution_id, actor_id, event_type, target_type, target_id, metadata)
  VALUES (NULL, p_actor_id, 'platform_textbook_deleted', 'platform_textbook', p_textbook_id, '{}'::jsonb);
  RETURN true;
END
$function$;
ALTER FUNCTION public.examguard_platform_delete_textbook(uuid,uuid) OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_delete_textbook(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_delete_textbook(uuid,uuid) TO examguard_platform_app;

DO $verify$
BEGIN
  IF NOT has_table_privilege('examguard_app', 'public.platform_textbooks', 'SELECT') THEN
    RAISE EXCEPTION 'TEACHER_CANNOT_READ_PLATFORM_TEXTBOOKS';
  END IF;
  IF NOT has_function_privilege('examguard_platform_app',
    'public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,integer,bytea)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PLATFORM_TEXTBOOK_UPLOAD_FUNCTION_NOT_GRANTED';
  END IF;
END
$verify$;

COMMIT;



-- ============================================================
-- SOURCE: database/migrations/035_rwanda_locations.sql
-- ============================================================
-- Rwanda administrative location reference data, based on NISR 2022 village boundaries.
-- Run after the existing institution registration migration.
BEGIN;

CREATE TABLE IF NOT EXISTS public.rwanda_provinces (
  code text PRIMARY KEY,
  name text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS public.rwanda_districts (
  code text PRIMARY KEY,
  province_code text NOT NULL REFERENCES public.rwanda_provinces(code) ON DELETE RESTRICT,
  name text NOT NULL,
  UNIQUE (province_code, name)
);
CREATE TABLE IF NOT EXISTS public.rwanda_sectors (
  code text PRIMARY KEY,
  district_code text NOT NULL REFERENCES public.rwanda_districts(code) ON DELETE RESTRICT,
  name text NOT NULL,
  UNIQUE (district_code, name)
);
CREATE TABLE IF NOT EXISTS public.rwanda_cells (
  code text PRIMARY KEY,
  sector_code text NOT NULL REFERENCES public.rwanda_sectors(code) ON DELETE RESTRICT,
  name text NOT NULL,
  UNIQUE (sector_code, name)
);
CREATE TABLE IF NOT EXISTS public.rwanda_villages (
  code text PRIMARY KEY,
  cell_code text NOT NULL REFERENCES public.rwanda_cells(code) ON DELETE RESTRICT,
  name text NOT NULL,
  UNIQUE (cell_code, name)
);

CREATE INDEX IF NOT EXISTS rwanda_districts_province_idx ON public.rwanda_districts(province_code, name);
CREATE INDEX IF NOT EXISTS rwanda_sectors_district_idx ON public.rwanda_sectors(district_code, name);
CREATE INDEX IF NOT EXISTS rwanda_cells_sector_idx ON public.rwanda_cells(sector_code, name);
CREATE INDEX IF NOT EXISTS rwanda_villages_cell_idx ON public.rwanda_villages(cell_code, name);

ALTER TABLE public.institutions
  ADD COLUMN IF NOT EXISTS province_code text REFERENCES public.rwanda_provinces(code),
  ADD COLUMN IF NOT EXISTS district_code text REFERENCES public.rwanda_districts(code),
  ADD COLUMN IF NOT EXISTS sector_code text REFERENCES public.rwanda_sectors(code),
  ADD COLUMN IF NOT EXISTS cell_code text REFERENCES public.rwanda_cells(code),
  ADD COLUMN IF NOT EXISTS village_code text REFERENCES public.rwanda_villages(code);

GRANT SELECT ON public.rwanda_provinces, public.rwanda_districts, public.rwanda_sectors,
  public.rwanda_cells, public.rwanda_villages TO examguard_app, examguard_platform_app;
GRANT INSERT, UPDATE ON public.rwanda_provinces, public.rwanda_districts, public.rwanda_sectors,
  public.rwanda_cells, public.rwanda_villages TO examguard_platform_app;
GRANT SELECT, INSERT, UPDATE ON public.rwanda_provinces, public.rwanda_districts, public.rwanda_sectors,
  public.rwanda_cells, public.rwanda_villages TO examguard_platform_owner;

CREATE OR REPLACE FUNCTION public.examguard_register_institution(
  p_name text, p_slug text, p_contact_name text, p_contact_email text,
  p_contact_phone text, p_address text,
  p_province_code text, p_district_code text, p_sector_code text,
  p_cell_code text, p_village_code text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  created public.institutions%ROWTYPE;
  location_address text;
BEGIN
  SELECT concat_ws(', ', v.name, c.name, s.name, d.name, p.name)
    INTO location_address
  FROM public.rwanda_provinces p
  JOIN public.rwanda_districts d ON d.province_code=p.code
  JOIN public.rwanda_sectors s ON s.district_code=d.code
  JOIN public.rwanda_cells c ON c.sector_code=s.code
  JOIN public.rwanda_villages v ON v.cell_code=c.code
  WHERE p.code=p_province_code AND d.code=p_district_code
    AND s.code=p_sector_code AND c.code=p_cell_code AND v.code=p_village_code;

  IF location_address IS NULL THEN
    RAISE EXCEPTION 'INVALID_RWANDA_LOCATION' USING ERRCODE='22023';
  END IF;

  INSERT INTO public.institutions
    (name, slug, status, contact_email, contact_name, contact_phone, address,
     province_code, district_code, sector_code, cell_code, village_code)
  VALUES
    (trim(p_name), p_slug, 'pending', lower(trim(p_contact_email)),
     trim(p_contact_name), nullif(trim(p_contact_phone), ''),
     concat_ws(' · ', location_address, nullif(trim(p_address), '')),
     p_province_code, p_district_code, p_sector_code, p_cell_code, p_village_code)
  RETURNING * INTO created;

  RETURN jsonb_build_object(
    'id', created.id, 'name', created.name, 'slug', created.slug,
    'status', created.status, 'contactEmail', created.contact_email,
    'address', created.address, 'createdAt', created.created_at
  );
END
$function$;

ALTER FUNCTION public.examguard_register_institution(text,text,text,text,text,text,text,text,text,text,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_register_institution(text,text,text,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_register_institution(text,text,text,text,text,text,text,text,text,text,text) TO examguard_app;

COMMIT;

