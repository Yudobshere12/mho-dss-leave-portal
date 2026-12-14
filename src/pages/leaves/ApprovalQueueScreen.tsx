import React, { useState, useEffect, useCallback, useMemo } from 'react'
import {
  Calendar,
  Clock,
  RotateCcw,
  CheckCircle2,
  XCircle,
  FileText,
  MapPin,
  Shield,
  ClipboardCheck,
} from 'lucide-react'
import { useDevRole } from '../../context/DevRoleContext'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { supabase } from '../../lib/supabase'
import { useBarangays } from '../../lib/barangays'
import { MESSAGES, getErrorMessage } from '../../lib/messages'
import {
  useApprovalAuthority,
  normalizeLeaveStatus,
  getLeaveStatusLabel,
  getLeaveStatusBadgeClass,
  canTakeFinalDecisionOnApplication,
} from '../../lib/leaveStatus'
import { DssBadge } from '../../components/DssBadge'
import {
  DecisionDialog,
  type ApprovalPayload,
  type RejectionPayload,
  type RecommendationPayload,
} from '../../components/DecisionDialog'
import { CSForm6DetailModal } from '../../components/CSForm6DetailModal'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { NotAuthorizedFallback } from '../../components/NotAuthorizedFallback'
import { LeaveTypeBadge } from '../../components/LeaveTypeBadge'
import { ApprovalQueueSkeleton } from './ApprovalQueueSkeleton'
import { useSkeletonDelayedLoading } from '../../hooks/useSkeletonLoading'
import { useSystemSettings } from '../../lib/systemSettings'
import type { Database } from '../../types/database.types'

type LeaveApplication = Database['public']['Tables']['leave_applications']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

