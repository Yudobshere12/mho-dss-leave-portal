import { useEffect, useState } from 'react'
import { supabase } from './supabase'

export interface SystemSettingsValues {
  office_name: string
  hrmo_name: string
  hrmo_title: string
  mho_name: string
  mho_title: string
  min_duty_staff: number
  license_validity_years: number
  license_alert_lead_days: number[]
  license_renewal_grace_working_days: number
  optional_retirement_age: number
  mandatory_retirement_age: number
  advance_notice_days: number
  understaffing_leave_types: string[]
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettingsValues = {
  office_name: 'Office of the Municipal Health',
  hrmo_name: 'Catherine C. Gatchalian',
  hrmo_title: 'MGDH I - HRMO',
  mho_name: 'Joanne Marie V. Dueñas',
  mho_title: 'Municipal Health Officer',
  min_duty_staff: 2,
  license_validity_years: 3,
  license_alert_lead_days: [90, 60, 30],
  license_renewal_grace_working_days: 10,
  optional_retirement_age: 60,
  mandatory_retirement_age: 65,
  advance_notice_days: 5,
  understaffing_leave_types: ['VL', 'FL', 'SPL', 'CTO'],
}

function parseNumberArray(raw: string, fallback: number[]): number[] {
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      const nums = parsed.map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0)
      if (nums.length > 0) return Array.from(new Set(nums)).sort((a, b) => b - a)
    }
  } catch {
    // Allow comma-separated fallback
    const nums = raw
      .split(',')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n) && n > 0)
    if (nums.length > 0) return Array.from(new Set(nums)).sort((a, b) => b - a)
  }
  return fallback
}

function parseStringArray(raw: string, fallback: string[]): string[] {
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      const vals = parsed.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
      if (vals.length > 0) return vals
    }
  } catch {
    // ignore malformed json
  }
  return fallback
}

export function useSystemSettings() {
  const [settings, setSettings] = useState<SystemSettingsValues>(DEFAULT_SYSTEM_SETTINGS)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let isMounted = true

    async function loadSettings() {
      try {
        const { data, error } = await supabase.from('system_settings').select('key, value')
        if (!error && data && data.length > 0 && isMounted) {
          const mapped = { ...DEFAULT_SYSTEM_SETTINGS }
          data.forEach((row) => {
            if (row.key === 'office_name') mapped.office_name = row.value
            if (row.key === 'hrmo_name') mapped.hrmo_name = row.value
            if (row.key === 'hrmo_title') mapped.hrmo_title = row.value
            if (row.key === 'mho_name') mapped.mho_name = row.value
            if (row.key === 'mho_title') mapped.mho_title = row.value
            if (row.key === 'min_duty_staff') mapped.min_duty_staff = parseInt(row.value, 10) || 2
            if (row.key === 'license_validity_years')
              mapped.license_validity_years = parseInt(row.value, 10) || 3
            if (row.key === 'license_alert_lead_days')
              mapped.license_alert_lead_days = parseNumberArray(
                row.value,
                DEFAULT_SYSTEM_SETTINGS.license_alert_lead_days
              )
            if (row.key === 'license_renewal_grace_working_days') {
              const parsed = parseInt(row.value, 10)
              mapped.license_renewal_grace_working_days = Number.isFinite(parsed) && parsed >= 0 ? parsed : 10
            }
            if (row.key === 'optional_retirement_age')
              mapped.optional_retirement_age = parseInt(row.value, 10) || 60
            if (row.key === 'mandatory_retirement_age')
              mapped.mandatory_retirement_age = parseInt(row.value, 10) || 65
            if (row.key === 'advance_notice_days')
              mapped.advance_notice_days = parseInt(row.value, 10) || 5
            if (row.key === 'understaffing_leave_types')
              mapped.understaffing_leave_types = parseStringArray(
                row.value,
                DEFAULT_SYSTEM_SETTINGS.understaffing_leave_types
              )
          })
          setSettings(mapped)
        }
      } catch (err) {
        console.warn('Failed to load system_settings from Supabase, using defaults:', err)
      } finally {
        if (isMounted) setIsLoading(false)
      }
    }

    loadSettings()
    return () => {
      isMounted = false
    }
  }, [])

  return { settings, isLoading }
}
