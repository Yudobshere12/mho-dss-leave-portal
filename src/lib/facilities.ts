import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export interface FacilityRecord {
  id: string
  code: string
  name: string
  facility_type: string
  authorized_slots: number
  min_duty_staff: number
  role_quotas: Record<string, number>
  is_active: boolean
}

export const FALLBACK_MHO_FACILITIES: FacilityRecord[] = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    code: 'ADMIN_MHO',
    name: 'Admin (Municipal Health Office)',
    facility_type: 'Admin',
    authorized_slots: 12,
    min_duty_staff: 2,
    role_quotas: { Physician: 1, Nurse: 1, 'Admin/Support': 2 },
    is_active: true,
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    code: 'RHO_LYING_IN',
    name: 'RHO Lying-in',
    facility_type: 'Lying-in',
    authorized_slots: 6,
    min_duty_staff: 2,
    role_quotas: { Nurse: 1, Midwife: 2 },
    is_active: true,
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    code: 'SANKANAN_LYING_IN',
    name: 'Sankanan Lying-in',
    facility_type: 'Lying-in',
    authorized_slots: 6,
    min_duty_staff: 2,
    role_quotas: { Nurse: 1, Midwife: 2 },
    is_active: true,
  },
  {
    id: '20000000-0000-4000-8000-000000000004',
    code: 'RHO_ALAE',
    name: 'RHO Alae',
    facility_type: 'RHO',
    authorized_slots: 6,
    min_duty_staff: 2,
    role_quotas: { Nurse: 2, Midwife: 1 },
    is_active: true,
  },
  {
    id: '20000000-0000-4000-8000-000000000005',
    code: 'RHO_MALUKO',
    name: 'RHO Maluko',
    facility_type: 'RHO',
    authorized_slots: 6,
    min_duty_staff: 2,
    role_quotas: { Nurse: 2, Midwife: 1 },
    is_active: true,
  },
]

export function useFacilities() {
  const [facilities, setFacilities] = useState<FacilityRecord[]>(FALLBACK_MHO_FACILITIES)
  const [isLoading, setIsLoading] = useState(true)

  const refreshFacilities = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('facilities')
        .select('id, code, name, facility_type, authorized_slots, min_duty_staff, role_quotas, is_active')
        .eq('is_active', true)
        .order('name', { ascending: true })

      if (!error && data && data.length > 0) {
        setFacilities(
          data.map((row) => ({
            id: row.id,
            code: row.code,
            name: row.name,
            facility_type: row.facility_type,
            authorized_slots: row.authorized_slots ?? 0,
            min_duty_staff: row.min_duty_staff ?? 2,
            role_quotas:
              row.role_quotas && typeof row.role_quotas === 'object' && !Array.isArray(row.role_quotas)
                ? (row.role_quotas as Record<string, number>)
                : {},
            is_active: row.is_active ?? true,
          }))
        )
      }
    } catch (err) {
      console.warn('Using fallback MHO facilities list:', err)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshFacilities()
  }, [refreshFacilities])

  return { facilities, isLoading, refreshFacilities }
}
