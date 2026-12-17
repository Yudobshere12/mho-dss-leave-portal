-- ==============================================================================
-- 0023_prc_license_notifications.sql
-- Slice 4: Configurable 3-year PRC license cycle, lead times (90/60/30d),
--          notifications table, idempotent threshold dispatch log, and daily runner.
--
-- Conflict Check against 0001..0022:
-- - No existing notifications or license_alert_dispatches tables exist.
-- - Reuses profiles.license_number, profiles.license_type, profiles.license_expiry_date (0014).
--
-- Reversal Note:
--   DROP FUNCTION IF EXISTS public.run_daily_workforce_maintenance();
--   DROP FUNCTION IF EXISTS public.generate_prc_license_alerts(DATE);
--   DROP TABLE IF EXISTS public.license_alert_dispatches;
--   DROP TABLE IF EXISTS public.notifications;
-- ==============================================================================

INSERT INTO public.system_settings (key, value, description)
VALUES
  ('license_validity_years', '3', 'Standard PRC license validity cycle in years'),
  ('license_alert_lead_days', '[90,60,30]', 'JSON array of days before license expiry when alerts trigger'),
  ('last_workforce_maintenance_date', '', 'Last Asia/Manila date when daily license/retirement maintenance ran')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.notifications (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('LICENSE_EXPIRY', 'RETIREMENT', 'LEAVE', 'SYSTEM')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications (user_id, is_read, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_select_owner" ON public.notifications;
CREATE POLICY "notifications_select_owner"
ON public.notifications
FOR SELECT
TO authenticated
USING (public.is_approved() AND user_id = auth.uid());

DROP POLICY IF EXISTS "notifications_update_owner_read" ON public.notifications;
CREATE POLICY "notifications_update_owner_read"
ON public.notifications
FOR UPDATE
TO authenticated
USING (public.is_approved() AND user_id = auth.uid())
WITH CHECK (public.is_approved() AND user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.license_alert_dispatches (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  license_expiry_date DATE NOT NULL,
  threshold_days INTEGER NOT NULL,
  notified_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  UNIQUE (user_id, license_expiry_date, threshold_days)
);

ALTER TABLE public.license_alert_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_alert_dispatches FORCE ROW LEVEL SECURITY;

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
  v_thresholds INTEGER[];
  v_emp RECORD;
  v_days_left INTEGER;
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

  -- Always include 0 (expired) as tightest threshold alongside configured lead times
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
      v_title := 'PRC License Expired';
      v_msg := FORMAT(
        '%s (%s) expired on %s (%s day(s) ago). Coordinate PRC renewal with MHO Admin immediately.',
        v_emp.full_name,
        COALESCE(v_emp.license_type, 'Professional License'),
        v_emp.license_expiry_date,
        ABS(v_days_left)
      );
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

    -- Notify employee once + active approved MHO_ADMIN and MHO_HEAD once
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

REVOKE ALL ON FUNCTION public.generate_prc_license_alerts(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_prc_license_alerts(DATE) TO authenticated;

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

  INSERT INTO public.system_settings (key, value)
  VALUES ('last_workforce_maintenance_date', v_today::TEXT)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = timezone('utc'::text, now());

  RETURN jsonb_build_object('skipped', false, 'date', v_today, 'license_alerts', v_lic_count);
END;
$$;

REVOKE ALL ON FUNCTION public.run_daily_workforce_maintenance() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_daily_workforce_maintenance() TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('mho_daily_license_alerts');
    PERFORM cron.schedule('mho_daily_license_alerts', '5 0 * * *', 'SELECT public.generate_prc_license_alerts();');
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;
