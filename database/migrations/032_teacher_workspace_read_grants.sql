-- Least-privilege read access for the Teacher Exam Preparation workspace.
-- RLS policies on both tables continue to restrict rows to app.institution_id.
BEGIN;

GRANT SELECT ON TABLE public.subjects, public.institutions TO examguard_app;

DO $verify$
BEGIN
  IF NOT has_table_privilege('examguard_app', 'public.subjects', 'SELECT') THEN
    RAISE EXCEPTION 'TEACHER_WORKSPACE_SUBJECTS_SELECT_GRANT_MISSING';
  END IF;
  IF NOT has_table_privilege('examguard_app', 'public.institutions', 'SELECT') THEN
    RAISE EXCEPTION 'TEACHER_WORKSPACE_INSTITUTIONS_SELECT_GRANT_MISSING';
  END IF;
  IF NOT has_table_privilege('examguard_runtime', 'public.subjects', 'SELECT') THEN
    RAISE EXCEPTION 'RUNTIME_ROLE_CANNOT_READ_SUBJECTS';
  END IF;
  IF NOT has_table_privilege('examguard_runtime', 'public.institutions', 'SELECT') THEN
    RAISE EXCEPTION 'RUNTIME_ROLE_CANNOT_READ_INSTITUTIONS';
  END IF;
END
$verify$;

COMMIT;
