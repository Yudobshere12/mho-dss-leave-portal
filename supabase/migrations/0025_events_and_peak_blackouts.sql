-- ==============================================================================
-- 0025_events_and_peak_blackouts.sql
-- Slice 6: MHO Monthly Event Calendar & Configurable Peak/Blackout Periods
--
-- Conflict Check against 0001..0024:
-- - No existing tables mho_events or peak_blackout_periods.
-- - Preserves submit_draft_leave(BIGINT) and trg_func_leave_applications_pre_insert()
--   signatures and all existing 0017 routing/advance-filing/credit-snapshot rules.
--
-- Reversal Note:
--   DROP FUNCTION IF EXISTS public.check_blackout_overlap(DATE, DATE, TEXT);
--   DROP TRIGGER IF EXISTS trg_audit_peak_blackouts ON public.peak_blackout_periods;
--   DROP TRIGGER IF EXISTS trg_audit_mho_events ON public.mho_events;
--   DROP TABLE IF EXISTS public.peak_blackout_periods;
--   DROP TABLE IF EXISTS public.mho_events;
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.mho_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  event_date DATE NOT NULL,
  end_date DATE NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'EVENT' CHECK (event_type IN ('EVENT', 'HOLIDAY', 'CAMPAIGN', 'MEETING')),
  facility_id UUID REFERENCES public.facilities(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CHECK (end_date >= event_date)
);

CREATE INDEX IF NOT EXISTS idx_mho_events_dates ON public.mho_events (event_date, end_date);

ALTER TABLE public.mho_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mho_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mho_events_select_approved" ON public.mho_events;
CREATE POLICY "mho_events_select_approved"
ON public.mho_events FOR SELECT TO authenticated
USING (public.is_approved());

DROP POLICY IF EXISTS "mho_events_write_management" ON public.mho_events;
CREATE POLICY "mho_events_write_management"
ON public.mho_events FOR ALL TO authenticated
USING (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
)
WITH CHECK (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
);

DROP TRIGGER IF EXISTS trg_audit_mho_events ON public.mho_events;
CREATE TRIGGER trg_audit_mho_events
AFTER INSERT OR UPDATE OR DELETE ON public.mho_events
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

CREATE TABLE IF NOT EXISTS public.peak_blackout_periods (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  repeats_yearly BOOLEAN NOT NULL DEFAULT FALSE,
  mode TEXT NOT NULL DEFAULT 'hard_block' CHECK (mode IN ('warn_only', 'hard_block')),
  exempt_leave_types TEXT[] NOT NULL DEFAULT ARRAY['SL','ML','PL','SLBW','VAWC','CALAMITY']::TEXT[],
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CHECK (end_date >= start_date)
);

ALTER TABLE public.peak_blackout_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.peak_blackout_periods FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "blackout_select_approved" ON public.peak_blackout_periods;
CREATE POLICY "blackout_select_approved"
ON public.peak_blackout_periods FOR SELECT TO authenticated
USING (public.is_approved());

DROP POLICY IF EXISTS "blackout_write_management" ON public.peak_blackout_periods;
CREATE POLICY "blackout_write_management"
ON public.peak_blackout_periods FOR ALL TO authenticated
USING (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
)
WITH CHECK (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
);

DROP TRIGGER IF EXISTS trg_audit_peak_blackouts ON public.peak_blackout_periods;
CREATE TRIGGER trg_audit_peak_blackouts
AFTER INSERT OR UPDATE OR DELETE ON public.peak_blackout_periods
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

