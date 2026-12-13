import { normalizeLeaveStatus } from '../lib/leaveStatus'

export interface PeakLoadApplicationInput {
  start_date: string
  end_date: string
  working_days?: number | null
  total_days?: number | null
  status: string
}

export interface MonthlyLoadPoint {
  monthIndex: number // 0-11
  monthLabel: string
  applicationsCount: number
  workingDaysRequested: number
  peakConcurrentStaffOff: number
  congestionRatio: number
  isCriticalMonth: boolean
}

export interface PeakLoadAnalysis {
  months: MonthlyLoadPoint[]
  peakMonth: MonthlyLoadPoint
  yearEndLoadCount: number
  yearEndPeakConcurrent: number
  totalEvaluatedApps: number
  isAssumptionBased: boolean
  assumptions: string[]
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Default seasonal distribution weights (Nov/Dec elevated for year-end leave) used ONLY when real data is sparse
const DEFAULT_SEASONAL_WEIGHTS = [0.06, 0.05, 0.06, 0.08, 0.09, 0.06, 0.06, 0.07, 0.06, 0.08, 0.13, 0.20]

function enumerateDaysInRange(startIso: string, endIso: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) return []
  const start = new Date(`${startIso}T00:00:00Z`)
  const end = new Date(`${endIso}T00:00:00Z`)
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return []

  const dates: string[] = []
  const cur = new Date(start)
  let safety = 0
  while (cur <= end && safety < 366) {
    dates.push(cur.toISOString().slice(0, 10))
    cur.setUTCDate(cur.getUTCDate() + 1)
    safety++
  }
  return dates
}

/**
 * Compute monthly leave demand and peak concurrent absences from real application records.
 * When fewer than 3 distinct months have real leave records, supplements with an explicit,
 * clearly marked assumption-based year-end projection so staffing limits remain transparent.
 */
export function analyzePeakLoad(
  applications: PeakLoadApplicationInput[],
  totalActiveStaff: number,
  minDutyStaff: number
): PeakLoadAnalysis {
  const safeStaff = Math.max(1, totalActiveStaff)
  const safeMin = Math.max(0, minDutyStaff)

  const relevantApps = applications.filter((app) => {
    const st = normalizeLeaveStatus(app.status)
    return st === 'APPROVED' || st === 'SUBMITTED' || st === 'RECOMMENDED'
  })

  const appCounts = new Array<number>(12).fill(0)
  const dayCounts = new Array<number>(12).fill(0)
  const dailyConcurrent = new Map<string, number>()

  for (const app of relevantApps) {
    const startMonth = parseInt(app.start_date.slice(5, 7), 10) - 1
    if (startMonth >= 0 && startMonth < 12) {
      appCounts[startMonth]++
      dayCounts[startMonth] += Number(app.working_days ?? app.total_days ?? 1)
    }
    for (const day of enumerateDaysInRange(app.start_date, app.end_date)) {
      dailyConcurrent.set(day, (dailyConcurrent.get(day) ?? 0) + 1)
    }
  }

  const peakConcurrentPerMonth = new Array<number>(12).fill(0)
  for (const [isoDay, count] of dailyConcurrent.entries()) {
    const m = parseInt(isoDay.slice(5, 7), 10) - 1
    if (m >= 0 && m < 12 && count > peakConcurrentPerMonth[m]) {
      peakConcurrentPerMonth[m] = count
    }
  }

  const activeMonths = appCounts.filter((c) => c > 0).length
  const isAssumptionBased = activeMonths < 3
  const assumptions: string[] = []

  if (isAssumptionBased) {
    assumptions.push(
      `Real dataset covers ${activeMonths} month(s) (${relevantApps.length} active/approved request(s)); monthly projection uses explicit baseline assumptions.`
    )
    assumptions.push(
      `Assumes ${safeStaff} active staff each utilize ~12–15 leave days/year with 33% of annual filings clustered in Nov–Dec (year-end forced/vacation leave).`
    )
    assumptions.push(
      `Minimum on-duty staffing threshold = ${safeMin} personnel (remaining available = active staff - concurrent leave).`
    )

    const estimatedAnnualApps = Math.max(relevantApps.length, safeStaff * 2)
    for (let m = 0; m < 12; m++) {
      if (appCounts[m] === 0) {
        const projectedApps = Math.max(1, Math.round(estimatedAnnualApps * DEFAULT_SEASONAL_WEIGHTS[m]))
        appCounts[m] = projectedApps
        dayCounts[m] = projectedApps * 3
        peakConcurrentPerMonth[m] = Math.min(
          safeStaff,
          Math.max(1, Math.ceil(projectedApps * (m >= 10 ? 0.45 : 0.25)))
        )
      }
    }
  } else {
    assumptions.push(
      `Computed directly from ${relevantApps.length} approved/pending leave records across ${activeMonths} active months.`
    )
    assumptions.push(
      `Critical congestion flagged when projected on-duty staff (${safeStaff} - peak concurrent) falls below ${safeMin}.`
    )
  }

  const months: MonthlyLoadPoint[] = MONTH_LABELS.map((label, idx) => {
    const peakConcurrent = peakConcurrentPerMonth[idx]
    const remaining = safeStaff - peakConcurrent
    return {
      monthIndex: idx,
      monthLabel: label,
      applicationsCount: appCounts[idx],
      workingDaysRequested: Number(dayCounts[idx].toFixed(1)),
      peakConcurrentStaffOff: peakConcurrent,
      congestionRatio: Number((peakConcurrent / safeStaff).toFixed(2)),
      isCriticalMonth: remaining < safeMin,
    }
  })

  const peakMonth = months.reduce((best, cur) =>
    cur.peakConcurrentStaffOff > best.peakConcurrentStaffOff ||
    (cur.peakConcurrentStaffOff === best.peakConcurrentStaffOff &&
      cur.applicationsCount > best.applicationsCount)
      ? cur
      : best
  )

  const yearEndLoadCount = months[10].applicationsCount + months[11].applicationsCount
  const yearEndPeakConcurrent = Math.max(
    months[10].peakConcurrentStaffOff,
    months[11].peakConcurrentStaffOff
  )

  return {
    months,
    peakMonth,
    yearEndLoadCount,
    yearEndPeakConcurrent,
    totalEvaluatedApps: relevantApps.length,
    isAssumptionBased,
    assumptions,
  }
}
