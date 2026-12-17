-- ==============================================================================
-- 0022_facilities_assignment.sql
-- Slice 3: 5 client MHO Facilities, profiles.facility_id, safe unambiguous backfill,
--          and expired-license guard on facility assignment.
--
-- Conflict Check against 0001..0021:
-- - barangays (22 BHUs + Main MHO) and profiles.barangay_id remain intact.
-- - No existing table public.facilities or column profiles.facility_id exists.
-- - update_personnel_assignment() keeps its exact 5-arg signature; new RPCs
--   admin_assign_facility() and upsert_facility() handle facility administration.
--
-- Reversal Note:
--   DROP TRIGGER IF EXISTS trg_audit_facilities ON public.facilities;
--   DROP FUNCTION IF EXISTS public.admin_assign_facility(UUID, UUID);
--   DROP FUNCTION IF EXISTS public.upsert_facility(UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB);
--   ALTER TABLE public.profiles DROP COLUMN IF EXISTS facility_id;
--   DROP TABLE IF EXISTS public.facilities;
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  facility_type TEXT NOT NULL DEFAULT 'RHO',
  authorized_slots INTEGER NOT NULL DEFAULT 5 CHECK (authorized_slots >= 0),
  min_duty_staff INTEGER NOT NULL DEFAULT 2 CHECK (min_duty_staff >= 0),
  role_quotas JSONB NOT NULL DEFAULT '{"Nurse": 2, "Midwife": 1}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.facilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facilities FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "facilities_select_approved" ON public.facilities;
CREATE POLICY "facilities_select_approved"
ON public.facilities FOR SELECT TO authenticated
USING (public.is_approved());

DROP POLICY IF EXISTS "facilities_write_management" ON public.facilities;
CREATE POLICY "facilities_write_management"
ON public.facilities FOR ALL TO authenticated
USING (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
)
WITH CHECK (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
);

DROP TRIGGER IF EXISTS trg_audit_facilities ON public.facilities;
CREATE TRIGGER trg_audit_facilities
AFTER INSERT OR UPDATE OR DELETE ON public.facilities
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