-- Evaluates date range overlap against active blackout/peak periods (supporting repeats_yearly)
CREATE OR REPLACE FUNCTION public.check_blackout_overlap(
  p_start_date DATE,
  p_end_date DATE,
  p_leave_type TEXT
)
RETURNS TABLE (
  period_id BIGINT,
  name TEXT,
  occurrence_start DATE,
  occurrence_end DATE,
  mode TEXT,
  is_exempt BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_yr INTEGER;
  v_start_yr INTEGER;
  v_end_yr INTEGER;
  v_m INTEGER;
  v_d INTEGER;
  v_max_d INTEGER;
  v_cand_start DATE;
  v_cand_end DATE;
  v_norm_type TEXT := UPPER(TRIM(COALESCE(p_leave_type, '')));
BEGIN
  IF p_start_date IS NULL OR p_end_date IS NULL THEN
    RETURN;
  END IF;

  v_start_yr := EXTRACT(YEAR FROM p_start_date)::INTEGER - 1;
  v_end_yr := EXTRACT(YEAR FROM p_end_date)::INTEGER;

  FOR v_rec IN
    SELECT *
    FROM public.peak_blackout_periods
    WHERE is_active = TRUE
  LOOP
    IF NOT v_rec.repeats_yearly THEN
      IF v_rec.start_date <= p_end_date AND v_rec.end_date >= p_start_date THEN
        RETURN QUERY SELECT
          v_rec.id,
          v_rec.name,
          v_rec.start_date,
          v_rec.end_date,
          v_rec.mode,
          (v_norm_type = ANY(v_rec.exempt_leave_types));
      END IF;
    ELSE
      v_m := EXTRACT(MONTH FROM v_rec.start_date)::INTEGER;
      v_d := EXTRACT(DAY FROM v_rec.start_date)::INTEGER;
      FOR v_yr IN v_start_yr .. v_end_yr LOOP
        v_max_d := EXTRACT(DAY FROM (MAKE_DATE(v_yr, v_m, 1) + INTERVAL '1 month - 1 day'))::INTEGER;
        v_cand_start := MAKE_DATE(v_yr, v_m, LEAST(v_d, v_max_d));
        v_cand_end := v_cand_start + (v_rec.end_date - v_rec.start_date);
        IF v_cand_start <= p_end_date AND v_cand_end >= p_start_date THEN
          RETURN QUERY SELECT
            v_rec.id,
            v_rec.name,
            v_cand_start,
            v_cand_end,
            v_rec.mode,
            (v_norm_type = ANY(v_rec.exempt_leave_types));
        END IF;
      END LOOP;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.check_blackout_overlap(DATE, DATE, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_blackout_overlap(DATE, DATE, TEXT) TO authenticated;

-- Hook blackout check into pre-insert trigger (0017 preserved verbatim + blackout guard on SUBMITTED)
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
    v_blk RECORD;
BEGIN
    IF NEW.status IS NULL OR NEW.status = 'PENDING' THEN
        NEW.status := 'SUBMITTED';
    ELSIF NEW.status NOT IN ('DRAFT', 'SUBMITTED') THEN
        RAISE EXCEPTION 'New leave applications must start in DRAFT or SUBMITTED status.';
    END IF;

    IF NEW.user_id IS NOT NULL THEN
        SELECT position, separation_status, is_active
        INTO v_pos, v_sep_status, v_is_active
        FROM public.profiles
        WHERE id = NEW.user_id;

        IF COALESCE(v_sep_status, 'Active') <> 'Active' OR COALESCE(v_is_active, TRUE) = FALSE THEN
            RAISE EXCEPTION 'Cannot file leave application for inactive or separated employee (%).', COALESCE(v_sep_status, 'Inactive');
        END IF;
    END IF;

    IF NEW.start_date IS NULL OR NEW.end_date IS NULL OR NEW.end_date < NEW.start_date THEN
        RAISE EXCEPTION 'End date (%) cannot be earlier than start date (%).', NEW.end_date, NEW.start_date;
    END IF;

    IF NEW.status = 'SUBMITTED' THEN
        SELECT ok, message INTO v_route_ok, v_route_msg
        FROM public.validate_leave_submission_routing(NEW.user_id);

        IF NOT COALESCE(v_route_ok, FALSE) THEN
            RAISE EXCEPTION '%', COALESCE(v_route_msg, 'No valid approver or supervisor is available to receive this application.');
        END IF;

        SELECT * INTO v_blk
        FROM public.check_blackout_overlap(NEW.start_date, NEW.end_date, NEW.leave_type)
        WHERE mode = 'hard_block' AND NOT is_exempt
        LIMIT 1;

        IF FOUND THEN
            RAISE EXCEPTION 'Leave filing blocked during peak/blackout period "%" (% to %).',
                v_blk.name, v_blk.occurrence_start, v_blk.occurrence_end;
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

-- Also enforce blackout periods when submitting a saved DRAFT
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
    v_blk RECORD;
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

    SELECT * INTO v_blk
    FROM public.check_blackout_overlap(v_app.start_date, v_app.end_date, v_app.leave_type)
    WHERE mode = 'hard_block' AND NOT is_exempt
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'Leave filing blocked during peak/blackout period "%" (% to %).',
            v_blk.name, v_blk.occurrence_start, v_blk.occurrence_end;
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