export const ApprovalQueueScreen: React.FC = () => {
  const { currentUser, availableProfiles } = useDevRole()
  const { user: authUser, role: authRole, refreshProfile } = useAuth()
  const { showToast } = useToast()
  const { settings } = useSystemSettings()
  const { barangays } = useBarangays()

  const activeUserId = authUser?.id || currentUser.id
  const activeRole = authRole || currentUser.role
  const [directoryProfiles, setDirectoryProfiles] = useState<Profile[]>([])

  const effectiveProfiles = useMemo(
    () => (directoryProfiles.length > 0 ? directoryProfiles : availableProfiles),
    [directoryProfiles, availableProfiles]
  )

  const {
    isActiveDelegate,
    isSupervisor,
    isHigherAuthority,
    canAccessApprovals,
    refreshAuthority,
  } = useApprovalAuthority(activeUserId, activeRole, effectiveProfiles)

  const [applications, setApplications] = useState<LeaveApplication[]>([])
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const showSkeleton = useSkeletonDelayedLoading(isLoading)

  // Decision Modal State
  const [selectedApp, setSelectedApp] = useState<LeaveApplication | null>(null)
  const [decisionAction, setDecisionAction] = useState<'APPROVE' | 'REJECT' | 'RECOMMEND' | null>(null)
  const [isProcessing, setIsProcessing] = useState<boolean>(false)

  // Form 6 Details Modal State
  const [detailModalApp, setDetailModalApp] = useState<LeaveApplication | null>(null)

  const isFinalApprover =
    activeRole === 'MHO_HEAD' || isActiveDelegate || isHigherAuthority

  const getBarangayName = useCallback(
    (userId: string | null) => {
      if (!userId) return null
      const prof = effectiveProfiles.find((p) => p.id === userId)
      if (!prof?.barangay_id) return null
      return barangays.find((b) => b.id === prof.barangay_id)?.name || null
    },
    [effectiveProfiles, barangays]
  )

  const getSupervisorId = useCallback(
    (userId: string | null): string | null => {
      if (!userId) return null
      return effectiveProfiles.find((p) => p.id === userId)?.supervisor_id ?? null
    },
    [effectiveProfiles]
  )

  const fetchPendingQueue = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)

    try {
      const [appsResult, profilesResult] = await Promise.all([
        supabase
          .from('leave_applications')
          .select('*')
          .in('status', ['SUBMITTED', 'PENDING', 'RECOMMENDED', 'NOT_RECOMMENDED'])
          .order('created_at', { ascending: true }),
        supabase
          .from('profiles')
          .select('*')
          .order('full_name'),
      ])

      if (appsResult.error) {
        throw new Error(appsResult.error.message)
      }
      if (!profilesResult.error && profilesResult.data) {
        setDirectoryProfiles(profilesResult.data)
      }
      setApplications(appsResult.data || [])
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMessage(msg)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchPendingQueue()
  }, [fetchPendingQueue])

  // Split queue into Supervisor Recommendation (7.B), Executive Decision (7.C / 7.D), and Stage 2 Monitoring
  const { supervisorQueue, finalDecisionQueue, awaitingSupervisorQueue } = useMemo(() => {
    const supItems: LeaveApplication[] = []
    const execItems: LeaveApplication[] = []
    const awaitingSupItems: LeaveApplication[] = []

    for (const app of applications) {
      // Nobody can act on their own leave application
      if (app.user_id && app.user_id === activeUserId) continue

      const norm = normalizeLeaveStatus(app.status)
      const supId = getSupervisorId(app.user_id)
      const applicantRole = app.user_id
        ? (effectiveProfiles.find((p) => p.id === app.user_id)?.role ?? null)
        : null
      const canDecide = canTakeFinalDecisionOnApplication({
        callerId: activeUserId,
        callerRole: activeRole,
        isActiveDelegate,
        isHigherAuthority,
        applicantUserId: app.user_id,
        applicantRole,
      })

      if (norm === 'SUBMITTED') {
        if (supId === activeUserId) {
          supItems.push(app)
        } else if (!supId && canDecide) {
          // No assigned Direct Supervisor: route straight to authorized final approver
          execItems.push(app)
        } else if (supId && isFinalApprover) {
          // Visible read-only Stage 2 tracker for MHO Head / Acting Head so filed staff leaves never appear missing
          awaitingSupItems.push(app)
        }
      } else if (norm === 'RECOMMENDED' || norm === 'NOT_RECOMMENDED') {
        if (canDecide) {
          execItems.push(app)
        }
      }
    }

    return {
      supervisorQueue: supItems,
      finalDecisionQueue: execItems,
      awaitingSupervisorQueue: awaitingSupItems,
    }
  }, [
    applications,
    activeUserId,
    activeRole,
    isActiveDelegate,
    isHigherAuthority,
    isFinalApprover,
    effectiveProfiles,
    getSupervisorId,
  ])

  const handleOpenDialog = (
    app: LeaveApplication,
    action: 'APPROVE' | 'REJECT' | 'RECOMMEND'
  ) => {
    setSelectedApp(app)
    setDecisionAction(action)
  }

  const handleConfirmDecision = async (
    applicationId: number,
    decisionPayload: ApprovalPayload | RejectionPayload | RecommendationPayload | string
  ) => {
    setIsProcessing(true)

    try {
      if (decisionAction === 'RECOMMEND') {
        const payload = decisionPayload as RecommendationPayload
        const { error } = await supabase.rpc('recommend_leave', {
          p_leave_id: applicationId,
          p_recommendation: payload.recommendation,
          p_reason: payload.reason,
        })
        if (error) throw new Error(error.message)

        showToast({
          type: 'success',
          message: MESSAGES.decisions.recommendedSuccess(applicationId),
        })
      } else if (decisionAction === 'APPROVE') {
        const payload: ApprovalPayload =
          typeof decisionPayload === 'object' && 'approved_days_with_pay' in decisionPayload
            ? decisionPayload
            : {
                approved_days_with_pay: 0,
                approved_days_without_pay: 0,
                approved_others: null,
                remarks: typeof decisionPayload === 'string' ? decisionPayload : null,
              }

        const { error } = await supabase.rpc('approve_leave', {
          p_leave_id: applicationId,
          p_approved_days_with_pay: payload.approved_days_with_pay,
          p_approved_days_without_pay: payload.approved_days_without_pay,
          p_approved_others: payload.approved_others,
          p_remarks: payload.remarks,
          p_critical_override: Boolean(payload.critical_override),
        })
        if (error) throw new Error(error.message)

        showToast({
          type: 'success',
          message: MESSAGES.decisions.approvedSuccess(applicationId),
        })
      } else {
        const payload: RejectionPayload =
          typeof decisionPayload === 'object' && 'disapproval_reason' in decisionPayload
            ? decisionPayload
            : {
                disapproval_reason:
                  typeof decisionPayload === 'string' ? decisionPayload : 'Disapproved by MHO Head',
                remarks: null,
              }

        const { error } = await supabase.rpc('reject_leave', {
          p_leave_id: applicationId,
          p_disapproval_reason: payload.disapproval_reason,
          p_remarks: payload.remarks,
        })
        if (error) throw new Error(error.message)

        showToast({
          type: 'success',
          message: MESSAGES.decisions.disapprovedSuccess(applicationId),
        })
      }

      await fetchPendingQueue()
      await refreshAuthority()
      setSelectedApp(null)
      setDecisionAction(null)
      refreshProfile().catch(console.error)
    } catch (err: unknown) {
      showToast({
        type: 'error',
        title: 'Decision Failed',
        message: MESSAGES.decisions.decisionFailed(getErrorMessage(err)),
      })
    } finally {
      setIsProcessing(false)
    }
  }

  if (!canAccessApprovals && !isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Leave Approval Queue" />
        <NotAuthorizedFallback message="Access to the approval queue is restricted to the MHO Head, an active Acting Head (OIC) delegate, configured Higher Authority, or assigned Direct Supervisors." />
      </div>
    )
  }

  const renderCard = (app: LeaveApplication, mode: 'SUPERVISOR' | 'FINAL' | 'MONITOR_STAGE2') => {
    const brgy = getBarangayName(app.user_id)
    const norm = normalizeLeaveStatus(app.status)
    const supProf = app.recommended_by
      ? effectiveProfiles.find((p) => p.id === app.recommended_by)
      : null
    const assignedSupId = getSupervisorId(app.user_id)
    const assignedSupName = assignedSupId
      ? effectiveProfiles.find((p) => p.id === assignedSupId)?.full_name || 'Assigned Supervisor'
      : null

    return (
      <div
        key={`${mode}-${app.id}`}
        className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-2xs hover:border-slate-300 transition-all space-y-3"
      >
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h3 className="font-bold text-slate-900 text-sm">
              {app.employee_name || 'Walk-in Applicant'}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 mt-1">
              <span className="font-mono text-3xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                {app.control_number || `Leave-${app.id}`}
              </span>
              {app.position_at_filing && (
                <span className="text-3xs text-slate-500">{app.position_at_filing}</span>
              )}
              {brgy && (
                <span className="inline-flex items-center gap-0.5 text-3xs font-medium text-teal-700 bg-teal-50/70 border border-teal-200 px-1.5 py-0.5 rounded">
                  <MapPin className="h-2.5 w-2.5" />
                  {brgy}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col items-end gap-1">
            <DssBadge recommendation={app.dss_recommendation} />
            <span className={`rounded-full px-2 py-0.5 text-3xs font-bold ${getLeaveStatusBadgeClass(app.status)}`}>
              {getLeaveStatusLabel(app.status)}
            </span>
          </div>
        </div>

        <div className="space-y-1.5 text-slate-600">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-900">Type:</span>{' '}
            <LeaveTypeBadge codeOrName={app.leave_type} />
            {app.other_leave_type && (
              <span className="text-2xs text-slate-500 truncate">({app.other_leave_type})</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            <span>
              {app.start_date} &rarr; {app.end_date}
            </span>
          </div>
          <div className="flex items-center gap-1.5 font-bold text-teal-800">
            <Clock className="h-3.5 w-3.5 text-teal-700" />
            <span>{app.working_days ?? app.total_days} Working Day(s)</span>
          </div>
        </div>

        {/* Show Section 7.B Recommendation when already recorded */}
        {(norm === 'RECOMMENDED' || norm === 'NOT_RECOMMENDED') && (
          <div
            className={`rounded-lg border p-2.5 text-2xs space-y-1 ${
              norm === 'RECOMMENDED'
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : 'border-orange-200 bg-orange-50/70 text-orange-900'
            }`}
          >
            <div className="font-bold flex items-center justify-between">
              <span>
                7.B Supervisor Recommendation:{' '}
                {app.recommendation === 'for_disapproval' ? 'For Disapproval' : 'For Approval'}
              </span>
              {supProf && <span className="font-normal opacity-80">by {supProf.full_name}</span>}
            </div>
            {app.recommendation_reason && (
              <div className="italic">&ldquo;{app.recommendation_reason}&rdquo;</div>
            )}
          </div>
        )}

        {app.reason && (
          <p className="text-xs text-slate-600 bg-slate-50 p-2.5 border border-slate-200 rounded-lg">
            &ldquo;{app.reason}&rdquo;
          </p>
        )}

        <div className="flex flex-col sm:flex-row justify-between sm:items-center pt-2 border-t border-slate-100 gap-2">
          <div className="flex items-center gap-2">
            <span className="text-2xs text-slate-400">
              Filed {app.date_of_filing || new Date(app.created_at).toLocaleDateString()}
            </span>
            <button
              type="button"
              onClick={() => setDetailModalApp(app)}
              className="inline-flex items-center gap-1 text-2xs font-semibold text-teal-700 hover:text-teal-900 hover:underline"
            >
              <FileText className="h-3 w-3" />
              View Form 6
            </button>
          </div>

          {mode === 'MONITOR_STAGE2' ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-2xs font-semibold text-amber-800">
              <Clock className="h-3 w-3" />
              Awaiting 7.B from {assignedSupName}
            </span>
          ) : mode === 'SUPERVISOR' ? (
            <button
              type="button"
              onClick={() => handleOpenDialog(app, 'RECOMMEND')}
              className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 shadow-2xs transition-colors"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              Record Recommendation (7.B)
            </button>
          ) : (
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => handleOpenDialog(app, 'REJECT')}
                className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-3.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors"
              >
                <XCircle className="h-3.5 w-3.5" />
                Disapprove
              </button>
              <button
                type="button"
                onClick={() => handleOpenDialog(app, 'APPROVE')}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 shadow-2xs transition-colors"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approve
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave Approval Queue"
        action={
          <button
            onClick={() => {
              fetchPendingQueue()
              refreshAuthority()
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {/* Reviewer Authority Notice */}
      <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 text-xs text-teal-900 flex flex-col sm:flex-row justify-between sm:items-center gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span>Reviewing as:</span>
          <strong>{currentUser.full_name}</strong>
          {isActiveDelegate && (
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-700 text-white px-2.5 py-0.5 text-3xs font-bold">
              <Shield className="h-3 w-3" />
              Acting MHO Head / OIC
            </span>
          )}
          {isHigherAuthority && activeRole !== 'MHO_HEAD' && (
            <span className="inline-flex items-center rounded-full bg-indigo-700 text-white px-2.5 py-0.5 text-3xs font-bold">
              Higher Authority
            </span>
          )}
          {isSupervisor && (
            <span className="inline-flex items-center rounded-full bg-slate-800 text-white px-2.5 py-0.5 text-3xs font-bold">
              Direct Supervisor
            </span>
          )}
        </div>
        <div className="text-2xs text-teal-800">
          Office Head Signatory: <strong>{settings.mho_name}</strong> ({settings.mho_title})
        </div>
      </div>

      {showSkeleton ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft">
          <ApprovalQueueSkeleton />
        </div>
      ) : errorMessage ? (
        <ErrorState message={errorMessage} onRetry={fetchPendingQueue} />
      ) : supervisorQueue.length === 0 && finalDecisionQueue.length === 0 && awaitingSupervisorQueue.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft">
          <EmptyState
            title="Approval Queue Clean"
            description="There are currently no leave applications awaiting your recommendation or final decision."
          />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Stage 2: Supervisor Recommendation Queue (7.B) */}
          {supervisorQueue.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="type-section-title text-slate-900">
                    Stage 2 &bull; Direct Supervisor Recommendation (Section 7.B)
                  </h2>
                  <p className="text-2xs text-slate-500">
                    Record your recommendation (For Approval / For Disapproval with reason) before forwarding to the MHO Head.
                  </p>
                </div>
                <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-2xs font-bold">
                  {supervisorQueue.length} pending
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {supervisorQueue.map((app) => renderCard(app, 'SUPERVISOR'))}
              </div>
            </section>
          )}

          {/* Stage 3: Final Executive Action Queue (7.C / 7.D) */}
          {isFinalApprover && (
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="type-section-title text-slate-900">
                    Stage 3 &bull; MHO Head / Acting Head Final Decision (Sections 7.C &amp; 7.D)
                  </h2>
                  <p className="text-2xs text-slate-500">
                    Final approval deducts leave credits; disapproval records Section 7.D justification.
                  </p>
                </div>
                <span className="rounded-full bg-teal-100 text-teal-800 px-2.5 py-0.5 text-2xs font-bold">
                  {finalDecisionQueue.length} ready
                </span>
              </div>
              {finalDecisionQueue.length === 0 ? (
                <EmptyState
                  title="No Applications Ready for Final Decision"
                  description="Submitted applications with an assigned supervisor appear here once Section 7.B recommendation is completed."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {finalDecisionQueue.map((app) => renderCard(app, 'FINAL'))}
                </div>
              )}
            </section>
          )}

          {/* Read-only Stage 2 visibility for Final Approver when staff leaves are still with Direct Supervisor */}
          {isFinalApprover && awaitingSupervisorQueue.length > 0 && (
            <section className="rounded-2xl border border-amber-200/80 bg-amber-50/30 p-6 shadow-soft space-y-4">
              <div className="flex items-center justify-between border-b border-amber-200/60 pb-3">
                <div>
                  <h2 className="type-section-title text-slate-900">
                    In Stage 2 &bull; Awaiting Direct Supervisor Recommendation (Section 7.B)
                  </h2>
                  <p className="text-2xs text-slate-600">
                    These submitted applications are currently with the applicant&apos;s assigned Direct Supervisor for Section 7.B endorsement before reaching final action.
                  </p>
                </div>
                <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-2xs font-bold">
                  {awaitingSupervisorQueue.length} in review
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {awaitingSupervisorQueue.map((app) => renderCard(app, 'MONITOR_STAGE2'))}
              </div>
            </section>
          )}
        </div>
      )}

      <DecisionDialog
        application={selectedApp}
        action={decisionAction}
        isOpen={Boolean(selectedApp && decisionAction)}
        isProcessing={isProcessing}
        barangayName={selectedApp ? getBarangayName(selectedApp.user_id) : null}
        onClose={() => {
          setSelectedApp(null)
          setDecisionAction(null)
        }}
        onConfirm={handleConfirmDecision}
      />

      <CSForm6DetailModal
        application={detailModalApp}
        isOpen={Boolean(detailModalApp)}
        onClose={() => setDetailModalApp(null)}
        barangayName={detailModalApp ? getBarangayName(detailModalApp.user_id) : null}
        officeName={settings.office_name}
        hrmoName={settings.hrmo_name}
        hrmoTitle={settings.hrmo_title}
        mhoName={settings.mho_name}
        mhoTitle={settings.mho_title}
      />
    </div>
  )
}

export default ApprovalQueueScreen
