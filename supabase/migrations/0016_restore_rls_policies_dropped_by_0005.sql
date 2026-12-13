-- ==============================================================================
-- Migration: 0016_restore_rls_policies_dropped_by_0005.sql
-- Description:
--   Restores narrow RLS policies from 0004_approval_rbac.sql that were implicitly
--   dropped by `DROP FUNCTION IF EXISTS public.current_role() CASCADE;` inside
--   0005_remove_lgu_hr.sql and never recreated in later migrations.
--   Specifically fixes MHO_ADMIN updates on public.profiles (e.g., barangay_id)
--   while preserving strict least-privilege (STAFF cannot update any profile).
-- ==============================================================================

-- 1. public.profiles: MHO_ADMIN only for direct UPDATE / DELETE
DROP POLICY IF EXISTS "profiles_update_mho_admin" ON public.profiles;
CREATE POLICY "profiles_update_mho_admin"
ON public.profiles
FOR UPDATE
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
)
WITH CHECK (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
);

DROP POLICY IF EXISTS "profiles_delete_mho_admin" ON public.profiles;
CREATE POLICY "profiles_delete_mho_admin"
ON public.profiles
FOR DELETE
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
);

-- 2. public.leave_applications: Restore STAFF own SELECT policy
DROP POLICY IF EXISTS "leave_applications_select_staff" ON public.leave_applications;
CREATE POLICY "leave_applications_select_staff"
ON public.leave_applications
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() = 'STAFF'::public.user_role AND
    user_id = auth.uid()
);

-- 3. public.leave_balances: Restore STAFF own SELECT & MHO_ADMIN UPDATE policies
DROP POLICY IF EXISTS "leave_balances_select_staff" ON public.leave_balances;
CREATE POLICY "leave_balances_select_staff"
ON public.leave_balances
FOR SELECT
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() = 'STAFF'::public.user_role AND
    user_id = auth.uid()
);

DROP POLICY IF EXISTS "leave_balances_update_mho_admin" ON public.leave_balances;
CREATE POLICY "leave_balances_update_mho_admin"
ON public.leave_balances
FOR UPDATE
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
)
WITH CHECK (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
);

-- 4. public.system_settings: Restore MHO_ADMIN write policies
DROP POLICY IF EXISTS "system_settings_insert_mho_admin" ON public.system_settings;
CREATE POLICY "system_settings_insert_mho_admin"
ON public.system_settings
FOR INSERT
TO authenticated
WITH CHECK (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
);

DROP POLICY IF EXISTS "system_settings_update_mho_admin" ON public.system_settings;
CREATE POLICY "system_settings_update_mho_admin"
ON public.system_settings
FOR UPDATE
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
)
WITH CHECK (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
);

DROP POLICY IF EXISTS "system_settings_delete_mho_admin" ON public.system_settings;
CREATE POLICY "system_settings_delete_mho_admin"
ON public.system_settings
FOR DELETE
TO authenticated
USING (
    public.is_approved() AND
    public.current_role() = 'MHO_ADMIN'::public.user_role
);
