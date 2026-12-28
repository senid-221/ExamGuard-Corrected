-- Add explicit pathway and resource-type classification to the shared library.
BEGIN;
ALTER TABLE public.platform_textbooks
  ADD COLUMN IF NOT EXISTS pathway text NOT NULL DEFAULT 'all',
  ADD COLUMN IF NOT EXISTS resource_type text NOT NULL DEFAULT 'student_book';
ALTER TABLE public.platform_textbooks
  DROP CONSTRAINT IF EXISTS platform_textbooks_pathway_check,
  ADD CONSTRAINT platform_textbooks_pathway_check CHECK (pathway IN ('all','basic','core','languages','non_languages','humanities','sciences','art_humanities','general')),
  DROP CONSTRAINT IF EXISTS platform_textbooks_resource_type_check,
  ADD CONSTRAINT platform_textbooks_resource_type_check CHECK (resource_type IN ('student_book','teacher_guide','syllabus','past_paper','marking_guide','other'));
CREATE INDEX IF NOT EXISTS platform_textbooks_ai_match_idx
  ON public.platform_textbooks (is_published, lower(subject_name), lower(grade_level), resource_type, pathway);

CREATE OR REPLACE FUNCTION public.examguard_platform_list_textbooks(p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE v_result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_actor_id AND role::text='platform_admin' AND is_active=true) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'title', title, 'subjectName', subject_name, 'subjectCode', subject_code,
    'gradeLevel', grade_level, 'pathway', pathway, 'resourceType', resource_type,
    'publisher', publisher, 'edition', edition, 'sourcePlatform', source_platform,
    'sourceUrl', source_url, 'curriculumVersion', curriculum_version, 'unitTopics', unit_topics,
    'fileName', file_name, 'fileSizeBytes', file_size_bytes, 'isPublished', is_published, 'createdAt', created_at
  ) ORDER BY lower(subject_name), title), '[]'::jsonb) INTO v_result FROM public.platform_textbooks;
  RETURN v_result;
END
$function$;
ALTER FUNCTION public.examguard_platform_list_textbooks(uuid) OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_list_textbooks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_list_textbooks(uuid) TO examguard_platform_app;

-- Retain the original 14-argument overload for already deployed clients.
CREATE OR REPLACE FUNCTION public.examguard_platform_add_textbook(
  p_actor_id uuid, p_title text, p_subject_name text, p_subject_code text,
  p_grade_level text, p_pathway text, p_resource_type text, p_publisher text,
  p_edition text, p_source_platform text, p_source_url text, p_curriculum_version text,
  p_unit_topics text, p_file_name text, p_file_size_bytes integer, p_file_data bytea
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_actor_id AND role::text='platform_admin' AND is_active=true) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_title IS NULL OR length(btrim(p_title)) < 2 OR p_subject_name IS NULL OR length(btrim(p_subject_name)) < 2
     OR p_file_name IS NULL OR p_file_size_bytes IS NULL OR p_file_size_bytes < 1 OR p_file_size_bytes > 12582912
     OR p_file_data IS NULL OR octet_length(p_file_data) <> p_file_size_bytes
     OR substring(p_file_data FROM 1 FOR 5) <> convert_to('%PDF-', 'UTF8')
     OR p_pathway NOT IN ('all','basic','core','languages','non_languages','humanities','sciences','art_humanities','general')
     OR p_resource_type NOT IN ('student_book','teacher_guide','syllabus','past_paper','marking_guide','other') THEN
    RAISE EXCEPTION 'INVALID_TEXTBOOK_UPLOAD' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.platform_textbooks(
    title, subject_name, subject_code, grade_level, pathway, resource_type,
    publisher, edition, source_platform, source_url, curriculum_version, unit_topics,
    file_name, file_size_bytes, file_data, uploaded_by
  ) VALUES (
    btrim(p_title), btrim(p_subject_name), nullif(btrim(p_subject_code), ''), nullif(btrim(p_grade_level), ''),
    p_pathway, p_resource_type, nullif(btrim(p_publisher), ''), nullif(btrim(p_edition), ''),
    coalesce(nullif(btrim(p_source_platform), ''), 'REB e-Learning'), nullif(btrim(p_source_url), ''),
    nullif(btrim(p_curriculum_version), ''), nullif(btrim(p_unit_topics), ''),
    btrim(p_file_name), p_file_size_bytes, p_file_data, p_actor_id
  ) RETURNING id INTO v_id;
  INSERT INTO public.audit_events(institution_id, actor_id, event_type, target_type, target_id, metadata)
  VALUES (NULL, p_actor_id, 'platform_textbook_uploaded', 'platform_textbook', v_id,
          jsonb_build_object('title', btrim(p_title), 'subject', btrim(p_subject_name), 'pathway', p_pathway,
                             'resourceType', p_resource_type, 'fileName', btrim(p_file_name)));
  RETURN v_id;
END
$function$;
ALTER FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,text,text,text,integer,bytea) OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,text,text,text,integer,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_add_textbook(uuid,text,text,text,text,text,text,text,text,text,text,text,text,text,integer,bytea) TO examguard_platform_app;
COMMIT;
