import React, { useState, useMemo } from 'react'
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Calendar,
  MapPin,
} from 'lucide-react'
import { LeaveTypeBadge } from './LeaveTypeBadge'
import { DssAdvisoryCard } from './DssAdvisoryCard'
import { FacilityHeadcountPreview, type FacilityProjectionRow } from './FacilityHeadcountPreview'
import { Modal } from './Modal'
import { FieldErrorPopover } from './FieldPopover'
import { parseDssFromColumn } from '../lib/dssPresenter'
import { MESSAGES } from '../lib/messages'
import { decisionRecommendSchema, decisionDisapproveSchema } from '../lib/validation'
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
  staffingProjection?: FacilityProjectionRow[]
  onClose: () => void
  onConfirm: (
    applicationId: number,
    decisionPayload: ApprovalPayload | RejectionPayload | RecommendationPayload | string
  ) => Promise<void>
}

interface DecisionDialogBodyProps {
  application: LeaveApplication
  action: 'APPROVE' | 'REJECT' | 'RECOMMEND'
  isProcessing: boolean
  barangayName?: string | null
  staffingProjection?: FacilityProjectionRow[]
  onClose: () => void
  onConfirm: DecisionDialogProps['onConfirm']
}

const DecisionDialogBody: React.FC<DecisionDialogBodyProps> = ({
  application,
  action,
  isProcessing,
  barangayName,
  staffingProjection,
  onClose,
  onConfirm,
}) => {
  const workingDays = application.working_days ?? application.total_days
  const [remarks, setRemarks] = useState('')
  const [daysWithPay, setDaysWithPay] = useState<number>(workingDays)
  const [daysWithoutPay, setDaysWithoutPay] = useState<number>(0)
  const [approvedOthers, setApprovedOthers] = useState<string>('')
  const [disapprovalReason, setDisapprovalReason] = useState<string>('')
  const [recDecision, setRecDecision] = useState<'for_approval' | 'for_disapproval'>('for_approval')
  const [recReason, setRecReason] = useState<string>('')
  const [criticalOverride, setCriticalOverride] = useState<boolean>(false)
  const [hasProjectionCritical, setHasProjectionCritical] = useState<boolean>(false)
  const [fieldError, setFieldError] = useState<{ field: 'recReason' | 'days' | 'remarks' | 'disapprovalReason'; message: string } | null>(null)

  const dssViewModel = useMemo(() => {
    if (!application.dss_recommendation) return null
    return parseDssFromColumn(application.dss_recommendation, {
      leaveTypeName: application.leave_type,
      startDate: application.start_date,
      endDate: application.end_date,
      requestedDays: workingDays,
    })
  }, [application, workingDays])

  const hasCriticalStaffWarning = Boolean(
    hasProjectionCritical ||
      (application.dss_recommendation &&
        /critical understaffing|coverage warning|staff-mix imbalance/i.test(
          application.dss_recommendation
        ))
  )

  const isApprove = action === 'APPROVE'
  const isRecommend = action === 'RECOMMEND'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFieldError(null)

    if (isRecommend) {
      const parsed = decisionRecommendSchema.safeParse({ reason: recReason })
      if (!parsed.success) {
        setFieldError({ field: 'recReason', message: parsed.error.issues[0]?.message || MESSAGES.decisions.recReasonRequired })
        return
      }
      await onConfirm(application.id, {
        recommendation: recDecision,
        reason: parsed.data.reason,
      })
      return
    }

    if (isApprove) {
      const totalDecidedDays = Number(daysWithPay) + Number(daysWithoutPay)
      if (totalDecidedDays > workingDays) {
        setFieldError({
          field: 'days',
          message: MESSAGES.decisions.daysSumExceeded(daysWithPay, daysWithoutPay, workingDays),
        })
        return
      }

      if (hasCriticalStaffWarning && criticalOverride && !remarks.trim()) {
        setFieldError({
          field: 'remarks',
          message: MESSAGES.decisions.overrideRemarksRequired,
        })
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
      const parsed = decisionDisapproveSchema.safeParse({ disapprovalReason })
      if (!parsed.success) {
        setFieldError({
          field: 'disapprovalReason',
          message: parsed.error.issues[0]?.message || MESSAGES.decisions.disapprovalReasonRequired,
        })
        return
      }

      await onConfirm(application.id, {
        disapproval_reason: parsed.data.disapprovalReason,
        remarks: remarks.trim() || null,
      })
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-5">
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
          <h3 className="font-display text-lg font-bold text-slate-900 leading-snug">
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

      {/* Form */}
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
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

            <div className="relative">
              <label className="block text-2xs font-bold text-slate-700 mb-1" htmlFor="recReasonInput">
                Recommendation Reason *
              </label>
              <FieldErrorPopover
                id="recReason-error"
                show={fieldError?.field === 'recReason'}
                message={fieldError?.message}
              />
              <textarea
                id="recReasonInput"
                rows={3}
                aria-invalid={fieldError?.field === 'recReason'}
                aria-describedby={fieldError?.field === 'recReason' ? 'recReason-error' : undefined}
                value={recReason}
                onChange={(e) => {
                  setRecReason(e.target.value)
                  if (fieldError?.field === 'recReason') setFieldError(null)
                }}
                placeholder="Provide staffing/operational justification for your recommendation..."
                className={`w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 focus:outline-hidden ${
                  fieldError?.field === 'recReason'
                    ? 'border-red-400 focus:border-red-600'
                    : 'border-slate-300 focus:border-teal-700'
                }`}
              />
            </div>
          </div>
        ) : isApprove ? (
          <div className="space-y-3 bg-emerald-50/40 p-3.5 rounded-xl border border-emerald-200">
            <FacilityHeadcountPreview
              applicationId={application.id}
              applicantUserId={application.user_id}
              startDate={application.start_date}
              endDate={application.end_date}
              initialRows={staffingProjection}
              onCriticalDetected={setHasProjectionCritical}
            />
            <span className="text-2xs uppercase tracking-wider font-bold text-emerald-900 block">
              Civil Service Form 6 Section 7.D Approval Breakdown
            </span>

            <div className="relative grid grid-cols-2 gap-3">
              <FieldErrorPopover
                id="daysSum-error"
                show={fieldError?.field === 'days'}
                message={fieldError?.message}
              />
              <div>
                <label className="block text-2xs font-bold text-slate-700 mb-1" htmlFor="daysWithPayInput">
                  Days with Pay *
                </label>
                <input
                  id="daysWithPayInput"
                  type="number"
                  step="0.5"
                  min="0"
                  max={workingDays}
                  aria-invalid={fieldError?.field === 'days'}
                  value={daysWithPay}
                  onChange={(e) => {
                    setDaysWithPay(parseFloat(e.target.value) || 0)
                    if (fieldError?.field === 'days') setFieldError(null)
                  }}
                  className={`w-full rounded-lg border bg-white px-3 py-1.5 text-xs text-slate-900 font-semibold focus:outline-hidden ${
                    fieldError?.field === 'days'
                      ? 'border-red-400 focus:border-red-600'
                      : 'border-slate-300 focus:border-teal-700'
                  }`}
                />
              </div>
              <div>
                <label className="block text-2xs font-bold text-slate-700 mb-1" htmlFor="daysWithoutPayInput">
                  Days without Pay *
                </label>
                <input
                  id="daysWithoutPayInput"
                  type="number"
                  step="0.5"
                  min="0"
                  max={workingDays}
                  aria-invalid={fieldError?.field === 'days'}
                  value={daysWithoutPay}
                  onChange={(e) => {
                    setDaysWithoutPay(parseFloat(e.target.value) || 0)
                    if (fieldError?.field === 'days') setFieldError(null)
                  }}
                  className={`w-full rounded-lg border bg-white px-3 py-1.5 text-xs text-slate-900 font-semibold focus:outline-hidden ${
                    fieldError?.field === 'days'
                      ? 'border-red-400 focus:border-red-600'
                      : 'border-slate-300 focus:border-teal-700'
                  }`}
                />
              </div>
            </div>

            <div>
              <label className="block text-2xs font-bold text-slate-700 mb-1" htmlFor="approvedOthersInput">
                Others (Specify)
              </label>
              <input
                id="approvedOthersInput"
                type="text"
                value={approvedOthers}
                onChange={(e) => setApprovedOthers(e.target.value)}
                placeholder="e.g. Subject to availability of replacement nurse"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
              />
            </div>

            <div className="relative">
              <label className="block text-2xs font-bold text-slate-700 mb-1" htmlFor="adminRemarksInput">
                Administrative Remarks {hasCriticalStaffWarning && criticalOverride ? '*' : '(Optional)'}
              </label>
              <FieldErrorPopover
                id="overrideRemarks-error"
                show={fieldError?.field === 'remarks'}
                message={fieldError?.message}
              />
              <textarea
                id="adminRemarksInput"
                rows={2}
                aria-invalid={fieldError?.field === 'remarks'}
                aria-describedby={fieldError?.field === 'remarks' ? 'overrideRemarks-error' : undefined}
                value={remarks}
                onChange={(e) => {
                  setRemarks(e.target.value)
                  if (fieldError?.field === 'remarks') setFieldError(null)
                }}
                placeholder="e.g. Approved. Duty staffing schedule verified."
                className={`w-full rounded-lg border bg-white px-3 py-1.5 text-xs text-slate-900 focus:outline-hidden ${
                  fieldError?.field === 'remarks'
                    ? 'border-red-400 focus:border-red-600'
                    : 'border-slate-300 focus:border-teal-700'
                }`}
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
          <div className="space-y-3 bg-red-50/40 p-3.5 rounded-xl border border-red-200">
            <span className="text-2xs uppercase tracking-wider font-bold text-red-900 block">
              Civil Service Form 6 Section 7.D Disapproval Reason
            </span>

            <div className="relative">
              <label className="block text-2xs font-bold text-slate-700 mb-1" htmlFor="disapprovalReasonInput">
                Disapproval Reason *
              </label>
              <FieldErrorPopover
                id="disapprovalReason-error"
                show={fieldError?.field === 'disapprovalReason'}
                message={fieldError?.message}
              />
              <textarea
                id="disapprovalReasonInput"
                rows={3}
                aria-invalid={fieldError?.field === 'disapprovalReason'}
                aria-describedby={fieldError?.field === 'disapprovalReason' ? 'disapprovalReason-error' : undefined}
                value={disapprovalReason}
                onChange={(e) => {
                  setDisapprovalReason(e.target.value)
                  if (fieldError?.field === 'disapprovalReason') setFieldError(null)
                }}
                placeholder="e.g. Coverage critical: Approving this leave would drop clinic duty staff below minimum safe threshold."
                className={`w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 focus:outline-hidden ${
                  fieldError?.field === 'disapprovalReason'
                    ? 'border-red-400 focus:border-red-600'
                    : 'border-slate-300 focus:border-red-600'
                }`}
              />
            </div>

            <div>
              <label className="block text-2xs font-bold text-slate-700 mb-1" htmlFor="rejectRemarksInput">
                Additional Internal Remarks (Optional)
              </label>
              <input
                id="rejectRemarksInput"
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
  )
}

export const DecisionDialog: React.FC<DecisionDialogProps> = ({
  application,
  action,
  isOpen,
  isProcessing,
  barangayName,
  staffingProjection,
  onClose,
  onConfirm,
}) => {
  if (!isOpen || !application || !action) return null

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        action === 'RECOMMEND'
          ? 'Supervisor Recommendation (7.B)'
          : action === 'APPROVE'
          ? 'Approve Leave Application (7.C)'
          : 'Disapprove Leave Application (7.D)'
      }
      maxWidthClass="max-w-lg"
      preventClose={isProcessing}
    >
      <DecisionDialogBody
        key={`${application.id}-${action}`}
        application={application}
        action={action}
        isProcessing={isProcessing}
        barangayName={barangayName}
        staffingProjection={staffingProjection}
        onClose={onClose}
        onConfirm={onConfirm}
      />
    </Modal>
  )
}
