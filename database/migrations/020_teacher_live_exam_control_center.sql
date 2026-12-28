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
