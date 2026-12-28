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
