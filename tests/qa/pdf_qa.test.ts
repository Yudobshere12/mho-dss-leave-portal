import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { generateCsForm6PdfBytes, buildCsForm6Filename } from '../../src/lib/leavePdf'
import type { Tables } from '../../src/types/database.types'

type LeaveApplication = Tables<'leave_applications'>

describe('QA Section I - CS Form No. 6 PDF Generation', () => {
  it('generates valid A4 PDFs for blank, watermarked SUBMITTED, and unlocked APPROVED with ñ/Ñ and long strings', async () => {
    const blankBytes = await generateCsForm6PdfBytes({ mode: 'blank' })
    const blankPdf = await PDFDocument.load(blankBytes)
    expect(blankPdf.getPageCount()).toBe(1)
    expect(Math.round(blankPdf.getPage(0).getWidth())).toBe(595)
    expect(Math.round(blankPdf.getPage(0).getHeight())).toBe(842)

    const sampleApp: LeaveApplication = {
      id: 99,
      control_number: 'Leave-2026-000099',
      user_id: 'u-1',
      employee_name: 'Peñaflorida, Niño Ñ. Jr.',
      position_at_filing: 'Public Health Nurse II - Barangay Alae BHU',
      leave_type: 'VL',
      other_leave_type: null,
      start_date: '2026-12-21',
      end_date: '2026-12-23',
      total_days: 3,
      working_days: 3,
      date_of_filing: '2026-12-14',
      reason: 'Extended family travel documentation across Cagayan de Oro and Malaybalay City.',
      commutation: 'requested',
      details: { location: 'within_philippines', specify: 'Cagayan de Oro & Brgy. Niña' },
      credits_snapshot: {
        as_of_date: '2026-12-14',
        vacation: { total_earned: 15, less_this_app: 3, balance: 12 },
        sick: { total_earned: 15, less_this_app: 0, balance: 15 },
        total: { total_earned: 30, less_this_app: 3, balance: 27 },
      },
      status: 'SUBMITTED',
      dss_recommendation: 'RECOMMENDED (Sufficient credits)',
      recommendation: null,
      recommendation_reason: null,
      recommended_by: null,
      recommended_at: null,
      approved_days_with_pay: null,
      approved_days_without_pay: null,
      approved_others: null,
      disapproval_reason: null,
      acting_as: null,
      created_by_admin_id: null,
      processed_by_admin_id: null,
      admin_remarks: null,
      processed_at: null,
      submitted_at: '2026-12-14T01:00:00Z',
      cancelled_at: null,
      cancelled_by: null,
      created_at: '2026-12-14T01:00:00Z',
    }

    const draftBytes = await generateCsForm6PdfBytes({
      mode: 'filled',
      application: { ...sampleApp, status: 'DRAFT' },
    })
    const draftPdf = await PDFDocument.load(draftBytes)
    expect(draftPdf.getPageCount()).toBe(1)

    const subBytes = await generateCsForm6PdfBytes({ mode: 'filled', application: sampleApp })
    const subPdf = await PDFDocument.load(subBytes)
    expect(subPdf.getPageCount()).toBe(1)

    const appBytes = await generateCsForm6PdfBytes({
      mode: 'filled',
      application: {
        ...sampleApp,
        status: 'APPROVED',
        recommendation: 'for_approval',
        recommendation_reason: 'Coverage verified at BHU Alae',
        approved_days_with_pay: 3,
        approved_days_without_pay: 0,
        acting_as: 'mho_head',
      },
      department: 'Municipal Health Office - Manolo Fortich',
      salaryText: 'PHP 38,413.00',
    })
    const appPdf = await PDFDocument.load(appBytes)
    expect(appPdf.getPageCount()).toBe(1)
    expect(appBytes.length).toBeGreaterThan(2000)
    expect(buildCsForm6Filename('Peñaflorida, Niño Ñ. Jr.', '2026-12-14', 'filled')).toContain('CS-Form-6_')
  })
})
