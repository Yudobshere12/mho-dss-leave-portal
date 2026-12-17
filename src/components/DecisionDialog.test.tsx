import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { DecisionDialog } from './DecisionDialog'
import type { Tables } from '../types/database.types'

type LeaveApplication = Tables<'leave_applications'>

const mockApplication: LeaveApplication = {
  id: 42,
  user_id: 'a0000000-0000-0000-0000-000000000004',
  employee_name: 'Juan dela Cruz',
  leave_type: 'VL',
  other_leave_type: null,
  start_date: '2026-11-20',
  end_date: '2026-11-22',
  total_days: 3,
  working_days: 3,
  control_number: 'Leave-2026-000042',
  date_of_filing: '2026-11-15',
  position_at_filing: 'Nurse II',
  details: { location: 'within_philippines', specify: 'Bukidnon' },
  commutation: 'not_requested',
  credits_snapshot: null,
  recommendation: 'for_approval',
  recommendation_reason: 'Coverage satisfied',
  approved_days_with_pay: 3,
  approved_days_without_pay: 0,
  approved_others: null,
  disapproval_reason: null,
  reason: 'Family event in province',
  status: 'PENDING',
  dss_recommendation: 'RECOMMENDED (Sufficient balance & duty staff coverage satisfied)',
  created_by_admin_id: null,
  processed_by_admin_id: null,
  admin_remarks: null,
  processed_at: null,
  created_at: '2026-11-15T08:00:00Z',
}

describe('DecisionDialog component', () => {
  it('returns null when isOpen is false', () => {
    const { container } = render(
      <DecisionDialog
        application={mockApplication}
        action="APPROVE"
        isOpen={false}
        isProcessing={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders approval dialog details and triggers onConfirm with breakdown', async () => {
    const onConfirmMock = vi.fn().mockResolvedValue(undefined)
    const onCloseMock = vi.fn()

    render(
      <DecisionDialog
        application={mockApplication}
        action="APPROVE"
        isOpen={true}
        isProcessing={false}
        onClose={onCloseMock}
        onConfirm={onConfirmMock}
      />
    )

    expect(screen.getByText(/Approve Leave Application/i)).toBeInTheDocument()
    expect(screen.getByText(/Juan dela Cruz/)).toBeInTheDocument()
    expect(screen.getByText(/3 day\(s\)/)).toBeInTheDocument()

    // Submit with defaults (3 days with pay, 0 without pay)
    const submitBtn = screen.getByRole('button', { name: /Confirm Approval/i })
    fireEvent.click(submitBtn)

    expect(onConfirmMock).toHaveBeenCalledWith(42, {
      approved_days_with_pay: 3,
      approved_days_without_pay: 0,
      approved_others: null,
      remarks: null,
      critical_override: false,
    })
  })

  it('requires justification when critical understaffing override is checked', async () => {
    const onConfirmMock = vi.fn().mockResolvedValue(undefined)
    render(
      <DecisionDialog
        application={{
          ...mockApplication,
          dss_recommendation:
            'NEEDS_REVIEW (Critical Understaffing Warning: Approving this leave reduces duty staff to 1.)',
        }}
        action="APPROVE"
        isOpen={true}
        isProcessing={false}
        onClose={vi.fn()}
        onConfirm={onConfirmMock}
      />
    )

    const overrideCheckbox = screen.getByLabelText(/Confirm Critical Understaffing Override/i)
    fireEvent.click(overrideCheckbox)

    fireEvent.click(screen.getByRole('button', { name: /Confirm Approval/i }))
    expect(onConfirmMock).not.toHaveBeenCalled()
    expect(screen.getByText(/requires a written justification/i)).toBeInTheDocument()

    const remarksInput = screen.getByPlaceholderText(/Duty staffing schedule verified/i)
    fireEvent.change(remarksInput, { target: { value: 'Reliever midwife assigned from Poblacion.' } })
    fireEvent.click(screen.getByRole('button', { name: /Confirm Approval/i }))

    expect(onConfirmMock).toHaveBeenCalledWith(42, {
      approved_days_with_pay: 3,
      approved_days_without_pay: 0,
      approved_others: null,
      remarks: 'Reliever midwife assigned from Poblacion.',
      critical_override: true,
    })
  })

  it('renders rejection dialog requiring disapproval reason', async () => {
    const onConfirmMock = vi.fn().mockResolvedValue(undefined)
    const onCloseMock = vi.fn()

    render(
      <DecisionDialog
        application={mockApplication}
        action="REJECT"
        isOpen={true}
        isProcessing={false}
        onClose={onCloseMock}
        onConfirm={onConfirmMock}
      />
    )

    expect(screen.getByText(/Disapprove Leave Application/i)).toBeInTheDocument()

    // Add disapproval reason and submit
    const reasonInput = screen.getByPlaceholderText(/Coverage critical/i)
    fireEvent.change(reasonInput, { target: { value: 'Staff coverage below minimum threshold.' } })

    const submitBtn = screen.getByRole('button', { name: /Confirm Disapproval/i })
    fireEvent.click(submitBtn)

    expect(onConfirmMock).toHaveBeenCalledWith(42, {
      disapproval_reason: 'Staff coverage below minimum threshold.',
      remarks: null,
    })
  })

  it('renders supervisor recommendation dialog (7.B) requiring reason', async () => {
    const onConfirmMock = vi.fn().mockResolvedValue(undefined)
    const onCloseMock = vi.fn()

    render(
      <DecisionDialog
        application={mockApplication}
        action="RECOMMEND"
        isOpen={true}
        isProcessing={false}
        onClose={onCloseMock}
        onConfirm={onConfirmMock}
      />
    )

    expect(screen.getByText(/Supervisor Recommendation \(7\.B\)/i)).toBeInTheDocument()

    const reasonInput = screen.getByPlaceholderText(/staffing\/operational justification/i)
    fireEvent.change(reasonInput, { target: { value: 'Barangay coverage verified.' } })

    const submitBtn = screen.getByRole('button', { name: /Submit Recommendation/i })
    fireEvent.click(submitBtn)

    expect(onConfirmMock).toHaveBeenCalledWith(42, {
      recommendation: 'for_approval',
      reason: 'Barangay coverage verified.',
    })
  })

  it('displays per-facility & per-role daily headcount projection and triggers critical guard when below min', () => {
    render(
      <DecisionDialog
        application={mockApplication}
        action="APPROVE"
        isOpen={true}
        isProcessing={false}
        staffingProjection={[
          {
            duty_date: '2026-11-20',
            facility_id: 'fac-1',
            facility_name: 'RHO Alae',
            staff_cadre: 'ALL',
            active_total: 4,
            already_on_leave: 1,
            applicant_counts_against: 1,
            remaining_if_approved: 2,
            min_required: 2,
            is_critical: false,
          },
          {
            duty_date: '2026-11-20',
            facility_id: 'fac-1',
            facility_name: 'RHO Alae',
            staff_cadre: 'Nurse',
            active_total: 2,
            already_on_leave: 0,
            applicant_counts_against: 1,
            remaining_if_approved: 1,
            min_required: 2,
            is_critical: true,
          },
        ]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    )

    expect(screen.getByText(/Remaining Duty Headcount: RHO Alae/i)).toBeInTheDocument()
    expect(screen.getByText(/Total Remaining: 2 \/ 4 \(Min 2\)/i)).toBeInTheDocument()
    expect(screen.getByText(/Nurse: 1 remaining \(min 2\)/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Confirm Critical Understaffing Override/i)).toBeInTheDocument()
  })
})
