-- Central, platform-managed textbook catalog shared across all institutions.
-- Platform Admin uploads and manages source PDFs; teachers receive read-only access.
BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_textbooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 220),
  subject_name text NOT NULL CHECK (length(btrim(subject_name)) BETWEEN 2 AND 160),
  subject_code text,
  grade_level text,
  publisher text,
  edition text,
  source_platform text NOT NULL DEFAULT 'REB e-Learning',
  source_url text,
  curriculum_version text,
  unit_topics text,
  file_name text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/pdf' CHECK (mime_type = 'application/pdf'),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 12582912),
  file_data bytea NOT NULL,
  is_published boolean NOT NULL DEFAULT true,
  uploaded_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_textbooks_catalog_idx
  ON public.platform_textbooks (is_published, lower(subject_name), grade_level, title);
CREATE INDEX IF NOT EXISTS platform_textbooks_source_idx
  ON public.platform_textbooks (source_platform, curriculum_version);

ALTER TABLE public.platform_textbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_textbooks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_textbooks_teacher_read ON public.platform_textbooks;
CREATE POLICY platform_textbooks_teacher_read
  ON public.platform_textbooks
  FOR SELECT TO examguard_app
  USING (is_published = true);

GRANT SELECT ON public.platform_textbooks TO examguard_app;
GRANT SELECT ON public.users TO examguard_platform_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_textbooks TO examguard_platform_owner;
GRANT INSERT ON public.audit_events TO examguard_platform_owner;

CREATE OR REPLACE FUNCTION public.examguard_platform_list_textbooks(p_actor_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_actor_id AND role::text='platform_admin' AND is_active=true) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'title', title, 'subjectName', subject_name, 'subjectCode', subject_code,
    'gradeLevel', grade_level, 'publisher', publisher, 'edition', edition,
    'sourcePlatform', source_platform, 'sourceUrl', source_url,
    'curriculumVersion', curriculum_version, 'unitTopics', unit_topics,
    'fileName', file_name, 'fileSizeBytes', file_size_bytes,
    'isPublished', is_published, 'createdAt', created_at
  ) ORDER BY lower(subject_name), title), '[]'::jsonb)
  INTO v_result
  FROM public.platform_textbooks;
  RETURN v_result;
END
$function$;
ALTER FUNCTION public.examguard_platform_list_textbooks(uuid) OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_list_textbooks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_list_textbooks(uuid) TO examguard_platform_app;

CREATE OR REPLACE FUNCTION public.examguard_platform_add_textbook(
  p_actor_id uuid, p_title text, p_subject_name text, p_subject_code text,
  p_grade_level text, p_publisher text, p_edition text, p_source_platform text,
  p_source_url text, p_curriculum_version text, p_unit_topics text,
  p_file_name text, p_file_size_bytes integer, p_file_data bytea
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_actor_id AND role::text='platform_admin' AND is_active=true) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_title IS NULL OR length(btrim(p_title)) < 2
     OR p_subject_name IS NULL OR length(btrim(p_subject_name)) < 2
     OR p_file_name IS NULL OR p_file_size_bytes IS NULL
     OR p_file_size_bytes < 1 OR p_file_size_bytes > 12582912
     OR p_file_data IS NULL OR octet_length(p_file_data) <> p_file_size_bytes
     OR substring(p_file_data FROM 1 FOR 5) <> convert_to('%PDF-', 'UTF8') THEN
    RAISE EXCEPTION 'INVALID_TEXTBOOK_UPLOAD' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.platform_textbooks(
    title, subject_name, subject_code, grade_level, publisher, edition,
    source_platform, source_url, curriculum_version, unit_topics,
    file_name, file_size_bytes, file_data, uploaded_by
  ) VALUES (
    btrim(p_title), btrim(p_subject_name), nullif(btrim(p_subject_code), ''),
    nullif(btrim(p_grade_level), ''), nullif(btrim(p_publisher), ''),
    nullif(btrim(p_edition), ''), coalesce(nullif(btrim(p_source_platform), ''), 'REB e-Learning'),
    nullif(btrim(p_source_url), ''), nullif(btrim(p_curriculum_version), ''),
    nullif(btrim(p_unit_topics), ''), btrim(p_file_name), p_file_size_bytes, p_file_data, p_actor_id
  ) RETURNING id INTO v_id;
  INSERT INTO public.audit_events(institution_id, actor_id, event_type, target_type, target_id, metadata)
  VALUES (NULL, p_actor_id, 'platform_textbook_uploaded', 'platform_textbook', v_id,
          jsonb_build_object('title', btrim(p_title), 'subject', btrim(p_subject_name), 'fileName', btrim(p_file_name)));
  RETURN v_id;
END
$function$;
ALTER FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,text,integer,bytea)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,text,integer,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,text,integer,bytea)
  TO examguard_platform_app;

CREATE OR REPLACE FUNCTION public.examguard_platform_delete_textbook(p_actor_id uuid, p_textbook_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_actor_id AND role::text='platform_admin' AND is_active=true) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  DELETE FROM public.platform_textbooks WHERE id=p_textbook_id;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_events(institution_id, actor_id, event_type, target_type, target_id, metadata)
  VALUES (NULL, p_actor_id, 'platform_textbook_deleted', 'platform_textbook', p_textbook_id, '{}'::jsonb);
  RETURN true;
END
$function$;
ALTER FUNCTION public.examguard_platform_delete_textbook(uuid,uuid) OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_delete_textbook(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_delete_textbook(uuid,uuid) TO examguard_platform_app;

DO $verify$
BEGIN
  IF NOT has_table_privilege('examguard_app', 'public.platform_textbooks', 'SELECT') THEN
    RAISE EXCEPTION 'TEACHER_CANNOT_READ_PLATFORM_TEXTBOOKS';
  END IF;
  IF NOT has_function_privilege('examguard_platform_app',
    'public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,text,integer,bytea)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PLATFORM_TEXTBOOK_UPLOAD_FUNCTION_NOT_GRANTED';
  END IF;
END
$verify$;

COMMIT;
