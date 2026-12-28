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
