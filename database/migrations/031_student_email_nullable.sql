-- Student accounts authenticate with SDMS Code, not email.
-- Existing installations may have missed migration 003's nullable-email change.
-- Keep the existing unique email index: PostgreSQL permits multiple NULL values.
ALTER TABLE public.users ALTER COLUMN email DROP NOT NULL;
