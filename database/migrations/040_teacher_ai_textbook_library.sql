-- Teacher-owned curriculum sources for AI exam generation.
BEGIN;
ALTER TABLE public.teacher_reference_documents
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS grade_level text,
  ADD COLUMN IF NOT EXISTS unit_topics text,
  ADD COLUMN IF NOT EXISTS curriculum_version text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.teacher_reference_documents
SET title = COALESCE(NULLIF(title,''), file_name)
WHERE title IS NULL OR title='';

ALTER TABLE public.teacher_reference_documents
  ALTER COLUMN title SET NOT NULL;

ALTER TABLE public.teacher_reference_documents
  DROP CONSTRAINT IF EXISTS teacher_reference_documents_file_size_bytes_check;
ALTER TABLE public.teacher_reference_documents
  ADD CONSTRAINT teacher_reference_documents_file_size_bytes_check
  CHECK (file_size_bytes > 0 AND file_size_bytes <= 52428800);

CREATE INDEX IF NOT EXISTS teacher_reference_documents_ai_lookup_idx
  ON public.teacher_reference_documents(institution_id, subject_id, grade_level, created_at DESC);

DROP POLICY IF EXISTS teacher_reference_documents_tenant_policy ON public.teacher_reference_documents;
CREATE POLICY teacher_reference_documents_tenant_policy
  ON public.teacher_reference_documents
  USING (institution_id = NULLIF(current_setting('app.institution_id', true), '')::uuid)
  WITH CHECK (
    institution_id = NULLIF(current_setting('app.institution_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM public.subjects s
      WHERE s.id = teacher_reference_documents.subject_id
        AND s.institution_id = teacher_reference_documents.institution_id
    )
  );

GRANT SELECT, INSERT, DELETE ON public.teacher_reference_documents TO examguard_runtime;
COMMIT;
