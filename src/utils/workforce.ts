import type { Database, SeparationStatus, StaffCadre } from '../types/database.types'
import type { BarangayRecord } from '../lib/barangays'
import { countWeekdays } from './weekday'

type Profile = Database['public']['Tables']['profiles']['Row']

export const STAFF_CADRE_OPTIONS: StaffCadre[] = [
  'Physician',
  'Nurse',
  'Midwife',
  'MedTech',
  'Admin/Support',
  'Other',
]

export const SEPARATION_STATUS_OPTIONS: SeparationStatus[] = [
  'Active',
  'Retired',
  'Terminated',
  'Resigned',
]

export const LICENSE_TYPE_OPTIONS = [
  'PRC - RN (Nurse)',
  'PRC - RM (Midwife)',
  'PRC - MD (Physician)',
  'PRC - RMT (MedTech)',
  'PRC - RPh (Pharmacist)',
  'CSC Eligibility',
  'Other',
] as const

export interface LicenseCheckResult {
  status: 'valid' | 'expiring_soon' | 'grace_window' | 'expired' | 'not_applicable'
  label: string
  daysRemaining: number | null
  elapsedWorkingDays?: number
  graceWorkingDays?: number
  restrictDeployment: boolean
}

export interface StaffMixImbalanceAlert {
  severity: 'warning' | 'critical'
  message: string
  cadreCounts: Record<StaffCadre, number>
}

export interface FacilityVacancySummary {
  authorizedSlots: number
  filledCount: number
  vacantCount: number
  vacancyRate: number
  overfilledCount: number
  cadreCounts: Record<StaffCadre, number>
  imbalances: StaffMixImbalanceAlert[]
}

/** Infer a standard clinical/support cadre from an explicit field or position title. */
export function inferStaffCadre(
  position: string | null | undefined,
  explicitCadre?: string | null
): StaffCadre {
  if (
    explicitCadre &&
    STAFF_CADRE_OPTIONS.includes(explicitCadre as StaffCadre) &&
    explicitCadre !== 'Other'
  ) {
    return explicitCadre as StaffCadre
  }

  const pos = (position || '').toLowerCase()
  if (/(physician|doctor|medical officer|municipal health officer|\bmho\b|dentist)/i.test(pos)) return 'Physician'
  if (/(nurse|\brn\b)/i.test(pos)) return 'Nurse'
  if (/(midwife|\brm\b)/i.test(pos)) return 'Midwife'
  if (/(medtech|medical technologist|laboratory|\blab\b|pharmacist)/i.test(pos)) return 'MedTech'
  if (/(admin|clerk|driver|laborer|utility|encoder|aide|administrative)/i.test(pos)) return 'Admin/Support'
  return (explicitCadre as StaffCadre) || 'Other'
}

/** Return true for Plantilla / Regular appointments (Permanent or Co-Terminous). */
export function isPlantillaStatus(employmentStatus: string | null | undefined): boolean {
  const normalized = (employmentStatus || 'Permanent').trim()
  return normalized === 'Permanent' || normalized === 'Co-Terminous'
}

/** Return true when the employment category is eligible to accrue standard paid VL/SL credits. */
export function hasPaidLeaveEntitlement(employmentStatus: string | null | undefined): boolean {
  const normalized = (employmentStatus || 'Permanent').trim()
  return normalized === 'Permanent' || normalized === 'Co-Terminous' || normalized === 'Casual'
}

/** Return true when an employee is active and not Retired/Terminated/Resigned. */
export function isActiveEmployed(profile: Pick<Profile, 'is_active' | 'separation_status'>): boolean {
  const sep = profile.separation_status || 'Active'
  return Boolean(profile.is_active) && sep === 'Active'
}

export const LICENSE_WARNING_WINDOW_DAYS = 30
export const DEFAULT_LICENSE_LEAD_DAYS = [90, 60, 30]
export const DEFAULT_LICENSE_RENEWAL_GRACE_WORKING_DAYS = 10

function addDaysIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.slice(0, 10).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

