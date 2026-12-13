-- ==============================================================================
-- Migration: 0014_workforce_bhu_dss_safeguards.sql
-- Description:
--   1. Multi-BHU / Facility scaling attributes & staffing quotas on public.barangays
--   2. Workforce lifecycle (Active/Retired/Terminated/Resigned), Staff Cadre,
--      Professional License expiry tracking, and RA 10173 privacy consent on profiles
--   3. Plantilla vs. Non-Plantilla leave-credit eligibility check
--   4. Staff-mix imbalance detection + critical understaffing guard in DSS & approve_leave
--   5. Safe RPCs for facility management and workforce metadata updates
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Extend public.barangays for Multi-BHU / Facility Staffing Quotas
-- ------------------------------------------------------------------------------
ALTER TABLE public.barangays
    ADD COLUMN IF NOT EXISTS unit_type TEXT NOT NULL DEFAULT 'BHU',
    ADD COLUMN IF NOT EXISTS facility_name TEXT,
    ADD COLUMN IF NOT EXISTS authorized_slots INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS min_duty_staff INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS role_quotas JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'barangays_unit_type_check'
    ) THEN
        ALTER TABLE public.barangays
            ADD CONSTRAINT barangays_unit_type_check
            CHECK (unit_type IN ('Main MHO', 'BHU'));
    END IF;
END $$;

UPDATE public.barangays
SET facility_name = COALESCE(facility_name, CONCAT(name, ' Barangay Health Station'))
WHERE facility_name IS NULL;

-- Ensure a Main MHO facility record exists alongside the 22 barangay stations
INSERT INTO public.barangays (name, municipality, unit_type, facility_name, authorized_slots, min_duty_staff)
VALUES ('Main MHO (Central Office)', 'Manolo Fortich', 'Main MHO', 'Manolo Fortich Municipal Health Office', 0, 2)
ON CONFLICT (name, municipality) DO UPDATE
SET unit_type = 'Main MHO',
    facility_name = COALESCE(public.barangays.facility_name, 'Manolo Fortich Municipal Health Office');

