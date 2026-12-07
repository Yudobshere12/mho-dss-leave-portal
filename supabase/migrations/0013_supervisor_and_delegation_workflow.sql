-- ==============================================================================
-- Migration: 0013_supervisor_and_delegation_workflow.sql
-- Description: Multi-step Leave Approval Chain (Applicant -> Direct Supervisor ->
--              MHO Head / Acting Head OIC / Higher Authority), approval_delegations,
--              approval_logs, supervisor_id on profiles, draft/cancel + credit
--              restoration, and RLS + server-side enforcement.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Add supervisor_id to public.profiles
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS supervisor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_no_self_supervisor'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_no_self_supervisor
            CHECK (supervisor_id IS NULL OR supervisor_id <> id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_supervisor_id ON public.profiles(supervisor_id);

-- System settings optional key for higher authority when MHO_HEAD files leave
INSERT INTO public.system_settings (key, value, description)
VALUES ('higher_authority_user_id', '', 'Optional user UUID of next higher authority who can decide on MHO Head leave applications')
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 2. Approval Delegations Table (Acting MHO Head / OIC)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.approval_delegations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    delegator_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    delegate_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    reason TEXT NOT NULL,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CHECK (end_date >= start_date),
    CHECK (delegator_id <> delegate_id)
);

CREATE INDEX IF NOT EXISTS idx_approval_delegations_delegate ON public.approval_delegations(delegate_id);
CREATE INDEX IF NOT EXISTS idx_approval_delegations_dates ON public.approval_delegations(start_date, end_date);

ALTER TABLE public.approval_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_delegations FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.approval_delegations FROM anon, public;
GRANT SELECT, INSERT, UPDATE ON public.approval_delegations TO authenticated;
GRANT ALL ON public.approval_delegations TO service_role;

DROP POLICY IF EXISTS "approval_delegations_select_approved" ON public.approval_delegations;
CREATE POLICY "approval_delegations_select_approved"
ON public.approval_delegations
FOR SELECT
TO authenticated
USING (public.is_approved());

DROP POLICY IF EXISTS "approval_delegations_insert_management" ON public.approval_delegations;
CREATE POLICY "approval_delegations_insert_management"
ON public.approval_delegations
FOR INSERT
TO authenticated
WITH CHECK (
    public.is_approved() AND
    public.current_role() IN ('MHO_ADMIN', 'MHO_HEAD') AND
    delegator_id <> delegate_id
);

DROP POLICY IF EXISTS "approval_delegations_update_management" ON public.approval_delegations;
CREATE POLICY "approval_delegations_update_management"
ON public.approval_delegations
FOR UPDATE
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() IN ('MHO_ADMIN', 'MHO_HEAD')
)
WITH CHECK (
    public.is_approved() AND
    public.current_role() IN ('MHO_ADMIN', 'MHO_HEAD')
);

