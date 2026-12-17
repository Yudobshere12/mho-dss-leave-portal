-- ==============================================================================
-- 0024_retirement_and_separation.sql
-- Slice 5: Retirement & Separation Workflow
--          - Configurable optional (60) & mandatory (65) retirement ages
--          - Birthday-exact age calculation using employee_private_details.date_of_birth
--          - Admin optional retirement decision RPC (Retire vs Extend until 65)
--          - Scheduled/daily mandatory age-65 transition + audit + cleanup of
--            pending leaves, supervisor pointers, and active delegations
--
-- Conflict Check against 0001..0023:
-- - Reuses profiles.separation_status, separation_date, separation_reason, is_active (0014).
-- - Extends trg_func_profiles_separation_cleanup() (0014) keeping same signature.
-- - Updates run_daily_workforce_maintenance() (0023) compatibly.
--
-- Reversal Note:
--   DROP FUNCTION IF EXISTS public.process_mandatory_retirements(DATE);
--   DROP FUNCTION IF EXISTS public.record_retirement_decision(UUID, TEXT, DATE, TEXT);
--   DROP FUNCTION IF EXISTS public.get_age_on_date(DATE, DATE);
--   ALTER TABLE public.profiles DROP COLUMN IF EXISTS service_extension_at, DROP COLUMN IF EXISTS service_extension_by, DROP COLUMN IF EXISTS service_extension_note, DROP COLUMN IF EXISTS service_extended_until_65, DROP COLUMN IF EXISTS retirement_eligible_since;
-- ==============================================================================

INSERT INTO public.system_settings (key, value, description)
VALUES
  ('optional_retirement_age', '60', 'Age at which an employee becomes eligible for optional retirement or service extension'),
  ('mandatory_retirement_age', '65', 'Age triggering automatic mandatory retirement status')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS retirement_eligible_since DATE,
  ADD COLUMN IF NOT EXISTS service_extended_until_65 BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS service_extension_note TEXT,
  ADD COLUMN IF NOT EXISTS service_extension_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS service_extension_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.get_age_on_date(p_dob DATE, p_ref DATE)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_dob IS NULL OR p_ref IS NULL OR p_ref < p_dob THEN NULL
    ELSE EXTRACT(YEAR FROM age(p_ref, p_dob))::INTEGER
  END;
$$;

