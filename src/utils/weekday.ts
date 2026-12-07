/**
 * Counts working days (weekdays) between start_date and end_date (inclusive),
 * excluding Saturdays and Sundays.
 * Matches Postgres count_weekdays() behavior.
 */
export function countWeekdays(startDateStr: string, endDateStr: string): number {
  return countWorkingDays(startDateStr, endDateStr)
}

/**
 * Counts working days between start_date and end_date (inclusive),
 * excluding Saturdays, Sundays, and any YYYY-MM-DD dates in holidayDates.
 */
export function countWorkingDays(
  startDateStr: string,
  endDateStr: string,
  holidayDates: Iterable<string> = []
): number {
  if (!startDateStr || !endDateStr) return 0

  const start = parseLocalDate(startDateStr)
  const end = parseLocalDate(endDateStr)

  if (!start || !end || end < start) {
    return 0
  }

  const holidaySet = new Set(holidayDates)
  let count = 0
  const cur = new Date(start)

  while (cur <= end) {
    const dayOfWeek = cur.getDay() // 0 = Sunday, 6 = Saturday
    const iso = formatLocalDate(cur)
    if (dayOfWeek !== 0 && dayOfWeek !== 6 && !holidaySet.has(iso)) {
      count++
    }
    cur.setDate(cur.getDate() + 1)
  }

  return count
}

function parseLocalDate(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2]) - 1
    const day = Number(match[3])
    const d = new Date(year, month, day)
    if (d.getFullYear() === year && d.getMonth() === month && d.getDate() === day) {
      return d
    }
    return null
  }
  const d = new Date(dateStr)
  return isNaN(d.getTime()) ? null : d
}

function formatLocalDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
