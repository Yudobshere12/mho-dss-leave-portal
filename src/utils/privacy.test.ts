import { describe, it, expect } from 'vitest'
import { maskEmail, maskContactNumber, formatProtectedSalary } from './privacy'

describe('RA 10173 privacy helpers', () => {
  it('masks email addresses while preserving domain', () => {
    expect(maskEmail('juan.delacruz@mho.gov.ph')).toBe('ju***********@mho.gov.ph')
    expect(maskEmail(null)).toBe('—')
  })

  it('masks contact numbers keeping only last 4 digits', () => {
    expect(maskContactNumber('09171234567')).toBe('*******4567')
    expect(maskContactNumber('1234')).toBe('****')
    expect(maskContactNumber('')).toBe('Not set')
  })

  it('redacts salary unless explicitly revealed', () => {
    expect(formatProtectedSalary(35000, false)).toContain('Protected')
    expect(formatProtectedSalary(35000, true)).toContain('35,000.00')
    expect(formatProtectedSalary(null, true)).toBe('Not set')
  })
})