-- Seed the 5 official facilities (typos corrected cleanly)
INSERT INTO public.facilities (code, name, facility_type, authorized_slots, min_duty_staff, role_quotas)
VALUES
  ('ADMIN_MHO', 'Admin (Municipal Health Office)', 'Admin', 12, 2, '{"Physician": 1, "Nurse": 1, "Admin/Support": 2}'::jsonb),
  ('RHO_LYING_IN', 'RHO Lying-in', 'Lying-in', 6, 2, '{"Nurse": 1, "Midwife": 2}'::jsonb),
  ('SANKANAN_LYING_IN', 'Sankanan Lying-in', 'Lying-in', 6, 2, '{"Nurse": 1, "Midwife": 2}'::jsonb),
  ('RHO_ALAE', 'RHO Alae', 'RHO', 6, 2, '{"Nurse": 2, "Midwife": 1}'::jsonb),
  ('RHO_MALUKO', 'RHO Maluko', 'RHO', 6, 2, '{"Nurse": 2, "Midwife": 1}'::jsonb)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS facility_id UUID REFERENCES public.facilities(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_facility_id ON public.profiles(facility_id);

-- Backfill unambiguous matches only; leave ambiguous records NULL so admins can review
UPDATE public.profiles p
SET facility_id = f.id
FROM public.barangays b, public.facilities f
WHERE p.facility_id IS NULL
  AND p.barangay_id = b.id
  AND (
    (b.name = 'Main MHO (Central Office)' AND f.code = 'ADMIN_MHO') OR
    (b.name = 'Alae' AND f.code = 'RHO_ALAE') OR
    (b.name = 'Maluko' AND f.code = 'RHO_MALUKO') OR
    (b.name = 'Sankanan' AND f.code = 'SANKANAN_LYING_IN')
  );

-- Extend profile integrity guard to also check expired license on facility_id assignment
CREATE OR REPLACE FUNCTION public.trg_func_enforce_profile_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
  IF auth.uid() IS NOT NULL AND current_setting('role', true) <> 'service_role' THEN
    IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
       AND public.current_role() NOT IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role) THEN
      RAISE EXCEPTION 'Only authorized MHO administrators can modify Employee IDs.';
    END IF;
  END IF;

  IF COALESCE(NEW.separation_status, 'Active') = 'Active'
     AND (NEW.barangay_id IS NOT NULL OR NEW.facility_id IS NOT NULL)
     AND (
       OLD.barangay_id IS DISTINCT FROM NEW.barangay_id
       OR OLD.facility_id IS DISTINCT FROM NEW.facility_id
       OR OLD.license_expiry_date IS DISTINCT FROM NEW.license_expiry_date
     )
     AND NEW.license_expiry_date IS NOT NULL
     AND NEW.license_expiry_date < v_today THEN
    RAISE EXCEPTION 'Cannot deploy or assign an employee with an expired professional license (%).', NEW.license_expiry_date;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_assign_facility(
  p_user_id UUID,
  p_facility_id UUID DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated public.profiles;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved()
     OR public.current_role() NOT IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role) THEN
    RAISE EXCEPTION 'Unauthorized: MHO_ADMIN or MHO_HEAD access required.';
  END IF;

  UPDATE public.profiles
  SET facility_id = p_facility_id,
      updated_at = timezone('utc'::text, now())
  WHERE id = p_user_id
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee % not found.', p_user_id;
  END IF;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_assign_facility(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_assign_facility(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.upsert_facility(
  p_id UUID DEFAULT NULL,
  p_code TEXT DEFAULT NULL,
  p_name TEXT DEFAULT NULL,
  p_facility_type TEXT DEFAULT 'RHO',
  p_authorized_slots INTEGER DEFAULT 5,
  p_min_duty_staff INTEGER DEFAULT 2,
  p_role_quotas JSONB DEFAULT '{}'::jsonb
)
RETURNS public.facilities
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.facilities;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved()
     OR public.current_role() NOT IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role) THEN
    RAISE EXCEPTION 'Unauthorized: MHO_ADMIN or MHO_HEAD access required.';
  END IF;

  IF TRIM(COALESCE(p_name, '')) = '' THEN
    RAISE EXCEPTION 'Facility name is required.';
  END IF;

  IF p_id IS NOT NULL THEN
    UPDATE public.facilities
    SET name = TRIM(p_name),
        facility_type = COALESCE(NULLIF(TRIM(p_facility_type), ''), 'RHO'),
        authorized_slots = GREATEST(0, COALESCE(p_authorized_slots, 0)),
        min_duty_staff = GREATEST(0, COALESCE(p_min_duty_staff, 0)),
        role_quotas = COALESCE(p_role_quotas, '{}'::jsonb),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_id
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Facility % not found.', p_id;
    END IF;
    RETURN v_row;
  END IF;

  INSERT INTO public.facilities (
    code, name, facility_type, authorized_slots, min_duty_staff, role_quotas
  )
  VALUES (
    UPPER(COALESCE(NULLIF(TRIM(p_code), ''), regexp_replace(TRIM(p_name), '[^A-Za-z0-9]+', '_', 'g'))),
    TRIM(p_name),
    COALESCE(NULLIF(TRIM(p_facility_type), ''), 'RHO'),
    GREATEST(0, COALESCE(p_authorized_slots, 0)),
    GREATEST(0, COALESCE(p_min_duty_staff, 0)),
    COALESCE(p_role_quotas, '{}'::jsonb)
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_facility(UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_facility(UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB) TO authenticated;

-- Include facility_id in safe directory lookup
DROP FUNCTION IF EXISTS public.get_safe_personnel_directory();
CREATE FUNCTION public.get_safe_personnel_directory()
RETURNS TABLE (
  id UUID,
  employee_id TEXT,
  full_name TEXT,
  role public.user_role,
  status public.user_status,
  "position" TEXT,
  staff_cadre TEXT,
  employment_status TEXT,
  facility_id UUID,
  barangay_id UUID,
  supervisor_id UUID,
  separation_status TEXT,
  is_active BOOLEAN,
  license_expiry_date DATE,
  contact_number_masked TEXT,
  email_masked TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    p.employee_id,
    p.full_name,
    p.role,
    p.status,
    p."position",
    p.staff_cadre,
    p.employment_status,
    p.facility_id,
    p.barangay_id,
    p.supervisor_id,
    p.separation_status,
    p.is_active,
    CASE
      WHEN p.id = auth.uid()
        OR public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
      THEN p.license_expiry_date
      ELSE NULL
    END AS license_expiry_date,
    CASE
      WHEN p.id = auth.uid()
        OR public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
      THEN p.contact_number
      WHEN p.contact_number IS NULL OR length(trim(p.contact_number)) <= 4 THEN NULL
      ELSE repeat('*', greatest(4, length(trim(p.contact_number)) - 4)) || right(trim(p.contact_number), 4)
    END AS contact_number_masked,
    CASE
      WHEN p.id = auth.uid()
        OR public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
      THEN p.email
      WHEN position('@' IN COALESCE(p.email, '')) > 2
      THEN left(p.email, 2) || repeat('*', greatest(2, position('@' IN p.email) - 3)) || substr(p.email, position('@' IN p.email))
      ELSE NULL
    END AS email_masked
  FROM public.profiles p
  WHERE public.is_approved()
  ORDER BY p.full_name;
$$;

REVOKE ALL ON FUNCTION public.get_safe_personnel_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_safe_personnel_directory() TO authenticated;
