import { describe, it, expect } from 'vitest'
import { analyzePeakLoad } from './peakLoad'

describe('analyzePeakLoad', () => {
  it('computes real monthly metrics without assumption fallback when >=3 months have records', () => {
    const apps = [
      { start_date: '2026-03-02', end_date: '2026-03-04', working_days: 3, status: 'APPROVED' },
      { start_date: '2026-07-06', end_date: '2026-07-08', working_days: 3, status: 'APPROVED' },
      { start_date: '2026-12-21', end_date: '2026-12-23', working_days: 3, status: 'APPROVED' },
      { start_date: '2026-12-21', end_date: '2026-12-24', working_days: 4, status: 'SUBMITTED' },
      { start_date: '2026-12-22', end_date: '2026-12-23', working_days: 2, status: 'RECOMMENDED' },
      { start_date: '2026-12-22', end_date: '2026-12-23', working_days: 2, status: 'DISAPPROVED' },
    ]
    const result = analyzePeakLoad(apps, 4, 2)
    expect(result.isAssumptionBased).toBe(false)
    expect(result.peakMonth.monthLabel).toBe('Dec')
    expect(result.peakMonth.peakConcurrentStaffOff).toBe(3)
    expect(result.peakMonth.isCriticalMonth).toBe(true)
    expect(result.totalEvaluatedApps).toBe(5)
  })

  it('marks assumption-based projection clearly when real dataset covers <3 months', () => {
    const apps = [
      { start_date: '2026-11-02', end_date: '2026-11-04', working_days: 3, status: 'APPROVED' },
    ]
    const result = analyzePeakLoad(apps, 5, 2)
    expect(result.isAssumptionBased).toBe(true)
    expect(result.assumptions.length).toBeGreaterThanOrEqual(2)
    expect(result.yearEndLoadCount).toBeGreaterThan(0)
  })
})
