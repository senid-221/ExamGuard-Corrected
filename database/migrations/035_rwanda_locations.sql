-- Rwanda administrative location reference data, based on NISR 2022 village boundaries.
-- Run after the existing institution registration migration.
BEGIN;

CREATE TABLE IF NOT EXISTS public.rwanda_provinces (
  code text PRIMARY KEY,
  name text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS public.rwanda_districts (
  code text PRIMARY KEY,
  province_code text NOT NULL REFERENCES public.rwanda_provinces(code) ON DELETE RESTRICT,
  name text NOT NULL,
  UNIQUE (province_code, name)
);
CREATE TABLE IF NOT EXISTS public.rwanda_sectors (
  code text PRIMARY KEY,
  district_code text NOT NULL REFERENCES public.rwanda_districts(code) ON DELETE RESTRICT,
  name text NOT NULL,
  UNIQUE (district_code, name)
);
CREATE TABLE IF NOT EXISTS public.rwanda_cells (
  code text PRIMARY KEY,
  sector_code text NOT NULL REFERENCES public.rwanda_sectors(code) ON DELETE RESTRICT,
  name text NOT NULL,
  UNIQUE (sector_code, name)
);
CREATE TABLE IF NOT EXISTS public.rwanda_villages (
  code text PRIMARY KEY,
  cell_code text NOT NULL REFERENCES public.rwanda_cells(code) ON DELETE RESTRICT,
  name text NOT NULL,
  UNIQUE (cell_code, name)
);

CREATE INDEX IF NOT EXISTS rwanda_districts_province_idx ON public.rwanda_districts(province_code, name);
CREATE INDEX IF NOT EXISTS rwanda_sectors_district_idx ON public.rwanda_sectors(district_code, name);
CREATE INDEX IF NOT EXISTS rwanda_cells_sector_idx ON public.rwanda_cells(sector_code, name);
CREATE INDEX IF NOT EXISTS rwanda_villages_cell_idx ON public.rwanda_villages(cell_code, name);

ALTER TABLE public.institutions
  ADD COLUMN IF NOT EXISTS province_code text REFERENCES public.rwanda_provinces(code),
  ADD COLUMN IF NOT EXISTS district_code text REFERENCES public.rwanda_districts(code),
  ADD COLUMN IF NOT EXISTS sector_code text REFERENCES public.rwanda_sectors(code),
  ADD COLUMN IF NOT EXISTS cell_code text REFERENCES public.rwanda_cells(code),
  ADD COLUMN IF NOT EXISTS village_code text REFERENCES public.rwanda_villages(code);

GRANT SELECT ON public.rwanda_provinces, public.rwanda_districts, public.rwanda_sectors,
  public.rwanda_cells, public.rwanda_villages TO examguard_app, examguard_platform_app;
GRANT INSERT, UPDATE ON public.rwanda_provinces, public.rwanda_districts, public.rwanda_sectors,
  public.rwanda_cells, public.rwanda_villages TO examguard_platform_app;
GRANT SELECT, INSERT, UPDATE ON public.rwanda_provinces, public.rwanda_districts, public.rwanda_sectors,
  public.rwanda_cells, public.rwanda_villages TO examguard_platform_owner;

CREATE OR REPLACE FUNCTION public.examguard_register_institution(
  p_name text, p_slug text, p_contact_name text, p_contact_email text,
  p_contact_phone text, p_address text,
  p_province_code text, p_district_code text, p_sector_code text,
  p_cell_code text, p_village_code text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  created public.institutions%ROWTYPE;
  location_address text;
BEGIN
  SELECT concat_ws(', ', v.name, c.name, s.name, d.name, p.name)
    INTO location_address
  FROM public.rwanda_provinces p
  JOIN public.rwanda_districts d ON d.province_code=p.code
  JOIN public.rwanda_sectors s ON s.district_code=d.code
  JOIN public.rwanda_cells c ON c.sector_code=s.code
  JOIN public.rwanda_villages v ON v.cell_code=c.code
  WHERE p.code=p_province_code AND d.code=p_district_code
    AND s.code=p_sector_code AND c.code=p_cell_code AND v.code=p_village_code;

  IF location_address IS NULL THEN
    RAISE EXCEPTION 'INVALID_RWANDA_LOCATION' USING ERRCODE='22023';
  END IF;

  INSERT INTO public.institutions
    (name, slug, status, contact_email, contact_name, contact_phone, address,
     province_code, district_code, sector_code, cell_code, village_code)
  VALUES
    (trim(p_name), p_slug, 'pending', lower(trim(p_contact_email)),
     trim(p_contact_name), nullif(trim(p_contact_phone), ''),
     concat_ws(' · ', location_address, nullif(trim(p_address), '')),
     p_province_code, p_district_code, p_sector_code, p_cell_code, p_village_code)
  RETURNING * INTO created;

  RETURN jsonb_build_object(
    'id', created.id, 'name', created.name, 'slug', created.slug,
    'status', created.status, 'contactEmail', created.contact_email,
    'address', created.address, 'createdAt', created.created_at
  );
END
$function$;

ALTER FUNCTION public.examguard_register_institution(text,text,text,text,text,text,text,text,text,text,text)
  OWNER TO examguard_platform_owner;
REVOKE ALL ON FUNCTION public.examguard_register_institution(text,text,text,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.examguard_register_institution(text,text,text,text,text,text,text,text,text,text,text) TO examguard_app;

COMMIT;
