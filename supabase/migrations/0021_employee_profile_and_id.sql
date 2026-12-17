-- ==============================================================================
-- 0021_employee_profile_and_id.sql
-- Slice 2: Employee ID (MHO-001), 4-section Profile, self vs admin edit RPCs,
--          and DB-level expired-license deployment guard on profiles UPDATE.
--
-- Conflict Check against 0001..0020:
-- - profiles has no existing employee_id column or employee_id_seq sequence.
-- - Recreates get_safe_personnel_directory() cleanly to include employee_id.
-- - Preserves trg_func_protect_profiles() (0004/0005); adds separate trigger
--   trg_enforce_profile_integrity for employee_id immutability + expired-license check.
--
-- Reversal Note:
--   DROP FUNCTION IF EXISTS public.admin_update_employee_profile(UUID, TEXT, public.user_role, public.user_status, TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, DATE, TEXT, DATE, NUMERIC, NUMERIC, NUMERIC, BOOLEAN);
--   DROP FUNCTION IF EXISTS public.update_my_profile(TEXT, TEXT);
--   DROP TRIGGER IF EXISTS trg_enforce_profile_integrity ON public.profiles;
--   DROP TRIGGER IF EXISTS trg_assign_employee_id ON public.profiles;
--   DROP FUNCTION IF EXISTS public.trg_func_enforce_profile_integrity();
--   DROP FUNCTION IF EXISTS public.trg_func_assign_employee_id();
--   ALTER TABLE public.profiles DROP COLUMN IF EXISTS employee_id;
--   DROP SEQUENCE IF EXISTS public.employee_id_seq;
-- ==============================================================================

INSERT INTO public.system_settings (key, value, description)
VALUES ('employee_id_prefix', 'MHO', 'Prefix used for auto-generated sequential employee IDs (e.g., MHO-001)')
ON CONFLICT (key) DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS public.employee_id_seq START WITH 1 INCREMENT BY 1;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS employee_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_employee_id_unique
  ON public.profiles (employee_id)
  WHERE employee_id IS NOT NULL;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_employee_id_format_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_employee_id_format_check
  CHECK (employee_id IS NULL OR employee_id ~ '^[A-Z0-9]+-[0-9]{3,}$');

-- Safely backfill existing employees ordered chronologically
DO $$
DECLARE
  v_prefix TEXT;
  v_rec RECORD;
  v_next BIGINT;
  v_max_num BIGINT := 0;
BEGIN
  SELECT COALESCE(NULLIF(TRIM(value), ''), 'MHO')
  INTO v_prefix
  FROM public.system_settings
  WHERE key = 'employee_id_prefix';

  SELECT COALESCE(
    MAX(
      CASE
        WHEN employee_id ~ ('^' || v_prefix || '-[0-9]+$')
        THEN NULLIF(split_part(employee_id, '-', 2), '')::BIGINT
        ELSE 0
      END
    ),
    0
  )
  INTO v_max_num
  FROM public.profiles;

  IF v_max_num > 0 THEN
    PERFORM setval('public.employee_id_seq', v_max_num, true);
  END IF;

  FOR v_rec IN
    SELECT id
    FROM public.profiles
    WHERE employee_id IS NULL
    ORDER BY created_at ASC, id ASC
  LOOP
    v_next := nextval('public.employee_id_seq');
    UPDATE public.profiles
    SET employee_id = v_prefix || '-' || lpad(v_next::TEXT, 3, '0')
    WHERE id = v_rec.id AND employee_id IS NULL;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_func_assign_employee_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefix TEXT;
