import React, { createContext, useContext, useState, useEffect, useCallback } from 'react'
import type { Database } from '../types/database.types'
import { useAuth } from './AuthContext'
import { supabase } from '../lib/supabase'

export type Profile = Database['public']['Tables']['profiles']['Row']

export const FALLBACK_PROFILES: Profile[] = [
  {
    id: 'a0000000-0000-0000-0000-000000000001',
    full_name: 'Dr. Maria Clara Salcedo',
    email: 'head@mho.gov.ph',
    role: 'MHO_HEAD',
    status: 'approved',
    position: 'Municipal Health Officer',
    vacation_credits: 15.0,
    sick_credits: 15.0,
    emergency_credits: 5.0,
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'a0000000-0000-0000-0000-000000000002',
    full_name: 'Roberto Gomez',
    email: 'admin@mho.gov.ph',
    role: 'MHO_ADMIN',
    status: 'approved',
    position: 'Administrative Officer V',
    vacation_credits: 15.0,
    sick_credits: 15.0,
    emergency_credits: 5.0,
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'a0000000-0000-0000-0000-000000000004',
    full_name: 'Juan dela Cruz',
    email: 'staff1@mho.gov.ph',
    role: 'STAFF',
    status: 'approved',
    position: 'Staff Nurse II',
    vacation_credits: 12.0,
    sick_credits: 15.0,
    emergency_credits: 5.0,
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'a0000000-0000-0000-0000-000000000005',
    full_name: 'Maria Santos',
    email: 'staff2@mho.gov.ph',
    role: 'STAFF',
    status: 'approved',
    position: 'Rural Health Midwife I',
    vacation_credits: 15.0,
    sick_credits: 13.0,
    emergency_credits: 5.0,
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'a0000000-0000-0000-0000-000000000006',
    full_name: 'Antonio Luna',
    email: 'staff3@mho.gov.ph',
    role: 'STAFF',
    status: 'approved',
    position: 'Medical Technologist I',
    vacation_credits: 15.0,
    sick_credits: 15.0,
    emergency_credits: 5.0,
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
]

interface DevRoleContextType {
  currentUser: Profile
  availableProfiles: Profile[]
  setCurrentUser: (user: Profile) => void
  refreshProfiles: () => Promise<void>
  isLoading: boolean
}

const DevRoleContext = createContext<DevRoleContextType | undefined>(undefined)

const LOCAL_STORAGE_KEY = 'mho_dss_dev_acting_user_id'

export const DevRoleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { profile: authProfile, user: authUser, role: authRole, status: authStatus, loading: authLoading } = useAuth()
  const [availableProfiles, setAvailableProfiles] = useState<Profile[]>(FALLBACK_PROFILES)
  const [isFetchingProfiles, setIsFetchingProfiles] = useState<boolean>(false)
  const [devSimulatedUser, setDevSimulatedUser] = useState<Profile | null>(null)

  const approvedUserId = authUser?.id || authProfile?.id
  const effectiveStatus = authStatus || authProfile?.status
  const effectiveRole = authRole || authProfile?.role
  const canLoadDirectory = Boolean(approvedUserId) && effectiveStatus === 'approved'
  const isMhoManagement = effectiveRole === 'MHO_ADMIN' || effectiveRole === 'MHO_HEAD'

  // Fetch profiles (full rows only for MHO_ADMIN / MHO_HEAD; masked safe directory for STAFF/supervisors/OIC)
  const fetchProfiles = useCallback(async () => {
    if (!canLoadDirectory) {
      setAvailableProfiles(FALLBACK_PROFILES)
      return
    }

    setIsFetchingProfiles(true)
    try {
      let profilesData: Profile[] = []
      if (isMhoManagement) {
        const { data, error: pe } = await supabase
          .from('profiles')
          .select('*')
          .order('full_name')
        if (pe || !data || data.length === 0) return
        profilesData = data
      } else {
        const { data: safeRows, error: se } = await supabase.rpc('get_safe_personnel_directory')
        if (!se && Array.isArray(safeRows) && safeRows.length > 0) {
          profilesData = safeRows.map((row) => {
            if (authProfile && row.id === authProfile.id) {
              return authProfile
            }
            return {
              id: row.id,
              employee_id: row.employee_id,
              full_name: row.full_name,
              email: row.email_masked ?? '',
              role: row.role,
              status: row.status,
              position: row.position,
              staff_cadre: (row.staff_cadre as Profile['staff_cadre']) ?? 'Other',
              employment_status: row.employment_status ?? 'Permanent',
              facility_id: row.facility_id,
              barangay_id: row.barangay_id,
              supervisor_id: row.supervisor_id,
              separation_status: (row.separation_status as Profile['separation_status']) ?? 'Active',
              is_active: row.is_active,
              contact_number: row.contact_number_masked,
              license_number: null,
              license_expiry_date: row.license_expiry_date,
              vacation_credits: 0,
              sick_credits: 0,
              emergency_credits: 0,
              created_at: authProfile?.created_at ?? new Date().toISOString(),
              updated_at: authProfile?.updated_at ?? new Date().toISOString(),
            }
          })
        } else if (authProfile) {
          profilesData = [authProfile]
        }
      }

      if (profilesData.length === 0) return

      // Fetch leave balances (RLS scopes STAFF to own row)
      const { data: balanceData } = await supabase
        .from('leave_balances')
        .select('user_id, vacation_credits, sick_credits, emergency_credits')

      const balanceMap = new Map<string, { vacation: number; sick: number; emergency: number }>()
      if (balanceData) {
        for (const b of balanceData) {
          balanceMap.set(b.user_id, {
            vacation: Number(b.vacation_credits),
            sick: Number(b.sick_credits),
            emergency: Number(b.emergency_credits),
          })
        }
      }

      const merged = profilesData.map((p) => {
        const bal = balanceMap.get(p.id)
        return bal
          ? {
              ...p,
              vacation_credits: bal.vacation,
              sick_credits: bal.sick,
              emergency_credits: bal.emergency,
            }
          : p
      })

      setAvailableProfiles(merged)
    } catch (err) {
      console.warn('Failed to fetch real profiles in DevRoleContext:', err)
    } finally {
      setIsFetchingProfiles(false)
    }
  }, [canLoadDirectory, isMhoManagement, authProfile])

  useEffect(() => {
    fetchProfiles()
  }, [fetchProfiles, approvedUserId, effectiveStatus])

  // In development, check if developer manually chose a simulated user in localStorage
  useEffect(() => {
    if (import.meta.env.DEV) {
      const savedId = localStorage.getItem(LOCAL_STORAGE_KEY)
      if (savedId) {
        const found = FALLBACK_PROFILES.find((p) => p.id === savedId)
        if (found) {
          setDevSimulatedUser(found)
        }
      }
    }
  }, [])

  // Production or when real authenticated profile exists: Real profile drives the user role!
  // In DEV: allows simulated user only if explicit dev setting was saved and no real session,
  // or user selects one in dev mode.
  const resolvedCurrentUser: Profile =
    authProfile ??
    (import.meta.env.DEV && devSimulatedUser ? devSimulatedUser : FALLBACK_PROFILES[0])

  const setCurrentUser = (user: Profile) => {
    if (import.meta.env.DEV) {
      setDevSimulatedUser(user)
      localStorage.setItem(LOCAL_STORAGE_KEY, user.id)
    }
  }

  return (
    <DevRoleContext.Provider
      value={{
        currentUser: resolvedCurrentUser,
        availableProfiles,
        setCurrentUser,
        refreshProfiles: fetchProfiles,
        isLoading: authLoading || isFetchingProfiles,
      }}
    >
      {children}
    </DevRoleContext.Provider>
  )
}

export function useDevRole() {
  const context = useContext(DevRoleContext)
  if (!context) {
    throw new Error('useDevRole must be used within a DevRoleProvider')
  }
  return context
}
