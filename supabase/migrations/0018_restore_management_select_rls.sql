-- ==============================================================================
-- Migration: 0018_restore_management_select_rls.sql
-- Description:
--   Idempotently restores the management SELECT RLS policies for MHO_ADMIN and
--   MHO_HEAD on leave_applications, profiles, leave_balances, and audit_logs
--   so submitted staff leaves reflect immediately on Admin and Head dashboards,
--   Leave Monitor, and Approval Queue.
-- ==============================================================================

-- 1. leave_applications: Allow approved MHO_ADMIN and MHO_HEAD to view all leaves
DROP POLICY IF EXISTS "leave_applications_select_management" ON public.leave_applications;
CREATE POLICY "leave_applications_select_management"
ON public.leave_applications
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
);

-- 2. profiles: Allow approved MHO_ADMIN and MHO_HEAD to view employee directory
DROP POLICY IF EXISTS "profiles_select_management" ON public.profiles;
CREATE POLICY "profiles_select_management"
ON public.profiles
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
);

-- 3. leave_balances: Allow approved MHO_ADMIN and MHO_HEAD to view staff balances
DROP POLICY IF EXISTS "leave_balances_select_management" ON public.leave_balances;
CREATE POLICY "leave_balances_select_management"
ON public.leave_balances
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() IN ('MHO_ADMIN'::public.user_role, 'MHO_HEAD'::public.user_role)
);

-- 4. audit_logs: Allow approved MHO_HEAD to view audit trail
DROP POLICY IF EXISTS "audit_logs_select_mho_head" ON public.audit_logs;
CREATE POLICY "audit_logs_select_mho_head"
ON public.audit_logs
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() = 'MHO_HEAD'::public.user_role
);
