-- Allow IT Teachers to replace a student's encrypted reference photo.
GRANT UPDATE (encrypted_photo, iv, auth_tag, mime_type, photo_sha256, consent_recorded_at, captured_at)
  ON TABLE public.student_identity_photos TO examguard_app;
