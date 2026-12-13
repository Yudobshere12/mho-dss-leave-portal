-- ==============================================================================
-- Migration: 0015_comprehensive_audit_and_privacy.sql
-- Description:
--   1. Comprehensive audit trail for every record modification (who, what, when)
--      across profiles, leave_applications, leave_balances, employee_compensation,
--      system_settings, leave_types, approval_delegations, and barangays.
--   2. RA 10173 (Data Privacy Act of 2012) redaction of salary values in audit logs,
--      consent recording RPC (accept_privacy_notice), and export/privacy audit RPC.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Extend public.audit_logs with structured diff columns
-- ------------------------------------------------------------------------------
ALTER TABLE public.audit_logs
    ADD COLUMN IF NOT EXISTS actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS table_name TEXT,
    ADD COLUMN IF NOT EXISTS record_id TEXT,
    ADD COLUMN IF NOT EXISTS operation TEXT,
    ADD COLUMN IF NOT EXISTS old_values JSONB,
    ADD COLUMN IF NOT EXISTS new_values JSONB,
    ADD COLUMN IF NOT EXISTS changed_fields TEXT[];

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id ON public.audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_name ON public.audit_logs(table_name);
CREATE INDEX IF NOT EXISTS idx_audit_logs_operation ON public.audit_logs(operation);

-- ------------------------------------------------------------------------------
-- 2. Generic Record Modification Audit Trigger Function
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_func_record_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor_id UUID;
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

        -- Skip no-op updates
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
        COALESCE(v_actor_id, NULLIF(COALESCE(to_jsonb(NEW)->>'user_id', to_jsonb(OLD)->>'user_id'), '')::uuid),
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

-- Remove old single-purpose leave status trigger to avoid duplicate rows
DROP TRIGGER IF EXISTS trg_leave_status_update ON public.leave_applications;
DROP TRIGGER IF EXISTS trg_after_leave_status_update ON public.leave_applications;

-- Attach comprehensive record audit triggers across all domain tables
DROP TRIGGER IF EXISTS trg_audit_profiles ON public.profiles;
CREATE TRIGGER trg_audit_profiles
AFTER INSERT OR UPDATE OR DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

DROP TRIGGER IF EXISTS trg_audit_leave_applications ON public.leave_applications;
CREATE TRIGGER trg_audit_leave_applications
AFTER INSERT OR UPDATE OR DELETE ON public.leave_applications
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

DROP TRIGGER IF EXISTS trg_audit_leave_balances ON public.leave_balances;
CREATE TRIGGER trg_audit_leave_balances
AFTER INSERT OR UPDATE OR DELETE ON public.leave_balances
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

DROP TRIGGER IF EXISTS trg_audit_employee_compensation ON public.employee_compensation;
CREATE TRIGGER trg_audit_employee_compensation
AFTER INSERT OR UPDATE OR DELETE ON public.employee_compensation
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

DROP TRIGGER IF EXISTS trg_audit_system_settings ON public.system_settings;
CREATE TRIGGER trg_audit_system_settings
AFTER INSERT OR UPDATE OR DELETE ON public.system_settings
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

DROP TRIGGER IF EXISTS trg_audit_leave_types ON public.leave_types;
CREATE TRIGGER trg_audit_leave_types
AFTER INSERT OR UPDATE OR DELETE ON public.leave_types
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

DROP TRIGGER IF EXISTS trg_audit_approval_delegations ON public.approval_delegations;
CREATE TRIGGER trg_audit_approval_delegations
AFTER INSERT OR UPDATE OR DELETE ON public.approval_delegations
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

DROP TRIGGER IF EXISTS trg_audit_barangays ON public.barangays;
CREATE TRIGGER trg_audit_barangays
AFTER INSERT OR UPDATE OR DELETE ON public.barangays
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();

-- ------------------------------------------------------------------------------
-- 3. RA 10173 Privacy Consent & Audit Logging RPCs
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_privacy_notice()
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
    v_now TIMESTAMPTZ;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    v_now := timezone('utc'::text, now());

    UPDATE public.profiles
    SET privacy_accepted_at = COALESCE(privacy_accepted_at, v_now),
        updated_at = v_now
    WHERE id = v_caller_id;

    INSERT INTO public.audit_logs (
        user_id, actor_id, action_type, table_name, record_id, operation, description, ip_address, created_at
    )
    VALUES (
        v_caller_id,
        v_caller_id,
        'RA10173_PRIVACY_CONSENT',
        'profiles',
        v_caller_id::text,
        'RPC',
        'Employee acknowledged RA 10173 Data Privacy Act of 2012 notice.',
        'server/rls',
        v_now
    );

    RETURN v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_privacy_notice() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_privacy_notice() TO authenticated;

CREATE OR REPLACE FUNCTION public.log_data_privacy_event(
    p_action_type TEXT,
    p_description TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller_id UUID;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_approved() THEN
        RAISE EXCEPTION 'Access denied: Account not approved.';
    END IF;

    INSERT INTO public.audit_logs (
        user_id, actor_id, action_type, table_name, record_id, operation, description, ip_address, created_at
    )
    VALUES (
        v_caller_id,
        v_caller_id,
        COALESCE(NULLIF(TRIM(p_action_type), ''), 'DATA_ACCESS_EVENT'),
        'audit_logs',
        v_caller_id::text,
        'EXPORT',
        COALESCE(NULLIF(TRIM(p_description), ''), 'Sensitive data export or view action.'),
        'server/rls',
        timezone('utc'::text, now())
    );
END;
$$;

REVOKE ALL ON FUNCTION public.log_data_privacy_event(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_data_privacy_event(TEXT, TEXT) TO authenticated;
