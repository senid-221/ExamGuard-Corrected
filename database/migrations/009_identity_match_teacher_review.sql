-- Human-reviewed identity checks. Never store camera frames or face embeddings.
CREATE TABLE IF NOT EXISTS student_identity_match_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  match_result TEXT NOT NULL CHECK (match_result IN ('possible_match','uncertain','possible_mismatch','no_face','multiple_faces','model_error')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','needs_rescan')),
  teacher_id UUID REFERENCES users(id) ON DELETE SET NULL,
  teacher_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  UNIQUE (attempt_id)
);
ALTER TABLE student_identity_match_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_identity_match_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY student_identity_match_reviews_tenant_isolation
  ON student_identity_match_reviews
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
GRANT SELECT, INSERT, UPDATE ON student_identity_match_reviews TO examguard_app;
