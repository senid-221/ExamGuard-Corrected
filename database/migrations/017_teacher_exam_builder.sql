-- Complete teacher exam builder: explicit student assignments and tenant-scoped access.
BEGIN;

CREATE TABLE IF NOT EXISTS public.exam_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  exam_id uuid NOT NULL REFERENCES public.examinations(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  assigned_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (exam_id, student_id)
);

CREATE INDEX IF NOT EXISTS exam_assignments_student_idx
  ON public.exam_assignments(institution_id, student_id, exam_id);

ALTER TABLE public.exam_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_assignments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS exam_assignments_tenant_policy ON public.exam_assignments;
CREATE POLICY exam_assignments_tenant_policy ON public.exam_assignments
  USING (institution_id = NULLIF(current_setting('app.institution_id', true), '')::uuid)
  WITH CHECK (
    institution_id = NULLIF(current_setting('app.institution_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM public.examinations e
      WHERE e.id = exam_id AND e.institution_id = exam_assignments.institution_id
    )
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = student_id AND u.institution_id = exam_assignments.institution_id
        AND u.role::text = 'student'
    )
  );

GRANT SELECT, INSERT, DELETE ON public.exam_assignments TO examguard_runtime;
-- The runtime role writes the exam and question records within the tenant transaction.
GRANT SELECT, INSERT ON public.examinations, public.question_banks,
  public.questions, public.exam_questions TO examguard_runtime;
GRANT SELECT (id, institution_id, role, is_active) ON public.users TO examguard_runtime;
GRANT SELECT ON public.subjects TO examguard_runtime;

COMMIT;
