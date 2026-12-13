import { describe, it, expect } from 'vitest'
import {
  generateCsForm6PdfBytes,
  buildCsForm6Filename,
  resolveCsForm6Signatories,
} from './leavePdf'
import type { Tables } from '../types/database.types'

type LeaveApplication = Tables<'leave_applications'>
type Profile = Tables<'profiles'>

const sampleApplication: LeaveApplication = {
  id: 7,
  user_id: 'a0000000-0000-0000-0000-000000000004',
  employee_name: 'Juan dela Cruz',
  leave_type: 'VL',
  other_leave_type: null,
  start_date: '2026-12-15',
  end_date: '2026-12-17',
  total_days: 3,
  working_days: 3,
  control_number: 'Leave-2026-000007',
  date_of_filing: '2026-12-01',
  position_at_filing: 'Staff Nurse II',
  details: { location: 'within_philippines', specify: 'Cagayan de Oro' },
  commutation: 'not_requested',
  credits_snapshot: {
    as_of_date: '2026-12-01',
    vacation: { total_earned: 15, less_this_app: 3, balance: 12 },
    sick: { total_earned: 15, less_this_app: 0, balance: 15 },
    total: { total_earned: 30, less_this_app: 3, balance: 27 },
  },
  recommendation: 'for_approval',
  recommendation_reason: 'Duty coverage satisfied',
  approved_days_with_pay: 3,
  approved_days_without_pay: 0,
  approved_others: null,
  disapproval_reason: null,
  reason: 'Family holiday trip',
  status: 'APPROVED',
  dss_recommendation: 'RECOMMENDED (Coverage satisfied)',
  created_by_admin_id: null,
  processed_by_admin_id: 'a0000000-0000-0000-0000-000000000001',
  admin_remarks: 'Approved',
  processed_at: '2026-12-02T09:00:00Z',
  created_at: '2026-12-01T08:00:00Z',
}

describe('leavePdf generator', () => {
  it('builds CS-Form-6_<LastName>_<YYYY-MM-DD>.pdf filenames', () => {
    expect(buildCsForm6Filename('Juan dela Cruz', '2026-12-01', 'filled')).toBe(
      'CS-Form-6_Cruz_2026-12-01.pdf'
    )
    expect(buildCsForm6Filename('Dela Cruz, Juan M.', '2026-12-01', 'filled')).toBe(
      'CS-Form-6_Dela_Cruz_2026-12-01.pdf'
    )
    expect(buildCsForm6Filename(null, '2026-12-01', 'blank')).toBe(
      'CS-Form-6_Blank_2026-12-01.pdf'
    )
  })

  it('generates a valid PDF for blank form mode', async () => {
    const bytes = await generateCsForm6PdfBytes({ mode: 'blank' })
    expect(bytes.length).toBeGreaterThan(1000)
    const header = new TextDecoder().decode(bytes.slice(0, 5))
    expect(header).toBe('%PDF-')
  })

  it('generates a valid PDF for both pending and approved applications', async () => {
    const approvedBytes = await generateCsForm6PdfBytes({
      mode: 'filled',
      application: sampleApplication,
    })
    const pendingBytes = await generateCsForm6PdfBytes({
      mode: 'filled',
      application: { ...sampleApplication, status: 'PENDING', processed_at: null },
    })

    expect(approvedBytes.length).toBeGreaterThan(1000)
    expect(pendingBytes.length).toBeGreaterThan(1000)
    expect(new TextDecoder().decode(approvedBytes.slice(0, 5))).toBe('%PDF-')
    expect(new TextDecoder().decode(pendingBytes.slice(0, 5))).toBe('%PDF-')
  })

  it('resolves Acting Head OIC and Next Higher Authority (HRMO) signatories accurately', () => {
    const profiles = [
      {
        id: 'u-head',
        full_name: 'Joanne Marie V. Dueñas',
        position: 'Municipal Health Officer',
        role: 'MHO_HEAD',
      },
      {
        id: 'u-hrmo',
        full_name: 'Catherine C. Gatchalian',
        position: 'MGDH I - HRMO',
        role: 'MHO_ADMIN',
      },
      {
        id: 'u-sup',
        full_name: 'Nurse Supervisor',
        position: 'Public Health Nurse III',
        role: 'STAFF',
      },
    ] as unknown as Profile[]

    const higherResolved = resolveCsForm6Signatories(
      {
        ...sampleApplication,
        user_id: 'u-head',
        recommended_by: 'u-sup',
        processed_by_admin_id: 'u-hrmo',
        acting_as: 'higher_authority',
      },
      profiles
    )
    expect(higherResolved.supervisorName).toBe('Nurse Supervisor')
    expect(higherResolved.approverName).toBe('Catherine C. Gatchalian')
    expect(higherResolved.approverTitle).toBe('MGDH I - HRMO')

    const oicResolved = resolveCsForm6Signatories(
      {
        ...sampleApplication,
        processed_by_admin_id: 'u-sup',
        acting_as: 'acting_head',
      },
      profiles
    )
    expect(oicResolved.approverName).toBe('Nurse Supervisor')
    expect(oicResolved.approverTitle).toBe('Acting MHO Head / OIC')
  })
})
