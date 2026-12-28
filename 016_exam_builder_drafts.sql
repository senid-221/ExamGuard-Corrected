-- ExamGuard AI Exam Builder: durable autosave snapshots and version history.
-- Run once against the ExamGuard PostgreSQL/Neon database before deploying the API.
CREATE TABLE IF NOT EXISTS public.exam_builder_drafts (
  institution_id uuid NOT NULL,
  teacher_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institution_id, teacher_id, draft_id, version)
);

CREATE INDEX IF NOT EXISTS exam_builder_drafts_teacher_updated_idx
  ON public.exam_builder_drafts (institution_id, teacher_id, created_at DESC);

ALTER TABLE public.exam_builder_drafts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS exam_builder_drafts_tenant_policy ON public.exam_builder_drafts;
CREATE POLICY exam_builder_drafts_tenant_policy
  ON public.exam_builder_drafts
  USING (institution_id = nullif(current_setting('app.institution_id', true), '')::uuid)
  WITH CHECK (institution_id = nullif(current_setting('app.institution_id', true), '')::uuid);

GRANT SELECT, INSERT ON public.exam_builder_drafts TO examguard_runtime;
