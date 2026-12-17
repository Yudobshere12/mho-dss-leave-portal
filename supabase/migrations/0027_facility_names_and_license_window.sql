-- ==============================================================================
-- 0027_facility_names_and_license_window.sql
-- Purpose:
--   1. Update seeded client facility names from "RHO Lying-in" / "Sankanan Lying-in"
--      to confirmed "RHO Line-in" / "Sankanan Line-in" (and facility_type = 'Line-in'),
--      preserving existing UUIDs and profiles.facility_id foreign keys.
--   2. Add configurable PRC license renewal/processing grace window
--      ('license_renewal_grace_working_days' = '10' Mon-Fri working days) to system_settings.
--   3. Update trg_func_enforce_profile_integrity() and generate_prc_license_alerts()
--      to respect the configurable renewal grace window before hard-blocking deployment.
--   4. Include 'laborer' in Admin/Support cadre classification.
--
-- Conflict Check against 0001..0026:
--   - facilities rows created in 0022 with deterministic codes RHO_LYING_IN &
--     SANKANAN_LYING_IN and UUIDs 20000000-...-0002 / ...-0003. Updating name &
--     facility_type preserves PKs and all foreign keys without data loss.
--   - system_settings key 'license_renewal_grace_working_days' does not exist yet.
--   - count_weekdays(DATE, DATE) from 0002 returns inclusive Mon-Fri working days.
--   - generate_prc_license_alerts(DATE) keeps exact signature & return type INTEGER.
--
-- Reversal Note:
--   UPDATE public.facilities SET name='RHO Lying-in', facility_type='Lying-in' WHERE code='RHO_LYING_IN';
--   UPDATE public.facilities SET name='Sankanan Lying-in', facility_type='Lying-in' WHERE code='SANKANAN_LYING_IN';
--   DELETE FROM public.system_settings WHERE key='license_renewal_grace_working_days';
-- ==============================================================================

-- 1. Correct confirmed client facility names ("Line-in") safely
UPDATE public.facilities
SET name = 'RHO Line-in',
    facility_type = 'Line-in',
    updated_at = timezone('utc'::text, now())
WHERE code = 'RHO_LYING_IN'
   OR id = '20000000-0000-4000-8000-000000000002'::uuid;

UPDATE public.facilities
SET name = 'Sankanan Line-in',
    facility_type = 'Line-in',
    updated_at = timezone('utc'::text, now())
WHERE code = 'SANKANAN_LYING_IN'
   OR id = '20000000-0000-4000-8000-000000000003'::uuid;

-- 2. Include 'laborer' alongside driver/clerk/utility under Admin/Support
UPDATE public.profiles
SET staff_cadre = 'Admin/Support',
    updated_at = timezone('utc'::text, now())
WHERE staff_cadre IN ('Other', 'MedTech')
  AND COALESCE(position, '') ~* '\mlaborer\M'
  AND COALESCE(position, '') !~* '(medtech|medical technologist|laboratory|\mlab\M|pharmacist)';

UPDATE public.profiles
SET staff_cadre = 'Admin/Support',
    updated_at = timezone('utc'::text, now())
WHERE staff_cadre = 'Other'
  AND COALESCE(position, '') ~* '(driver|utility|clerk|admin|encoder|aide)';

-- 3. Add configurable working-day PRC license renewal grace window (5-10 working days)
INSERT INTO public.system_settings (key, value, description)
VALUES (
  'license_renewal_grace_working_days',
  '10',
  'Configurable Mon-Fri working-day grace/renewal processing window after PRC license expiry before deployment lock'
)
ON CONFLICT (key) DO NOTHING;

-- 4. Enforce profile integrity while allowing configurable renewal grace window
CREATE OR REPLACE FUNCTION public.trg_func_enforce_profile_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  v_grace_raw TEXT;
  v_grace_wd INTEGER := 10;
  v_elapsed_wd INTEGER := 0;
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
    SELECT value INTO v_grace_raw
    FROM public.system_settings
    WHERE key = 'license_renewal_grace_working_days';

    BEGIN
      v_grace_wd := GREATEST(0, COALESCE(NULLIF(TRIM(v_grace_raw), '')::integer, 10));
    EXCEPTION WHEN OTHERS THEN
      v_grace_wd := 10;
    END;

    v_elapsed_wd := public.count_weekdays((NEW.license_expiry_date + INTERVAL '1 day')::date, v_today);

    IF v_elapsed_wd > v_grace_wd THEN
      RAISE EXCEPTION 'Cannot deploy or assign an employee with an expired professional license (% beyond % working-day renewal window).', NEW.license_expiry_date, v_grace_wd;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 5. Update license alert generator to note configured renewal processing window on expiry
