-- ==============================================================================
-- 0028_employment_history_and_separation_archive.sql
-- Purpose:
--   1. Add separation_category & non-destructive is_archived flag on profiles.
--   2. Create public.employee_employment_history (with FORCE RLS) to track
--      longitudinal employment transitions (COS/JO -> Regular, position
--      promotions, facility transfers, retirement extensions, separations).
--   3. Attach automatic history-recording trigger + audit trigger, and keep
--      separated records non-destructively archived (is_active=FALSE, is_archived=TRUE).
--
-- Conflict Check against 0001..0027:
--   - No existing separation_category or is_archived column on public.profiles.
--   - No existing public.employee_employment_history table or trigger.
--   - Reuses existing separation_status, separation_date, separation_reason (0014),
--     facility_id (0022), and trg_func_record_audit() (0020).
--
-- Reversal Note:
--   DROP TRIGGER IF EXISTS trg_audit_employee_employment_history ON public.employee_employment_history;
--   DROP TRIGGER IF EXISTS trg_record_employment_history ON public.profiles;
--   DROP FUNCTION IF EXISTS public.trg_func_record_employment_history();
--   DROP TABLE IF EXISTS public.employee_employment_history;
--   ALTER TABLE public.profiles DROP COLUMN IF EXISTS is_archived, DROP COLUMN IF EXISTS separation_category;
-- ==============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS separation_category TEXT NOT NULL DEFAULT 'Active',
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_separation_category_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_separation_category_check
      CHECK (
        separation_category IN (
          'Active',
          'Optional Retirement',
          'Mandatory Retirement',
          'Resignation',
          'End of Contract',
          'Administrative Offense / Termination',
          'Other'
        )
      );
  END IF;
END $$;

-- Safe backfill for already-separated rows
UPDATE public.profiles
SET
  is_archived = (COALESCE(separation_status, 'Active') <> 'Active'),
  separation_category = CASE
    WHEN separation_status = 'Retired' THEN 'Optional Retirement'
    WHEN separation_status = 'Terminated' THEN 'Administrative Offense / Termination'
    WHEN separation_status = 'Resigned' THEN 'Resignation'
    ELSE 'Active'
  END
WHERE separation_status IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.employee_employment_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'HIRED',
      'STATUS_CHANGE',
      'TRANSFER',
      'PROMOTION',
      'EXTENSION',
      'SEPARATION',
      'REACTIVATION'
    )
  ),
  previous_employment_status TEXT,
  new_employment_status TEXT,
  previous_position TEXT,
  new_position TEXT,
  previous_facility_id UUID REFERENCES public.facilities(id) ON DELETE SET NULL,
  new_facility_id UUID REFERENCES public.facilities(id) ON DELETE SET NULL,
  effective_date DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Manila')::date,
  notes TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_emp_history_user_date
  ON public.employee_employment_history (user_id, effective_date DESC, id DESC);

ALTER TABLE public.employee_employment_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_employment_history FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.employee_employment_history FROM anon, public;
GRANT SELECT, INSERT ON public.employee_employment_history TO authenticated;
GRANT ALL ON public.employee_employment_history TO service_role;

DROP POLICY IF EXISTS "emp_history_select_authorized" ON public.employee_employment_history;
CREATE POLICY "emp_history_select_authorized"
ON public.employee_employment_history
FOR SELECT
TO authenticated
USING (
  public.is_approved()
  AND (
    user_id = auth.uid()
    OR public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
  )
);

DROP POLICY IF EXISTS "emp_history_insert_admin" ON public.employee_employment_history;
CREATE POLICY "emp_history_insert_admin"
ON public.employee_employment_history
FOR INSERT
TO authenticated
WITH CHECK (
  public.is_approved()
  AND public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
);

-- Seed initial timeline baseline for existing accounts (idempotent)
INSERT INTO public.employee_employment_history (
  user_id,
  event_type,
  new_employment_status,
  new_position,
  new_facility_id,
  effective_date,
  notes
)
SELECT
  p.id,
  'HIRED',
  p.employment_status,
  p.position,
  p.facility_id,
  (p.created_at AT TIME ZONE 'Asia/Manila')::date,
  'Initial employment record baseline'
FROM public.profiles p
WHERE NOT EXISTS (
  SELECT 1 FROM public.employee_employment_history h WHERE h.user_id = p.id
);