/** Evaluate professional license expiration against todayIso (YYYY-MM-DD). */
export function getLicenseStatus(
  expiryDate: string | null | undefined,
  todayIso: string,
  warningWindowDays = LICENSE_WARNING_WINDOW_DAYS,
  graceWorkingDays = 0
): LicenseCheckResult {
  if (!expiryDate || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    return {
      status: 'not_applicable',
      label: 'No License Expiry',
      daysRemaining: null,
      restrictDeployment: false,
    }
  }

  const exp = new Date(`${expiryDate}T00:00:00Z`).getTime()
  const today = new Date(`${todayIso.slice(0, 10)}T00:00:00Z`).getTime()
  const daysRemaining = Math.round((exp - today) / (1000 * 60 * 60 * 24))

  if (daysRemaining < 0) {
    const nextDay = addDaysIso(expiryDate, 1)
    const elapsedWorkingDays = countWeekdays(nextDay, todayIso.slice(0, 10))
    if (graceWorkingDays > 0 && elapsedWorkingDays <= graceWorkingDays) {
      return {
        status: 'grace_window',
        label: `Renewal Window (${elapsedWorkingDays}/${graceWorkingDays} wd)`,
        daysRemaining,
        elapsedWorkingDays,
        graceWorkingDays,
        restrictDeployment: false,
      }
    }
    return {
      status: 'expired',
      label: `Expired (${Math.abs(daysRemaining)}d ago)`,
      daysRemaining,
      elapsedWorkingDays,
      graceWorkingDays,
      restrictDeployment: true,
    }
  }
  if (daysRemaining <= warningWindowDays) {
    return {
      status: 'expiring_soon',
      label: daysRemaining === 0 ? 'Expires Today' : `Expiring in ${daysRemaining}d`,
      daysRemaining,
      restrictDeployment: false,
    }
  }
  return {
    status: 'valid',
    label: 'Valid License',
    daysRemaining,
    restrictDeployment: false,
  }
}

/** Return the tightest crossed lead-time threshold (or 0 if expired) matching SQL logic. */
export function getTriggeredLicenseThreshold(
  expiryDate: string | null | undefined,
  todayIso: string,
  leadDays: number[] = DEFAULT_LICENSE_LEAD_DAYS
): number | null {
  const check = getLicenseStatus(expiryDate, todayIso, Math.max(0, ...leadDays))
  if (check.daysRemaining === null) return null
  if (check.daysRemaining < 0) return 0
  const crossed = leadDays
    .filter((d) => d > 0 && check.daysRemaining! <= d)
    .sort((a, b) => a - b)
  return crossed.length > 0 ? crossed[0] : null
}

/** Compute exact completed age in years on refDate (YYYY-MM-DD), handling Feb 29 birthdays cleanly. */
export function calculateAgeOnDate(
  dateOfBirth: string | null | undefined,
  refDateIso: string
): number | null {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null
  if (!refDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(refDateIso)) return null
  const [by, bm, bd] = dateOfBirth.split('-').map(Number)
  const [ry, rm, rd] = refDateIso.slice(0, 10).split('-').map(Number)
  if (ry < by || (ry === by && (rm < bm || (rm === bm && rd < bd)))) return null

  let age = ry - by
  if (rm < bm || (rm === bm && rd < bd)) {
    age -= 1
  }
  return age
}

export interface RetirementEvaluation {
  age: number | null
  status: 'unknown' | 'below_retirement' | 'optional_eligible' | 'extended_until_65' | 'mandatory_due'
  label: string
}

/** Evaluate optional (default 60) vs mandatory (default 65) retirement eligibility. */
export function evaluateRetirementEligibility(
  dateOfBirth: string | null | undefined,
  todayIso: string,
  optionalAge = 60,
  mandatoryAge = 65,
  extendedUntil65 = false
): RetirementEvaluation {
  const age = calculateAgeOnDate(dateOfBirth, todayIso)
  if (age === null) {
    return { age: null, status: 'unknown', label: 'DOB Not Recorded' }
  }
  if (age >= mandatoryAge) {
    return {
      age,
      status: 'mandatory_due',
      label: `Age ${age} — Mandatory Retirement (${mandatoryAge}+)`,
    }
  }
  if (age >= optionalAge) {
    if (extendedUntil65) {
      return {
        age,
        status: 'extended_until_65',
        label: `Age ${age} — Extended until ${mandatoryAge}`,
      }
    }
    return {
      age,
      status: 'optional_eligible',
      label: `Age ${age} — Eligible for Optional Retirement (${optionalAge}+)`,
    }
  }
  return { age, status: 'below_retirement', label: `Age ${age}` }
}

