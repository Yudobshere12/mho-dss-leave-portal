import React, { useState, useEffect, useMemo } from 'react'
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Calendar,
  MapPin,
} from 'lucide-react'
import { LeaveTypeBadge } from './LeaveTypeBadge'
import { DssAdvisoryCard } from './DssAdvisoryCard'
import { parseDssFromColumn } from '../lib/dssPresenter'
import type { Database } from '../types/database.types'

type LeaveApplication = Database['public']['Tables']['leave_applications']['Row']

export interface ApprovalPayload {
  approved_days_with_pay: number
  approved_days_without_pay: number
  approved_others: string | null
  remarks: string | null
  critical_override?: boolean
}

export interface RejectionPayload {
  disapproval_reason: string
  remarks: string | null
}

export interface RecommendationPayload {
  recommendation: 'for_approval' | 'for_disapproval'
  reason: string
}

interface DecisionDialogProps {
  application: LeaveApplication | null
  action: 'APPROVE' | 'REJECT' | 'RECOMMEND' | null
  isOpen: boolean
  isProcessing: boolean
  barangayName?: string | null
  onClose: () => void
  onConfirm: (
    applicationId: number,
    decisionPayload: ApprovalPayload | RejectionPayload | RecommendationPayload | string
  ) => Promise<void>
}

