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
