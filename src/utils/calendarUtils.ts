/**
 * calendarUtils.ts
 * Clean utility helpers for month grid generation, range math, and layout.
 */

export interface CalendarDay {
  date: Date
  dateString: string // YYYY-MM-DD
  dayNumber: number
  isCurrentMonth: boolean
  isToday: boolean
  isWeekend: boolean
}

export interface CalendarWeek {
  days: CalendarDay[]
}

/** Formats a Date object to YYYY-MM-DD using local time */
export function toDateString(d: Date): string {
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Parses YYYY-MM-DD into a local Date without timezone offset shift */
export function parseDateString(str: string): Date {
  const [year, month, day] = str.split('-').map(Number)
  return new Date(year, month - 1, day, 12, 0, 0)
}

/**
 * Builds a 35 or 42 cell calendar grid (Sunday to Saturday weeks)
 * for the specified month and year.
 */
export function getCalendarMonthGrid(year: number, monthIndex: number): CalendarWeek[] {
  const firstOfMonth = new Date(year, monthIndex, 1)
  const lastOfMonth = new Date(year, monthIndex + 1, 0)

  // Sunday = 0, Saturday = 6
  const startDayOfWeek = firstOfMonth.getDay()
  const totalDaysInMonth = lastOfMonth.getDate()

  const todayStr = toDateString(new Date())

  // Days from previous month to fill the first row
  const prevMonthLastDay = new Date(year, monthIndex, 0).getDate()
  const days: CalendarDay[] = []

  // Prepend previous month days
  for (let i = startDayOfWeek - 1; i >= 0; i--) {
    const dayNum = prevMonthLastDay - i
    const d = new Date(year, monthIndex - 1, dayNum, 12, 0, 0)
    const dateString = toDateString(d)
    const isWeekend = d.getDay() === 0 || d.getDay() === 6
    days.push({
      date: d,
      dateString,
      dayNumber: dayNum,
      isCurrentMonth: false,
      isToday: dateString === todayStr,
      isWeekend,
    })
  }

  // Current month days
  for (let dayNum = 1; dayNum <= totalDaysInMonth; dayNum++) {
    const d = new Date(year, monthIndex, dayNum, 12, 0, 0)
    const dateString = toDateString(d)
    const isWeekend = d.getDay() === 0 || d.getDay() === 6
    days.push({
      date: d,
      dateString,
      dayNumber: dayNum,
      isCurrentMonth: true,
      isToday: dateString === todayStr,
      isWeekend,
    })
  }

  // Append next month days to complete trailing week
  let nextMonthDay = 1
  while (days.length % 7 !== 0) {
    const d = new Date(year, monthIndex + 1, nextMonthDay, 12, 0, 0)
    const dateString = toDateString(d)
    const isWeekend = d.getDay() === 0 || d.getDay() === 6
    days.push({
      date: d,
      dateString,
      dayNumber: nextMonthDay,
      isCurrentMonth: false,
      isToday: dateString === todayStr,
      isWeekend,
    })
    nextMonthDay++
  }

  // Group into weeks of 7 days
  const weeks: CalendarWeek[] = []
  for (let i = 0; i < days.length; i += 7) {
    weeks.push({
      days: days.slice(i, i + 7),
    })
  }

  return weeks
}

/** Check if a date string falls inside [startDate, endDate] inclusive */
export function isDateInRange(targetDateStr: string, startDateStr: string, endDateStr: string): boolean {
  return targetDateStr >= startDateStr && targetDateStr <= endDateStr
}

export interface BlackoutPeriodLike {
  id: number
  name: string
  start_date: string
  end_date: string
  repeats_yearly: boolean
  mode: 'warn_only' | 'hard_block'
  exempt_leave_types: string[]
  is_active: boolean
}

export interface BlackoutMatch {
  periodId: number
  name: string
  occurrenceStart: string
  occurrenceEnd: string
  mode: 'warn_only' | 'hard_block'
  isExempt: boolean
}

function diffDaysUtc(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`).getTime()
  const e = new Date(`${endIso}T00:00:00Z`).getTime()
  return Math.round((e - s) / (1000 * 60 * 60 * 24))
}

function addDaysUtc(startIso: string, days: number): string {
  const d = new Date(`${startIso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function clampDayForYearMonth(year: number, month1Based: number, day: number): number {
  const maxDay = new Date(Date.UTC(year, month1Based, 0)).getUTCDate()
  return Math.min(day, maxDay)
}

/** Find active blackout / peak periods overlapping [startDate, endDate] matching SQL check_blackout_overlap. */
export function findBlackoutOverlaps(
  startDate: string,
  endDate: string,
  leaveType: string,
  periods: BlackoutPeriodLike[]
): BlackoutMatch[] {
  if (!startDate || !endDate || endDate < startDate || periods.length === 0) return []
  const normType = (leaveType || '').trim().toUpperCase()
  const startYr = Number(startDate.slice(0, 4)) - 1
  const endYr = Number(endDate.slice(0, 4))
  const matches: BlackoutMatch[] = []

  for (const p of periods) {
    if (!p.is_active) continue
    const isExempt = (p.exempt_leave_types || []).some((c) => c.trim().toUpperCase() === normType)
    if (!p.repeats_yearly) {
      if (p.start_date <= endDate && p.end_date >= startDate) {
        matches.push({
          periodId: p.id,
          name: p.name,
          occurrenceStart: p.start_date,
          occurrenceEnd: p.end_date,
          mode: p.mode,
          isExempt,
        })
      }
      continue
    }

    const spanDays = Math.max(0, diffDaysUtc(p.start_date, p.end_date))
    const m = Number(p.start_date.slice(5, 7))
    const d = Number(p.start_date.slice(8, 10))
    for (let yr = startYr; yr <= endYr; yr++) {
      const clampedDay = clampDayForYearMonth(yr, m, d)
      const candStart = `${String(yr).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`
      const candEnd = addDaysUtc(candStart, spanDays)
      if (candStart <= endDate && candEnd >= startDate) {
        matches.push({
          periodId: p.id,
          name: p.name,
          occurrenceStart: candStart,
          occurrenceEnd: candEnd,
          mode: p.mode,
          isExempt,
        })
      }
    }
  }
  return matches
}
