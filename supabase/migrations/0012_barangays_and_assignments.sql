-- ==============================================================================
-- Migration: 0012_barangays_and_assignments.sql
-- Description: Seed the 22 barangays of Manolo Fortich, Bukidnon, add barangay
--              assignment + employment metadata to profiles, RLS policies, and
--              RPC for MHO_ADMIN / MHO_HEAD to assign/edit/reassign personnel.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Barangays Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.barangays (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    municipality TEXT NOT NULL DEFAULT 'Manolo Fortich',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE (name, municipality)
);

-- Seed official 22 barangays of Manolo Fortich, Bukidnon
INSERT INTO public.barangays (name, municipality)
VALUES
    ('Agusan Canyon', 'Manolo Fortich'),
    ('Alae', 'Manolo Fortich'),
    ('Dahilayan', 'Manolo Fortich'),
    ('Dalirig', 'Manolo Fortich'),
    ('Damilag', 'Manolo Fortich'),
    ('Dicklum', 'Manolo Fortich'),
    ('Guilang-guilang', 'Manolo Fortich'),
    ('Kalugmanan', 'Manolo Fortich'),
    ('Lindaban', 'Manolo Fortich'),
    ('Lingion', 'Manolo Fortich'),
    ('Lunocan', 'Manolo Fortich'),
    ('Maluko', 'Manolo Fortich'),
    ('Mambatangan', 'Manolo Fortich'),
    ('Mampayag', 'Manolo Fortich'),
    ('Mantibugao', 'Manolo Fortich'),
    ('Minsuro', 'Manolo Fortich'),
    ('San Miguel', 'Manolo Fortich'),
    ('Sankanan', 'Manolo Fortich'),
    ('Santiago', 'Manolo Fortich'),
    ('Santo Niño', 'Manolo Fortich'),
    ('Tankulan (Poblacion)', 'Manolo Fortich'),
    ('Ticala', 'Manolo Fortich')
ON CONFLICT (name, municipality) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 2. RLS for public.barangays
-- ------------------------------------------------------------------------------
ALTER TABLE public.barangays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barangays FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.barangays FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.barangays TO authenticated;
GRANT ALL ON public.barangays TO service_role;

DROP POLICY IF EXISTS "barangays_select_approved" ON public.barangays;
CREATE POLICY "barangays_select_approved"
ON public.barangays
FOR SELECT
TO authenticated
USING (public.is_approved());

DROP POLICY IF EXISTS "barangays_manage_mho" ON public.barangays;
CREATE POLICY "barangays_manage_mho"
ON public.barangays
FOR ALL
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
-- 3. Extend public.profiles with barangay assignment and personnel info
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS barangay_id UUID REFERENCES public.barangays(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS employment_status TEXT NOT NULL DEFAULT 'Permanent',
    ADD COLUMN IF NOT EXISTS contact_number TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_employment_status_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_employment_status_check
            CHECK (employment_status IN ('Permanent', 'Casual', 'Job Order', 'Contractual', 'Co-Terminous'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_barangay_id ON public.profiles(barangay_id);

-- ------------------------------------------------------------------------------
-- 4. RPC: update_personnel_assignment (MHO_ADMIN & MHO_HEAD)
-- Allows MHO Head and MHO Admin to assign/edit/reassign employee barangay,
-- position/designation, employment status, and contact number safely.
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

REVOKE ALL ON FUNCTION public.update_personnel_assignment(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_personnel_assignment(UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;