-- Keep archival flag synchronized in separation trigger (0024 extension)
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
    NEW.is_archived := TRUE;
    IF NEW.separation_date IS NULL THEN
      NEW.separation_date := v_today;
    END IF;
    IF COALESCE(NEW.separation_category, 'Active') = 'Active' THEN
      NEW.separation_category := CASE
        WHEN NEW.separation_status = 'Retired' THEN 'Optional Retirement'
        WHEN NEW.separation_status = 'Terminated' THEN 'Administrative Offense / Termination'
        WHEN NEW.separation_status = 'Resigned' THEN 'Resignation'
        ELSE 'Other'
      END;
    END IF;
  ELSE
    NEW.is_archived := FALSE;
    NEW.separation_category := 'Active';
  END IF;

  IF COALESCE(OLD.separation_status, 'Active') = 'Active'
     AND COALESCE(NEW.separation_status, 'Active') <> 'Active' THEN

    UPDATE public.approval_delegations
    SET revoked_at = timezone('utc'::text, now())
    WHERE revoked_at IS NULL
      AND (delegate_id = NEW.id OR delegator_id = NEW.id);

    UPDATE public.profiles
    SET supervisor_id = NULL,
        updated_at = timezone('utc'::text, now())
    WHERE supervisor_id = NEW.id;

    UPDATE public.leave_applications
    SET status = 'CANCELLED',
        admin_remarks = CONCAT(
          COALESCE(NULLIF(TRIM(admin_remarks), '') || ' | ', ''),
          FORMAT('Auto-cancelled: employee marked %s effective %s.', NEW.separation_status, v_eff_date)
        )
    WHERE user_id = NEW.id
      AND status IN ('DRAFT', 'SUBMITTED', 'RECOMMENDED', 'NOT_RECOMMENDED', 'PENDING')
      AND end_date >= v_eff_date;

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

-- Trigger to record employment timeline events automatically on INSERT/UPDATE
CREATE OR REPLACE FUNCTION public.trg_func_record_employment_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.employee_employment_history (
      user_id, event_type, new_employment_status, new_position, new_facility_id,
      effective_date, notes, recorded_by
    )
    VALUES (
      NEW.id, 'HIRED', NEW.employment_status, NEW.position, NEW.facility_id,
      v_today, 'Account created in MHO Leave DSS Portal', auth.uid()
    );
    RETURN NEW;
  END IF;

  IF OLD.employment_status IS DISTINCT FROM NEW.employment_status THEN
    INSERT INTO public.employee_employment_history (
      user_id, event_type, previous_employment_status, new_employment_status,
      previous_position, new_position, effective_date, notes, recorded_by
    )
    VALUES (
      NEW.id, 'STATUS_CHANGE', OLD.employment_status, NEW.employment_status,
      OLD.position, NEW.position, v_today,
      FORMAT('Employment category updated from %s to %s', COALESCE(OLD.employment_status, 'Unset'), COALESCE(NEW.employment_status, 'Unset')),
      auth.uid()
    );
  END IF;

  IF OLD.position IS DISTINCT FROM NEW.position THEN
    INSERT INTO public.employee_employment_history (
      user_id, event_type, previous_position, new_position, effective_date, notes, recorded_by
    )
    VALUES (
      NEW.id, 'PROMOTION', OLD.position, NEW.position, v_today,
      FORMAT('Position updated from %s to %s', COALESCE(OLD.position, 'Unassigned'), COALESCE(NEW.position, 'Unassigned')),
      auth.uid()
    );
  END IF;

  IF OLD.facility_id IS DISTINCT FROM NEW.facility_id THEN
    INSERT INTO public.employee_employment_history (
      user_id, event_type, previous_facility_id, new_facility_id, effective_date, notes, recorded_by
    )
    VALUES (
      NEW.id, 'TRANSFER', OLD.facility_id, NEW.facility_id, v_today,
      'Assigned facility updated by authorized MHO administrator', auth.uid()
    );
  END IF;

  IF COALESCE(OLD.service_extended_until_65, FALSE) = FALSE
     AND COALESCE(NEW.service_extended_until_65, FALSE) = TRUE THEN
    INSERT INTO public.employee_employment_history (
      user_id, event_type, effective_date, notes, recorded_by
    )
    VALUES (
      NEW.id, 'EXTENSION', v_today,
      COALESCE(NULLIF(TRIM(NEW.service_extension_note), ''), 'Optional retirement service extended until mandatory age 65'),
      auth.uid()
    );
  END IF;

  IF COALESCE(OLD.separation_status, 'Active') IS DISTINCT FROM COALESCE(NEW.separation_status, 'Active') THEN
    INSERT INTO public.employee_employment_history (
      user_id, event_type, effective_date, notes, recorded_by
    )
    VALUES (
      NEW.id,
      CASE WHEN COALESCE(NEW.separation_status, 'Active') = 'Active' THEN 'REACTIVATION' ELSE 'SEPARATION' END,
      COALESCE(NEW.separation_date, v_today),
      CASE
        WHEN COALESCE(NEW.separation_status, 'Active') = 'Active'
        THEN 'Account reactivated and restored from archive'
        ELSE FORMAT('%s (%s)', NEW.separation_status, COALESCE(NEW.separation_category, 'Other'))
      END,
      auth.uid()
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_record_employment_history ON public.profiles;
CREATE TRIGGER trg_record_employment_history
AFTER INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_employment_history();

-- Attach audit trigger to employment history table cleanly
DROP TRIGGER IF EXISTS trg_audit_employee_employment_history ON public.employee_employment_history;
CREATE TRIGGER trg_audit_employee_employment_history
AFTER INSERT OR UPDATE OR DELETE ON public.employee_employment_history
FOR EACH ROW EXECUTE FUNCTION public.trg_func_record_audit();
