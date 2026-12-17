-- ==============================================================================
-- 0026_facility_role_understaffing_projection.sql
-- Slice 7: Shared Per-Facility & Per-Role Daily Remaining Headcount Projection
--          Single source of truth shared between DecisionDialog UI,
--          evaluate_schedule_conflict(), and approve_leave().
--
-- Conflict Check against 0001..0025:
-- - Keeps exact 6-arg signature of approve_leave() and exact return shape of
--   evaluate_schedule_conflict().
-- - Excludes retired/terminated/inactive employees and avoids double-counting
--   overlapping leaves (COUNT DISTINCT user_id).
--
-- Reversal Note:
--   DROP FUNCTION IF EXISTS public.get_facility_staffing_projection(UUID, DATE, DATE, BIGINT);
--   Restore 0017 approve_leave() and 0014 evaluate_schedule_conflict().
-- ==============================================================================

INSERT INTO public.system_settings (key, value, description)
VALUES
  ('understaffing_leave_types', '["VL","FL","SPL","CTO"]', 'Leave type codes subject to critical understaffing guard'),
  ('advance_notice_days', '5', 'Default minimum advance filing notice days for planned leave')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_facility_staffing_projection(
  p_user_id UUID,
  p_start_date DATE,
  p_end_date DATE,
  p_exclude_leave_id BIGINT DEFAULT NULL
)
RETURNS TABLE (
  duty_date DATE,
  facility_id UUID,
  facility_name TEXT,
  staff_cadre TEXT,
  active_total INTEGER,
  already_on_leave INTEGER,
  applicant_counts_against INTEGER,
  remaining_if_approved INTEGER,
  min_required INTEGER,
  is_critical BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fac_id UUID := NULL;
  v_fac_name TEXT := 'Municipality-Wide Duty Pool (No Facility Assigned)';
  v_fac_min INTEGER := 2;
  v_role_quotas JSONB := '{}'::jsonb;
  v_app_cadre TEXT := NULL;
  v_setting_min TEXT;
  v_day DATE;
  v_cadre TEXT;
  v_active INTEGER;
  v_on_leave INTEGER;
  v_app_counts INTEGER;
  v_remaining INTEGER;
  v_min_req INTEGER;
  v_cadres TEXT[];
BEGIN
  IF p_start_date IS NULL OR p_end_date IS NULL OR p_end_date < p_start_date THEN
    RETURN;
  END IF;

  SELECT value INTO v_setting_min FROM public.system_settings WHERE key = 'min_duty_staff';
  IF v_setting_min IS NOT NULL AND v_setting_min ~ '^\d+$' THEN
    v_fac_min := v_setting_min::INTEGER;
  END IF;

  IF p_user_id IS NOT NULL THEN
    SELECT p.facility_id, p.staff_cadre INTO v_fac_id, v_app_cadre
    FROM public.profiles p
    WHERE p.id = p_user_id;
  END IF;

  IF v_fac_id IS NOT NULL THEN
    SELECT f.name, f.min_duty_staff, COALESCE(f.role_quotas, '{}'::jsonb)
    INTO v_fac_name, v_fac_min, v_role_quotas
    FROM public.facilities f
    WHERE f.id = v_fac_id;
  END IF;

  -- Build distinct list of relevant cadres (configured quotas + active cadres in cohort + applicant's cadre)
  SELECT COALESCE(array_agg(DISTINCT c ORDER BY c), ARRAY[]::TEXT[])
  INTO v_cadres
  FROM (
    SELECT jsonb_object_keys(v_role_quotas) AS c
    UNION
    SELECT COALESCE(p.staff_cadre, 'Other') AS c
    FROM public.profiles p
    WHERE p.status = 'approved'
      AND p.is_active = TRUE
      AND COALESCE(p.separation_status, 'Active') = 'Active'
      AND (v_fac_id IS NULL OR p.facility_id = v_fac_id)
    UNION
    SELECT v_app_cadre AS c WHERE v_app_cadre IS NOT NULL
  ) sub
  WHERE c IS NOT NULL AND TRIM(c) <> '';

  FOR v_day IN
    SELECT d::DATE
    FROM generate_series(p_start_date, p_end_date, INTERVAL '1 day') AS d
  LOOP
    -- 1. Overall Facility / Pool Headcount Row ('ALL')
    SELECT COUNT(*)::INTEGER INTO v_active
    FROM public.profiles p
    WHERE p.status = 'approved'
      AND p.is_active = TRUE
      AND COALESCE(p.separation_status, 'Active') = 'Active'
      AND (
        (v_fac_id IS NOT NULL AND p.facility_id = v_fac_id)
        OR (v_fac_id IS NULL AND p.role = 'STAFF'::public.user_role)
      );

    SELECT COUNT(DISTINCT la.user_id)::INTEGER INTO v_on_leave
    FROM public.leave_applications la
    JOIN public.profiles p ON p.id = la.user_id
    WHERE la.status = 'APPROVED'
      AND la.user_id IS NOT NULL
      AND (p_exclude_leave_id IS NULL OR la.id <> p_exclude_leave_id)
      AND (p_user_id IS NULL OR la.user_id <> p_user_id)
      AND p.status = 'approved'
      AND p.is_active = TRUE
      AND COALESCE(p.separation_status, 'Active') = 'Active'
      AND la.start_date <= v_day
      AND la.end_date >= v_day
      AND (
        (v_fac_id IS NOT NULL AND p.facility_id = v_fac_id)
        OR (v_fac_id IS NULL AND p.role = 'STAFF'::public.user_role)
      );

    SELECT CASE
      WHEN EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = p_user_id
          AND p.status = 'approved'
          AND p.is_active = TRUE
          AND COALESCE(p.separation_status, 'Active') = 'Active'
          AND (v_fac_id IS NOT NULL OR p.role = 'STAFF'::public.user_role)
      ) THEN 1 ELSE 0 END INTO v_app_counts;

    v_remaining := GREATEST(0, v_active - v_on_leave - v_app_counts);

    RETURN QUERY SELECT
      v_day,
      v_fac_id,
      v_fac_name,
      'ALL'::TEXT,
      v_active,
      v_on_leave,
      v_app_counts,
      v_remaining,
      v_fac_min,
      (v_active > 0 AND v_remaining < v_fac_min);

    -- 2. Per-Role / Cadre Rows
    FOREACH v_cadre IN ARRAY v_cadres LOOP
      v_min_req := COALESCE(NULLIF(v_role_quotas ->> v_cadre, '')::INTEGER, 0);

      SELECT COUNT(*)::INTEGER INTO v_active
      FROM public.profiles p
      WHERE p.status = 'approved'
        AND p.is_active = TRUE
        AND COALESCE(p.separation_status, 'Active') = 'Active'
        AND COALESCE(p.staff_cadre, 'Other') = v_cadre
        AND (v_fac_id IS NULL OR p.facility_id = v_fac_id);

      SELECT COUNT(DISTINCT la.user_id)::INTEGER INTO v_on_leave
      FROM public.leave_applications la
      JOIN public.profiles p ON p.id = la.user_id
      WHERE la.status = 'APPROVED'
        AND la.user_id IS NOT NULL
        AND (p_exclude_leave_id IS NULL OR la.id <> p_exclude_leave_id)
        AND (p_user_id IS NULL OR la.user_id <> p_user_id)
        AND p.status = 'approved'
        AND p.is_active = TRUE
        AND COALESCE(p.separation_status, 'Active') = 'Active'
        AND COALESCE(p.staff_cadre, 'Other') = v_cadre
        AND la.start_date <= v_day
        AND la.end_date >= v_day
        AND (v_fac_id IS NULL OR p.facility_id = v_fac_id);

      v_app_counts := CASE WHEN v_app_cadre = v_cadre THEN 1 ELSE 0 END;
      v_remaining := GREATEST(0, v_active - v_on_leave - v_app_counts);

      RETURN QUERY SELECT
        v_day,
        v_fac_id,
        v_fac_name,
        v_cadre,
        v_active,
        v_on_leave,
        v_app_counts,
        v_remaining,
        v_min_req,
        (v_min_req > 0 AND v_active > 0 AND v_remaining < v_min_req);
    END LOOP;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.get_facility_staffing_projection(UUID, DATE, DATE, BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_facility_staffing_projection(UUID, DATE, DATE, BIGINT) TO authenticated;

-- Route evaluate_schedule_conflict() through shared get_facility_staffing_projection()
CREATE OR REPLACE FUNCTION public.evaluate_schedule_conflict(
  p_user_id UUID,
  p_start_date DATE,
  p_end_date DATE
)
RETURNS TABLE(passed BOOLEAN, warning BOOLEAN, message TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_worst RECORD;
BEGIN
  SELECT * INTO v_worst
  FROM public.get_facility_staffing_projection(p_user_id, p_start_date, p_end_date, NULL)
  WHERE is_critical = TRUE
  ORDER BY remaining_if_approved ASC, CASE WHEN staff_cadre = 'ALL' THEN 0 ELSE 1 END, duty_date ASC
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT
      TRUE,
      TRUE,
      FORMAT(
        'Critical Understaffing Warning (%s on %s, role %s): %s remaining on duty (minimum required: %s).',
        v_worst.facility_name,
        v_worst.duty_date,
        v_worst.staff_cadre,
        v_worst.remaining_if_approved,
        v_worst.min_required
      );
    RETURN;
  END IF;

  RETURN QUERY SELECT
    TRUE,
    FALSE,
    'Duty staffing coverage and facility role quotas satisfied across all requested dates.'::TEXT;
END;
$$;

-- Route approve_leave() understaffing guard through shared get_facility_staffing_projection()
CREATE OR REPLACE FUNCTION public.approve_leave(
    p_leave_id BIGINT,
    p_approved_days_with_pay NUMERIC(6,2) DEFAULT NULL,
    p_approved_days_without_pay NUMERIC(6,2) DEFAULT 0,
    p_approved_others TEXT DEFAULT NULL,
    p_remarks TEXT DEFAULT NULL,
    p_critical_override BOOLEAN DEFAULT FALSE
)
RETURNS public.leave_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role public.user_role;
    v_app public.leave_applications%ROWTYPE;
    v_applicant_role public.user_role;
    v_applicant_supervisor UUID;
    v_is_delegate BOOLEAN;
    v_is_higher BOOLEAN;
    v_acting_as TEXT;
    v_total_app NUMERIC(6,2);
    v_days_with_pay NUMERIC(6,2);
    v_days_without_pay NUMERIC(6,2);
    v_charged_to TEXT := 'NONE';
    v_bal_vl NUMERIC(6,2) := 0;
    v_bal_sl NUMERIC(6,2) := 0;
    v_bal_el NUMERIC(6,2) := 0;
    v_bal_avail NUMERIC(6,2) := 0;
    v_guarded_types TEXT[] := ARRAY['VL', 'FL', 'SPL', 'CTO'];
    v_types_raw TEXT;
    v_worst RECORD;
    v_has_critical BOOLEAN := FALSE;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;
    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: Caller account is not approved.';
    END IF;

    v_caller_role := public.current_role();
    v_is_delegate := public.is_active_delegate(v_caller_id);
    v_is_higher := public.is_configured_higher_authority(v_caller_id);

    SELECT * INTO v_app
    FROM public.leave_applications
    WHERE id = p_leave_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave application % not found.', p_leave_id;
    END IF;

    IF v_app.user_id IS NOT NULL AND v_app.user_id = v_caller_id THEN
        RAISE EXCEPTION 'Conflict of interest: You cannot approve your own leave application.';
    END IF;

    IF v_app.user_id IS NOT NULL THEN
        SELECT role, supervisor_id
        INTO v_applicant_role, v_applicant_supervisor
        FROM public.profiles
        WHERE id = v_app.user_id;
    END IF;

    IF v_caller_role = 'MHO_HEAD' THEN
        v_acting_as := 'mho_head';
    ELSIF v_is_delegate THEN
        v_acting_as := 'acting_head';
    ELSIF v_applicant_role = 'MHO_HEAD' AND v_is_higher THEN
        v_acting_as := 'higher_authority';
    ELSE
        RAISE EXCEPTION 'Least privilege violation: Only MHO Head or an active Acting Head (OIC) delegate can approve leave applications.';
    END IF;

    IF v_applicant_supervisor IS NOT NULL THEN
        IF v_app.status NOT IN ('RECOMMENDED', 'NOT_RECOMMENDED') THEN
            RAISE EXCEPTION 'Leave application % requires direct supervisor recommendation (7.B) before final approval (current status: %).',
                p_leave_id, v_app.status;
        END IF;
    ELSE
        IF v_app.status NOT IN ('SUBMITTED', 'PENDING', 'RECOMMENDED', 'NOT_RECOMMENDED') THEN
            RAISE EXCEPTION 'Leave application % cannot be approved from current status %.', p_leave_id, v_app.status;
        END IF;
    END IF;

    SELECT value INTO v_types_raw FROM public.system_settings WHERE key = 'understaffing_leave_types';
    IF v_types_raw IS NOT NULL THEN
        BEGIN
            SELECT array_agg(UPPER(TRIM(v))) INTO v_guarded_types
            FROM jsonb_array_elements_text(v_types_raw::jsonb) AS v;
        EXCEPTION WHEN OTHERS THEN
            v_guarded_types := ARRAY['VL', 'FL', 'SPL', 'CTO'];
        END;
    END IF;

    SELECT * INTO v_worst
    FROM public.get_facility_staffing_projection(v_app.user_id, v_app.start_date, v_app.end_date, v_app.id)
    WHERE is_critical = TRUE
    ORDER BY remaining_if_approved ASC, CASE WHEN staff_cadre = 'ALL' THEN 0 ELSE 1 END, duty_date ASC
    LIMIT 1;

    v_has_critical := FOUND;

    IF v_has_critical
       AND (
         UPPER(v_app.leave_type) = ANY(v_guarded_types)
         OR v_app.leave_type IN ('Vacation Leave', 'Mandatory/Forced Leave', 'Special Privilege Leave')
       )
    THEN
        IF NOT COALESCE(p_critical_override, FALSE) THEN
            RAISE EXCEPTION 'Critical understaffing guard (% on %, role %): Approving this leave leaves % on duty (minimum required: %). Enable critical override with justification in Section 7.C remarks or disapprove.',
                v_worst.facility_name, v_worst.duty_date, v_worst.staff_cadre, v_worst.remaining_if_approved, v_worst.min_required;
        ELSIF p_remarks IS NULL OR TRIM(p_remarks) = '' THEN
            RAISE EXCEPTION 'Critical understaffing override requires a written justification in Section 7.C remarks.';
        END IF;
    END IF;

    v_total_app := COALESCE(v_app.working_days, v_app.total_days, 1);
    v_days_with_pay := COALESCE(p_approved_days_with_pay, v_total_app);
    v_days_without_pay := COALESCE(p_approved_days_without_pay, 0);

    IF (v_days_with_pay + v_days_without_pay) > v_total_app THEN
        RAISE EXCEPTION 'Sum of approved days with pay (%) and without pay (%) exceeds working days (%).',
            v_days_with_pay, v_days_without_pay, v_total_app;
    END IF;

    SELECT charged_to INTO v_charged_to
    FROM public.leave_types
    WHERE code = v_app.leave_type OR name = v_app.leave_type
    LIMIT 1;

    IF v_charged_to IS NULL THEN
        IF v_app.leave_type IN ('VL', 'FL', 'Vacation Leave', 'Mandatory/Forced Leave') THEN
            v_charged_to := 'VL';
        ELSIF v_app.leave_type IN ('SL', 'Sick Leave') THEN
            v_charged_to := 'SL';
        ELSIF v_app.leave_type IN ('CALAMITY', 'Emergency Leave', 'Special Emergency Leave') THEN
            v_charged_to := 'EL';
        ELSE
            v_charged_to := 'NONE';
        END IF;
    END IF;

    IF v_app.user_id IS NOT NULL AND v_days_with_pay > 0 AND v_charged_to IN ('VL', 'SL', 'EL') THEN
        SELECT vacation_credits, sick_credits, emergency_credits
        INTO v_bal_vl, v_bal_sl, v_bal_el
        FROM public.leave_balances
        WHERE user_id = v_app.user_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'No leave balance record found for employee.';
        END IF;

        v_bal_avail := CASE v_charged_to
            WHEN 'VL' THEN COALESCE(v_bal_vl, 0)
            WHEN 'SL' THEN COALESCE(v_bal_sl, 0)
            ELSE COALESCE(v_bal_el, 0)
        END;

        IF v_days_with_pay > v_bal_avail THEN
            RAISE EXCEPTION 'Insufficient % leave credits remaining (requested with pay: %, available: %).',
                v_charged_to, v_days_with_pay, v_bal_avail;
        END IF;

        IF v_charged_to = 'VL' THEN
            UPDATE public.leave_balances
            SET vacation_credits = vacation_credits - v_days_with_pay,
                updated_at = timezone('utc'::text, now())
            WHERE user_id = v_app.user_id;
        ELSIF v_charged_to = 'SL' THEN
            UPDATE public.leave_balances
            SET sick_credits = sick_credits - v_days_with_pay,
                updated_at = timezone('utc'::text, now())
            WHERE user_id = v_app.user_id;
        ELSIF v_charged_to = 'EL' THEN
            UPDATE public.leave_balances
            SET emergency_credits = emergency_credits - v_days_with_pay,
                updated_at = timezone('utc'::text, now())
            WHERE user_id = v_app.user_id;
        END IF;
    END IF;

    UPDATE public.leave_applications
    SET status = 'APPROVED',
        processed_by_admin_id = v_caller_id,
        acting_as = v_acting_as,
        admin_remarks = p_remarks,
        approved_days_with_pay = v_days_with_pay,
        approved_days_without_pay = v_days_without_pay,
        approved_others = p_approved_others,
        processed_at = timezone('utc'::text, now())
    WHERE id = p_leave_id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (application_id, actor_id, acting_as, action, remarks, "timestamp")
    VALUES (
        p_leave_id,
        v_caller_id,
        v_acting_as,
        'APPROVED',
        COALESCE(NULLIF(TRIM(p_remarks), ''), FORMAT('Approved %s day(s) with pay, %s day(s) without pay.', v_days_with_pay, v_days_without_pay)),
        timezone('utc'::text, now())
    );

    IF COALESCE(p_critical_override, FALSE) AND v_has_critical THEN
        INSERT INTO public.audit_logs (user_id, actor_id, action_type, table_name, record_id, operation, description, created_at)
        VALUES (
            v_caller_id,
            v_caller_id,
            'CRITICAL_UNDERSTAFFING_OVERRIDE',
            'leave_applications',
            p_leave_id::text,
            'RPC',
            FORMAT('Leave #%s (%s) approved with critical understaffing override (%s on %s, role %s: %s/%s min). Justification: %s',
                p_leave_id, v_app.control_number, v_worst.facility_name, v_worst.duty_date, v_worst.staff_cadre, v_worst.remaining_if_approved, v_worst.min_required, TRIM(p_remarks)),
            timezone('utc'::text, now())
        );
    END IF;

    RETURN v_app;
END;
$$;
