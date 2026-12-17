import { describe, it, expect } from 'vitest'
import {
  maskEmail,
  maskContactNumber,
  formatProtectedSalary,
  canViewRawConfidentialData,
  redactSensitiveRecord,
} from './privacy'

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

  it('enforces confidential visibility matrix across roles and owners', () => {
    expect(canViewRawConfidentialData('MHO_ADMIN', 'u1', 'u2')).toBe(true)
    expect(canViewRawConfidentialData('MHO_HEAD', 'u1', 'u2')).toBe(true)
    expect(canViewRawConfidentialData('STAFF', 'u1', 'u1')).toBe(true)
    expect(canViewRawConfidentialData('STAFF', 'u1', 'u2')).toBe(false)
  })

  it('redacts confidential PII fields from audit payload snapshots', () => {
    const redacted = redactSensitiveRecord({
      full_name: 'Juan Dela Cruz',
      monthly_salary: 42000,
      contact_number: '09171234567',
      home_address: 'Brgy. Alae, Manolo Fortich',
      date_of_birth: '1980-05-12',
      license_number: 'PRC-RN-12345',
      email: 'juan@mho.gov.ph',
    })
    expect(redacted?.full_name).toBe('Juan Dela Cruz')
    expect(redacted?.monthly_salary).toBe('[REDACTED]')
    expect(redacted?.contact_number).toBe('[REDACTED]')
    expect(redacted?.home_address).toBe('[REDACTED]')
    expect(redacted?.date_of_birth).toBe('[REDACTED]')
    expect(redacted?.license_number).toBe('[REDACTED]')
    expect(redacted?.email).toBe('[REDACTED]')
  })
})
