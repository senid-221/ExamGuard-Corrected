-- Encrypted student identity photos captured by the school's IT Teacher.
CREATE TABLE IF NOT EXISTS student_identity_photos (
  student_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  encrypted_photo BYTEA NOT NULL,
  iv BYTEA NOT NULL,
  auth_tag BYTEA NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  photo_sha256 TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consent_recorded_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE student_identity_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_identity_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY student_identity_photos_tenant_isolation ON student_identity_photos
  USING (institution_id = app_current_institution_id())
  WITH CHECK (institution_id = app_current_institution_id());
GRANT INSERT, SELECT ON student_identity_photos TO examguard_app;