export interface HeadcountProjectionInput {
  applicantId: string
  startDate: string
  endDate: string
  excludeLeaveId?: number | null
  profiles: Profile[]
  approvedLeaves: Array<{
    id: number
    user_id: string | null
    start_date: string
    end_date: string
    status: string
  }>
  facilityMinStaff?: number
  roleQuotas?: Record<string, number>
}

export interface LocalHeadcountRow {
  duty_date: string
  staff_cadre: string
  active_total: number
  already_on_leave: number
  applicant_counts_against: number
  remaining_if_approved: number
  min_required: number
  is_critical: boolean
}

/** Deterministic daily facility/role headcount calculation matching SQL get_facility_staffing_projection. */
export function computeLocalFacilityProjection(input: HeadcountProjectionInput): LocalHeadcountRow[] {
  const {
    applicantId,
    startDate,
    endDate,
    excludeLeaveId = null,
    profiles,
    approvedLeaves,
    facilityMinStaff = 2,
    roleQuotas = {},
  } = input

  if (!startDate || !endDate || endDate < startDate) return []
  const applicant = profiles.find((p) => p.id === applicantId)
  const facId = applicant?.facility_id ?? null

  const cohort = profiles.filter((p) => {
    if (!isActiveEmployed(p) || p.status !== 'approved') return false
    return facId ? p.facility_id === facId : p.role === 'STAFF'
  })

  const cadres = Array.from(
    new Set([
      ...Object.keys(roleQuotas),
      ...cohort.map((p) => inferStaffCadre(p.position, p.staff_cadre)),
    ])
  ).sort()

  const rows: LocalHeadcountRow[] = []
  const cur = new Date(`${startDate}T00:00:00Z`)
  const end = new Date(`${endDate}T00:00:00Z`)

  while (cur <= end) {
    const dayIso = cur.toISOString().slice(0, 10)
    const activeOnLeaveIds = new Set(
      approvedLeaves
        .filter(
          (la) =>
            la.status === 'APPROVED' &&
            la.user_id !== null &&
            la.user_id !== applicantId &&
            (excludeLeaveId === null || la.id !== excludeLeaveId) &&
            la.start_date <= dayIso &&
            la.end_date >= dayIso &&
            cohort.some((c) => c.id === la.user_id)
        )
        .map((la) => la.user_id as string)
    )

    const applicantInCohort = cohort.some((c) => c.id === applicantId) ? 1 : 0
    const allRemaining = Math.max(0, cohort.length - activeOnLeaveIds.size - applicantInCohort)
    rows.push({
      duty_date: dayIso,
      staff_cadre: 'ALL',
      active_total: cohort.length,
      already_on_leave: activeOnLeaveIds.size,
      applicant_counts_against: applicantInCohort,
      remaining_if_approved: allRemaining,
      min_required: facilityMinStaff,
      is_critical: cohort.length > 0 && allRemaining < facilityMinStaff,
    })

    for (const cadre of cadres) {
      const cadreCohort = cohort.filter((p) => inferStaffCadre(p.position, p.staff_cadre) === cadre)
      const cadreOnLeave = cadreCohort.filter((p) => activeOnLeaveIds.has(p.id)).length
      const appInCadre =
        applicant && applicantInCohort === 1 && inferStaffCadre(applicant.position, applicant.staff_cadre) === cadre
          ? 1
          : 0
      const cadreMin = roleQuotas[cadre] ?? 0
      const cadreRemaining = Math.max(0, cadreCohort.length - cadreOnLeave - appInCadre)
      rows.push({
        duty_date: dayIso,
        staff_cadre: cadre,
        active_total: cadreCohort.length,
        already_on_leave: cadreOnLeave,
        applicant_counts_against: appInCadre,
        remaining_if_approved: cadreRemaining,
        min_required: cadreMin,
        is_critical: cadreMin > 0 && cadreCohort.length > 0 && cadreRemaining < cadreMin,
      })
    }

    cur.setUTCDate(cur.getUTCDate() + 1)
  }

  return rows
}

/** Initialize zeroed counts for all cadres. */
export function createEmptyCadreCounts(): Record<StaffCadre, number> {
  return {
    Physician: 0,
    Nurse: 0,
    Midwife: 0,
    MedTech: 0,
    'Admin/Support': 0,
    Other: 0,
  }
}

/**
 * Analyze staff-mix imbalance within a facility/barangay.
 * Flags clinical coverage gaps such as >= 2 nurses with 0 midwives,
 * or missing required role quotas when configured on the facility.
 */
