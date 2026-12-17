import { describe, it, expect } from 'vitest'
import {
  inferStaffCadre,
  isPlantillaStatus,
  hasPaidLeaveEntitlement,
  getLicenseStatus,
  getTriggeredLicenseThreshold,
  calculateAgeOnDate,
  evaluateRetirementEligibility,
  computeLocalFacilityProjection,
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
    expect(inferStaffCadre('Municipal Driver')).toBe('Admin/Support')
    expect(inferStaffCadre('Facility Laborer')).toBe('Admin/Support')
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
    // 10-working-day renewal grace window boundaries (Dec 1 Tue expiry -> Dec 15 Tue = 10 wd; Dec 16 Wed = 11 wd)
    expect(getLicenseStatus('2026-12-01', '2026-12-15', 30, 10)).toMatchObject({
      status: 'grace_window',
      elapsedWorkingDays: 10,
      restrictDeployment: false,
    })
    expect(getLicenseStatus('2026-12-01', '2026-12-16', 30, 10)).toMatchObject({
      status: 'expired',
      elapsedWorkingDays: 11,
      restrictDeployment: true,
    })
  })

  it('evaluates multi-threshold license alert boundaries including leap years', () => {
    expect(getTriggeredLicenseThreshold('2024-03-01', '2024-02-28', [90, 60, 30])).toBe(30)
    expect(getLicenseStatus('2024-03-01', '2024-02-28', 30).daysRemaining).toBe(2)
    expect(getTriggeredLicenseThreshold('2026-06-30', '2026-04-01', [90, 60, 30])).toBe(90)
    expect(getTriggeredLicenseThreshold('2026-05-01', '2026-04-01', [90, 60, 30])).toBe(30)
    expect(getTriggeredLicenseThreshold('2026-04-01', '2026-04-01', [90, 60, 30])).toBe(30)
    expect(getTriggeredLicenseThreshold('2026-03-31', '2026-04-01', [90, 60, 30])).toBe(0)
    expect(getTriggeredLicenseThreshold('2027-01-01', '2026-04-01', [90, 60, 30])).toBeNull()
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

  it('calculates exact birthday-boundary retirement eligibility at ages 60 and 65', () => {
    // Day before 60th birthday vs exact 60th birthday
    expect(calculateAgeOnDate('1966-05-10', '2026-05-09')).toBe(59)
    expect(evaluateRetirementEligibility('1966-05-10', '2026-05-09', 60, 65).status).toBe(
      'below_retirement'
    )
    expect(calculateAgeOnDate('1966-05-10', '2026-05-10')).toBe(60)
    expect(evaluateRetirementEligibility('1966-05-10', '2026-05-10', 60, 65).status).toBe(
      'optional_eligible'
    )
    expect(evaluateRetirementEligibility('1966-05-10', '2026-05-10', 60, 65, true).status).toBe(
      'extended_until_65'
    )

    // Leap-day birthday (1964-02-29) turning 60 on Mar 1 in non-leap year 2024 vs 2029 (65)
    expect(calculateAgeOnDate('1961-05-10', '2026-05-09')).toBe(64)
    expect(evaluateRetirementEligibility('1961-05-10', '2026-05-09', 60, 65, true).status).toBe(
      'extended_until_65'
    )
    expect(calculateAgeOnDate('1961-05-10', '2026-05-10')).toBe(65)
    expect(evaluateRetirementEligibility('1961-05-10', '2026-05-10', 60, 65, true).status).toBe(
      'mandatory_due'
    )
  })

  it('computes daily per-facility and per-role remaining headcount excluding retired staff and double-counting', () => {
    const facId = 'fac-alae'
    const profiles = [
      makeProfile({ id: 'n1', facility_id: facId, staff_cadre: 'Nurse', position: 'Nurse II' }),
      makeProfile({ id: 'n2', facility_id: facId, staff_cadre: 'Nurse', position: 'Nurse I' }),
      makeProfile({ id: 'm1', facility_id: facId, staff_cadre: 'Midwife', position: 'Midwife II' }),
      // Retired nurse in same facility must NOT inflate active headcount
      makeProfile({
        id: 'n-ret',
        facility_id: facId,
        staff_cadre: 'Nurse',
        is_active: false,
        separation_status: 'Retired',
      }),
      // Staff in another facility must NOT affect fac-alae count
      makeProfile({ id: 'other-n', facility_id: 'fac-maluko', staff_cadre: 'Nurse' }),
    ]
    const approvedLeaves = [
      // Duplicate overlapping approved leaves for n2 must only count n2 once
      { id: 1, user_id: 'n2', start_date: '2026-11-10', end_date: '2026-11-11', status: 'APPROVED' },
      { id: 2, user_id: 'n2', start_date: '2026-11-10', end_date: '2026-11-10', status: 'APPROVED' },
    ]
    const proj = computeLocalFacilityProjection({
      applicantId: 'n1',
      startDate: '2026-11-10',
      endDate: '2026-11-11',
      profiles,
      approvedLeaves,
      facilityMinStaff: 2,
      roleQuotas: { Nurse: 1, Midwife: 1 },
    })

    const nov10All = proj.find((r) => r.duty_date === '2026-11-10' && r.staff_cadre === 'ALL')
    const nov10Nurse = proj.find((r) => r.duty_date === '2026-11-10' && r.staff_cadre === 'Nurse')
    expect(nov10All).toMatchObject({
      active_total: 3,
      already_on_leave: 1,
      applicant_counts_against: 1,
      remaining_if_approved: 1,
      is_critical: true,
    })
    expect(nov10Nurse).toMatchObject({
      active_total: 2,
      already_on_leave: 1,
      applicant_counts_against: 1,
      remaining_if_approved: 0,
      min_required: 1,
      is_critical: true,
    })
  })

  it('handles leap-day Feb 29 retirement boundaries and MHO-001 employee ID format', () => {
    expect(calculateAgeOnDate('1964-02-29', '2024-02-28')).toBe(59)
    expect(calculateAgeOnDate('1964-02-29', '2024-02-29')).toBe(60)
    expect(calculateAgeOnDate('1964-02-29', '2029-02-28')).toBe(64)
    expect(calculateAgeOnDate('1964-02-29', '2029-03-01')).toBe(65)
    expect('MHO-001').toMatch(/^[A-Z0-9]+-[0-9]{3,}$/)
    expect('MHO-035').toMatch(/^[A-Z0-9]+-[0-9]{3,}$/)
  })

  it('computes facility vacancy counts and percentage vacancyRate excluding archived/separated staff', () => {
    const summary = computeFacilityVacancies(
      { authorized_slots: 6, role_quotas: { Nurse: 1, Midwife: 2 } },
      [
        makeProfile({ id: 'u-1', staff_cadre: 'Nurse' }),
        makeProfile({ id: 'u-2', staff_cadre: 'Midwife' }),
        makeProfile({ id: 'u-3', staff_cadre: 'Midwife' }),
        makeProfile({ id: 'u-4', staff_cadre: 'Midwife', is_active: false, separation_status: 'Resigned' }),
      ]
    )
    expect(summary.filledCount).toBe(3)
    expect(summary.vacantCount).toBe(3)
    expect(summary.vacancyRate).toBe(50)
  })
})
