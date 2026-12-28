-- Teacher-provided reference books used to ground AI-generated examination drafts.
BEGIN;
CREATE TABLE IF NOT EXISTS public.teacher_reference_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type = 'application/pdf'),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 12582912),
  file_data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teacher_reference_documents_scope_idx
  ON public.teacher_reference_documents(institution_id, subject_id, created_at DESC);
ALTER TABLE public.teacher_reference_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS teacher_reference_documents_tenant_policy ON public.teacher_reference_documents;
CREATE POLICY teacher_reference_documents_tenant_policy ON public.teacher_reference_documents
  USING (institution_id = NULLIF(current_setting('app.institution_id', true), '')::uuid)
  WITH CHECK (institution_id = NULLIF(current_setting('app.institution_id', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON public.teacher_reference_documents TO examguard_runtime;
COMMIT;
