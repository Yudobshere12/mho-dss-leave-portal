import { describe, it, expect } from 'vitest'
import {
  inferStaffCadre,
  isPlantillaStatus,
  hasPaidLeaveEntitlement,
  getLicenseStatus,
  analyzeStaffMixImbalance,
  computeFacilityVacancies,
} from './workforce'
import type { Database } from '../types/database.types'

type Profile = Database['public']['Tables']['profiles']['Row']

function makeProfile(overrides: Partial<Profile>): Profile {
  return {
    id: 'u-1',
    full_name: 'Test Employee',
    email: 'test@mho.gov.ph',
    role: 'STAFF',
    status: 'approved',
    position: 'Staff Nurse II',
    employment_status: 'Permanent',
    staff_cadre: 'Nurse',
    separation_status: 'Active',
    vacation_credits: 15,
    sick_credits: 15,
    emergency_credits: 5,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('workforce utilities', () => {
  it('infers staff cadres accurately from positions', () => {
    expect(inferStaffCadre('Municipal Health Officer')).toBe('Physician')
    expect(inferStaffCadre('Staff Nurse II')).toBe('Nurse')
    expect(inferStaffCadre('Rural Health Midwife I')).toBe('Midwife')
    expect(inferStaffCadre('Medical Technologist I')).toBe('MedTech')
    expect(inferStaffCadre('Administrative Officer V')).toBe('Admin/Support')
    expect(inferStaffCadre('Unknown Role', 'Physician')).toBe('Physician')
  })

  it('distinguishes plantilla vs contractual/job-order leave entitlement', () => {
    expect(isPlantillaStatus('Permanent')).toBe(true)
    expect(isPlantillaStatus('Co-Terminous')).toBe(true)
    expect(isPlantillaStatus('Casual')).toBe(false)
    expect(isPlantillaStatus('Contractual')).toBe(false)
    expect(isPlantillaStatus('Job Order')).toBe(false)

    expect(hasPaidLeaveEntitlement('Permanent')).toBe(true)
    expect(hasPaidLeaveEntitlement('Casual')).toBe(true)
    expect(hasPaidLeaveEntitlement('Contractual')).toBe(false)
    expect(hasPaidLeaveEntitlement('Job Order')).toBe(false)
  })

  it('evaluates professional license expiry and flags expired/expiring licenses', () => {
    expect(getLicenseStatus(null, '2026-12-13').status).toBe('not_applicable')
    expect(getLicenseStatus('2026-12-01', '2026-12-13')).toMatchObject({
      status: 'expired',
      restrictDeployment: true,
    })
    expect(getLicenseStatus('2026-12-25', '2026-12-13')).toMatchObject({
      status: 'expiring_soon',
      restrictDeployment: false,
      daysRemaining: 12,
    })
    expect(getLicenseStatus('2027-06-01', '2026-12-13')).toMatchObject({
      status: 'valid',
      restrictDeployment: false,
    })
  })

  it('flags staff-mix imbalance when nurses are present with zero midwives', () => {
    const employees = [
      makeProfile({ id: 'n1', position: 'Staff Nurse II', staff_cadre: 'Nurse' }),
      makeProfile({ id: 'n2', position: 'Staff Nurse I', staff_cadre: 'Nurse' }),
    ]
    const alerts = analyzeStaffMixImbalance(employees)
    expect(alerts.some((a) => a.message.includes('0 Midwives'))).toBe(true)
  })

  it('excludes retired/terminated employees from facility vacancy fill counts', () => {
    const employees = [
      makeProfile({ id: 'a1', separation_status: 'Active', is_active: true }),
      makeProfile({ id: 'r1', separation_status: 'Retired', is_active: false }),
      makeProfile({ id: 't1', separation_status: 'Terminated', is_active: false }),
    ]
    const summary = computeFacilityVacancies(
      { authorized_slots: 3, role_quotas: {} },
      employees
    )
    expect(summary.filledCount).toBe(1)
    expect(summary.vacantCount).toBe(2)
  })
})
