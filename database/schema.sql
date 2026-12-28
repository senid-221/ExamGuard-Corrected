-- ExamGuard multi-tenant PostgreSQL foundation
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TYPE institution_status AS ENUM ('pending','active','suspended');
CREATE TYPE user_role AS ENUM ('platform_admin','institution_admin','teacher','student');
CREATE TYPE exam_status AS ENUM ('draft','scheduled','published','in_progress','completed','archived');
CREATE TABLE institutions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
 status institution_status NOT NULL DEFAULT 'pending', contact_email TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE users (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), institution_id UUID REFERENCES institutions(id) ON DELETE RESTRICT,
 email TEXT NOT NULL UNIQUE, full_name TEXT NOT NULL, role user_role NOT NULL, password_hash TEXT,
 is_active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK ((role='platform_admin' AND institution_id IS NULL) OR (role<>'platform_admin' AND institution_id IS NOT NULL))
);
CREATE INDEX users_institution_idx ON users(institution_id);
CREATE TABLE subjects (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
 name TEXT NOT NULL, code TEXT, UNIQUE(institution_id,code)
);
CREATE TABLE question_banks (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
 subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL, title TEXT NOT NULL, created_by UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE questions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
 bank_id UUID NOT NULL REFERENCES question_banks(id) ON DELETE CASCADE,
 question_type TEXT NOT NULL CHECK(question_type IN ('single_choice','multiple_choice','true_false','short_answer','essay')),
 prompt TEXT NOT NULL, options JSONB NOT NULL DEFAULT '[]'::jsonb, answer_key JSONB,
 points NUMERIC(8,2) NOT NULL DEFAULT 1 CHECK(points>=0)
);
CREATE TABLE examinations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
 subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL, title TEXT NOT NULL, instructions TEXT,
 status exam_status NOT NULL DEFAULT 'draft', starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ,
 duration_minutes INTEGER NOT NULL CHECK(duration_minutes>0), total_points NUMERIC(10,2) NOT NULL DEFAULT 0, created_by UUID REFERENCES users(id) ON DELETE SET NULL,
 CHECK(ends_at IS NULL OR starts_at IS NULL OR ends_at>starts_at)
);
CREATE TABLE exam_questions (
 exam_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
 question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
 position INTEGER NOT NULL, points_override NUMERIC(8,2), PRIMARY KEY(exam_id,question_id), UNIQUE(exam_id,position)
);
CREATE TABLE exam_attempts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
 exam_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE, student_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','submitted','auto_submitted','graded','voided')),
 started_at TIMESTAMPTZ NOT NULL DEFAULT now(), submitted_at TIMESTAMPTZ, score NUMERIC(10,2), UNIQUE(exam_id,student_id)
);
CREATE TABLE attempt_answers (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
 question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT, answer JSONB NOT NULL,
 saved_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(attempt_id,question_id)
);
CREATE TABLE audit_events (
 id BIGSERIAL PRIMARY KEY, institution_id UUID REFERENCES institutions(id) ON DELETE CASCADE,
 actor_id UUID REFERENCES users(id) ON DELETE SET NULL, event_type TEXT NOT NULL, target_type TEXT, target_id UUID,
 metadata JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Production release must add tenant-aware authorization and PostgreSQL RLS policies.