CREATE OR REPLACE FUNCTION public.generate_prc_license_alerts(
  p_as_of DATE DEFAULT (now() AT TIME ZONE 'Asia/Manila')::date
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lead_raw TEXT;
  v_grace_raw TEXT;
  v_grace_wd INTEGER := 10;
  v_thresholds INTEGER[];
  v_emp RECORD;
  v_days_left INTEGER;
  v_elapsed_wd INTEGER;
  v_matched_threshold INTEGER;
  v_dispatch_id BIGINT;
  v_title TEXT;
  v_msg TEXT;
  v_recipient RECORD;
  v_created_count INTEGER := 0;
BEGIN
  SELECT value INTO v_lead_raw
  FROM public.system_settings
  WHERE key = 'license_alert_lead_days';

  SELECT value INTO v_grace_raw
  FROM public.system_settings
  WHERE key = 'license_renewal_grace_working_days';

  BEGIN
    v_grace_wd := GREATEST(0, COALESCE(NULLIF(TRIM(v_grace_raw), '')::integer, 10));
  EXCEPTION WHEN OTHERS THEN
    v_grace_wd := 10;
  END;

  BEGIN
    SELECT COALESCE(
      array_agg(DISTINCT val::INTEGER ORDER BY val::INTEGER ASC),
      ARRAY[30, 60, 90]
    )
    INTO v_thresholds
    FROM jsonb_array_elements_text(COALESCE(NULLIF(TRIM(v_lead_raw), '')::jsonb, '[90,60,30]'::jsonb)) AS val;
  EXCEPTION WHEN OTHERS THEN
    v_thresholds := ARRAY[30, 60, 90];
  END;

  -- Always include 0 (expired / grace start) as tightest threshold
  v_thresholds := array_append(v_thresholds, 0);

  FOR v_emp IN
    SELECT id, full_name, license_type, license_expiry_date
    FROM public.profiles
    WHERE status = 'approved'
      AND is_active = TRUE
      AND COALESCE(separation_status, 'Active') = 'Active'
      AND license_expiry_date IS NOT NULL
  LOOP
    v_days_left := v_emp.license_expiry_date - p_as_of;
    v_matched_threshold := NULL;

    IF v_days_left < 0 THEN
      v_matched_threshold := 0;
    ELSE
      SELECT MIN(t) INTO v_matched_threshold
      FROM unnest(v_thresholds) AS t
      WHERE t > 0 AND v_days_left <= t;
    END IF;

    IF v_matched_threshold IS NULL THEN
      CONTINUE;
    END IF;

    INSERT INTO public.license_alert_dispatches (user_id, license_expiry_date, threshold_days)
    VALUES (v_emp.id, v_emp.license_expiry_date, v_matched_threshold)
    ON CONFLICT (user_id, license_expiry_date, threshold_days) DO NOTHING
    RETURNING id INTO v_dispatch_id;

    IF v_dispatch_id IS NULL THEN
      CONTINUE;
    END IF;

    IF v_matched_threshold = 0 THEN
      v_elapsed_wd := public.count_weekdays((v_emp.license_expiry_date + INTERVAL '1 day')::date, p_as_of);
      IF v_grace_wd > 0 AND v_elapsed_wd <= v_grace_wd THEN
        v_title := 'PRC License Renewal Window';
        v_msg := FORMAT(
          '%s (%s) expired on %s (%s/%s working-day renewal processing window). Coordinate PRC renewal with MHO Admin.',
          v_emp.full_name,
          COALESCE(v_emp.license_type, 'Professional License'),
          v_emp.license_expiry_date,
          v_elapsed_wd,
          v_grace_wd
        );
      ELSE
        v_title := 'PRC License Expired';
        v_msg := FORMAT(
          '%s (%s) expired on %s (%s day(s) ago) beyond the %s working-day renewal window. Coordinate PRC renewal with MHO Admin immediately.',
          v_emp.full_name,
          COALESCE(v_emp.license_type, 'Professional License'),
          v_emp.license_expiry_date,
          ABS(v_days_left),
          v_grace_wd
        );
      END IF;
    ELSE
      v_title := FORMAT('PRC License Expiring (%s-Day Notice)', v_matched_threshold);
      v_msg := FORMAT(
        '%s (%s) expires on %s (%s day(s) remaining).',
        v_emp.full_name,
        COALESCE(v_emp.license_type, 'Professional License'),
        v_emp.license_expiry_date,
        v_days_left
      );
    END IF;

    FOR v_recipient IN
      SELECT DISTINCT id
      FROM public.profiles
      WHERE status = 'approved'
        AND is_active = TRUE
        AND COALESCE(separation_status, 'Active') = 'Active'
        AND (id = v_emp.id OR role IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role))
    LOOP
      INSERT INTO public.notifications (user_id, category, title, message, metadata)
      VALUES (
        v_recipient.id,
        'LICENSE_EXPIRY',
        v_title,
        v_msg,
        jsonb_build_object(
          'subject_user_id', v_emp.id,
          'license_expiry_date', v_emp.license_expiry_date,
          'threshold_days', v_matched_threshold
        )
      );
      v_created_count := v_created_count + 1;
    END LOOP;
  END LOOP;

  RETURN v_created_count;
END;
$$;
