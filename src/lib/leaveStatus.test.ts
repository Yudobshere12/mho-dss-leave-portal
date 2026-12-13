import { describe, it, expect } from 'vitest'
import {
  normalizeLeaveStatus,
  getLeaveStatusLabel,
  isCancellableBeforeApproval,
  isFinalizedLeaveStatus,
  getActingAsLabel,
  canTakeFinalDecisionOnApplication,
} from './leaveStatus'

describe('leaveStatus helpers', () => {
  it('normalizes legacy statuses to the explicit workflow states', () => {
    expect(normalizeLeaveStatus('PENDING')).toBe('SUBMITTED')
    expect(normalizeLeaveStatus('REJECTED')).toBe('DISAPPROVED')
    expect(normalizeLeaveStatus('RECOMMENDED')).toBe('RECOMMENDED')
    expect(normalizeLeaveStatus('DRAFT')).toBe('DRAFT')
    expect(normalizeLeaveStatus('APPROVED')).toBe('APPROVED')
  })

  it('identifies cancellable pre-approval statuses vs finalized statuses', () => {
    expect(isCancellableBeforeApproval('DRAFT')).toBe(true)
    expect(isCancellableBeforeApproval('SUBMITTED')).toBe(true)
    expect(isCancellableBeforeApproval('RECOMMENDED')).toBe(true)
    expect(isCancellableBeforeApproval('NOT_RECOMMENDED')).toBe(true)
    expect(isCancellableBeforeApproval('APPROVED')).toBe(false)
    expect(isCancellableBeforeApproval('DISAPPROVED')).toBe(false)

    expect(isFinalizedLeaveStatus('APPROVED')).toBe(true)
    expect(isFinalizedLeaveStatus('DISAPPROVED')).toBe(true)
    expect(isFinalizedLeaveStatus('CANCELLED')).toBe(true)
    expect(isFinalizedLeaveStatus('SUBMITTED')).toBe(false)
  })

  it('formats acting_as roles and status labels cleanly', () => {
    expect(getActingAsLabel('acting_head')).toBe('Acting MHO Head / OIC')
    expect(getActingAsLabel('supervisor')).toBe('Direct Supervisor')
    expect(getLeaveStatusLabel('RECOMMENDED')).toContain('Recommended')
  })

  it('enforces final approval scope across MHO Head, Acting Head OIC, and Higher Authority', () => {
    expect(
      canTakeFinalDecisionOnApplication({
        callerId: 'head-1',
        callerRole: 'MHO_HEAD',
        isActiveDelegate: false,
        isHigherAuthority: false,
        applicantUserId: 'doc-staff',
        applicantRole: 'STAFF',
      })
    ).toBe(true)

    expect(
      canTakeFinalDecisionOnApplication({
        callerId: 'head-1',
        callerRole: 'MHO_HEAD',
        isActiveDelegate: false,
        isHigherAuthority: false,
        applicantUserId: 'head-1',
        applicantRole: 'MHO_HEAD',
      })
    ).toBe(false)

    expect(
      canTakeFinalDecisionOnApplication({
        callerId: 'hrmo-1',
        callerRole: 'MHO_ADMIN',
        isActiveDelegate: false,
        isHigherAuthority: true,
        applicantUserId: 'head-1',
        applicantRole: 'MHO_HEAD',
      })
    ).toBe(true)

    expect(
      canTakeFinalDecisionOnApplication({
        callerId: 'hrmo-1',
        callerRole: 'MHO_ADMIN',
        isActiveDelegate: false,
        isHigherAuthority: true,
        applicantUserId: 'doc-staff',
        applicantRole: 'STAFF',
      })
    ).toBe(false)
  })
})