export const DecisionDialog: React.FC<DecisionDialogProps> = ({
  application,
  action,
  isOpen,
  isProcessing,
  barangayName,
  onClose,
  onConfirm,
}) => {
  const [remarks, setRemarks] = useState('')
  const [daysWithPay, setDaysWithPay] = useState<number>(0)
  const [daysWithoutPay, setDaysWithoutPay] = useState<number>(0)
  const [approvedOthers, setApprovedOthers] = useState<string>('')
  const [disapprovalReason, setDisapprovalReason] = useState<string>('')
  const [recDecision, setRecDecision] = useState<'for_approval' | 'for_disapproval'>('for_approval')
  const [recReason, setRecReason] = useState<string>('')
  const [criticalOverride, setCriticalOverride] = useState<boolean>(false)
  const [validationError, setValidationError] = useState<string | null>(null)

  // Initialize form fields when opening dialog
  useEffect(() => {
    if (application) {
      const workingDays = application.working_days ?? application.total_days
      setDaysWithPay(workingDays)
      setDaysWithoutPay(0)
      setApprovedOthers('')
      setRemarks('')
      setDisapprovalReason('')
      setRecDecision('for_approval')
      setRecReason('')
      setCriticalOverride(false)
      setValidationError(null)
    }
  }, [application, action])

  const workingDays = application ? (application.working_days ?? application.total_days) : 0

  const dssViewModel = useMemo(() => {
    if (!application?.dss_recommendation) return null
    return parseDssFromColumn(application.dss_recommendation, {
      leaveTypeName: application.leave_type,
      startDate: application.start_date,
      endDate: application.end_date,
      requestedDays: workingDays,
    })
  }, [application, workingDays])

  const hasCriticalStaffWarning = Boolean(
    application?.dss_recommendation &&
      /critical understaffing|coverage warning|staff-mix imbalance/i.test(
        application.dss_recommendation
      )
  )

  if (!isOpen || !application || !action) return null

  const isApprove = action === 'APPROVE'
  const isRecommend = action === 'RECOMMEND'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setValidationError(null)

    if (isRecommend) {
      if (!recReason.trim()) {
        setValidationError('A recommendation reason is required for Section 7.B.')
        return
      }
      await onConfirm(application.id, {
        recommendation: recDecision,
        reason: recReason.trim(),
      })
      return
    }

    if (isApprove) {
      const totalDecidedDays = Number(daysWithPay) + Number(daysWithoutPay)
      if (totalDecidedDays > workingDays) {
        setValidationError(
          `Sum of days with pay (${daysWithPay}) and days without pay (${daysWithoutPay}) cannot exceed total working days (${workingDays}).`
        )
        return
      }

      if (hasCriticalStaffWarning && criticalOverride && !remarks.trim()) {
        setValidationError('Critical understaffing override requires a written justification in remarks.')
        return
      }

      await onConfirm(application.id, {
        approved_days_with_pay: Number(daysWithPay),
        approved_days_without_pay: Number(daysWithoutPay),
        approved_others: approvedOthers.trim() || null,
        remarks: remarks.trim() || null,
        critical_override: criticalOverride,
      })
    } else {
      if (!disapprovalReason.trim()) {
        setValidationError('Disapproval reason is required by CS Form No. 6.')
        return
      }

      await onConfirm(application.id, {
        disapproval_reason: disapprovalReason.trim(),
        remarks: remarks.trim() || null,
      })
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-lg my-auto sm:my-6 max-h-[92dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-soft space-y-5 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              isRecommend
                ? 'bg-teal-50 text-teal-700 border border-teal-200'
                : isApprove
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-red-50 text-red-700 border border-red-200'
            }`}
          >
            {isRecommend || isApprove ? (
              <CheckCircle2 className="h-5 w-5" />
            ) : (
              <XCircle className="h-5 w-5" />
            )}
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isRecommend
                ? 'Supervisor Recommendation (7.B)'
                : isApprove
                ? 'Approve Leave Application (7.C)'
                : 'Disapprove Leave Application (7.D)'}
            </h3>
            <p className="text-xs text-slate-500">
              {application.control_number || `Application #${application.id}`} &bull; {application.employee_name || 'Walk-in Staff'}
            </p>
          </div>
        </div>

        {/* Application Summary Box */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-900">Category:</span>{' '}
              <LeaveTypeBadge codeOrName={application.leave_type} />
            </div>
            <div>
              <span className="font-semibold text-slate-900">Working Days:</span>{' '}
              <span className="font-bold text-teal-900">{workingDays} day(s)</span>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <div className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              <span>
                {application.start_date} to {application.end_date}
              </span>
            </div>
            {barangayName && (
              <div className="inline-flex items-center gap-1 text-2xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full">
                <MapPin className="h-3 w-3" />
                {barangayName}
              </div>
            )}
          </div>
        </div>

        {/* DSS Advisory Notice */}
        {application.dss_recommendation && (
          <DssAdvisoryCard
            viewModel={dssViewModel}
            isAdmin={true}
          />
        )}

        {validationError && (
          <div className="rounded-lg bg-red-50 p-2.5 text-xs text-red-700 border border-red-200 font-medium">
            {validationError}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {isRecommend ? (
            <div className="space-y-3 bg-teal-50/40 p-3.5 rounded-xl border border-teal-200">
              <span className="text-2xs uppercase tracking-wider font-bold text-teal-900 block">
                Civil Service Form 6 Section 7.B Direct Supervisor Recommendation
              </span>

              <div className="flex gap-4 text-xs font-semibold text-slate-800">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="recDecision"
                    checked={recDecision === 'for_approval'}
                    onChange={() => setRecDecision('for_approval')}
                    className="accent-teal-700"
                  />
                  For Approval
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="recDecision"
                    checked={recDecision === 'for_disapproval'}
                    onChange={() => setRecDecision('for_disapproval')}
                    className="accent-rose-600"
                  />
                  For Disapproval
                </label>
              </div>

              <div>
                <label className="block text-2xs font-bold text-slate-700 mb-1">
                  Recommendation Reason *
                </label>
                <textarea
                  rows={3}
                  required
                  value={recReason}
                  onChange={(e) => setRecReason(e.target.value)}
                  placeholder="Provide staffing/operational justification for your recommendation..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                />
              </div>
            </div>
          ) : isApprove ? (
            /* Approve Form Fields */
            <div className="space-y-3 bg-emerald-50/40 p-3.5 rounded-xl border border-emerald-200">
              <span className="text-2xs uppercase tracking-wider font-bold text-emerald-900 block">
                Civil Service Form 6 Section 7.D Approval Breakdown
              </span>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-2xs font-bold text-slate-700 mb-1">
                    Days with Pay *
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max={workingDays}
                    required
                    value={daysWithPay}
                    onChange={(e) => setDaysWithPay(parseFloat(e.target.value) || 0)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 font-semibold focus:border-teal-700 focus:outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-2xs font-bold text-slate-700 mb-1">
                    Days without Pay *
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max={workingDays}
                    required
                    value={daysWithoutPay}
                    onChange={(e) => setDaysWithoutPay(parseFloat(e.target.value) || 0)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 font-semibold focus:border-teal-700 focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-2xs font-bold text-slate-700 mb-1">
                  Others (Specify)
                </label>
                <input
                  type="text"
                  value={approvedOthers}
                  onChange={(e) => setApprovedOthers(e.target.value)}
                  placeholder="e.g. Subject to availability of replacement nurse"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-2xs font-bold text-slate-700 mb-1">
                  Administrative Remarks {hasCriticalStaffWarning && criticalOverride ? '*' : '(Optional)'}
                </label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="e.g. Approved. Duty staffing schedule verified."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                />
              </div>

              {hasCriticalStaffWarning && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-1.5">
                  <div className="text-2xs font-bold text-amber-900">
                    Peak-Period / Critical Staffing Guard Active
                  </div>
                  <p className="text-3xs text-amber-800">
                    DSS flagged critical understaffing or staff-mix imbalance. Discretionary leave approvals require either disapproval or an explicit override justification.
                  </p>
                  <label className="flex items-center gap-2 text-2xs font-semibold text-amber-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={criticalOverride}
                      onChange={(e) => setCriticalOverride(e.target.checked)}
                      className="rounded accent-amber-700"
                    />
                    Confirm Critical Understaffing Override (requires remarks above)
                  </label>
                </div>
              )}
            </div>
          ) : (
            /* Rejection Form Fields */
            <div className="space-y-3 bg-red-50/40 p-3.5 rounded-xl border border-red-200">
              <span className="text-2xs uppercase tracking-wider font-bold text-red-900 block">
                Civil Service Form 6 Section 7.D Disapproval Reason
              </span>

              <div>
                <label className="block text-2xs font-bold text-slate-700 mb-1">
                  Disapproval Reason *
                </label>
                <textarea
                  rows={3}
                  required
                  value={disapprovalReason}
                  onChange={(e) => setDisapprovalReason(e.target.value)}
                  placeholder="e.g. Coverage critical: Approving this leave would drop clinic duty staff below minimum safe threshold."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-red-600 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-2xs font-bold text-slate-700 mb-1">
                  Additional Internal Remarks (Optional)
                </label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="e.g. Applicant notified via SMS"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-red-600 focus:outline-hidden"
                />
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={isProcessing}
              onClick={onClose}
              className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isProcessing}
              className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold text-white shadow-soft transition-all disabled:opacity-50 ${
                isRecommend
                  ? 'bg-teal-700 hover:bg-teal-800 focus:ring-2 focus:ring-teal-700/30'
                  : isApprove
                  ? 'bg-emerald-600 hover:bg-emerald-700 focus:ring-2 focus:ring-emerald-600/30'
                  : 'bg-red-600 hover:bg-red-700 focus:ring-2 focus:ring-red-600/30'
              }`}
            >
              {isProcessing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {isRecommend
                ? 'Submit Recommendation (7.B)'
                : isApprove
                ? 'Confirm Approval (CS Form 6)'
                : 'Confirm Disapproval (CS Form 6)'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
