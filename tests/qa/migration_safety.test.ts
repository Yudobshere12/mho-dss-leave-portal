import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'supabase', 'migrations')

describe('Migration security and lexicographical safety invariants', () => {
  it('orders 0020..0026 strictly after out-of-order 001_profiles.sql', () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
    const idx001 = files.indexOf('001_profiles.sql')
    expect(idx001).toBeGreaterThan(-1)
    for (const mig of [
      '0020_privacy_foundation_and_migration_order_fix.sql',
      '0021_employee_profile_and_id.sql',
      '0022_facilities_assignment.sql',
      '0023_prc_license_notifications.sql',
      '0024_retirement_and_separation.sql',
      '0025_events_and_peak_blackouts.sql',
      '0026_facility_role_understaffing_projection.sql',
      '0027_facility_names_and_license_window.sql',
      '0028_employment_history_and_separation_archive.sql',
    ]) {
      expect(files.indexOf(mig)).toBeGreaterThan(idx001)
    }
  })

  it('enables FORCE ROW LEVEL SECURITY on all new tables and updates confirmed Line-in facility names', () => {
    const m0020 = readFileSync(path.join(MIGRATIONS_DIR, '0020_privacy_foundation_and_migration_order_fix.sql'), 'utf8')
    const m0022 = readFileSync(path.join(MIGRATIONS_DIR, '0022_facilities_assignment.sql'), 'utf8')
    const m0023 = readFileSync(path.join(MIGRATIONS_DIR, '0023_prc_license_notifications.sql'), 'utf8')
    const m0025 = readFileSync(path.join(MIGRATIONS_DIR, '0025_events_and_peak_blackouts.sql'), 'utf8')
    const m0027 = readFileSync(path.join(MIGRATIONS_DIR, '0027_facility_names_and_license_window.sql'), 'utf8')
    const m0028 = readFileSync(path.join(MIGRATIONS_DIR, '0028_employment_history_and_separation_archive.sql'), 'utf8')

    expect(m0020).toContain('ALTER TABLE public.employee_private_details FORCE ROW LEVEL SECURITY')
    expect(m0022).toContain('ALTER TABLE public.facilities FORCE ROW LEVEL SECURITY')
    expect(m0023).toContain('ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY')
    expect(m0023).toContain('ALTER TABLE public.license_alert_dispatches FORCE ROW LEVEL SECURITY')
    expect(m0025).toContain('ALTER TABLE public.mho_events FORCE ROW LEVEL SECURITY')
    expect(m0025).toContain('ALTER TABLE public.peak_blackout_periods FORCE ROW LEVEL SECURITY')
    expect(m0028).toContain('ALTER TABLE public.employee_employment_history FORCE ROW LEVEL SECURITY')

    expect(m0022).toContain('Admin (Municipal Health Office)')
    expect(m0022).toContain('RHO Alae')
    expect(m0022).toContain('RHO Maluko')
    expect(m0027).toContain('RHO Line-in')
    expect(m0027).toContain('Sankanan Line-in')
    expect(m0027).toContain('license_renewal_grace_working_days')
  })
})
