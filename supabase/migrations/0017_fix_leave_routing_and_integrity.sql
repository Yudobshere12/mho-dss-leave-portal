-- ==============================================================================
-- Migration: 0017_fix_leave_routing_and_integrity.sql
-- Description:
--   1. Explicitly validate leave submission routing (Direct Supervisor, MHO Head,
--      active OIC delegate, or configured Next Higher Authority) on INSERT and
--      submit_draft_leave so submitted leaves can never be silently stranded.
--   2. Remove stray overly permissive policies left by 001_profiles.sql and enable
--      FORCE RLS on leave_control_sequences.
--   3. Lock leave_balances FOR UPDATE and verify available balance inside
--      approve_leave() to prevent concurrent double-deduction over-approval.
--   4. Fix AFTER DELETE audit trigger on profiles so auth.users deletion does
--      not fail audit_logs_user_id_fkey.
--   5. Enforce expired-license deployment guard inside update_personnel_assignment().
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Drop stray policies from 001_profiles.sql & enable RLS on leave_control_sequences
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;

ALTER TABLE public.leave_control_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_control_sequences FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 2. Explicit Leave Submission Routing Validator
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_leave_submission_routing(p_user_id UUID DEFAULT auth.uid())
RETURNS TABLE (
    ok BOOLEAN,
    message TEXT,
    routing_stage TEXT,
    reviewer_name TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_applicant_role public.user_role;
    v_sup_id UUID;
    v_sup_name TEXT;
    v_sup_status public.user_status;
    v_sup_active BOOLEAN;
    v_sup_sep TEXT;
    v_higher_id_text TEXT;
    v_higher_id UUID;
    v_higher_name TEXT;
    v_higher_status public.user_status;
    v_higher_active BOOLEAN;
    v_higher_sep TEXT;
    v_oic_name TEXT;
    v_head_name TEXT;
    v_today DATE := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::DATE;
BEGIN
    -- Find active OIC delegation for today (Asia/Manila), if any
    SELECT p.full_name INTO v_oic_name
    FROM public.approval_delegations d
    JOIN public.profiles p ON p.id = d.delegate_id
    WHERE d.revoked_at IS NULL
      AND v_today BETWEEN d.start_date AND d.end_date
      AND p.status = 'approved'
      AND p.is_active = TRUE
      AND COALESCE(p.separation_status, 'Active') = 'Active'
    ORDER BY d.created_at DESC
    LIMIT 1;

    -- Find approved, active MHO_HEAD
    SELECT full_name INTO v_head_name
    FROM public.profiles
    WHERE role = 'MHO_HEAD'
      AND status = 'approved'
      AND is_active = TRUE
      AND COALESCE(separation_status, 'Active') = 'Active'
    ORDER BY created_at ASC
    LIMIT 1;

    -- Walk-in application (p_user_id IS NULL) goes straight to MHO Head / Active OIC
    IF p_user_id IS NULL THEN
        IF v_head_name IS NULL AND v_oic_name IS NULL THEN
            RETURN QUERY SELECT FALSE,
                'Cannot submit walk-in leave: No approved active MHO Head or Acting MHO Head (OIC) is available to review it.'::TEXT,
                'BLOCKED'::TEXT,
                NULL::TEXT;
            RETURN;
        END IF;
        RETURN QUERY SELECT TRUE,
            FORMAT('Routes directly to %s.', COALESCE(v_oic_name, v_head_name)),
            'FINAL_REVIEW'::TEXT,
            COALESCE(v_oic_name, v_head_name);
        RETURN;
    END IF;

    SELECT role, supervisor_id
    INTO v_applicant_role, v_sup_id
    FROM public.profiles
    WHERE id = p_user_id;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE,
            'Applicant profile was not found.'::TEXT,
            'BLOCKED'::TEXT,
            NULL::TEXT;
        RETURN;
    END IF;

    -- MHO_HEAD self-leave must route to Active OIC or configured Next Higher Authority
    IF v_applicant_role = 'MHO_HEAD' THEN
        SELECT value INTO v_higher_id_text
        FROM public.system_settings
        WHERE key = 'higher_authority_user_id'
        LIMIT 1;

        IF v_higher_id_text IS NOT NULL AND TRIM(v_higher_id_text) ~ '^[0-9a-fA-F-]{36}$' THEN
            v_higher_id := TRIM(v_higher_id_text)::UUID;
            IF v_higher_id <> p_user_id THEN
                SELECT full_name, status, is_active, COALESCE(separation_status, 'Active')
                INTO v_higher_name, v_higher_status, v_higher_active, v_higher_sep
                FROM public.profiles
                WHERE id = v_higher_id;
            END IF;
        END IF;

        IF v_oic_name IS NOT NULL THEN
            RETURN QUERY SELECT TRUE,
                FORMAT('Routes to Acting MHO Head / OIC (%s).', v_oic_name),
                'HIGHER_AUTHORITY'::TEXT,
                v_oic_name;
            RETURN;
        ELSIF v_higher_name IS NOT NULL AND v_higher_status = 'approved' AND v_higher_active = TRUE AND v_higher_sep = 'Active' THEN
            RETURN QUERY SELECT TRUE,
                FORMAT('Routes to configured Next Higher Authority (%s).', v_higher_name),
                'HIGHER_AUTHORITY'::TEXT,
                v_higher_name;
            RETURN;
        ELSE
            RETURN QUERY SELECT FALSE,
                'Cannot submit MHO Head leave: No active Acting MHO Head (OIC) delegation or approved Next Higher Authority is configured in Acting Head Delegation settings.'::TEXT,
                'BLOCKED'::TEXT,
                NULL::TEXT;
            RETURN;
        END IF;
    END IF;

    -- Employees with an assigned Direct Supervisor must have an approved, active supervisor
    IF v_sup_id IS NOT NULL THEN
        SELECT full_name, status, is_active, COALESCE(separation_status, 'Active')
        INTO v_sup_name, v_sup_status, v_sup_active, v_sup_sep
        FROM public.profiles
        WHERE id = v_sup_id;

        IF NOT FOUND OR v_sup_status <> 'approved' OR v_sup_active = FALSE OR v_sup_sep <> 'Active' THEN
            RETURN QUERY SELECT FALSE,
                'Assigned Direct Supervisor is inactive or unapproved. Ask an MHO Administrator to update the Direct Supervisor before submitting.'::TEXT,
                'BLOCKED'::TEXT,
                NULL::TEXT;
            RETURN;
        END IF;

        RETURN QUERY SELECT TRUE,
            FORMAT('Routes to Direct Supervisor (%s) for Section 7.B recommendation before MHO Head decision.', v_sup_name),
            'SUPERVISOR_7B'::TEXT,
            v_sup_name;
        RETURN;
    END IF;

    -- Employees without Direct Supervisor route straight to MHO Head / Active OIC
    IF v_head_name IS NULL AND v_oic_name IS NULL THEN
        RETURN QUERY SELECT FALSE,
            'Cannot submit leave: No approved active MHO Head or Acting MHO Head (OIC) is configured to review this application.'::TEXT,
            'BLOCKED'::TEXT,
            NULL::TEXT;
        RETURN;
    END IF;

    RETURN QUERY SELECT TRUE,
        FORMAT('Routes directly to %s for final decision.', COALESCE(v_head_name, v_oic_name)),
        'FINAL_REVIEW'::TEXT,
        COALESCE(v_head_name, v_oic_name);
END;
$$;

REVOKE ALL ON FUNCTION public.validate_leave_submission_routing(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_leave_submission_routing(UUID) TO authenticated;

-- ------------------------------------------------------------------------------
-- 3. Update Pre-Insert Trigger & submit_draft_leave() with Routing Check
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
    v_route_ok BOOLEAN;
    v_route_msg TEXT;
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

    -- Validate routing when submitting immediately
    IF NEW.status = 'SUBMITTED' THEN
        SELECT ok, message INTO v_route_ok, v_route_msg
        FROM public.validate_leave_submission_routing(NEW.user_id);

        IF NOT COALESCE(v_route_ok, FALSE) THEN
            RAISE EXCEPTION '%', COALESCE(v_route_msg, 'No valid approver or supervisor is available to receive this application.');
        END IF;
    END IF;

    v_filing_date := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::DATE;
    NEW.date_of_filing := COALESCE(NEW.date_of_filing, v_filing_date);
    IF NEW.status = 'SUBMITTED' THEN
        NEW.submitted_at := COALESCE(NEW.submitted_at, timezone('utc'::text, now()));
    END IF;

    IF NEW.start_date IS NULL OR NEW.end_date IS NULL OR NEW.end_date < NEW.start_date THEN
        RAISE EXCEPTION 'End date (%) cannot be earlier than start date (%).', NEW.end_date, NEW.start_date;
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

CREATE OR REPLACE FUNCTION public.submit_draft_leave(p_leave_id BIGINT)
RETURNS public.leave_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_app public.leave_applications%ROWTYPE;
    v_route_ok BOOLEAN;
    v_route_msg TEXT;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;
    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: Account not approved.';
    END IF;

    SELECT * INTO v_app FROM public.leave_applications WHERE id = p_leave_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave application % not found.', p_leave_id;
    END IF;

    IF v_app.status <> 'DRAFT' THEN
        RAISE EXCEPTION 'Only DRAFT applications can be submitted (current status: %).', v_app.status;
    END IF;

    IF v_app.user_id IS DISTINCT FROM v_caller_id AND v_app.created_by_admin_id IS DISTINCT FROM v_caller_id THEN
        RAISE EXCEPTION 'Only the applicant or filing administrator can submit this draft.';
    END IF;

    SELECT ok, message INTO v_route_ok, v_route_msg
    FROM public.validate_leave_submission_routing(v_app.user_id);

    IF NOT COALESCE(v_route_ok, FALSE) THEN
        RAISE EXCEPTION '%', COALESCE(v_route_msg, 'No valid approver or supervisor is available to receive this application.');
    END IF;

    UPDATE public.leave_applications
    SET status = 'SUBMITTED',
        submitted_at = timezone('utc'::text, now()),
        date_of_filing = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::DATE
    WHERE id = p_leave_id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (application_id, actor_id, acting_as, action, remarks, "timestamp")
    VALUES (
        p_leave_id,
        v_caller_id,
        CASE WHEN v_app.created_by_admin_id = v_caller_id AND v_app.user_id IS DISTINCT FROM v_caller_id THEN 'admin' ELSE 'applicant' END,
        'SUBMITTED',
        COALESCE(v_route_msg, 'Draft application submitted for review.'),
        timezone('utc'::text, now())
    );

    RETURN v_app;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Atomic Balance Lock & Sufficiency Verification in approve_leave()
-- ------------------------------------------------------------------------------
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

-- ------------------------------------------------------------------------------
-- 5. Fix AFTER DELETE on profiles inside trg_func_record_audit()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_func_record_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor_id UUID;
    v_log_user_id UUID;
    v_old JSONB := NULL;
    v_new JSONB := NULL;
    v_old_diff JSONB := '{}'::jsonb;
    v_new_diff JSONB := '{}'::jsonb;
    v_changed TEXT[] := ARRAY[]::TEXT[];
    v_record_id TEXT := NULL;
    v_key TEXT;
    v_action TEXT;
    v_desc TEXT;
BEGIN
    v_actor_id := auth.uid();

    IF TG_OP = 'INSERT' THEN
        v_new := to_jsonb(NEW);
        v_record_id := COALESCE(v_new->>'id', v_new->>'user_id', v_new->>'key', v_new->>'code');
        IF TG_TABLE_NAME = 'employee_compensation' THEN
            v_new := jsonb_set(v_new, '{monthly_salary}', '"[REDACTED]"'::jsonb, true);
        END IF;
        v_action := UPPER(TG_TABLE_NAME || '_INSERT');
        v_desc := FORMAT('Inserted record %s in %s.', COALESCE(v_record_id, '?'), TG_TABLE_NAME);

    ELSIF TG_OP = 'DELETE' THEN
        v_old := to_jsonb(OLD);
        v_record_id := COALESCE(v_old->>'id', v_old->>'user_id', v_old->>'key', v_old->>'code');
        IF TG_TABLE_NAME = 'employee_compensation' THEN
            v_old := jsonb_set(v_old, '{monthly_salary}', '"[REDACTED]"'::jsonb, true);
        END IF;
        v_action := UPPER(TG_TABLE_NAME || '_DELETE');
        v_desc := FORMAT('Deleted record %s from %s.', COALESCE(v_record_id, '?'), TG_TABLE_NAME);

    ELSIF TG_OP = 'UPDATE' THEN
        v_old := to_jsonb(OLD);
        v_new := to_jsonb(NEW);
        v_record_id := COALESCE(v_new->>'id', v_new->>'user_id', v_new->>'key', v_new->>'code');

        FOR v_key IN SELECT jsonb_object_keys(v_new)
        LOOP
            IF v_key = 'updated_at' THEN
                CONTINUE;
            END IF;
            IF (v_old -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
                v_changed := array_append(v_changed, v_key);
                IF TG_TABLE_NAME = 'employee_compensation' AND v_key = 'monthly_salary' THEN
                    v_old_diff := jsonb_set(v_old_diff, ARRAY[v_key], '"[REDACTED]"'::jsonb, true);
                    v_new_diff := jsonb_set(v_new_diff, ARRAY[v_key], '"[REDACTED]"'::jsonb, true);
                ELSE
                    v_old_diff := jsonb_set(v_old_diff, ARRAY[v_key], COALESCE(v_old -> v_key, 'null'::jsonb), true);
                    v_new_diff := jsonb_set(v_new_diff, ARRAY[v_key], COALESCE(v_new -> v_key, 'null'::jsonb), true);
                END IF;
            END IF;
        END LOOP;

        IF array_length(v_changed, 1) IS NULL OR array_length(v_changed, 1) = 0 THEN
            RETURN NEW;
        END IF;

        v_old := v_old_diff;
        v_new := v_new_diff;

        IF TG_TABLE_NAME = 'leave_applications' AND (v_old ? 'status') AND (v_new ? 'status') THEN
            v_action := CONCAT('LEAVE_', v_new->>'status');
            v_desc := FORMAT('Leave Application #%s status changed from %s to %s.',
                COALESCE(v_record_id, '?'), v_old->>'status', v_new->>'status');
        ELSE
            v_action := UPPER(TG_TABLE_NAME || '_UPDATE');
            v_desc := FORMAT('Updated %s (%s): changed [%s].',
                TG_TABLE_NAME, COALESCE(v_record_id, '?'), array_to_string(v_changed, ', '));
        END IF;
    END IF;

    -- Avoid FK failure on audit_logs_user_id_fkey when deleting a profile row
    IF TG_OP = 'DELETE' AND TG_TABLE_NAME IN ('profiles', 'leave_balances', 'employee_compensation') THEN
        v_log_user_id := NULL;
        IF TG_TABLE_NAME = 'profiles' AND v_actor_id IS NOT NULL AND v_actor_id::TEXT = v_record_id THEN
            v_actor_id := NULL;
        END IF;
    ELSE
        v_log_user_id := COALESCE(v_actor_id, NULLIF(COALESCE(to_jsonb(NEW)->>'user_id', to_jsonb(OLD)->>'user_id'), '')::uuid);
    END IF;

    INSERT INTO public.audit_logs (
        user_id,
        actor_id,
        action_type,
        table_name,
        record_id,
        operation,
        old_values,
        new_values,
        changed_fields,
        description,
        ip_address,
        created_at
    )
    VALUES (
        v_log_user_id,
        v_actor_id,
        v_action,
        TG_TABLE_NAME,
        v_record_id,
        TG_OP,
        v_old,
        v_new,
        v_changed,
        v_desc,
        'server/rls',
        timezone('utc'::text, now())
    );

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 6. Enforce Expired-License Deployment Check in update_personnel_assignment()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_personnel_assignment(
    p_user_id UUID,
    p_barangay_id UUID DEFAULT NULL,
    p_position TEXT DEFAULT NULL,
    p_employment_status TEXT DEFAULT NULL,
    p_contact_number TEXT DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role public.user_role;
    v_updated public.profiles%ROWTYPE;
    v_barangay_name TEXT;
    v_license_expiry DATE;
    v_full_name TEXT;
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
        RAISE EXCEPTION 'Least privilege violation: Only MHO_ADMIN or MHO_HEAD can manage barangay assignments.';
    END IF;

    IF p_barangay_id IS NOT NULL THEN
        SELECT license_expiry_date, full_name
        INTO v_license_expiry, v_full_name
        FROM public.profiles
        WHERE id = p_user_id;

        IF v_license_expiry IS NOT NULL AND v_license_expiry < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::DATE THEN
            RAISE EXCEPTION 'Deployment blocked: % has an expired professional license (%). Renew license before assigning to a facility.',
                COALESCE(v_full_name, p_user_id::text), v_license_expiry;
        END IF;

        SELECT name INTO v_barangay_name
        FROM public.barangays
        WHERE id = p_barangay_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Selected barangay does not exist.';
        END IF;
    END IF;

    UPDATE public.profiles
    SET barangay_id = p_barangay_id,
        position = COALESCE(NULLIF(TRIM(p_position), ''), position),
        employment_status = COALESCE(NULLIF(TRIM(p_employment_status), ''), employment_status),
        contact_number = CASE
            WHEN p_contact_number IS NULL THEN contact_number
            ELSE NULLIF(TRIM(p_contact_number), '')
        END,
        updated_at = timezone('utc'::text, now())
    WHERE id = p_user_id
    RETURNING * INTO v_updated;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Employee profile % not found.', p_user_id;
    END IF;

    INSERT INTO public.audit_logs (user_id, action_type, description, ip_address, created_at)
    VALUES (
        v_caller_id,
        'BARANGAY_ASSIGNMENT_UPDATED',
        FORMAT('Updated barangay assignment for %s to %s (Position: %s, Status: %s).',
            v_updated.full_name,
            COALESCE(v_barangay_name, 'Unassigned'),
            COALESCE(v_updated.position, 'N/A'),
            v_updated.employment_status),
        '127.0.0.1',
        timezone('utc'::text, now())
    );

    RETURN v_updated;
END;
$$;
