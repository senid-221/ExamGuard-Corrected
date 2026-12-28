-- Permit a teacher to publish an already-saved draft examination.
-- The API still scopes the update to the owning teacher and institution.
BEGIN;
GRANT UPDATE (status) ON public.examinations TO examguard_runtime;
COMMIT;
