-- ==============================================================================
-- 0020_privacy_foundation_and_migration_order_fix.sql
-- Slice 1: Database-enforced NDA field privacy (RA 10173) & migration-order fix
--
-- Conflict Check against 0001..0018 & 001_profiles.sql:
-- - Numbered 0020 so lexicographical execution runs AFTER 001_profiles.sql ('2' > '1').
-- - Re-drops stray 001_profiles.sql policies and restores 0010 pending handle_new_user().
-- - Adds new table public.employee_private_details (no existing table with this name).
-- - Drops profiles_select_supervisor_or_delegate (0013) so STAFF supervisors/OICs cannot
--   bypass field-level privacy via direct SELECT * on public.profiles; replaces workflow
--   directory lookup with public.get_safe_personnel_directory().
-- - Replaces trg_func_record_audit() compatibly (same signature, 0017 DELETE FK fix kept)
--   while redacting sensitive PII columns across audit_logs.
--
-- Reversal Note:
--   DROP TRIGGER IF EXISTS trg_audit_employee_private_details ON public.employee_private_details;
--   DROP FUNCTION IF EXISTS public.get_safe_personnel_directory();
--   DROP TABLE IF EXISTS public.employee_private_details;
-- ==============================================================================

-- 1. Neutralize stray 001_profiles.sql effects on clean db reset
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;

-- Ensure pending/denied/approved users can still read ONLY their own row on profiles
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
ON public.profiles FOR SELECT TO authenticated
USING (id = auth.uid());

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, role, status)
  VALUES (
    NEW.id,
    COALESCE(
      NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
      split_part(COALESCE(NEW.email, 'User'), '@', 1)
    ),
    NEW.email,
    'STAFF'::public.user_role,
    'pending'::public.user_status
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.leave_balances (user_id, vacation_credits, sick_credits, emergency_credits)
  VALUES (NEW.id, 15.00, 15.00, 5.00)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- 2. Strict NDA confidential table for home address & date of birth
-- Accessible ONLY to the owner, MHO_ADMIN, and MHO_HEAD (never STAFF supervisors or OIC delegates).
CREATE TABLE IF NOT EXISTS public.employee_private_details (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  home_address TEXT,
  date_of_birth DATE CHECK (
    date_of_birth IS NULL
    OR (date_of_birth >= DATE '1930-01-01' AND date_of_birth <= CURRENT_DATE)
  ),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.employee_private_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_private_details FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "private_details_select_authorized" ON public.employee_private_details;
CREATE POLICY "private_details_select_authorized"
ON public.employee_private_details
FOR SELECT
TO authenticated
USING (
  public.is_approved()
  AND (
    user_id = auth.uid()
    OR public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
  )
);

DROP POLICY IF EXISTS "private_details_write_admin" ON public.employee_private_details;
CREATE POLICY "private_details_write_admin"
ON public.employee_private_details
FOR ALL
TO authenticated
USING (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
)
WITH CHECK (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
);

-- 3. Remove coworker PII exposure via direct SELECT on public.profiles
-- Keeps profiles_select_own, profiles_select_staff, and profiles_select_management (MHO_ADMIN/MHO_HEAD).
DROP POLICY IF EXISTS "profiles_select_supervisor_or_delegate" ON public.profiles;

-- 4. Safe coworker directory function (returns masked/omitted PII for STAFF, supervisors & OIC delegates)
CREATE OR REPLACE FUNCTION public.get_safe_personnel_directory()
RETURNS TABLE (
  id UUID,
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

-- 5. Harden audit trigger to redact all confidential PII fields across old_values / new_values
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
    v_sensitive_keys CONSTANT TEXT[] := ARRAY[
        'monthly_salary',
        'contact_number',
        'email',
        'license_number',
        'home_address',
        'date_of_birth'
    ];
BEGIN
    v_actor_id := auth.uid();

    IF TG_OP = 'INSERT' THEN
        v_new := to_jsonb(NEW);
        v_record_id := COALESCE(v_new->>'id', v_new->>'user_id', v_new->>'key', v_new->>'code');
        FOREACH v_key IN ARRAY v_sensitive_keys LOOP
            IF v_new ? v_key AND v_new -> v_key IS DISTINCT FROM 'null'::jsonb THEN
                v_new := jsonb_set(v_new, ARRAY[v_key], '"[REDACTED]"'::jsonb, true);
            END IF;
        END LOOP;
        v_action := UPPER(TG_TABLE_NAME || '_INSERT');
        v_desc := FORMAT('Inserted record %s in %s.', COALESCE(v_record_id, '?'), TG_TABLE_NAME);

    ELSIF TG_OP = 'DELETE' THEN
        v_old := to_jsonb(OLD);
        v_record_id := COALESCE(v_old->>'id', v_old->>'user_id', v_old->>'key', v_old->>'code');
        FOREACH v_key IN ARRAY v_sensitive_keys LOOP
            IF v_old ? v_key AND v_old -> v_key IS DISTINCT FROM 'null'::jsonb THEN
                v_old := jsonb_set(v_old, ARRAY[v_key], '"[REDACTED]"'::jsonb, true);
            END IF;
        END LOOP;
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
                IF v_key = ANY(v_sensitive_keys) THEN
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

    -- Avoid FK failure on audit_logs_user_id_fkey when deleting a user/profile row
    IF TG_OP = 'DELETE' AND TG_TABLE_NAME IN ('profiles', 'leave_balances', 'employee_compensation', 'employee_private_details') THEN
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

DROP TRIGGER IF EXISTS trg_audit_employee_private_details ON public.employee_private_details;
CREATE TRIGGER trg_audit_employee_private_details
AFTER INSERT OR UPDATE OR DELETE ON public.employee_private_details
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();