-- ------------------------------------------------------------------------------
-- 3. Helper Functions for Delegation & Higher Authority
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_delegate(p_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_today DATE;
    v_exists BOOLEAN;
BEGIN
    IF p_user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    v_today := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::DATE;

    SELECT EXISTS (
        SELECT 1
        FROM public.approval_delegations d
        JOIN public.profiles p ON p.id = d.delegate_id
        WHERE d.delegate_id = p_user_id
          AND d.revoked_at IS NULL
          AND v_today BETWEEN d.start_date AND d.end_date
          AND p.status = 'approved'
          AND p.is_active = TRUE
    ) INTO v_exists;

    RETURN COALESCE(v_exists, FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION public.is_configured_higher_authority(p_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_val TEXT;
BEGIN
    IF p_user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    SELECT value INTO v_val
    FROM public.system_settings
    WHERE key = 'higher_authority_user_id';

    RETURN (v_val IS NOT NULL AND TRIM(v_val) <> '' AND TRIM(v_val) = p_user_id::text);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.is_active_delegate(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_delegate(UUID) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.is_configured_higher_authority(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_configured_higher_authority(UUID) TO authenticated;

-- ------------------------------------------------------------------------------
-- 4. Update leave_applications status model & workflow columns
-- ------------------------------------------------------------------------------
ALTER TABLE public.leave_applications
    ADD COLUMN IF NOT EXISTS recommended_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS recommended_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS acting_as TEXT;

-- Convert status from enum to TEXT cleanly
ALTER TABLE public.leave_applications ALTER COLUMN status DROP DEFAULT;

ALTER TABLE public.leave_applications
    ALTER COLUMN status TYPE TEXT USING status::text;

UPDATE public.leave_applications
SET status = 'SUBMITTED',
    submitted_at = COALESCE(submitted_at, created_at)
WHERE status = 'PENDING';

UPDATE public.leave_applications
SET status = 'DISAPPROVED'
WHERE status = 'REJECTED';

ALTER TABLE public.leave_applications ALTER COLUMN status SET DEFAULT 'SUBMITTED';

ALTER TABLE public.leave_applications
    DROP CONSTRAINT IF EXISTS leave_applications_status_check;

ALTER TABLE public.leave_applications
    ADD CONSTRAINT leave_applications_status_check
    CHECK (status IN (
        'DRAFT',
        'SUBMITTED',
        'RECOMMENDED',
        'NOT_RECOMMENDED',
        'APPROVED',
        'DISAPPROVED',
        'CANCELLED',
        'PENDING',
        'REJECTED'
    ));

DROP TYPE IF EXISTS public.leave_status CASCADE;

-- ------------------------------------------------------------------------------
-- 5. Approval Logs Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.approval_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id BIGINT NOT NULL REFERENCES public.leave_applications(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    acting_as TEXT NOT NULL CHECK (acting_as IN ('applicant', 'supervisor', 'mho_head', 'acting_head', 'higher_authority', 'admin')),
    action TEXT NOT NULL,
    remarks TEXT,
    "timestamp" TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_approval_logs_application_id ON public.approval_logs(application_id);
CREATE INDEX IF NOT EXISTS idx_approval_logs_actor_id ON public.approval_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_approval_logs_timestamp ON public.approval_logs("timestamp");

ALTER TABLE public.approval_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_logs FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.approval_logs FROM anon, public;
GRANT SELECT ON public.approval_logs TO authenticated;
GRANT ALL ON public.approval_logs TO service_role;

DROP POLICY IF EXISTS "approval_logs_select_authorized" ON public.approval_logs;
CREATE POLICY "approval_logs_select_authorized"
ON public.approval_logs
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND (
        public.current_role() IN ('MHO_ADMIN', 'MHO_HEAD')
        OR public.is_active_delegate(auth.uid())
        OR public.is_configured_higher_authority(auth.uid())
        OR EXISTS (
            SELECT 1
            FROM public.leave_applications la
            LEFT JOIN public.profiles emp ON emp.id = la.user_id
            WHERE la.id = approval_logs.application_id
              AND (la.user_id = auth.uid() OR emp.supervisor_id = auth.uid())
        )
    )
);

-- ------------------------------------------------------------------------------
-- 6. Additional RLS Policies for Supervisors & Active Delegates
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "leave_applications_select_supervisor" ON public.leave_applications;
CREATE POLICY "leave_applications_select_supervisor"
ON public.leave_applications
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND
    EXISTS (
        SELECT 1
        FROM public.profiles emp
        WHERE emp.id = leave_applications.user_id
          AND emp.supervisor_id = auth.uid()
    )
);

DROP POLICY IF EXISTS "leave_applications_select_delegate" ON public.leave_applications;
CREATE POLICY "leave_applications_select_delegate"
ON public.leave_applications
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND (
        public.is_active_delegate(auth.uid())
        OR public.is_configured_higher_authority(auth.uid())
    )
);

DROP POLICY IF EXISTS "profiles_select_supervisor_or_delegate" ON public.profiles;
CREATE POLICY "profiles_select_supervisor_or_delegate"
ON public.profiles
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND (
        supervisor_id = auth.uid()
        OR public.is_active_delegate(auth.uid())
        OR public.is_configured_higher_authority(auth.uid())
    )
);

DROP POLICY IF EXISTS "leave_balances_select_supervisor_or_delegate" ON public.leave_balances;
CREATE POLICY "leave_balances_select_supervisor_or_delegate"
ON public.leave_balances
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND (
        public.is_active_delegate(auth.uid())
        OR public.is_configured_higher_authority(auth.uid())
        OR EXISTS (
            SELECT 1
            FROM public.profiles emp
            WHERE emp.id = leave_balances.user_id
              AND emp.supervisor_id = auth.uid()
        )
    )
);

-- Enforce valid initial status on INSERT
DROP POLICY IF EXISTS "leave_applications_insert_staff" ON public.leave_applications;
CREATE POLICY "leave_applications_insert_staff"
ON public.leave_applications
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = auth.uid() AND
    created_by_admin_id IS NULL AND
    status IN ('DRAFT', 'SUBMITTED', 'PENDING') AND
    COALESCE(public.is_approved(), true) AND
    COALESCE(public.current_role(), 'STAFF'::public.user_role) = 'STAFF'
);

