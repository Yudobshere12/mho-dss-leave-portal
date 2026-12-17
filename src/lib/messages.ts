/**
 * Centralized UI validation, confirmation, and notification messages.
 * Keeping message copy here ensures consistent wording across every page and dialog.
 */

export const MESSAGES = {
  auth: {
    emailRequired: 'Email is required.',
    emailInvalid: 'Please enter a valid email address.',
    passwordMinLength: 'Password must be at least 8 characters long.',
    privacyConsentRequired:
      'You must acknowledge the RA 10173 Data Privacy Notice before creating an account.',
    signupSuccess: 'Account created! Check your email to confirm, then sign in.',
    googleInitFailed: 'Failed to initialize Google sign-in. Please try again.',
    passwordResetSent: (email: string) =>
      `If an account exists for ${email}, a password reset link has been sent. Please check your inbox.`,
    passwordResetFailed: 'Unable to send password reset email.',
    signOutFailed: 'Could not complete sign-out. Please try again.',
    unexpectedError: 'An unexpected error occurred. Please try again.',
  },

  leaveFiling: {
    walkInNameRequired: 'Walk-in employee full name is required.',
    positionRequired: 'Position title is required.',
    otherCategoryRequired: 'Please specify the leave category.',
    destinationRequired: 'Please specify the destination or location.',
    otherDetailsRequired: 'Please specify details for this leave request.',
    illnessRequired: 'Please specify the illness or diagnosis.',
    gyneProcedureRequired: 'Please specify the gynecological disorder or procedure.',
    startDateRequired: 'Start date is required.',
    endDateRequired: 'End date is required.',
    endDateBeforeStart: 'End date cannot be earlier than start date.',
    noWorkingDays: 'Selected range contains no working days (weekends/holidays only).',
    advanceNotice: (days: number, earliest: string) =>
      `Must be at least ${days} days ahead (earliest: ${earliest}).`,
    insufficientBalance: (label: string, requested: number, available: number) =>
      `Requested ${requested} day(s) exceeds available ${label} credits (${available.toFixed(2)}).`,
    separatedBlocked: (status: string) =>
      `Cannot file leave: employee account status is ${status}.`,
    fixHighlightedFields: 'Please check the highlighted fields before submitting.',
    draftSaved: (controlNum: string) =>
      `Leave application ${controlNum} saved as DRAFT. You can submit it anytime from your dashboard.`,
    submittedSuccess: (controlNum: string) =>
      `Leave application ${controlNum} submitted under CS Form No. 6 and routed for review.`,
    queuedOffline: (name: string, leaveType: string, days: number) =>
      `Offline mode: Application for ${name} (${leaveType}, ${days} working day(s)) saved to local queue.`,
    submitFailed: (detail: string) => `Failed to submit application: ${detail}`,
    offlineSynced: (count: number, remainingFailed: number) =>
      `Synced ${count} offline-queued leave application(s) to the server.${
        remainingFailed > 0 ? ` ${remainingFailed} failed and remain queued.` : ''
      }`,
    offlineSyncFailed: (count: number, firstErr: string) =>
      `Could not sync ${count} queued item(s): ${firstErr}`,
    offlineDiscarded: 'Removed queued offline leave application.',
    discardOfflineConfirmTitle: 'Discard Queued Leave?',
    discardOfflineConfirmBody: (name: string, leaveType: string) =>
      `This will permanently remove the queued ${leaveType} application for ${name} from this device before it reaches the server.`,
  },

  decisions: {
    recReasonRequired: 'A recommendation reason is required for Section 7.B.',
    daysSumExceeded: (withPay: number, withoutPay: number, workingDays: number) =>
      `Days with pay (${withPay}) plus without pay (${withoutPay}) cannot exceed ${workingDays} working day(s).`,
    overrideRemarksRequired:
      'Critical understaffing override requires a written justification in remarks.',
    disapprovalReasonRequired: 'Disapproval reason is required by CS Form No. 6.',
    recommendedSuccess: (id: number) => `Section 7.B recommendation recorded for application #${id}.`,
    approvedSuccess: (id: number) => `Application #${id} approved and leave credits deducted.`,
    disapprovedSuccess: (id: number) => `Application #${id} disapproved.`,
    decisionFailed: (detail: string) => `Failed to process decision: ${detail}`,
    draftSubmitSuccess: 'Draft leave application submitted for review.',
    cancelSuccessRestored: 'Approved leave cancelled and credits restored.',
    cancelSuccessPending: 'Leave application cancelled.',
    cancelConfirmTitle: (isApproved: boolean) =>
      isApproved ? 'Cancel Approved Leave & Restore Credits?' : 'Cancel Leave Application?',
    cancelConfirmBody: (controlNum: string, isApproved: boolean) =>
      isApproved
        ? `Cancelling ${controlNum} will void the prior approval and restore deducted leave credits. This action is logged.`
        : `Are you sure you want to cancel ${controlNum}? Cancelled applications cannot be reopened.`,
  },

  delegation: {
    requiredFields: 'Please select a delegate, date range, and delegation reason.',
    endDateBeforeStart: 'End date cannot be earlier than start date.',
    assignedSuccess: (name: string, start: string, end: string) =>
      `Assigned ${name} as Acting MHO Head / OIC (${start} to ${end}).`,
    assignFailed: (detail: string) => `Failed to assign delegation: ${detail}`,
    revokedSuccess: 'Acting MHO Head / OIC delegation revoked.',
    revokeFailed: (detail: string) => `Failed to revoke delegation: ${detail}`,
    revokeConfirmTitle: 'Revoke Acting Head / OIC Delegation?',
    revokeConfirmBody: (name: string) =>
      `Revoking ${name}'s delegation immediately removes their temporary approval authority.`,
    higherAuthSaved: 'Higher authority approver configuration saved.',
    higherAuthFailed: (detail: string) => `Failed to save higher authority setting: ${detail}`,
    settingsSaved: 'System DSS thresholds and CS Form 6 signatories updated.',
    settingsFailed: (detail: string) => `Failed to update settings: ${detail}`,
  },

  barangay: {
    facilityNameRequired: 'Barangay / unit name is required.',
    employeeRequired: 'Please select an employee to assign.',
    assignSaved: (name: string, barangay: string) => `Updated assignment for ${name} (${barangay}).`,
    assignFailed: (detail: string) => `Failed to save assignment: ${detail}`,
    facilitySaved: 'BHU / Facility staffing configuration saved.',
    facilityFailed: (detail: string) => `Failed to save BHU configuration: ${detail}`,
  },

  users: {
    selfRoleGuard: 'Safety rule: You cannot modify your own role or approval status.',
    fullNameRequired: 'Full name is required.',
    reviewedSuccess: (name: string, status: string, role: string) =>
      `Account for ${name} has been ${status} as ${role}.`,
    reviewFailed: (detail: string) => `Failed to review user: ${detail}`,
    rejectConfirmTitle: 'Reject User Account Request?',
    rejectConfirmBody: (name: string) =>
      `Rejecting ${name} blocks their portal access until reviewed again by an MHO Administrator.`,
    profileUpdated: (name: string) => `Profile for "${name}" updated successfully.`,
    profileSalaryWarning: (name: string) =>
      `Profile for "${name}" saved, but confidential salary could not be updated.`,
    profileUpdateNoRows:
      'Profile update did not save in the database (0 rows modified). Confirm you are signed in as MHO_ADMIN and migration 0016 has been applied.',
    barangaySyncRequired:
      'Barangay directory has not synced from Supabase yet. Click Refresh before assigning a barangay.',
    profileUpdateFailed: (detail: string) => `Failed to update user: ${detail}`,
  },

  profile: {
    updatedSuccess: 'Your personal profile details have been saved.',
    updateFailed: (detail: string) => `Failed to save profile details: ${detail}`,
    invalidContact: 'Enter a valid contact number (7 to 20 digits, spaces, +, -, or parentheses).',
    invalidAddress: 'Home address must be 300 characters or fewer.',
    invalidLicense: 'PRC license number must be 4 to 30 alphanumeric/hyphen characters.',
  },

  common: {
    approvalLogsLoadFailed: 'Unable to load approval history log at this moment.',
  },
} as const

/** Extract a concise, user-safe message from any caught error value. */
export function getErrorMessage(err: unknown, fallback: string = MESSAGES.auth.unexpectedError): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim()
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim()
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim()
    }
  }
  return fallback
}