-- ------------------------------------------------------------------------------
-- 2. Extend public.profiles for Cadre, Separation Lifecycle, License, & Privacy
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS staff_cadre TEXT NOT NULL DEFAULT 'Other',
    ADD COLUMN IF NOT EXISTS separation_status TEXT NOT NULL DEFAULT 'Active',
    ADD COLUMN IF NOT EXISTS separation_date DATE,
    ADD COLUMN IF NOT EXISTS separation_reason TEXT,
    ADD COLUMN IF NOT EXISTS license_number TEXT,
    ADD COLUMN IF NOT EXISTS license_type TEXT,
    ADD COLUMN IF NOT EXISTS license_expiry_date DATE,
    ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_staff_cadre_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_staff_cadre_check
            CHECK (staff_cadre IN ('Physician', 'Nurse', 'Midwife', 'MedTech', 'Admin/Support', 'Other'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_separation_status_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_separation_status_check
            CHECK (separation_status IN ('Active', 'Retired', 'Terminated', 'Resigned'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_separation_status ON public.profiles(separation_status);
CREATE INDEX IF NOT EXISTS idx_profiles_license_expiry ON public.profiles(license_expiry_date);
CREATE INDEX IF NOT EXISTS idx_profiles_staff_cadre ON public.profiles(staff_cadre);

-- Backfill staff_cadre from existing position titles cleanly
UPDATE public.profiles
SET staff_cadre = CASE
    WHEN COALESCE(position, '') ~* '(physician|doctor|medical officer|municipal health officer|\bmho\b|dentist)' THEN 'Physician'
    WHEN COALESCE(position, '') ~* '(nurse|rn)' THEN 'Nurse'
    WHEN COALESCE(position, '') ~* '(midwife|rm)' THEN 'Midwife'
    WHEN COALESCE(position, '') ~* '(medtech|medical technologist|lab|pharmacist)' THEN 'MedTech'
    WHEN COALESCE(position, '') ~* '(admin|clerk|driver|utility|encoder|officer|aide)' THEN 'Admin/Support'
    ELSE staff_cadre
END
WHERE staff_cadre = 'Other' AND position IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 3. Plantilla / Leave-Credit Eligibility Helper & Updated evaluate_leave_credits
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_plantilla_leave_eligible(p_employment_status TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
    RETURN COALESCE(p_employment_status, 'Permanent') IN ('Permanent', 'Co-Terminous', 'Casual');
END;
$$;

CREATE OR REPLACE FUNCTION public.evaluate_leave_credits(
    p_user_id UUID,
    p_leave_type TEXT,
    p_days NUMERIC
)
RETURNS TABLE (
    passed BOOLEAN,
    message TEXT,
    available NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role public.user_role;
    v_emp_status TEXT;
    v_sep_status TEXT;
    v_vacation NUMERIC(6,2);
    v_sick NUMERIC(6,2);
    v_emergency NUMERIC(6,2);
    v_avail NUMERIC(6,2) := 0;
    v_charged_to TEXT := 'NONE';
    v_type_name TEXT;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: User account is not approved.';
    END IF;

    v_caller_role := public.current_role();

    IF v_caller_role = 'STAFF' AND p_user_id IS NOT NULL AND p_user_id != v_caller_id THEN
        RAISE EXCEPTION 'Least privilege violation: STAFF cannot query credits for other employees.';
    END IF;

    IF p_user_id IS NULL THEN
        IF v_caller_role NOT IN ('MHO_ADMIN', 'MHO_HEAD') THEN
            RAISE EXCEPTION 'Least privilege violation: Only MHO_ADMIN or MHO_HEAD can evaluate walk-in applicants.';
        END IF;
        RETURN QUERY SELECT TRUE, 'Walk-in application (no balance record required).'::TEXT, 0::NUMERIC;
        RETURN;
    END IF;

    SELECT employment_status, separation_status
    INTO v_emp_status, v_sep_status
    FROM public.profiles
    WHERE id = p_user_id;

    IF v_sep_status IS NOT NULL AND v_sep_status <> 'Active' THEN
        RETURN QUERY SELECT FALSE, FORMAT('Employee is separated (%s) and ineligible to file new leave.', v_sep_status), 0::NUMERIC;
        RETURN;
    END IF;

    -- Lookup leave type configuration
    SELECT charged_to, name INTO v_charged_to, v_type_name
    FROM public.leave_types
    WHERE code = p_leave_type OR name = p_leave_type
    LIMIT 1;

    IF v_charged_to IS NULL THEN
        IF p_leave_type IN ('VL', 'FL', 'Vacation Leave', 'Mandatory/Forced Leave') THEN
            v_charged_to := 'VL';
        ELSIF p_leave_type IN ('SL', 'Sick Leave') THEN
            v_charged_to := 'SL';
        ELSIF p_leave_type IN ('CALAMITY', 'Emergency Leave', 'Special Emergency Leave') THEN
            v_charged_to := 'EL';
        ELSE
            v_charged_to := 'NONE';
        END IF;
        v_type_name := p_leave_type;
    END IF;

    -- Non-plantilla (Contractual / Job Order) personnel: flag paid-credit ineligibility unless explicitly credited
    IF NOT public.is_plantilla_leave_eligible(v_emp_status) AND v_charged_to IN ('VL', 'SL') THEN
        SELECT vacation_credits, sick_credits, emergency_credits
        INTO v_vacation, v_sick, v_emergency
        FROM public.leave_balances
        WHERE user_id = p_user_id;

        v_avail := CASE WHEN v_charged_to = 'VL' THEN COALESCE(v_vacation, 0) ELSE COALESCE(v_sick, 0) END;
        IF v_avail < p_days THEN
            RETURN QUERY SELECT FALSE,
                FORMAT('Non-plantilla (%s) employee does not accrue standard paid %s credits (available: %s, requested: %s). File as Leave Without Pay.',
                    v_emp_status, v_type_name, v_avail, p_days),
                v_avail;
            RETURN;
        END IF;
    END IF;

    SELECT vacation_credits, sick_credits, emergency_credits
    INTO v_vacation, v_sick, v_emergency
    FROM public.leave_balances
    WHERE user_id = p_user_id;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'No leave balance record found for this employee.'::TEXT, 0::NUMERIC;
        RETURN;
    END IF;

    IF v_charged_to = 'VL' THEN
        v_avail := COALESCE(v_vacation, 0);
    ELSIF v_charged_to = 'SL' THEN
        v_avail := COALESCE(v_sick, 0);
    ELSIF v_charged_to = 'EL' THEN
        v_avail := COALESCE(v_emergency, 0);
    ELSE
        RETURN QUERY SELECT TRUE, FORMAT('Sufficient %s balance available (Non-credit / Statutory / Exempt).', v_type_name), 999::NUMERIC;
        RETURN;
    END IF;

    IF v_avail >= p_days THEN
        RETURN QUERY SELECT TRUE, FORMAT('Sufficient %s balance available (%s days remaining).', v_type_name, v_avail), v_avail;
    ELSE
        RETURN QUERY SELECT FALSE, FORMAT('Insufficient %s balance. Requested: %s days, Available: %s days.', v_type_name, p_days, v_avail), v_avail;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.evaluate_leave_credits(UUID, TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evaluate_leave_credits(UUID, TEXT, NUMERIC) TO authenticated;

-- ------------------------------------------------------------------------------
-- 4. Staff-Mix Imbalance & Critical Understaffing Evaluation
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.evaluate_schedule_conflict(
    p_user_id UUID,
    p_start_date DATE,
    p_end_date DATE
)
RETURNS TABLE (
    passed BOOLEAN,
    warning BOOLEAN,
    message TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role public.user_role;
    v_user_conflict_count INTEGER := 0;
    v_overlapping_leaves INTEGER := 0;
    v_pending_recommended INTEGER := 0;
    v_total_staff INTEGER := 0;
    v_min_required_staff INTEGER := 2;
    v_projected_available INTEGER := 0;
    v_setting_val TEXT;
    v_applicant_barangay UUID;
    v_applicant_cadre TEXT;
    v_barangay_name TEXT;
    v_bhu_min INTEGER := 1;
    v_bhu_active INTEGER := 0;
    v_bhu_overlapping INTEGER := 0;
    v_bhu_projected INTEGER := 0;
    v_cadre_remaining INTEGER := 0;
    v_other_cadres INTEGER := 0;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: User account is not approved.';
    END IF;

    v_caller_role := public.current_role();

    IF v_caller_role = 'STAFF' AND p_user_id IS NOT NULL AND p_user_id != v_caller_id THEN
        RAISE EXCEPTION 'Least privilege violation: STAFF cannot evaluate schedule conflict for other employees.';
    END IF;

    IF p_user_id IS NULL AND v_caller_role NOT IN ('MHO_ADMIN', 'MHO_HEAD') THEN
        RAISE EXCEPTION 'Least privilege violation: Only MHO_ADMIN or MHO_HEAD can evaluate schedule for walk-in applicants.';
    END IF;

    SELECT value INTO v_setting_val FROM public.system_settings WHERE key = 'min_duty_staff';
    IF v_setting_val IS NOT NULL AND v_setting_val ~ '^\d+$' THEN
        v_min_required_staff := v_setting_val::INTEGER;
    END IF;

    -- 1. Direct date overlap check for the applicant
    IF p_user_id IS NOT NULL THEN
        SELECT COUNT(*)::INTEGER INTO v_user_conflict_count
        FROM public.leave_applications
        WHERE user_id = p_user_id
          AND status IN ('APPROVED', 'SUBMITTED', 'RECOMMENDED')
          AND (start_date <= p_end_date AND end_date >= p_start_date);

        IF v_user_conflict_count > 0 THEN
            RETURN QUERY SELECT FALSE, TRUE, 'User already has an approved or pending overlapping leave application during this period.'::TEXT;
            RETURN;
        END IF;
    END IF;

    -- 2. Municipality-wide active clinical/duty staff (excluding retired/terminated/resigned)
    SELECT COUNT(DISTINCT la.user_id)::INTEGER INTO v_overlapping_leaves
    FROM public.leave_applications la
    JOIN public.profiles p ON p.id = la.user_id
    WHERE (p_user_id IS NULL OR la.user_id != p_user_id)
      AND la.user_id IS NOT NULL
      AND la.status = 'APPROVED'
      AND p.is_active = TRUE
      AND p.separation_status = 'Active'
      AND p.status = 'approved'
      AND (la.start_date <= p_end_date AND la.end_date >= p_start_date);

    SELECT COUNT(DISTINCT la.user_id)::INTEGER INTO v_pending_recommended
    FROM public.leave_applications la
    WHERE (p_user_id IS NULL OR la.user_id != p_user_id)
      AND la.user_id IS NOT NULL
      AND la.status = 'RECOMMENDED'
      AND (la.start_date <= p_end_date AND la.end_date >= p_start_date);

    SELECT COUNT(*)::INTEGER INTO v_total_staff
    FROM public.profiles
    WHERE role = 'STAFF'
      AND is_active = TRUE
      AND separation_status = 'Active'
      AND status = 'approved';

    v_projected_available := GREATEST(0, v_total_staff - v_overlapping_leaves - 1);

    IF v_projected_available < v_min_required_staff THEN
        RETURN QUERY SELECT TRUE, TRUE,
            FORMAT('Critical Understaffing Warning: Approving this leave reduces duty staff to %s of %s active staff (Minimum threshold: %s; %s concurrent recommended leave(s) pending).',
                v_projected_available, v_total_staff, v_min_required_staff, v_pending_recommended);
        RETURN;
    END IF;

    -- 3. Per-Facility / Barangay coverage & Staff-Mix Imbalance check
    IF p_user_id IS NOT NULL THEN
        SELECT barangay_id, staff_cadre
        INTO v_applicant_barangay, v_applicant_cadre
        FROM public.profiles
        WHERE id = p_user_id;

        IF v_applicant_barangay IS NOT NULL THEN
            SELECT name, COALESCE(min_duty_staff, 1)
            INTO v_barangay_name, v_bhu_min
            FROM public.barangays
            WHERE id = v_applicant_barangay;

            SELECT COUNT(*)::INTEGER INTO v_bhu_active
            FROM public.profiles
            WHERE barangay_id = v_applicant_barangay
              AND is_active = TRUE
              AND separation_status = 'Active'
              AND status = 'approved';

            SELECT COUNT(DISTINCT la.user_id)::INTEGER INTO v_bhu_overlapping
            FROM public.leave_applications la
            JOIN public.profiles p ON p.id = la.user_id
            WHERE p.barangay_id = v_applicant_barangay
              AND la.user_id != p_user_id
              AND la.status = 'APPROVED'
              AND p.is_active = TRUE
              AND p.separation_status = 'Active'
              AND (la.start_date <= p_end_date AND la.end_date >= p_start_date);

            v_bhu_projected := GREATEST(0, v_bhu_active - v_bhu_overlapping - 1);

            IF v_bhu_projected < v_bhu_min THEN
                RETURN QUERY SELECT TRUE, TRUE,
                    FORMAT('Facility Coverage Warning (%s): Remaining active personnel drops to %s (minimum %s required).',
                        COALESCE(v_barangay_name, 'Assigned BHU'), v_bhu_projected, v_bhu_min);
                RETURN;
            END IF;

            -- Check staff-mix imbalance within the facility for clinical cadres
            IF v_applicant_cadre IN ('Physician', 'Nurse', 'Midwife', 'MedTech') THEN
                SELECT COUNT(*)::INTEGER INTO v_cadre_remaining
                FROM public.profiles p
                WHERE p.barangay_id = v_applicant_barangay
                  AND p.id != p_user_id
                  AND p.staff_cadre = v_applicant_cadre
                  AND p.is_active = TRUE
                  AND p.separation_status = 'Active'
                  AND p.status = 'approved'
                  AND NOT EXISTS (
                      SELECT 1 FROM public.leave_applications la
                      WHERE la.user_id = p.id
                        AND la.status = 'APPROVED'
                        AND (la.start_date <= p_end_date AND la.end_date >= p_start_date)
                  );

                SELECT COUNT(*)::INTEGER INTO v_other_cadres
                FROM public.profiles p
                WHERE p.barangay_id = v_applicant_barangay
                  AND p.id != p_user_id
                  AND p.staff_cadre <> v_applicant_cadre
                  AND p.is_active = TRUE
                  AND p.separation_status = 'Active'
                  AND p.status = 'approved'
                  AND NOT EXISTS (
                      SELECT 1 FROM public.leave_applications la
                      WHERE la.user_id = p.id
                        AND la.status = 'APPROVED'
                        AND (la.start_date <= p_end_date AND la.end_date >= p_start_date)
                  );

                IF v_cadre_remaining = 0 AND v_other_cadres > 0 THEN
                    RETURN QUERY SELECT TRUE, TRUE,
                        FORMAT('Staff-Mix Imbalance Warning (%s): Zero %s personnel remain on duty while %s other staff remain assigned.',
                            COALESCE(v_barangay_name, 'Assigned BHU'), v_applicant_cadre, v_other_cadres);
                    RETURN;
                END IF;
            END IF;
        END IF;
    END IF;

    RETURN QUERY SELECT TRUE, FALSE,
        FORMAT('Schedule check passed. Projected available duty staff: %s of %s.', v_projected_available, v_total_staff);
END;
$$;

REVOKE ALL ON FUNCTION public.evaluate_schedule_conflict(UUID, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evaluate_schedule_conflict(UUID, DATE, DATE) TO authenticated;

-- Fix regression from 0006: return NEEDS_REVIEW whenever v_sched_warning is TRUE
CREATE OR REPLACE FUNCTION public.get_dss_recommendation(
    p_user_id UUID,
    p_leave_type TEXT,
    p_days NUMERIC,
    p_start_date DATE,
    p_end_date DATE
)
RETURNS TABLE (
    recommendation TEXT,
    reason TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role public.user_role;
    v_credit_passed BOOLEAN;
    v_credit_msg TEXT;
    v_credit_avail NUMERIC;
    v_sched_passed BOOLEAN;
    v_sched_warning BOOLEAN;
    v_sched_msg TEXT;
    v_requires_advance BOOLEAN := FALSE;
    v_min_advance_days INTEGER := 5;
    v_days_in_advance INTEGER;
    v_today DATE;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: User account is not approved.';
    END IF;

    v_caller_role := public.current_role();

    IF v_caller_role = 'STAFF' AND p_user_id IS NOT NULL AND p_user_id != v_caller_id THEN
        RAISE EXCEPTION 'Least privilege violation: STAFF cannot query DSS recommendation for other employees.';
    END IF;

    v_today := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::DATE;

    SELECT requires_advance_filing, min_advance_days
    INTO v_requires_advance, v_min_advance_days
    FROM public.leave_types
    WHERE code = p_leave_type OR name = p_leave_type
    LIMIT 1;

    IF v_requires_advance IS TRUE THEN
        v_days_in_advance := (p_start_date - v_today);
        IF v_days_in_advance < v_min_advance_days THEN
            RETURN QUERY SELECT 'NEEDS_REVIEW'::TEXT,
                FORMAT('Advance filing notice requirement not met: Filed %s day(s) before start date, required at least %s day(s).',
                    GREATEST(0, v_days_in_advance), v_min_advance_days);
            RETURN;
        END IF;
    END IF;

    SELECT passed, message, available
    INTO v_credit_passed, v_credit_msg, v_credit_avail
    FROM public.evaluate_leave_credits(p_user_id, p_leave_type, p_days);

    SELECT passed, warning, message
    INTO v_sched_passed, v_sched_warning, v_sched_msg
    FROM public.evaluate_schedule_conflict(p_user_id, p_start_date, p_end_date);

    IF NOT v_credit_passed THEN
        RETURN QUERY SELECT 'NEEDS_REVIEW'::TEXT, v_credit_msg;
        RETURN;
    END IF;

    IF NOT v_sched_passed OR v_sched_warning THEN
        RETURN QUERY SELECT 'NEEDS_REVIEW'::TEXT, v_sched_msg;
        RETURN;
    END IF;

    RETURN QUERY SELECT 'RECOMMENDED'::TEXT, 'All DSS pre-conditions satisfied (sufficient balance & minimum staffing coverage maintained).'::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.get_dss_recommendation(UUID, TEXT, NUMERIC, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dss_recommendation(UUID, TEXT, NUMERIC, DATE, DATE) TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. Enforce Separation Guard in Pre-Insert Trigger & Critical Understaffing Guard in approve_leave
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_func_leave_applications_pre_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pos TEXT;
    v_sep_status TEXT;
    v_is_active BOOLEAN;
    v_filing_date DATE;
    v_calculated_days INTEGER;
    v_vl_bal NUMERIC(6,2) := 0.00;
    v_sl_bal NUMERIC(6,2) := 0.00;
    v_charged_to TEXT := 'NONE';
    v_vl_less NUMERIC(6,2) := 0.00;
    v_sl_less NUMERIC(6,2) := 0.00;
    v_dss_rec TEXT;
    v_dss_reason TEXT;
BEGIN
    IF NEW.status IS NULL OR NEW.status = 'PENDING' THEN
        NEW.status := 'SUBMITTED';
    ELSIF NEW.status NOT IN ('DRAFT', 'SUBMITTED') THEN
        RAISE EXCEPTION 'New leave applications must start in DRAFT or SUBMITTED status.';
    END IF;

    -- Block filing for separated or inactive employees
    IF NEW.user_id IS NOT NULL THEN
        SELECT position, separation_status, is_active
        INTO v_pos, v_sep_status, v_is_active
        FROM public.profiles
        WHERE id = NEW.user_id;

        IF COALESCE(v_sep_status, 'Active') <> 'Active' OR COALESCE(v_is_active, TRUE) = FALSE THEN
            RAISE EXCEPTION 'Cannot file leave application for inactive or separated employee (%).', COALESCE(v_sep_status, 'Inactive');
        END IF;
    END IF;

    v_filing_date := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::DATE;
    NEW.date_of_filing := COALESCE(NEW.date_of_filing, v_filing_date);
    IF NEW.status = 'SUBMITTED' THEN
        NEW.submitted_at := COALESCE(NEW.submitted_at, timezone('utc'::text, now()));
    END IF;

    v_calculated_days := public.count_weekdays(NEW.start_date, NEW.end_date);
    NEW.working_days := v_calculated_days;
    NEW.total_days := v_calculated_days;

    IF NEW.control_number IS NULL OR TRIM(NEW.control_number) = '' THEN
        NEW.control_number := public.generate_leave_control_number(NEW.date_of_filing);
    END IF;

    IF NEW.position_at_filing IS NULL AND NEW.user_id IS NOT NULL THEN
        NEW.position_at_filing := v_pos;
    END IF;

    IF NOT public.validate_leave_details(NEW.leave_type, NEW.details) THEN
        RAISE EXCEPTION 'Invalid leave details for leave type %: %', NEW.leave_type, NEW.details;
    END IF;

    IF NEW.user_id IS NOT NULL THEN
        SELECT vacation_credits, sick_credits
        INTO v_vl_bal, v_sl_bal
        FROM public.leave_balances
        WHERE user_id = NEW.user_id;

        v_vl_bal := COALESCE(v_vl_bal, 0.00);
        v_sl_bal := COALESCE(v_sl_bal, 0.00);

        SELECT charged_to INTO v_charged_to
        FROM public.leave_types
        WHERE code = NEW.leave_type OR name = NEW.leave_type
        LIMIT 1;

        IF v_charged_to IS NULL THEN
            IF NEW.leave_type IN ('VL', 'FL', 'Vacation Leave', 'Mandatory/Forced Leave') THEN
                v_charged_to := 'VL';
            ELSIF NEW.leave_type IN ('SL', 'Sick Leave') THEN
                v_charged_to := 'SL';
            ELSE
                v_charged_to := 'NONE';
            END IF;
        END IF;

        IF v_charged_to = 'VL' THEN
            v_vl_less := NEW.working_days;
        ELSIF v_charged_to = 'SL' THEN
            v_sl_less := NEW.working_days;
        END IF;

        NEW.credits_snapshot := jsonb_build_object(
            'as_of_date', NEW.date_of_filing::text,
            'vacation', jsonb_build_object(
                'total_earned', v_vl_bal,
                'less_this_app', v_vl_less,
                'balance', (v_vl_bal - v_vl_less)
            ),
            'sick', jsonb_build_object(
                'total_earned', v_sl_bal,
                'less_this_app', v_sl_less,
                'balance', (v_sl_bal - v_sl_less)
            ),
            'total', jsonb_build_object(
                'total_earned', (v_vl_bal + v_sl_bal),
                'less_this_app', (v_vl_less + v_sl_less),
                'balance', ((v_vl_bal + v_sl_bal) - (v_vl_less + v_sl_less))
            )
        );
    END IF;

    SELECT recommendation, reason INTO v_dss_rec, v_dss_reason
    FROM public.get_dss_recommendation(NEW.user_id, NEW.leave_type, NEW.working_days, NEW.start_date, NEW.end_date);

    NEW.dss_recommendation := FORMAT('%s (%s)', COALESCE(v_dss_rec, 'RECOMMENDED'), COALESCE(v_dss_reason, 'DSS evaluated.'));
    NEW.recommendation := NULL;
    NEW.recommendation_reason := NULL;

    RETURN NEW;
END;
$$;

-- Updated approve_leave with Critical Understaffing Guard + Explicit Override Justification
DROP FUNCTION IF EXISTS public.approve_leave(BIGINT, NUMERIC, NUMERIC, TEXT, TEXT) CASCADE;
DROP FUNCTION IF EXISTS public.approve_leave(BIGINT, NUMERIC(6,2), NUMERIC(6,2), TEXT, TEXT) CASCADE;
DROP FUNCTION IF EXISTS public.approve_leave(BIGINT, NUMERIC, NUMERIC, TEXT, TEXT, BOOLEAN) CASCADE;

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
    v_min_required_staff INTEGER := 2;
    v_setting_val TEXT;
    v_total_staff INTEGER := 0;
    v_overlapping_leaves INTEGER := 0;
    v_projected_available INTEGER := 0;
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

    -- Live Critical Understaffing Guard (for discretionary/planned leave types)
    SELECT value INTO v_setting_val FROM public.system_settings WHERE key = 'min_duty_staff';
    IF v_setting_val IS NOT NULL AND v_setting_val ~ '^\d+$' THEN
        v_min_required_staff := v_setting_val::INTEGER;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_total_staff
    FROM public.profiles
    WHERE role = 'STAFF'
      AND is_active = TRUE
      AND separation_status = 'Active'
      AND status = 'approved';

    SELECT COUNT(DISTINCT la.user_id)::INTEGER INTO v_overlapping_leaves
    FROM public.leave_applications la
    JOIN public.profiles p ON p.id = la.user_id
    WHERE (v_app.user_id IS NULL OR la.user_id != v_app.user_id)
      AND la.user_id IS NOT NULL
      AND la.status = 'APPROVED'
      AND p.is_active = TRUE
      AND p.separation_status = 'Active'
      AND (la.start_date <= v_app.end_date AND la.end_date >= v_app.start_date);

    v_projected_available := GREATEST(0, v_total_staff - v_overlapping_leaves - CASE WHEN v_applicant_role = 'STAFF' THEN 1 ELSE 0 END);

    IF v_total_staff > 0
       AND v_projected_available < v_min_required_staff
       AND v_app.leave_type IN ('VL', 'FL', 'SPL', 'CTO', 'Vacation Leave', 'Mandatory/Forced Leave', 'Special Privilege Leave')
    THEN
        IF NOT COALESCE(p_critical_override, FALSE) THEN
            RAISE EXCEPTION 'Critical understaffing guard: Approving this leave leaves % active duty staff (minimum threshold: %). Enable critical override with justification in Section 7.C remarks or disapprove.',
                v_projected_available, v_min_required_staff;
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

    IF v_app.user_id IS NOT NULL AND v_days_with_pay > 0 THEN
        IF v_charged_to = 'VL' THEN
            UPDATE public.leave_balances
            SET vacation_credits = GREATEST(0, vacation_credits - v_days_with_pay),
                updated_at = timezone('utc'::text, now())
            WHERE user_id = v_app.user_id;
        ELSIF v_charged_to = 'SL' THEN
            UPDATE public.leave_balances
            SET sick_credits = GREATEST(0, sick_credits - v_days_with_pay),
                updated_at = timezone('utc'::text, now())
            WHERE user_id = v_app.user_id;
        ELSIF v_charged_to = 'EL' THEN
            UPDATE public.leave_balances
            SET emergency_credits = GREATEST(0, emergency_credits - v_days_with_pay),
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

    IF COALESCE(p_critical_override, FALSE) AND v_projected_available < v_min_required_staff THEN
        INSERT INTO public.audit_logs (user_id, actor_id, action_type, table_name, record_id, operation, description, created_at)
        VALUES (
            v_caller_id,
            v_caller_id,
            'CRITICAL_UNDERSTAFFING_OVERRIDE',
            'leave_applications',
            p_leave_id::text,
            'RPC',
            FORMAT('Leave #%s (%s) approved with critical understaffing override (%s/%s min duty staff). Justification: %s',
                p_leave_id, v_app.control_number, v_projected_available, v_min_required_staff, TRIM(p_remarks)),
            timezone('utc'::text, now())
        );
    END IF;

    RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_leave(BIGINT, NUMERIC(6,2), NUMERIC(6,2), TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_leave(BIGINT, NUMERIC(6,2), NUMERIC(6,2), TEXT, TEXT, BOOLEAN) TO authenticated;

-- ------------------------------------------------------------------------------
-- 6. RPCs: Facility / BHU Management & Workforce Separation / License Updates
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_facility_bhu(
    p_id UUID DEFAULT NULL,
    p_name TEXT DEFAULT NULL,
    p_municipality TEXT DEFAULT 'Manolo Fortich',
    p_unit_type TEXT DEFAULT 'BHU',
    p_facility_name TEXT DEFAULT NULL,
    p_authorized_slots INTEGER DEFAULT 0,
    p_min_duty_staff INTEGER DEFAULT 1,
    p_role_quotas JSONB DEFAULT '{}'::jsonb
)
RETURNS public.barangays
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role public.user_role;
    v_row public.barangays%ROWTYPE;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;
    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: Caller account is not approved.';
    END IF;

    v_caller_role := public.current_role();
    IF v_caller_role NOT IN ('MHO_ADMIN', 'MHO_HEAD') THEN
        RAISE EXCEPTION 'Only MHO Admin or MHO Head can configure BHU / facility staffing quotas.';
    END IF;

    IF p_id IS NOT NULL THEN
        UPDATE public.barangays
        SET unit_type = COALESCE(p_unit_type, unit_type),
            facility_name = COALESCE(NULLIF(TRIM(p_facility_name), ''), facility_name),
            authorized_slots = GREATEST(0, COALESCE(p_authorized_slots, authorized_slots)),
            min_duty_staff = GREATEST(0, COALESCE(p_min_duty_staff, min_duty_staff)),
            role_quotas = COALESCE(p_role_quotas, role_quotas)
        WHERE id = p_id
        RETURNING * INTO v_row;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Facility / Barangay % not found.', p_id;
        END IF;
    ELSE
        IF p_name IS NULL OR TRIM(p_name) = '' THEN
            RAISE EXCEPTION 'Barangay / BHU name is required.';
        END IF;

        INSERT INTO public.barangays (name, municipality, unit_type, facility_name, authorized_slots, min_duty_staff, role_quotas)
        VALUES (
            TRIM(p_name),
            COALESCE(NULLIF(TRIM(p_municipality), ''), 'Manolo Fortich'),
            COALESCE(p_unit_type, 'BHU'),
            COALESCE(NULLIF(TRIM(p_facility_name), ''), CONCAT(TRIM(p_name), ' Barangay Health Station')),
            GREATEST(0, COALESCE(p_authorized_slots, 0)),
            GREATEST(0, COALESCE(p_min_duty_staff, 1)),
            COALESCE(p_role_quotas, '{}'::jsonb)
        )
        ON CONFLICT (name, municipality) DO UPDATE
        SET unit_type = EXCLUDED.unit_type,
            facility_name = EXCLUDED.facility_name,
            authorized_slots = EXCLUDED.authorized_slots,
            min_duty_staff = EXCLUDED.min_duty_staff,
            role_quotas = EXCLUDED.role_quotas
        RETURNING * INTO v_row;
    END IF;

    RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_facility_bhu(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_facility_bhu(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB) TO authenticated;

-- Auto-revoke active OIC delegations if an employee becomes separated
CREATE OR REPLACE FUNCTION public.trg_func_handle_separation_cleanup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.separation_status <> 'Active' THEN
        NEW.is_active := FALSE;
        UPDATE public.approval_delegations
        SET revoked_at = timezone('utc'::text, now())
        WHERE delegate_id = NEW.id AND revoked_at IS NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_separation_cleanup ON public.profiles;
CREATE TRIGGER trg_profiles_separation_cleanup
BEFORE UPDATE OF separation_status ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.trg_func_handle_separation_cleanup();