DROP POLICY IF EXISTS "leave_applications_insert_mho_head" ON public.leave_applications;
CREATE POLICY "leave_applications_insert_mho_head"
ON public.leave_applications
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = auth.uid() AND
    created_by_admin_id IS NULL AND
    status IN ('DRAFT', 'SUBMITTED', 'PENDING') AND
    COALESCE(public.is_approved(), true) AND
    public.current_role() = 'MHO_HEAD'
);

DROP POLICY IF EXISTS "leave_applications_insert_mho_admin" ON public.leave_applications;
CREATE POLICY "leave_applications_insert_mho_admin"
ON public.leave_applications
FOR INSERT
TO authenticated
WITH CHECK (
    COALESCE(public.is_approved(), true) AND
    public.current_role() = 'MHO_ADMIN' AND
    status IN ('DRAFT', 'SUBMITTED', 'PENDING') AND
    (
        (user_id = auth.uid() AND created_by_admin_id IS NULL)
        OR
        (created_by_admin_id = auth.uid())
    )
);

-- ------------------------------------------------------------------------------
-- 7. Triggers: Pre-Insert & After-Insert Logging
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_func_leave_applications_pre_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pos TEXT;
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
    -- Normalize initial status: DRAFT or SUBMITTED
    IF NEW.status IS NULL OR NEW.status = 'PENDING' THEN
        NEW.status := 'SUBMITTED';
    ELSIF NEW.status NOT IN ('DRAFT', 'SUBMITTED') THEN
        RAISE EXCEPTION 'New leave applications must start in DRAFT or SUBMITTED status.';
    END IF;

    v_filing_date := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::DATE;
    NEW.date_of_filing := COALESCE(NEW.date_of_filing, v_filing_date);
    IF NEW.status = 'SUBMITTED' THEN
        NEW.submitted_at := COALESCE(NEW.submitted_at, timezone('utc'::text, now()));
    END IF;

    -- Compute working weekdays server-side
    v_calculated_days := public.count_weekdays(NEW.start_date, NEW.end_date);
    NEW.working_days := v_calculated_days;
    NEW.total_days := v_calculated_days;

    -- Server-side generated Control Number
    IF NEW.control_number IS NULL OR TRIM(NEW.control_number) = '' THEN
        NEW.control_number := public.generate_leave_control_number(NEW.date_of_filing);
    END IF;

    -- Position at filing
    IF NEW.position_at_filing IS NULL AND NEW.user_id IS NOT NULL THEN
        SELECT position INTO v_pos FROM public.profiles WHERE id = NEW.user_id;
        NEW.position_at_filing := v_pos;
    END IF;

    -- Validate Section 6.B details
    IF NOT public.validate_leave_details(NEW.leave_type, NEW.details) THEN
        RAISE EXCEPTION 'Invalid leave details for leave type %: %', NEW.leave_type, NEW.details;
    END IF;

    -- Compute 7.A Credits Snapshot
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

    -- DSS evaluation summary (advisory only; 7.B recommendation is explicitly recorded by Direct Supervisor)
    SELECT recommendation, reason INTO v_dss_rec, v_dss_reason
    FROM public.get_dss_recommendation(NEW.user_id, NEW.leave_type, NEW.working_days, NEW.start_date, NEW.end_date);

    NEW.dss_recommendation := FORMAT('%s (%s)', COALESCE(v_dss_rec, 'RECOMMENDED'), COALESCE(v_dss_reason, 'DSS evaluated.'));
    NEW.recommendation := NULL;
    NEW.recommendation_reason := NULL;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_func_leave_applications_after_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.approval_logs (application_id, actor_id, acting_as, action, remarks, "timestamp")
    VALUES (
        NEW.id,
        COALESCE(NEW.created_by_admin_id, NEW.user_id),
        CASE WHEN NEW.created_by_admin_id IS NOT NULL THEN 'admin' ELSE 'applicant' END,
        NEW.status,
        NEW.reason,
        timezone('utc'::text, now())
    );
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leave_applications_after_insert ON public.leave_applications;
CREATE TRIGGER trg_leave_applications_after_insert
AFTER INSERT ON public.leave_applications
FOR EACH ROW
EXECUTE FUNCTION public.trg_func_leave_applications_after_insert();