export function analyzeStaffMixImbalance(
  employees: Profile[],
  onLeaveUserIds: Set<string> = new Set(),
  roleQuotas: Record<string, number> = {}
): StaffMixImbalanceAlert[] {
  const cadreCounts = createEmptyCadreCounts()
  const onDutyCounts = createEmptyCadreCounts()

  for (const emp of employees) {
    if (!isActiveEmployed(emp)) continue
    const cadre = inferStaffCadre(emp.position, emp.staff_cadre)
    cadreCounts[cadre]++
    if (!onLeaveUserIds.has(emp.id)) {
      onDutyCounts[cadre]++
    }
  }

  const alerts: StaffMixImbalanceAlert[] = []
  const totalActive = Object.values(cadreCounts).reduce((a, b) => a + b, 0)
  const totalOnDuty = Object.values(onDutyCounts).reduce((a, b) => a + b, 0)

  if (totalActive === 0) return alerts

  // Check explicit facility role quotas if configured
  for (const [cadre, required] of Object.entries(roleQuotas)) {
    if (required > 0 && STAFF_CADRE_OPTIONS.includes(cadre as StaffCadre)) {
      const present = onDutyCounts[cadre as StaffCadre]
      if (present < required) {
        alerts.push({
          severity: present === 0 ? 'critical' : 'warning',
          message: `${cadre} shortage: ${present} on duty vs. ${required} required quota.`,
          cadreCounts: onDutyCounts,
        })
      }
    }
  }

  // Heuristic clinical staff-mix check: Nurses vs Midwives concentration
  if (onDutyCounts.Nurse >= 2 && onDutyCounts.Midwife === 0 && cadreCounts.Midwife === 0) {
    alerts.push({
      severity: 'warning',
      message: `Staff-mix imbalance: ${onDutyCounts.Nurse} Nurses assigned with 0 Midwives in facility.`,
      cadreCounts: onDutyCounts,
    })
  } else if (onDutyCounts.Nurse >= 1 && cadreCounts.Midwife > 0 && onDutyCounts.Midwife === 0) {
    alerts.push({
      severity: 'critical',
      message: `On-duty mix imbalance: All assigned Midwives are on leave while ${onDutyCounts.Nurse} Nurse(s) remain.`,
      cadreCounts: onDutyCounts,
    })
  }

  // All clinical personnel out leaving only Admin/Support
  const clinicalOnDuty =
    onDutyCounts.Physician + onDutyCounts.Nurse + onDutyCounts.Midwife + onDutyCounts.MedTech
  if (totalOnDuty > 0 && clinicalOnDuty === 0 && onDutyCounts['Admin/Support'] > 0) {
    alerts.push({
      severity: 'critical',
      message: `No clinical personnel on duty (${onDutyCounts['Admin/Support']} Admin/Support only).`,
      cadreCounts: onDutyCounts,
    })
  }

  return alerts
}

/** Compute per-facility vacancies, active counts, cadre distribution, and mix alerts. */
export function computeFacilityVacancies(
  barangay: Pick<BarangayRecord, 'authorized_slots' | 'role_quotas'> | null,
  employees: Profile[],
  onLeaveUserIds: Set<string> = new Set()
): FacilityVacancySummary {
  const cadreCounts = createEmptyCadreCounts()
  let filledCount = 0

  for (const emp of employees) {
    if (!isActiveEmployed(emp)) continue
    filledCount++
    const cadre = inferStaffCadre(emp.position, emp.staff_cadre)
    cadreCounts[cadre]++
  }

  const authorizedSlots = Math.max(0, barangay?.authorized_slots ?? 0)
  const vacantCount = authorizedSlots > 0 ? Math.max(0, authorizedSlots - filledCount) : 0
  const vacancyRate =
    authorizedSlots > 0 ? Math.round((vacantCount / authorizedSlots) * 1000) / 10 : 0
  const overfilledCount = authorizedSlots > 0 ? Math.max(0, filledCount - authorizedSlots) : 0
  const imbalances = analyzeStaffMixImbalance(employees, onLeaveUserIds, barangay?.role_quotas ?? {})

  return {
    authorizedSlots,
    filledCount,
    vacantCount,
    vacancyRate,
    overfilledCount,
    cadreCounts,
    imbalances,
  }
}