REVOKE ALL ON FUNCTION public.get_age_on_date(DATE, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_age_on_date(DATE, DATE) TO authenticated;

-- Extend separation cleanup (0014): revoke delegations, clear supervisor pointers,
-- cancel future unapproved pending leaves, and alert if an approved leave spans separation_date.
CREATE OR REPLACE FUNCTION public.trg_func_profiles_separation_cleanup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  v_eff_date DATE := COALESCE(NEW.separation_date, v_today);
  v_overlap_count INTEGER := 0;
  v_admin RECORD;
BEGIN
  IF COALESCE(NEW.separation_status, 'Active') <> 'Active' THEN
    NEW.is_active := FALSE;
    IF NEW.separation_date IS NULL THEN
      NEW.separation_date := v_today;
    END IF;
  END IF;

  IF COALESCE(OLD.separation_status, 'Active') = 'Active'
     AND COALESCE(NEW.separation_status, 'Active') <> 'Active' THEN

    -- 1. Revoke active Acting Head / OIC delegations involving this user
    UPDATE public.approval_delegations
    SET revoked_at = timezone('utc'::text, now())
    WHERE revoked_at IS NULL
      AND (delegate_id = NEW.id OR delegator_id = NEW.id);

    -- 2. Detach subordinate supervisor_id pointers so coworkers are not stranded
    UPDATE public.profiles
    SET supervisor_id = NULL,
        updated_at = timezone('utc'::text, now())
    WHERE supervisor_id = NEW.id;

    -- 3. Auto-cancel unapproved pending/draft leaves on or after separation date
    UPDATE public.leave_applications
    SET status = 'CANCELLED',
        admin_remarks = CONCAT(
          COALESCE(NULLIF(TRIM(admin_remarks), '') || ' | ', ''),
          FORMAT('Auto-cancelled: employee marked %s effective %s.', NEW.separation_status, v_eff_date)
        )
    WHERE user_id = NEW.id
      AND status IN ('DRAFT', 'SUBMITTED', 'RECOMMENDED', 'NOT_RECOMMENDED', 'PENDING')
      AND end_date >= v_eff_date;

    -- 4. Flag if an existing APPROVED leave extends past the separation/retirement date
    SELECT COUNT(*) INTO v_overlap_count
    FROM public.leave_applications
    WHERE user_id = NEW.id
      AND status = 'APPROVED'
      AND end_date > v_eff_date;

    IF v_overlap_count > 0 THEN
      FOR v_admin IN
        SELECT id FROM public.profiles
        WHERE status = 'approved'
          AND is_active = TRUE
          AND role IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
      LOOP
        INSERT INTO public.notifications (user_id, category, title, message, metadata)
        VALUES (
          v_admin.id,
          'RETIREMENT',
          'Approved Leave Extends Past Separation Date',
          FORMAT(
            '%s became %s effective %s, with %s approved leave application(s) ending after %s.',
            NEW.full_name, NEW.separation_status, v_eff_date, v_overlap_count, v_eff_date
          ),
          jsonb_build_object('subject_user_id', NEW.id, 'separation_date', v_eff_date, 'overlapping_approved', v_overlap_count)
        );
      END LOOP;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Admin / Head action for optional retirement (Retire vs Extend Service until 65)
CREATE OR REPLACE FUNCTION public.record_retirement_decision(
  p_user_id UUID,
  p_decision TEXT,
  p_effective_date DATE DEFAULT (now() AT TIME ZONE 'Asia/Manila')::date,
  p_reason TEXT DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_opt_age INTEGER := 60;
  v_mand_age INTEGER := 65;
  v_dob DATE;
  v_age INTEGER;
  v_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  v_updated public.profiles;
BEGIN
  IF v_actor IS NULL OR NOT public.is_approved()
     OR public.current_role() NOT IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role) THEN
    RAISE EXCEPTION 'Unauthorized: MHO_ADMIN or MHO_HEAD access required.';
  END IF;

  SELECT COALESCE(NULLIF(TRIM(value), '')::INTEGER, 60) INTO v_opt_age
  FROM public.system_settings WHERE key = 'optional_retirement_age';
  SELECT COALESCE(NULLIF(TRIM(value), '')::INTEGER, 65) INTO v_mand_age
  FROM public.system_settings WHERE key = 'mandatory_retirement_age';

  SELECT date_of_birth INTO v_dob
  FROM public.employee_private_details WHERE user_id = p_user_id;

  IF v_dob IS NULL THEN
    RAISE EXCEPTION 'Date of birth is not recorded for this employee yet.';
  END IF;

  v_age := public.get_age_on_date(v_dob, COALESCE(p_effective_date, v_today));
  IF v_age IS NULL OR v_age < v_opt_age THEN
    RAISE EXCEPTION 'Employee age (%) has not reached optional retirement age (%).', v_age, v_opt_age;
  END IF;

  IF p_decision = 'RETIRE' THEN
    UPDATE public.profiles
    SET separation_status = 'Retired',
        separation_date = COALESCE(p_effective_date, v_today),
        separation_reason = COALESCE(NULLIF(TRIM(p_reason), ''), 'Optional retirement approved'),
        retirement_eligible_since = COALESCE(retirement_eligible_since, v_today),
        is_active = FALSE,
        updated_at = timezone('utc'::text, now())
    WHERE id = p_user_id
    RETURNING * INTO v_updated;
  ELSIF p_decision = 'EXTEND_TO_65' THEN
    IF v_age >= v_mand_age THEN
      RAISE EXCEPTION 'Cannot extend service: employee has already reached mandatory retirement age (%).', v_mand_age;
    END IF;
    UPDATE public.profiles
    SET service_extended_until_65 = TRUE,
        service_extension_note = COALESCE(NULLIF(TRIM(p_reason), ''), FORMAT('Service extended until age %s', v_mand_age)),
        service_extension_by = v_actor,
        service_extension_at = timezone('utc'::text, now()),
        retirement_eligible_since = COALESCE(retirement_eligible_since, v_today),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_user_id
    RETURNING * INTO v_updated;
  ELSE
    RAISE EXCEPTION 'Invalid decision %. Must be RETIRE or EXTEND_TO_65.', p_decision;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee % not found.', p_user_id;
  END IF;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.record_retirement_decision(UUID, TEXT, DATE, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_retirement_decision(UUID, TEXT, DATE, TEXT) TO authenticated;

-- Daily/scheduled mandatory retirement & age-60 eligibility scanner
CREATE OR REPLACE FUNCTION public.process_mandatory_retirements(
  p_as_of DATE DEFAULT (now() AT TIME ZONE 'Asia/Manila')::date
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_opt_age INTEGER := 60;
  v_mand_age INTEGER := 65;
  v_rec RECORD;
  v_age INTEGER;
  v_retired_count INTEGER := 0;
  v_eligible_count INTEGER := 0;
  v_admin RECORD;
BEGIN
  SELECT COALESCE(NULLIF(TRIM(value), '')::INTEGER, 60) INTO v_opt_age
  FROM public.system_settings WHERE key = 'optional_retirement_age';
  SELECT COALESCE(NULLIF(TRIM(value), '')::INTEGER, 65) INTO v_mand_age
  FROM public.system_settings WHERE key = 'mandatory_retirement_age';

  FOR v_rec IN
    SELECT p.id, p.full_name, p.retirement_eligible_since, p.service_extended_until_65, d.date_of_birth
    FROM public.profiles p
    JOIN public.employee_private_details d ON d.user_id = p.id
    WHERE p.status = 'approved'
      AND p.is_active = TRUE
      AND COALESCE(p.separation_status, 'Active') = 'Active'
      AND d.date_of_birth IS NOT NULL
  LOOP
    v_age := public.get_age_on_date(v_rec.date_of_birth, p_as_of);
    IF v_age IS NULL THEN
      CONTINUE;
    END IF;

    IF v_age >= v_mand_age THEN
      UPDATE public.profiles
      SET separation_status = 'Retired',
          separation_date = p_as_of,
          separation_reason = FORMAT('Mandatory retirement upon reaching age %s.', v_mand_age),
          retirement_eligible_since = COALESCE(retirement_eligible_since, p_as_of),
          is_active = FALSE,
          updated_at = timezone('utc'::text, now())
      WHERE id = v_rec.id;

      v_retired_count := v_retired_count + 1;

      FOR v_admin IN
        SELECT id FROM public.profiles
        WHERE status = 'approved'
          AND is_active = TRUE
          AND role IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
      LOOP
        INSERT INTO public.notifications (user_id, category, title, message, metadata)
        VALUES (
          v_admin.id,
          'RETIREMENT',
          'Mandatory Retirement Processed',
          FORMAT('%s reached mandatory retirement age (%s) and was transitioned to Retired.', v_rec.full_name, v_mand_age),
          jsonb_build_object('subject_user_id', v_rec.id, 'age', v_age, 'effective_date', p_as_of)
        );
      END LOOP;

    ELSIF v_age >= v_opt_age AND v_rec.retirement_eligible_since IS NULL THEN
      UPDATE public.profiles
      SET retirement_eligible_since = p_as_of,
          updated_at = timezone('utc'::text, now())
      WHERE id = v_rec.id;

      v_eligible_count := v_eligible_count + 1;

      FOR v_admin IN
        SELECT id FROM public.profiles
        WHERE status = 'approved'
          AND is_active = TRUE
          AND (id = v_rec.id OR role IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role))
      LOOP
        INSERT INTO public.notifications (user_id, category, title, message, metadata)
        VALUES (
          v_admin.id,
          'RETIREMENT',
          'Optional Retirement Eligibility',
          FORMAT('%s reached age %s and is eligible for optional retirement or service extension until age %s.', v_rec.full_name, v_opt_age, v_mand_age),
          jsonb_build_object('subject_user_id', v_rec.id, 'age', v_age, 'eligible_date', p_as_of)
        );
      END LOOP;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('retired_count', v_retired_count, 'newly_eligible_count', v_eligible_count);
END;
$$;

REVOKE ALL ON FUNCTION public.process_mandatory_retirements(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_mandatory_retirements(DATE) TO authenticated;

CREATE OR REPLACE FUNCTION public.run_daily_workforce_maintenance()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  v_last TEXT;
  v_lic_count INTEGER := 0;
  v_retire JSONB := '{}'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved()
     OR public.current_role() NOT IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role) THEN
    RETURN jsonb_build_object('skipped', true);
  END IF;

  SELECT value INTO v_last
  FROM public.system_settings
  WHERE key = 'last_workforce_maintenance_date'
  FOR UPDATE;

  IF v_last = v_today::TEXT THEN
    RETURN jsonb_build_object('skipped', true, 'date', v_today);
  END IF;

  v_lic_count := public.generate_prc_license_alerts(v_today);
  v_retire := public.process_mandatory_retirements(v_today);

  INSERT INTO public.system_settings (key, value)
  VALUES ('last_workforce_maintenance_date', v_today::TEXT)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = timezone('utc'::text, now());

  RETURN jsonb_build_object(
    'skipped', false,
    'date', v_today,
    'license_alerts', v_lic_count,
    'retirement', v_retire
  );
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('mho_daily_mandatory_retirements');
    PERFORM cron.schedule('mho_daily_mandatory_retirements', '10 0 * * *', 'SELECT public.process_mandatory_retirements();');
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;
