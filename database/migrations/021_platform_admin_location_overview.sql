-- Enrich the Platform Admin institution list with the official Rwanda location hierarchy.
-- Keep the existing Platform Admin authorization check and counts.
-- The Rwanda location tables are created by a later migration (035_rwanda_locations),
-- so only grant when they already exist; that migration grants the same access.
DO $grant$
BEGIN
  IF to_regclass('public.rwanda_provinces') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON public.rwanda_provinces, public.rwanda_districts,
      public.rwanda_sectors, public.rwanda_cells, public.rwanda_villages
      TO examguard_platform_owner';
  END IF;
END
$grant$;

CREATE OR REPLACE FUNCTION public.examguard_platform_list_institutions(
  p_actor_id uuid,
  p_status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.users
    WHERE id = p_actor_id
      AND role::text = 'platform_admin'
      AND is_active = true
  ) THEN
    RAISE EXCEPTION 'PLATFORM_ADMIN_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(
    jsonb_agg(to_jsonb(items) ORDER BY items."createdAt" DESC),
    '[]'::jsonb
  )
  INTO result
  FROM (
    SELECT
      i.id,
      i.name,
      i.slug,
      i.status,
      i.contact_email AS "contactEmail",
      i.contact_name AS "contactName",
      i.contact_phone AS "contactPhone",
      i.address,
      i.review_note AS "reviewNote",
      i.created_at AS "createdAt",
      i.reviewed_at AS "reviewedAt",
      p.name AS "provinceName",
      d.name AS "districtName",
      s.name AS "sectorName",
      c.name AS "cellName",
      v.name AS "villageName",
      (SELECT count(*)::int FROM public.users u WHERE u.institution_id = i.id AND u.role::text = 'it_teacher') AS "itTeacherCount",
      (SELECT count(*)::int FROM public.users u WHERE u.institution_id = i.id AND u.role::text = 'teacher') AS "teacherCount",
      (SELECT count(*)::int FROM public.users u WHERE u.institution_id = i.id AND u.role::text = 'student') AS "studentCount"
    FROM public.institutions i
    LEFT JOIN public.rwanda_provinces p ON p.code = i.province_code
    LEFT JOIN public.rwanda_districts d ON d.code = i.district_code
    LEFT JOIN public.rwanda_sectors s ON s.code = i.sector_code
    LEFT JOIN public.rwanda_cells c ON c.code = i.cell_code
    LEFT JOIN public.rwanda_villages v ON v.code = i.village_code
    WHERE p_status IS NULL OR i.status::text = p_status
  ) items;

  RETURN result;
END;
$function$;

ALTER FUNCTION public.examguard_platform_list_institutions(uuid,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_platform_list_institutions(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_platform_list_institutions(uuid,text)
  TO examguard_platform_app;
