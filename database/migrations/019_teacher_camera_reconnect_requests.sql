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
