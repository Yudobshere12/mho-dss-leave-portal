import { useEffect, useState, useCallback } from 'react'
import { supabase } from './supabase'

export interface BarangayRecord {
  id: string
  name: string
  municipality: string
  unit_type?: 'Main MHO' | 'BHU'
  facility_name?: string | null
  authorized_slots?: number
  min_duty_staff?: number
  role_quotas?: Record<string, number>
}

export function isValidUuid(value: string | null | undefined): boolean {
  return Boolean(
    value &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim())
  )
}

export const EMPLOYMENT_STATUS_OPTIONS = [
  'Permanent',
  'Casual',
  'Job Order',
  'Contractual',
  'Co-Terminous',
] as const

export const FALLBACK_MANOLO_FORTICH_BARANGAYS: BarangayRecord[] = [
  { id: 'main-mho', name: 'Main MHO (Central Office)', municipality: 'Manolo Fortich', unit_type: 'Main MHO', facility_name: 'Manolo Fortich Municipal Health Office' },
  { id: 'brgy-01', name: 'Agusan Canyon', municipality: 'Manolo Fortich' },
  { id: 'brgy-02', name: 'Alae', municipality: 'Manolo Fortich' },
  { id: 'brgy-03', name: 'Dahilayan', municipality: 'Manolo Fortich' },
  { id: 'brgy-04', name: 'Dalirig', municipality: 'Manolo Fortich' },
  { id: 'brgy-05', name: 'Damilag', municipality: 'Manolo Fortich' },
  { id: 'brgy-06', name: 'Dicklum', municipality: 'Manolo Fortich' },
  { id: 'brgy-07', name: 'Guilang-guilang', municipality: 'Manolo Fortich' },
  { id: 'brgy-08', name: 'Kalugmanan', municipality: 'Manolo Fortich' },
  { id: 'brgy-09', name: 'Lindaban', municipality: 'Manolo Fortich' },
  { id: 'brgy-10', name: 'Lingion', municipality: 'Manolo Fortich' },
  { id: 'brgy-11', name: 'Lunocan', municipality: 'Manolo Fortich' },
  { id: 'brgy-12', name: 'Maluko', municipality: 'Manolo Fortich' },
  { id: 'brgy-13', name: 'Mambatangan', municipality: 'Manolo Fortich' },
  { id: 'brgy-14', name: 'Mampayag', municipality: 'Manolo Fortich' },
  { id: 'brgy-15', name: 'Mantibugao', municipality: 'Manolo Fortich' },
  { id: 'brgy-16', name: 'Minsuro', municipality: 'Manolo Fortich' },
  { id: 'brgy-17', name: 'San Miguel', municipality: 'Manolo Fortich' },
  { id: 'brgy-18', name: 'Sankanan', municipality: 'Manolo Fortich' },
  { id: 'brgy-19', name: 'Santiago', municipality: 'Manolo Fortich' },
  { id: 'brgy-20', name: 'Santo Niño', municipality: 'Manolo Fortich' },
  { id: 'brgy-21', name: 'Tankulan (Poblacion)', municipality: 'Manolo Fortich' },
  { id: 'brgy-22', name: 'Ticala', municipality: 'Manolo Fortich' },
]

export function useBarangays() {
  const [barangays, setBarangays] = useState<BarangayRecord[]>(FALLBACK_MANOLO_FORTICH_BARANGAYS)
  const [isLoading, setIsLoading] = useState(true)

  const refreshBarangays = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('barangays')
        .select('id, name, municipality, unit_type, facility_name, authorized_slots, min_duty_staff, role_quotas')
        .order('name', { ascending: true })

      if (!error && data && data.length > 0) {
        setBarangays(
          data.map((row) => ({
            id: row.id,
            name: row.name,
            municipality: row.municipality,
            unit_type: row.unit_type ?? 'BHU',
            facility_name: row.facility_name ?? null,
            authorized_slots: row.authorized_slots ?? 0,
            min_duty_staff: row.min_duty_staff ?? 1,
            role_quotas:
              row.role_quotas && typeof row.role_quotas === 'object' && !Array.isArray(row.role_quotas)
                ? (row.role_quotas as Record<string, number>)
                : {},
          }))
        )
      }
    } catch (err) {
      console.warn('Using fallback Manolo Fortich barangays list:', err)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshBarangays()
  }, [refreshBarangays])

  return { barangays, isLoading, refreshBarangays }
}