BEGIN
  IF NEW.employee_id IS NULL THEN
    SELECT COALESCE(NULLIF(TRIM(value), ''), 'MHO')
    INTO v_prefix
    FROM public.system_settings
    WHERE key = 'employee_id_prefix';

    NEW.employee_id := COALESCE(v_prefix, 'MHO') || '-' || lpad(nextval('public.employee_id_seq')::TEXT, 3, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_employee_id ON public.profiles;
CREATE TRIGGER trg_assign_employee_id
BEFORE INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.trg_func_assign_employee_id();

-- Enforce employee_id protection and expired-license deployment rule even on direct UPDATEs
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
     AND NEW.barangay_id IS NOT NULL
     AND (
       OLD.barangay_id IS DISTINCT FROM NEW.barangay_id
       OR OLD.license_expiry_date IS DISTINCT FROM NEW.license_expiry_date
     )
     AND NEW.license_expiry_date IS NOT NULL
     AND NEW.license_expiry_date < v_today THEN
    RAISE EXCEPTION 'Cannot deploy or keep employee assigned to a station with an expired professional license (%).', NEW.license_expiry_date;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_profile_integrity ON public.profiles;
CREATE TRIGGER trg_enforce_profile_integrity
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.trg_func_enforce_profile_integrity();

-- Validated self-service profile update (contact_number + home_address only)
CREATE OR REPLACE FUNCTION public.update_my_profile(
  p_contact_number TEXT DEFAULT NULL,
  p_home_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_phone TEXT := NULLIF(TRIM(COALESCE(p_contact_number, '')), '');
  v_addr TEXT := NULLIF(TRIM(COALESCE(p_home_address, '')), '');
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved() THEN
    RAISE EXCEPTION 'Unauthorized: approved account required.';
  END IF;

  IF v_phone IS NOT NULL AND v_phone !~ '^[0-9+() -]{7,20}$' THEN
    RAISE EXCEPTION 'Invalid contact number format (expected 7 to 20 phone characters).';
  END IF;

  IF v_addr IS NOT NULL AND length(v_addr) > 300 THEN
    RAISE EXCEPTION 'Home address cannot exceed 300 characters.';
  END IF;

  UPDATE public.profiles
  SET contact_number = v_phone,
      updated_at = timezone('utc'::text, now())
  WHERE id = v_uid;

  INSERT INTO public.employee_private_details (user_id, home_address, updated_at)
  VALUES (v_uid, v_addr, timezone('utc'::text, now()))
  ON CONFLICT (user_id) DO UPDATE
    SET home_address = EXCLUDED.home_address,
        updated_at = timezone('utc'::text, now());

  RETURN jsonb_build_object(
    'user_id', v_uid,
    'contact_number', v_phone,
    'home_address', v_addr
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_my_profile(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_my_profile(TEXT, TEXT) TO authenticated;

-- Validated MHO_ADMIN / MHO_HEAD full profile update (profiles + employee_private_details)
CREATE OR REPLACE FUNCTION public.admin_update_employee_profile(
  p_user_id UUID,
  p_full_name TEXT,
  p_role public.user_role,
  p_status public.user_status,
  p_position TEXT DEFAULT NULL,
  p_barangay_id UUID DEFAULT NULL,
  p_supervisor_id UUID DEFAULT NULL,
  p_employment_status TEXT DEFAULT 'Permanent',
  p_staff_cadre TEXT DEFAULT 'Other',
  p_separation_status TEXT DEFAULT 'Active',
  p_separation_date DATE DEFAULT NULL,
  p_separation_reason TEXT DEFAULT NULL,
  p_license_number TEXT DEFAULT NULL,
  p_license_type TEXT DEFAULT NULL,
  p_license_expiry_date DATE DEFAULT NULL,
  p_contact_number TEXT DEFAULT NULL,
  p_home_address TEXT DEFAULT NULL,
  p_date_of_birth DATE DEFAULT NULL,
  p_vacation_credits NUMERIC(6,2) DEFAULT 15.00,
  p_sick_credits NUMERIC(6,2) DEFAULT 15.00,
  p_emergency_credits NUMERIC(6,2) DEFAULT 5.00,
  p_is_active BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_existing public.profiles;
  v_updated public.profiles;
  v_phone TEXT := NULLIF(TRIM(COALESCE(p_contact_number, '')), '');
  v_addr TEXT := NULLIF(TRIM(COALESCE(p_home_address, '')), '');
  v_lic TEXT := NULLIF(TRIM(COALESCE(p_license_number, '')), '');
  v_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
  IF v_actor IS NULL OR NOT public.is_approved()
     OR public.current_role() NOT IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role) THEN
    RAISE EXCEPTION 'Unauthorized: MHO_ADMIN or MHO_HEAD access required.';
  END IF;

  SELECT * INTO v_existing FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee profile % not found.', p_user_id;
  END IF;

  IF p_user_id = v_actor AND (p_role IS DISTINCT FROM v_existing.role OR p_status IS DISTINCT FROM v_existing.status) THEN
    RAISE EXCEPTION 'Self role or approval status modification is prohibited.';
  END IF;

  IF TRIM(COALESCE(p_full_name, '')) = '' THEN
    RAISE EXCEPTION 'Full name is required.';
  END IF;

  IF v_phone IS NOT NULL AND v_phone !~ '^[0-9+() -]{7,20}$' THEN
    RAISE EXCEPTION 'Invalid contact number format.';
  END IF;

  IF v_lic IS NOT NULL AND v_lic !~ '^[A-Za-z0-9-]{4,30}$' THEN
    RAISE EXCEPTION 'Invalid PRC license number format (4-30 letters, numbers, or hyphens).';
  END IF;

  IF p_date_of_birth IS NOT NULL AND (p_date_of_birth < DATE '1930-01-01' OR p_date_of_birth > v_today) THEN
    RAISE EXCEPTION 'Date of birth must be between 1930-01-01 and today.';
  END IF;

  UPDATE public.profiles
  SET full_name = TRIM(p_full_name),
      role = p_role,
      status = p_status,
      "position" = NULLIF(TRIM(COALESCE(p_position, '')), ''),
      barangay_id = p_barangay_id,
      supervisor_id = CASE WHEN p_supervisor_id IS NOT NULL AND p_supervisor_id <> p_user_id THEN p_supervisor_id ELSE NULL END,
      employment_status = COALESCE(NULLIF(TRIM(p_employment_status), ''), 'Permanent'),
      staff_cadre = COALESCE(NULLIF(TRIM(p_staff_cadre), ''), 'Other'),
      separation_status = COALESCE(NULLIF(TRIM(p_separation_status), ''), 'Active'),
      separation_date = CASE WHEN COALESCE(p_separation_status, 'Active') <> 'Active' THEN p_separation_date ELSE NULL END,
      separation_reason = CASE WHEN COALESCE(p_separation_status, 'Active') <> 'Active' THEN NULLIF(TRIM(COALESCE(p_separation_reason, '')), '') ELSE NULL END,
      license_number = v_lic,
      license_type = NULLIF(TRIM(COALESCE(p_license_type, '')), ''),
      license_expiry_date = p_license_expiry_date,
      contact_number = v_phone,
      vacation_credits = GREATEST(0, COALESCE(p_vacation_credits, 15.00)),
      sick_credits = GREATEST(0, COALESCE(p_sick_credits, 15.00)),
      emergency_credits = GREATEST(0, COALESCE(p_emergency_credits, 5.00)),
      is_active = CASE WHEN COALESCE(p_separation_status, 'Active') = 'Active' THEN COALESCE(p_is_active, TRUE) ELSE FALSE END,
      updated_at = timezone('utc'::text, now())
  WHERE id = p_user_id
  RETURNING * INTO v_updated;

  UPDATE public.leave_balances
  SET vacation_credits = v_updated.vacation_credits,
      sick_credits = v_updated.sick_credits,
      emergency_credits = v_updated.emergency_credits,
      updated_at = timezone('utc'::text, now())
  WHERE user_id = p_user_id;

  INSERT INTO public.employee_private_details (user_id, home_address, date_of_birth, updated_at)
  VALUES (p_user_id, v_addr, p_date_of_birth, timezone('utc'::text, now()))
  ON CONFLICT (user_id) DO UPDATE
    SET home_address = EXCLUDED.home_address,
        date_of_birth = EXCLUDED.date_of_birth,
        updated_at = timezone('utc'::text, now());

  RETURN to_jsonb(v_updated) || jsonb_build_object(
    'home_address', v_addr,
    'date_of_birth', p_date_of_birth
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_employee_profile(
  UUID, TEXT, public.user_role, public.user_status, TEXT, UUID, UUID,
  TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, DATE,
  NUMERIC, NUMERIC, NUMERIC, BOOLEAN
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_employee_profile(
  UUID, TEXT, public.user_role, public.user_status, TEXT, UUID, UUID,
  TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, DATE,
  NUMERIC, NUMERIC, NUMERIC, BOOLEAN
) TO authenticated;

-- Include employee_id in safe personnel directory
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