-- ------------------------------------------------------------------------------
-- 8. Workflow RPC Functions
-- ------------------------------------------------------------------------------

-- 8.1 submit_draft_leave
CREATE OR REPLACE FUNCTION public.submit_draft_leave(p_leave_id BIGINT)
RETURNS public.leave_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_app public.leave_applications%ROWTYPE;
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
        'Draft application submitted for supervisor recommendation.',
        timezone('utc'::text, now())
    );

    RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_draft_leave(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_draft_leave(BIGINT) TO authenticated;

-- 8.2 recommend_leave (Section 7.B by Direct Supervisor)
CREATE OR REPLACE FUNCTION public.recommend_leave(
    p_leave_id BIGINT,
    p_recommendation TEXT,
    p_reason TEXT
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
    v_supervisor_id UUID;
    v_new_status TEXT;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: Caller account is not approved.';
    END IF;

    IF p_recommendation NOT IN ('for_approval', 'for_disapproval') THEN
        RAISE EXCEPTION 'Invalid recommendation value. Must be for_approval or for_disapproval.';
    END IF;

    IF p_reason IS NULL OR TRIM(p_reason) = '' THEN
        RAISE EXCEPTION 'A recommendation reason is required for Section 7.B.';
    END IF;

    v_caller_role := public.current_role();

    SELECT * INTO v_app
    FROM public.leave_applications
    WHERE id = p_leave_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave application % not found.', p_leave_id;
    END IF;

    -- Self-action guard
    IF v_app.user_id IS NOT NULL AND v_app.user_id = v_caller_id THEN
        RAISE EXCEPTION 'Conflict of interest: You cannot record a recommendation on your own leave application.';
    END IF;

    IF v_app.status NOT IN ('SUBMITTED', 'PENDING') THEN
        RAISE EXCEPTION 'Application % is not awaiting supervisor recommendation (current status: %).', p_leave_id, v_app.status;
    END IF;

    IF v_app.user_id IS NOT NULL THEN
        SELECT supervisor_id INTO v_supervisor_id
        FROM public.profiles
        WHERE id = v_app.user_id;
    END IF;

    -- Enforce assigned supervisor when configured; fallback to MHO_HEAD/MHO_ADMIN only if unassigned/walk-in
    IF v_supervisor_id IS NOT NULL THEN
        IF v_caller_id <> v_supervisor_id THEN
            RAISE EXCEPTION 'Least privilege violation: Only the assigned direct supervisor can submit Section 7.B recommendation.';
        END IF;
    ELSE
        IF v_caller_role NOT IN ('MHO_ADMIN', 'MHO_HEAD') THEN
            RAISE EXCEPTION 'Least privilege violation: No direct supervisor assigned; only MHO Admin or MHO Head may record recommendation.';
        END IF;
    END IF;

    v_new_status := CASE WHEN p_recommendation = 'for_approval' THEN 'RECOMMENDED' ELSE 'NOT_RECOMMENDED' END;

    UPDATE public.leave_applications
    SET status = v_new_status,
        recommendation = p_recommendation,
        recommendation_reason = TRIM(p_reason),
        recommended_by = v_caller_id,
        recommended_at = timezone('utc'::text, now())
    WHERE id = p_leave_id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (application_id, actor_id, acting_as, action, remarks, "timestamp")
    VALUES (
        p_leave_id,
        v_caller_id,
        'supervisor',
        v_new_status,
        TRIM(p_reason),
        timezone('utc'::text, now())
    );

    RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.recommend_leave(BIGINT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recommend_leave(BIGINT, TEXT, TEXT) TO authenticated;

-- 8.3 approve_leave (Section 7.C / 7.D by MHO Head or Active Delegate or Higher Authority)
DROP FUNCTION IF EXISTS public.approve_leave(BIGINT, NUMERIC, NUMERIC, TEXT, TEXT) CASCADE;
DROP FUNCTION IF EXISTS public.approve_leave(BIGINT, NUMERIC(6,2), NUMERIC(6,2), TEXT, TEXT) CASCADE;

CREATE OR REPLACE FUNCTION public.approve_leave(
    p_leave_id BIGINT,
    p_approved_days_with_pay NUMERIC(6,2) DEFAULT NULL,
    p_approved_days_without_pay NUMERIC(6,2) DEFAULT 0,
    p_approved_others TEXT DEFAULT NULL,
    p_remarks TEXT DEFAULT NULL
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

    -- Self-approval is strictly forbidden
    IF v_app.user_id IS NOT NULL AND v_app.user_id = v_caller_id THEN
        RAISE EXCEPTION 'Conflict of interest: You cannot approve your own leave application.';
    END IF;

    IF v_app.user_id IS NOT NULL THEN
        SELECT role, supervisor_id
        INTO v_applicant_role, v_applicant_supervisor
        FROM public.profiles
        WHERE id = v_app.user_id;
    END IF;

    -- Authority check
    IF v_caller_role = 'MHO_HEAD' THEN
        v_acting_as := 'mho_head';
    ELSIF v_is_delegate THEN
        v_acting_as := 'acting_head';
    ELSIF v_applicant_role = 'MHO_HEAD' AND v_is_higher THEN
        v_acting_as := 'higher_authority';
    ELSE
        RAISE EXCEPTION 'Least privilege violation: Only MHO Head or an active Acting Head (OIC) delegate can approve leave applications.';
    END IF;

    -- Enforce supervisor recommendation step when a supervisor is assigned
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

    v_total_app := COALESCE(v_app.working_days, v_app.total_days, 1);
    v_days_with_pay := COALESCE(p_approved_days_with_pay, v_total_app);
    v_days_without_pay := COALESCE(p_approved_days_without_pay, 0);

    IF (v_days_with_pay + v_days_without_pay) > v_total_app THEN
        RAISE EXCEPTION 'Sum of approved days with pay (%) and without pay (%) exceeds working days (%).',
            v_days_with_pay, v_days_without_pay, v_total_app;
    END IF;

    -- Lookup charged_to bucket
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

    -- Deduct credits ONLY on final approval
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

    INSERT INTO public.audit_logs (user_id, action_type, description, ip_address, created_at)
    VALUES (
        v_caller_id,
        'LEAVE_APPROVED',
        FORMAT('Leave #%s (%s) approved by %s (%s). Days w/ pay: %s, w/o pay: %s.',
            p_leave_id, v_app.control_number, v_acting_as, v_caller_id, v_days_with_pay, v_days_without_pay),
        '127.0.0.1',
        timezone('utc'::text, now())
    );

    RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_leave(BIGINT, NUMERIC(6,2), NUMERIC(6,2), TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_leave(BIGINT, NUMERIC(6,2), NUMERIC(6,2), TEXT, TEXT) TO authenticated;

-- 8.4 reject_leave (Section 7.D Disapproval)
DROP FUNCTION IF EXISTS public.reject_leave(BIGINT, TEXT, TEXT) CASCADE;

CREATE OR REPLACE FUNCTION public.reject_leave(
    p_leave_id BIGINT,
    p_disapproval_reason TEXT,
    p_remarks TEXT DEFAULT NULL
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
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: Caller account is not approved.';
    END IF;

    IF p_disapproval_reason IS NULL OR TRIM(p_disapproval_reason) = '' THEN
        RAISE EXCEPTION 'Disapproval requires a specific reason as mandated by CS Form No. 6.';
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
        RAISE EXCEPTION 'Conflict of interest: You cannot disapprove your own leave application.';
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
        RAISE EXCEPTION 'Least privilege violation: Only MHO Head or an active Acting Head (OIC) delegate can disapprove leave applications.';
    END IF;

    IF v_applicant_supervisor IS NOT NULL THEN
        IF v_app.status NOT IN ('RECOMMENDED', 'NOT_RECOMMENDED') THEN
            RAISE EXCEPTION 'Leave application % requires direct supervisor recommendation (7.B) before final decision (current status: %).',
                p_leave_id, v_app.status;
        END IF;
    ELSE
        IF v_app.status NOT IN ('SUBMITTED', 'PENDING', 'RECOMMENDED', 'NOT_RECOMMENDED') THEN
            RAISE EXCEPTION 'Leave application % cannot be disapproved from current status %.', p_leave_id, v_app.status;
        END IF;
    END IF;

    UPDATE public.leave_applications
    SET status = 'DISAPPROVED',
        processed_by_admin_id = v_caller_id,
        acting_as = v_acting_as,
        disapproval_reason = TRIM(p_disapproval_reason),
        admin_remarks = COALESCE(NULLIF(TRIM(p_remarks), ''), TRIM(p_disapproval_reason)),
        processed_at = timezone('utc'::text, now())
    WHERE id = p_leave_id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (application_id, actor_id, acting_as, action, remarks, "timestamp")
    VALUES (
        p_leave_id,
        v_caller_id,
        v_acting_as,
        'DISAPPROVED',
        TRIM(p_disapproval_reason),
        timezone('utc'::text, now())
    );

    INSERT INTO public.audit_logs (user_id, action_type, description, ip_address, created_at)
    VALUES (
        v_caller_id,
        'LEAVE_DISAPPROVED',
        FORMAT('Leave #%s (%s) disapproved by %s (%s). Reason: %s',
            p_leave_id, v_app.control_number, v_acting_as, v_caller_id, TRIM(p_disapproval_reason)),
        '127.0.0.1',
        timezone('utc'::text, now())
    );

    RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_leave(BIGINT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_leave(BIGINT, TEXT, TEXT) TO authenticated;

-- 8.5 cancel_leave (Applicant before approval; Management on approved leave restores credits)
CREATE OR REPLACE FUNCTION public.cancel_leave(
    p_leave_id BIGINT,
    p_reason TEXT DEFAULT NULL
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
    v_is_delegate BOOLEAN;
    v_acting_as TEXT;
    v_charged_to TEXT := 'NONE';
    v_restore_days NUMERIC(6,2) := 0;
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

    SELECT * INTO v_app
    FROM public.leave_applications
    WHERE id = p_leave_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave application % not found.', p_leave_id;
    END IF;

    IF v_app.status IN ('DISAPPROVED', 'REJECTED', 'CANCELLED') THEN
        RAISE EXCEPTION 'Leave application % is already finalized (%).', p_leave_id, v_app.status;
    END IF;

    -- Before approval: applicant (or admin who filed on behalf) may cancel
    IF v_app.status IN ('DRAFT', 'SUBMITTED', 'PENDING', 'RECOMMENDED', 'NOT_RECOMMENDED') THEN
        IF v_app.user_id IS DISTINCT FROM v_caller_id AND v_app.created_by_admin_id IS DISTINCT FROM v_caller_id THEN
            RAISE EXCEPTION 'Only the applicant can cancel an application before final approval.';
        END IF;
        v_acting_as := CASE WHEN v_app.created_by_admin_id = v_caller_id AND v_app.user_id IS DISTINCT FROM v_caller_id THEN 'admin' ELSE 'applicant' END;
    ELSIF v_app.status = 'APPROVED' THEN
        -- Cancellation of an already-approved leave requires MHO Head / Acting Head / MHO Admin and restores credits
        IF v_caller_role NOT IN ('MHO_ADMIN', 'MHO_HEAD') AND NOT v_is_delegate THEN
            RAISE EXCEPTION 'Only MHO Head, Acting Head, or MHO Admin can cancel an already-approved leave (to restore credits).';
        END IF;
        v_acting_as := CASE WHEN v_caller_role = 'MHO_HEAD' THEN 'mho_head' WHEN v_is_delegate THEN 'acting_head' ELSE 'admin' END;

        v_restore_days := COALESCE(v_app.approved_days_with_pay, 0);
        IF v_app.user_id IS NOT NULL AND v_restore_days > 0 THEN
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

            IF v_charged_to = 'VL' THEN
                UPDATE public.leave_balances
                SET vacation_credits = vacation_credits + v_restore_days,
                    updated_at = timezone('utc'::text, now())
                WHERE user_id = v_app.user_id;
            ELSIF v_charged_to = 'SL' THEN
                UPDATE public.leave_balances
                SET sick_credits = sick_credits + v_restore_days,
                    updated_at = timezone('utc'::text, now())
                WHERE user_id = v_app.user_id;
            ELSIF v_charged_to = 'EL' THEN
                UPDATE public.leave_balances
                SET emergency_credits = emergency_credits + v_restore_days,
                    updated_at = timezone('utc'::text, now())
                WHERE user_id = v_app.user_id;
            END IF;
        END IF;
    END IF;

    UPDATE public.leave_applications
    SET status = 'CANCELLED',
        cancelled_at = timezone('utc'::text, now()),
        cancelled_by = v_caller_id,
        admin_remarks = COALESCE(NULLIF(TRIM(p_reason), ''), admin_remarks)
    WHERE id = p_leave_id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (application_id, actor_id, acting_as, action, remarks, "timestamp")
    VALUES (
        p_leave_id,
        v_caller_id,
        v_acting_as,
        'CANCELLED',
        COALESCE(NULLIF(TRIM(p_reason), ''), CASE WHEN v_restore_days > 0 THEN FORMAT('Approved leave cancelled; restored %s credit day(s).', v_restore_days) ELSE 'Cancelled by applicant prior to approval.' END),
        timezone('utc'::text, now())
    );

    RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_leave(BIGINT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_leave(BIGINT, TEXT) TO authenticated;

-- 8.6 Delegation Management RPCs
CREATE OR REPLACE FUNCTION public.create_approval_delegation(
    p_delegate_id UUID,
    p_start_date DATE,
    p_end_date DATE,
    p_reason TEXT,
    p_delegator_id UUID DEFAULT NULL
)
RETURNS public.approval_delegations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role public.user_role;
    v_delegator UUID;
    v_created public.approval_delegations%ROWTYPE;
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
        RAISE EXCEPTION 'Only MHO Head or MHO Admin can assign an Acting Head / OIC delegation.';
    END IF;

    IF p_end_date < p_start_date THEN
        RAISE EXCEPTION 'End date cannot be earlier than start date.';
    END IF;

    IF p_reason IS NULL OR TRIM(p_reason) = '' THEN
        RAISE EXCEPTION 'Delegation reason is required.';
    END IF;

    IF v_caller_role = 'MHO_HEAD' THEN
        v_delegator := COALESCE(p_delegator_id, v_caller_id);
    ELSE
        v_delegator := p_delegator_id;
        IF v_delegator IS NULL THEN
            SELECT id INTO v_delegator
            FROM public.profiles
            WHERE role = 'MHO_HEAD' AND status = 'approved' AND is_active = TRUE
            LIMIT 1;
        END IF;
        v_delegator := COALESCE(v_delegator, v_caller_id);
    END IF;

    IF p_delegate_id = v_delegator THEN
        RAISE EXCEPTION 'Delegator and Acting Head delegate cannot be the same person.';
    END IF;

    INSERT INTO public.approval_delegations (delegator_id, delegate_id, start_date, end_date, reason, created_by)
    VALUES (v_delegator, p_delegate_id, p_start_date, p_end_date, TRIM(p_reason), v_caller_id)
    RETURNING * INTO v_created;

    INSERT INTO public.audit_logs (user_id, action_type, description, ip_address, created_at)
    VALUES (
        v_caller_id,
        'DELEGATION_CREATED',
        FORMAT('Assigned Acting Head / OIC delegation to %s from %s to %s. Reason: %s',
            p_delegate_id, p_start_date, p_end_date, TRIM(p_reason)),
        '127.0.0.1',
        timezone('utc'::text, now())
    );

    RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.create_approval_delegation(UUID, DATE, DATE, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_approval_delegation(UUID, DATE, DATE, TEXT, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_approval_delegation(p_delegation_id UUID)
RETURNS public.approval_delegations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_caller_role public.user_role;
    v_revoked public.approval_delegations%ROWTYPE;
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
        RAISE EXCEPTION 'Only MHO Head or MHO Admin can revoke delegations.';
    END IF;

    UPDATE public.approval_delegations
    SET revoked_at = timezone('utc'::text, now())
    WHERE id = p_delegation_id AND revoked_at IS NULL
    RETURNING * INTO v_revoked;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active delegation % not found or already revoked.', p_delegation_id;
    END IF;

    INSERT INTO public.audit_logs (user_id, action_type, description, ip_address, created_at)
    VALUES (
        v_caller_id,
        'DELEGATION_REVOKED',
        FORMAT('Revoked Acting Head / OIC delegation %s for delegate %s.', p_delegation_id, v_revoked.delegate_id),
        '127.0.0.1',
        timezone('utc'::text, now())
    );

    RETURN v_revoked;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_approval_delegation(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_approval_delegation(UUID) TO authenticated;

-- 8.7 assign_employee_supervisor RPC
CREATE OR REPLACE FUNCTION public.assign_employee_supervisor(
    p_user_id UUID,
    p_supervisor_id UUID DEFAULT NULL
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
        RAISE EXCEPTION 'Only MHO Admin or MHO Head can assign direct supervisors.';
    END IF;
    IF p_supervisor_id IS NOT NULL AND p_supervisor_id = p_user_id THEN
        RAISE EXCEPTION 'An employee cannot be their own direct supervisor.';
    END IF;

    UPDATE public.profiles
    SET supervisor_id = p_supervisor_id,
        updated_at = timezone('utc'::text, now())
    WHERE id = p_user_id
    RETURNING * INTO v_updated;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Employee profile % not found.', p_user_id;
    END IF;

    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_employee_supervisor(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_employee_supervisor(UUID, UUID) TO authenticated;
