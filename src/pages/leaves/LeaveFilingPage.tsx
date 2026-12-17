import React, { useState, useEffect, useMemo } from 'react'
import {
  FileSignature,
  Calendar,
  Send,
  Loader2,
  AlertTriangle,
  Clock,
  UserCheck,
  UserPlus,
  Building,
  User,
  Lock,
  Banknote,
  Eye,
  EyeOff,
  MapPin,
  Download,
  WifiOff,
  RefreshCw,
} from 'lucide-react'
import { useDevRole } from '../../context/DevRoleContext'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { supabase } from '../../lib/supabase'
import { countWorkingDays } from '../../utils/weekday'
import { findBlackoutOverlaps, type BlackoutPeriodLike } from '../../utils/calendarUtils'
import { useBarangays } from '../../lib/barangays'
import { useFacilities } from '../../lib/facilities'
import { downloadCsForm6Pdf } from '../../lib/leavePdf'
import { MESSAGES, getErrorMessage } from '../../lib/messages'
import { DEFAULT_ADVANCE_NOTICE_DAYS } from '../../lib/validation'
import {
  useOnlineStatus,
  getOfflineLeaveQueue,
  enqueueOfflineLeave,
  removeOfflineLeaveItem,
  syncOfflineLeaveQueue,
  type QueuedOfflineLeave,
} from '../../utils/offlineQueue'
import { isActiveEmployed, hasPaidLeaveEntitlement } from '../../utils/workforce'
import { PrivacyNoticeLink } from '../../components/PrivacyNoticeLink'
import { PageHeader } from '../../components/PageHeader'
import { NotAuthorizedFallback } from '../../components/NotAuthorizedFallback'
import { LeaveTypeBadge } from '../../components/LeaveTypeBadge'
import { DssAdvisoryCard } from '../../components/DssAdvisoryCard'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { FieldErrorPopover } from '../../components/FieldPopover'
import { parseDssFromRpc } from '../../lib/dssPresenter'
import { FALLBACK_LEAVE_TYPES, type LeaveTypeRecord } from '../../lib/leaveTypes'
import { useSystemSettings } from '../../lib/systemSettings'
import { normalizeLeaveStatus } from '../../lib/leaveStatus'
import { LeaveFilingSkeleton } from './LeaveFilingSkeleton'
import { useSkeletonDelayedLoading } from '../../hooks/useSkeletonLoading'
import type { Database, CommutationType, LeaveDetails } from '../../types/database.types'

type LeaveType = Database['public']['Tables']['leave_applications']['Row']['leave_type']

function formatLastFirst(fullName: string | null | undefined): string {
  if (!fullName) return ''
  const parts = fullName.trim().split(/\s+/)
  if (parts.length <= 1) return fullName
  const last = parts[parts.length - 1]
  const rest = parts.slice(0, parts.length - 1).join(' ')
  return `${last}, ${rest}`
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

interface FieldErrors {
  walkInName?: string
  positionAtFiling?: string
  otherLeaveType?: string
  detailSpecify?: string
  detailIllness?: string
  startDate?: string
  endDate?: string
  workingDays?: string
  balance?: string
}

export const LeaveFilingPage: React.FC = () => {
  const { user, role: authRole, loading: authLoading } = useAuth()
  const { currentUser, availableProfiles, isLoading: devRoleLoading } = useDevRole()
  const { showToast } = useToast()
  const { settings, isLoading: settingsLoading } = useSystemSettings()
  const { barangays } = useBarangays()
  const { facilities } = useFacilities()

  const [todayDate] = useState<Date>(() => new Date())
  const todayIso = useMemo(() => toIsoDate(todayDate), [todayDate])
  const todayFormatted = useMemo(
    () =>
      todayDate.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
    [todayDate]
  )

  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeRecord[]>(FALLBACK_LEAVE_TYPES)
  const [blackoutPeriods, setBlackoutPeriods] = useState<BlackoutPeriodLike[]>([])
  const [isTypesLoading, setIsTypesLoading] = useState<boolean>(true)
  const [holidayDates, setHolidayDates] = useState<string[]>([])
  const [filingMode, setFilingMode] = useState<'SELF' | 'ON_BEHALF'>('SELF')

  // On-Behalf specific sub-state
  const [targetType, setTargetType] = useState<'REGISTERED' | 'WALK_IN'>('REGISTERED')
  const [selectedUserId, setSelectedUserId] = useState<string>('')
  const [walkInName, setWalkInName] = useState<string>('')

  // Form Header Fields - CS Form No. 6 (Revised 2020)
  const [positionOverride, setPositionOverride] = useState<string | null>(null)
  const [showSalaryField, setShowSalaryField] = useState<boolean>(false)
  const [monthlySalary, setMonthlySalary] = useState<number | null>(null)

  // Section 6.A & 6.B
  const [leaveType, setLeaveType] = useState<LeaveType>('VL')
  const [otherLeaveType, setOtherLeaveType] = useState('')
  const [detailLocation, setDetailLocation] = useState<'within_philippines' | 'abroad'>('within_philippines')
  const [detailCareType, setDetailCareType] = useState<'in_hospital' | 'out_patient'>('out_patient')
  const [detailIllness, setDetailIllness] = useState<string>('')
  const [detailStudyPurpose, setDetailStudyPurpose] = useState<'masters_completion' | 'bar_board_review'>('masters_completion')
  const [detailOtherPurpose, setDetailOtherPurpose] = useState<'' | 'monetization' | 'terminal_leave'>('')
  const [detailSpecify, setDetailSpecify] = useState<string>('')

  // Section 6.C & 6.D
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [commutation, setCommutation] = useState<CommutationType>('not_requested')
  const [reason, setReason] = useState('')

  // Validation & Submission state
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false)
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [lastSubmittedApp, setLastSubmittedApp] = useState<Database['public']['Tables']['leave_applications']['Row'] | null>(null)

  // Live DSS RPC check state
  const [dssRecommendation, setDssRecommendation] = useState<string>('')
  const [dssReason, setDssReason] = useState<string>('')
  const [isDssLoading, setIsDssLoading] = useState<boolean>(false)

  // Offline Queueing & RA 10173 State
  const isOnline = useOnlineStatus()
  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineLeave[]>(() => getOfflineLeaveQueue())
  const [isSyncingOffline, setIsSyncingOffline] = useState<boolean>(false)
  const [discardOfflineTarget, setDiscardOfflineTarget] = useState<QueuedOfflineLeave | null>(null)

  const activeRole = authRole || currentUser.role
  const canFileSelf = ['STAFF', 'MHO_ADMIN', 'MHO_HEAD'].includes(activeRole)
  const canFileOnBehalf = activeRole === 'MHO_ADMIN'

  const eligibleOnBehalfProfiles = useMemo(
    () =>
      availableProfiles.filter(
        (p) => !p.id.startsWith('a0000000-') && isActiveEmployed(p) && p.status === 'approved'
      ),
    [availableProfiles]
  )

  const defaultSelectedUserId = useMemo(() => {
    if (eligibleOnBehalfProfiles.length === 0) return ''
    const firstStaff = eligibleOnBehalfProfiles.find((p) => p.role === 'STAFF')
    return (firstStaff || eligibleOnBehalfProfiles[0]).id
  }, [eligibleOnBehalfProfiles])

  const effectiveSelectedUserId = selectedUserId || defaultSelectedUserId

  // Effective applicant profile
  const effectiveUserId =
    filingMode === 'SELF'
      ? user?.id || currentUser.id
      : targetType === 'REGISTERED'
      ? effectiveSelectedUserId || null
      : null

  const effectiveApplicantProfile = useMemo(() => {
    if (!effectiveUserId) return undefined
    return availableProfiles.find((p) => p.id === effectiveUserId) || (filingMode === 'SELF' ? currentUser : undefined)
  }, [availableProfiles, effectiveUserId, filingMode, currentUser])

  const isApplicantSeparated = Boolean(
    effectiveApplicantProfile && !isActiveEmployed(effectiveApplicantProfile)
  )
  const isNonPlantillaApplicant = Boolean(
    effectiveApplicantProfile && !hasPaidLeaveEntitlement(effectiveApplicantProfile.employment_status)
  )

  const effectiveEmployeeName =
    filingMode === 'SELF'
      ? currentUser.full_name
      : targetType === 'REGISTERED'
      ? effectiveApplicantProfile?.full_name || ''
      : walkInName.trim()

  const defaultPosition =
    filingMode === 'SELF'
      ? currentUser.position || ''
      : targetType === 'REGISTERED'
      ? effectiveApplicantProfile?.position || ''
      : ''

  const positionAtFiling = positionOverride !== null ? positionOverride : defaultPosition

  // Load dynamic leave types and optional holiday dates from system_settings
  useEffect(() => {
    let isMounted = true
    async function loadFormReferenceData() {
      try {
        const { data, error } = await supabase
          .from('leave_types')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true })

        if (!error && data && data.length > 0 && isMounted) {
          setLeaveTypes(data as LeaveTypeRecord[])
        }
      } catch (err) {
        console.warn('Using fallback leave types:', err)
      } finally {
        if (isMounted) {
          setIsTypesLoading(false)
        }
      }

      try {
        const { data: holidayRow } = await supabase
          .from('system_settings')
          .select('value')
          .eq('key', 'holidays')
          .maybeSingle()

        if (holidayRow?.value && isMounted) {
          let parsed: unknown = []
          try {
            parsed = JSON.parse(holidayRow.value)
          } catch {
            parsed = holidayRow.value.split(',').map((s) => s.trim())
          }
          if (Array.isArray(parsed)) {
            const dates = parsed
              .filter((d): d is string => typeof d === 'string' && d.trim().length >= 10)
              .map((d) => d.trim().slice(0, 10))
            setHolidayDates(dates)
          }
        }
      } catch {
        // Optional holiday list not configured in system_settings
      }

      try {
        const { data: blkData } = await supabase
          .from('peak_blackout_periods')
          .select('id, name, start_date, end_date, repeats_yearly, mode, exempt_leave_types, is_active')
          .eq('is_active', true)
        if (isMounted && Array.isArray(blkData)) {
          setBlackoutPeriods(blkData as BlackoutPeriodLike[])
        }
      } catch {
        // Ignore when unmigrated or unmocked
      }
    }
    loadFormReferenceData()
    return () => {
      isMounted = false
    }
  }, [])

  // Fetch optional confidential salary if permitted (owner or MHO_ADMIN/MHO_HEAD)
  useEffect(() => {
    let isMounted = true
    async function loadSalary() {
      if (!effectiveUserId) {
        if (isMounted) setMonthlySalary(null)
        return
      }
      try {
        const { data, error } = await supabase
          .from('employee_compensation')
          .select('monthly_salary')
          .eq('user_id', effectiveUserId)
          .maybeSingle()

        if (isMounted) {
          setMonthlySalary(!error && data ? Number(data.monthly_salary) : null)
        }
      } catch {
        if (isMounted) setMonthlySalary(null)
      }
    }
    loadSalary()
    return () => {
      isMounted = false
    }
  }, [effectiveUserId])

  // Working days count (excluding weekends & any configured holidays)
  const totalDays = useMemo(() => {
    if (!startDate || !endDate) return 0
    return countWorkingDays(startDate, endDate, holidayDates)
  }, [startDate, endDate, holidayDates])

  const selectedTypeConfig = useMemo(
    () => leaveTypes.find((t) => t.code === leaveType),
    [leaveTypes, leaveType]
  )

  // Earliest allowed start date according to leave_types configuration (5-day advance notice)
  const minStartDate = useMemo(() => {
    const d = new Date(todayDate)
    if (selectedTypeConfig?.requires_advance_filing && selectedTypeConfig.min_advance_days > 0) {
      d.setDate(d.getDate() + selectedTypeConfig.min_advance_days)
    }
    return toIsoDate(d)
  }, [todayDate, selectedTypeConfig])

  const isTooEarlyForAdvanceNotice = useMemo(() => {
    if (!selectedTypeConfig?.requires_advance_filing || !startDate) return false
    return startDate < minStartDate
  }, [selectedTypeConfig, startDate, minStartDate])

  // Live DSS check effect
  useEffect(() => {
    let isCancelled = false

    async function fetchDssPreview() {
      if (!startDate || !endDate || totalDays <= 0) {
        setDssRecommendation('')
        setDssReason('')
        return
      }

      setIsDssLoading(true)

      try {
        const { data, error } = await supabase.rpc('get_dss_recommendation', {
          p_user_id: effectiveUserId,
          p_leave_type: leaveType,
          p_days: totalDays,
          p_start_date: startDate,
          p_end_date: endDate,
        })

        if (isCancelled) return

        if (error) {
          clientSideDssFallback()
        } else if (data && data.length > 0) {
          setDssRecommendation(data[0].recommendation)
          setDssReason(data[0].reason)
        } else {
          clientSideDssFallback()
        }
      } catch {
        if (!isCancelled) {
          clientSideDssFallback()
        }
      } finally {
        if (!isCancelled) setIsDssLoading(false)
      }
    }

    function clientSideDssFallback() {
      if (!effectiveApplicantProfile && !effectiveUserId) {
        setDssRecommendation('RECOMMENDED')
        setDssReason('Walk-in application (no leave credit record required).')
        return
      }

      const activeTypeConfig = leaveTypes.find((t) => t.code === leaveType)
      const chargedTo = activeTypeConfig?.charged_to ?? 'NONE'
      const typeLabel = activeTypeConfig?.name ?? leaveType

      if (activeTypeConfig?.requires_advance_filing && startDate) {
        const start = new Date(startDate)
        start.setHours(0, 0, 0, 0)
        const todayMidnight = new Date(todayDate)
        todayMidnight.setHours(0, 0, 0, 0)
        const diffDays = Math.ceil((start.getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24))
        if (diffDays < activeTypeConfig.min_advance_days) {
          setDssRecommendation('NEEDS_REVIEW')
          setDssReason(
            `Notice requirement not met: Filed ${Math.max(0, diffDays)} day(s) before start date, required at least ${activeTypeConfig.min_advance_days} days.`
          )
          return
        }
      }

      const prof = effectiveApplicantProfile || currentUser
      let available = 0
      if (chargedTo === 'VL') available = prof.vacation_credits
      else if (chargedTo === 'SL') available = prof.sick_credits
      else available = 999

      if (available < totalDays) {
        setDssRecommendation('NEEDS_REVIEW')
        setDssReason(
          `Insufficient ${typeLabel} balance. Requested: ${totalDays} days, Available: ${available} days.`
        )
      } else {
        setDssRecommendation('RECOMMENDED')
        setDssReason(
          `Sufficient balance available (${available >= 999 ? 'Non-credit/Statutory' : `${available} days remaining`}). Duty staff coverage satisfied.`
        )
      }
    }

    const timer = setTimeout(() => {
      fetchDssPreview()
    }, 250)

    return () => {
      isCancelled = true
      clearTimeout(timer)
    }
  }, [effectiveUserId, leaveType, totalDays, startDate, endDate, effectiveApplicantProfile, currentUser, leaveTypes, todayDate])

  const dssViewModel = useMemo(() => {
    if (!startDate || !endDate || (!dssRecommendation && !dssReason)) return null
    return parseDssFromColumnSafe(dssRecommendation, dssReason, {
      leaveTypeName: selectedTypeConfig?.name || leaveType,
      startDate,
      endDate,
      requestedDays: totalDays,
    })
  }, [startDate, endDate, dssRecommendation, dssReason, selectedTypeConfig, leaveType, totalDays])

  const isVLorSPL = ['VL', 'FL', 'SPL'].includes(leaveType)
  const isSL = leaveType === 'SL'
  const isSLBW = leaveType === 'SLBW'
  const isStudy = leaveType === 'STUDY'
  const isOther = leaveType === 'OTHER'

  // Section 7.A live preview computation
  const creditsPreview = useMemo(() => {
    if (!effectiveApplicantProfile) return null
    const vlEarned = Number(effectiveApplicantProfile.vacation_credits ?? 0)
    const slEarned = Number(effectiveApplicantProfile.sick_credits ?? 0)
    const chargedTo = selectedTypeConfig?.charged_to ?? 'NONE'
    const vlLess = chargedTo === 'VL' ? totalDays : 0
    const slLess = chargedTo === 'SL' ? totalDays : 0
    return {
      asOf: todayIso,
      vlEarned,
      vlLess,
      vlBalance: vlEarned - vlLess,
      slEarned,
      slLess,
      slBalance: slEarned - slLess,
      totalEarned: vlEarned + slEarned,
      totalLess: vlLess + slLess,
      totalBalance: vlEarned + slEarned - (vlLess + slLess),
    }
  }, [effectiveApplicantProfile, selectedTypeConfig, totalDays, todayIso])

  // Inline validation errors (anchored via floating popovers — zero layout shift)
  const fieldErrors: FieldErrors = useMemo(() => {
    const errs: FieldErrors = {}

    if (filingMode === 'ON_BEHALF' && targetType === 'WALK_IN' && !walkInName.trim()) {
      errs.walkInName = MESSAGES.leaveFiling.walkInNameRequired
    }

    if (!positionAtFiling.trim()) {
      errs.positionAtFiling = MESSAGES.leaveFiling.positionRequired
    }

    if (leaveType === 'OTHER' && !otherLeaveType.trim()) {
      errs.otherLeaveType = MESSAGES.leaveFiling.otherCategoryRequired
    }

    if (isVLorSPL && !detailSpecify.trim()) {
      errs.detailSpecify = MESSAGES.leaveFiling.destinationRequired
    } else if (isOther && !detailSpecify.trim()) {
      errs.detailSpecify = MESSAGES.leaveFiling.otherDetailsRequired
    }

    if ((isSL || isSLBW) && !detailIllness.trim()) {
      errs.detailIllness = isSLBW
        ? MESSAGES.leaveFiling.gyneProcedureRequired
        : MESSAGES.leaveFiling.illnessRequired
    }

    if (!startDate) {
      errs.startDate = MESSAGES.leaveFiling.startDateRequired
    } else if (isTooEarlyForAdvanceNotice) {
      errs.startDate = MESSAGES.leaveFiling.advanceNotice(
        selectedTypeConfig?.min_advance_days || DEFAULT_ADVANCE_NOTICE_DAYS,
        minStartDate
      )
    }

    if (!endDate) {
      errs.endDate = MESSAGES.leaveFiling.endDateRequired
    } else if (startDate && endDate < startDate) {
      errs.endDate = MESSAGES.leaveFiling.endDateBeforeStart
    }

    if (startDate && endDate && endDate >= startDate && totalDays <= 0) {
      errs.workingDays = MESSAGES.leaveFiling.noWorkingDays
    }

    if (effectiveApplicantProfile && totalDays > 0) {
      const chargedTo = selectedTypeConfig?.charged_to ?? 'NONE'
      if (chargedTo === 'VL' && totalDays > effectiveApplicantProfile.vacation_credits) {
        errs.balance = MESSAGES.leaveFiling.insufficientBalance(
          'Vacation Leave',
          totalDays,
          effectiveApplicantProfile.vacation_credits
        )
      } else if (chargedTo === 'SL' && totalDays > effectiveApplicantProfile.sick_credits) {
        errs.balance = MESSAGES.leaveFiling.insufficientBalance(
          'Sick Leave',
          totalDays,
          effectiveApplicantProfile.sick_credits
        )
      }
    }

    return errs
  }, [
    filingMode,
    targetType,
    walkInName,
    positionAtFiling,
    leaveType,
    otherLeaveType,
    isVLorSPL,
    isOther,
    isSL,
    isSLBW,
    detailSpecify,
    detailIllness,
    startDate,
    endDate,
    isTooEarlyForAdvanceNotice,
    selectedTypeConfig,
    minStartDate,
    totalDays,
    effectiveApplicantProfile,
  ])

  const shouldShowError = (field: keyof FieldErrors) =>
    Boolean(fieldErrors[field] && (hasAttemptedSubmit || touched[field]))

  const markTouched = (field: string) =>
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }))

  const hasAnyError = Object.keys(fieldErrors).length > 0

  const handleSyncOfflineQueue = async () => {
    if (!isOnline || offlineQueue.length === 0) return
    setIsSyncingOffline(true)
    try {
      const result = await syncOfflineLeaveQueue(async (queuedPayload) => {
        const { error } = await supabase.from('leave_applications').insert(queuedPayload)
        return { error: error ? { message: error.message } : null }
      })
      setOfflineQueue(getOfflineLeaveQueue())
      if (result.syncedCount > 0) {
        showToast({
          type: 'success',
          title: 'Offline Queue Synced',
          message: MESSAGES.leaveFiling.offlineSynced(result.syncedCount, result.failed.length),
        })
      }
      if (result.failed.length > 0) {
        showToast({
          type: 'error',
          title: 'Offline Sync Issue',
          message: MESSAGES.leaveFiling.offlineSyncFailed(result.failed.length, result.failed[0].error),
        })
      }
    } finally {
      setIsSyncingOffline(false)
    }
  }

  const blackoutMatches = useMemo(() => {
    if (!startDate || !endDate) return []
    return findBlackoutOverlaps(startDate, endDate, leaveType, blackoutPeriods)
  }, [startDate, endDate, leaveType, blackoutPeriods])

  const blockedByBlackout = useMemo(
    () => blackoutMatches.find((m) => m.mode === 'hard_block' && !m.isExempt) || null,
    [blackoutMatches]
  )

  const handleSubmit = async (e: React.FormEvent, targetStatus: 'DRAFT' | 'SUBMITTED' = 'SUBMITTED') => {
    e.preventDefault()
    setHasAttemptedSubmit(true)

    if (targetStatus === 'SUBMITTED' && blockedByBlackout) {
      showToast({
        type: 'error',
        title: 'Peak / Blackout Restriction',
        message: `Leave filing is blocked during "${blockedByBlackout.name}" (${blockedByBlackout.occurrenceStart} to ${blockedByBlackout.occurrenceEnd}).`,
      })
      return
    }

    if (isApplicantSeparated) {
      showToast({
        type: 'error',
        title: 'Filing Blocked',
        message: MESSAGES.leaveFiling.separatedBlocked(
          effectiveApplicantProfile?.separation_status || 'Inactive'
        ),
      })
      return
    }

    if (hasAnyError) {
      const firstError = Object.values(fieldErrors).find(Boolean)
      showToast({
        type: 'warning',
        title: 'Check Highlighted Fields',
        message: firstError || MESSAGES.leaveFiling.fixHighlightedFields,
      })
      return
    }

    // Prepare details payload according to CS Form 6 Section 6.B rules
    const detailsPayload: LeaveDetails = {}
    if (isVLorSPL) {
      detailsPayload.location = detailLocation
      detailsPayload.specify = detailSpecify.trim()
    } else if (isSL) {
      detailsPayload.care_type = detailCareType
      detailsPayload.illness = detailIllness.trim()
    } else if (isSLBW) {
      detailsPayload.illness = detailIllness.trim()
    } else if (isStudy) {
      detailsPayload.study_purpose = detailStudyPurpose
    } else if (isOther) {
      detailsPayload.specify = detailSpecify.trim()
    }
    if (detailOtherPurpose) {
      detailsPayload.other_purpose = detailOtherPurpose
    }

    setIsSubmitting(true)

    try {
      const payload = {
        user_id: effectiveUserId,
        employee_name: effectiveEmployeeName,
        position_at_filing: positionAtFiling.trim() || null,
        leave_type: leaveType,
        other_leave_type: leaveType === 'OTHER' ? otherLeaveType.trim() || null : null,
        start_date: startDate,
        end_date: endDate,
        details: detailsPayload,
        commutation,
        reason: reason.trim() || null,
        status: targetStatus,
        created_by_admin_id: filingMode === 'ON_BEHALF' ? user?.id || currentUser.id : null,
      }

      if (!isOnline) {
        enqueueOfflineLeave(payload, {
          employeeName: effectiveEmployeeName || 'Applicant',
          leaveType,
          startDate,
          endDate,
          workingDays: totalDays,
        })
        setOfflineQueue(getOfflineLeaveQueue())
        showToast({
          type: 'info',
          title: 'Queued Offline',
          message: MESSAGES.leaveFiling.queuedOffline(effectiveEmployeeName || 'Applicant', leaveType, totalDays),
        })
        setReason('')
        setStartDate('')
        setEndDate('')
        setHasAttemptedSubmit(false)
        setTouched({})
        return
      }

      if (targetStatus === 'SUBMITTED') {
        const { data: routeRows, error: routeError } = await supabase.rpc(
          'validate_leave_submission_routing',
          { p_user_id: effectiveUserId }
        )
        if (routeError) {
          throw new Error(routeError.message)
        }
        const routeCheck = Array.isArray(routeRows) ? routeRows[0] : routeRows
        if (routeCheck && !routeCheck.ok) {
          throw new Error(
            routeCheck.message || 'No active reviewer or approver is configured to receive this application.'
          )
        }
      }

      const { data, error } = await supabase.from('leave_applications').insert(payload).select()

      if (error) {
        throw new Error(error.message)
      }

      const inserted = data?.[0] ?? null
      if (!inserted?.id || (targetStatus === 'SUBMITTED' && !inserted.control_number)) {
        throw new Error(
          'Submission could not be verified by the server (missing leave record or control number).'
        )
      }
      if (normalizeLeaveStatus(inserted.status) !== targetStatus) {
        throw new Error(
          `Leave was recorded with unexpected status "${inserted.status}" instead of "${targetStatus}".`
        )
      }
      setLastSubmittedApp(inserted)
      const controlNum = inserted?.control_number || `Leave-${inserted?.id}`
      showToast({
        type: 'success',
        title: targetStatus === 'DRAFT' ? 'Draft Saved' : 'Application Filed',
        message:
          targetStatus === 'DRAFT'
            ? MESSAGES.leaveFiling.draftSaved(controlNum)
            : MESSAGES.leaveFiling.submittedSuccess(controlNum),
        action: inserted
          ? {
              label: 'Download CS Form 6',
              onClick: () =>
                downloadCsForm6Pdf({
                  mode: 'filled',
                  application: inserted,
                  officeName: settings.office_name,
                  hrmoName: settings.hrmo_name,
                  hrmoTitle: settings.hrmo_title,
                  mhoName: settings.mho_name,
                  mhoTitle: settings.mho_title,
                }),
            }
          : undefined,
      })

      // Reset form fields
      setReason('')
      setOtherLeaveType('')
      setDetailSpecify('')
      setDetailIllness('')
      setDetailOtherPurpose('')
      setStartDate('')
      setEndDate('')
      setHasAttemptedSubmit(false)
      setTouched({})
      if (targetType === 'WALK_IN') setWalkInName('')
    } catch (err: unknown) {
      showToast({
        type: 'error',
        title: 'Submission Failed',
        message: MESSAGES.leaveFiling.submitFailed(getErrorMessage(err)),
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const isInitialLoading = authLoading || devRoleLoading || settingsLoading || isTypesLoading
  const showSkeleton = useSkeletonDelayedLoading(isInitialLoading)

  if (showSkeleton) {
    return <LeaveFilingSkeleton />
  }

  if (!canFileSelf && !canFileOnBehalf) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <PageHeader title="Apply for Leave" />
        <NotAuthorizedFallback message="Your current role does not have permission to file leave applications." />
      </div>
    )
  }

  const inputBaseClass =
    'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 font-medium shadow-2xs focus:border-teal-700 focus:outline-hidden focus:ring-2 focus:ring-teal-700/15'
  const readOnlyBoxClass =
    'h-10 px-3 rounded-lg bg-white border border-slate-300 text-slate-800 font-semibold text-xs flex items-center gap-2 overflow-hidden shadow-2xs'
  const labelClass =
    'block text-xs font-bold text-slate-700 uppercase tracking-wide whitespace-nowrap'

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-20">
      <PageHeader
        title={filingMode === 'ON_BEHALF' ? 'On-Behalf Leave Filing' : 'Apply for Leave'}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {lastSubmittedApp && (
              <button
                type="button"
                onClick={() =>
                  downloadCsForm6Pdf({
                    mode: 'filled',
                    application: lastSubmittedApp,
                    officeName: settings.office_name,
                    hrmoName: settings.hrmo_name,
                    hrmoTitle: settings.hrmo_title,
                    mhoName: settings.mho_name,
                    mhoTitle: settings.mho_title,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-emerald-800 transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                Download Last Filed PDF
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                downloadCsForm6Pdf({
                  mode: 'blank',
                  officeName: settings.office_name,
                  hrmoName: settings.hrmo_name,
                  hrmoTitle: settings.hrmo_title,
                  mhoName: settings.mho_name,
                  mhoTitle: settings.mho_title,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Download Blank Form
            </button>
          </div>
        }
      />

      {/* Mode Switcher: visible to MHO_ADMIN and MHO_HEAD */}
      {canFileOnBehalf && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-teal-200 bg-teal-50/70 p-2 text-xs">
          <span className="font-semibold text-teal-900 px-2">Filing Mode:</span>
          <button
            type="button"
            onClick={() => {
              setFilingMode('SELF')
              setPositionOverride(null)
            }}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium transition-colors ${
              filingMode === 'SELF'
                ? 'bg-teal-700 text-white shadow-soft font-semibold'
                : 'text-teal-800 hover:bg-teal-100/70'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            File for Myself
          </button>
          <button
            type="button"
            onClick={() => {
              setFilingMode('ON_BEHALF')
              setPositionOverride(null)
            }}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium transition-colors ${
              filingMode === 'ON_BEHALF'
                ? 'bg-teal-700 text-white shadow-soft font-semibold'
                : 'text-teal-800 hover:bg-teal-100/70'
            }`}
          >
            <UserPlus className="h-3.5 w-3.5" />
            File On Behalf / Walk-in
          </button>
        </div>
      )}

      {/* Offline Status & Queued Applications Banner */}
      {(!isOnline || offlineQueue.length > 0) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-amber-900">
              <WifiOff className="h-4 w-4 text-amber-700" />
              <span>
                {!isOnline
                  ? 'Offline Mode Active — New leave filings will be queued locally.'
                  : `${offlineQueue.length} offline-queued leave application(s) ready to sync.`}
              </span>
            </div>
            {isOnline && offlineQueue.length > 0 && (
              <button
                type="button"
                onClick={handleSyncOfflineQueue}
                disabled={isSyncingOffline}
                className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-3.5 py-1 text-2xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${isSyncingOffline ? 'animate-spin' : ''}`} />
                {isSyncingOffline ? 'Syncing...' : 'Sync Queued Applications'}
              </button>
            )}
          </div>
          {offlineQueue.length > 0 && (
            <div className="space-y-1">
              {offlineQueue.map((item) => (
                <div
                  key={item.localId}
                  className="flex items-center justify-between rounded-lg bg-white border border-amber-200 px-3 py-1.5 text-2xs text-slate-700"
                >
                  <span>
                    <strong>{item.summary.employeeName}</strong> &bull; {item.summary.leaveType} ({item.summary.startDate} to {item.summary.endDate}, {item.summary.workingDays}d)
                  </span>
                  <button
                    type="button"
                    onClick={() => setDiscardOfflineTarget(item)}
                    className="text-rose-700 font-semibold hover:underline"
                  >
                    Discard
                  </button>
                </div>
              ))}
            </div>
          )}
          <p className="text-3xs text-amber-800">
            Note: Executive approvals (Section 7.C/7.D) require live server connectivity to verify leave balances and clinical staffing thresholds.
          </p>
        </div>
      )}

      {/* Separation / Non-Plantilla Advisories */}
      {isApplicantSeparated && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-semibold text-rose-900">
          Filing Blocked: Selected employee is marked as {effectiveApplicantProfile?.separation_status || 'Inactive'}. Separated personnel cannot submit new leave applications.
        </div>
      )}

      {isNonPlantillaApplicant && !isApplicantSeparated && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
          <strong>Non-Plantilla Classification ({effectiveApplicantProfile?.employment_status}):</strong> Under Civil Service rules, Contractual / Job Order staff generally do not accrue paid VL/SL credits; applications without earned credits are subject to Leave Without Pay (LWOP) verification.
        </div>
      )}

      {/* Main CS Form No. 6 Container */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-soft overflow-visible">
        {/* Official Banner Header */}
        <div className="bg-slate-900 text-white px-6 py-4 rounded-t-2xl flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <FileSignature className="h-5 w-5 text-teal-400 shrink-0" />
            <div className="min-w-0">
              <span className="text-3xs uppercase tracking-widest text-slate-400 font-semibold block">
                Civil Service Form No. 6 (Revised 2020) &bull; Application for Leave
              </span>
              <h2 className="font-display text-lg font-bold text-white truncate">
                {settings.office_name} &bull; Municipality of Manolo Fortich
              </h2>
            </div>
          </div>
          <span className="text-2xs font-mono font-medium text-teal-300 bg-teal-950/60 border border-teal-800/80 px-2.5 py-1 rounded-md shrink-0">
            CS Form No. 6
          </span>
        </div>

        <form onSubmit={handleSubmit} noValidate className="p-5 md:p-6 space-y-6 text-xs">

          {/* On-Behalf Target Selector */}
          {filingMode === 'ON_BEHALF' && (
            <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <span className={labelClass}>Target Applicant *</span>
                <div className="flex gap-4 text-xs font-medium text-slate-700">
                  <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                    <input
                      type="radio"
                      name="targetType"
                      checked={targetType === 'REGISTERED'}
                      onChange={() => {
                        setTargetType('REGISTERED')
                        setPositionOverride(null)
                      }}
                      className="text-teal-700 focus:ring-teal-700 accent-teal-700"
                    />
                    Registered Employee
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                    <input
                      type="radio"
                      name="targetType"
                      checked={targetType === 'WALK_IN'}
                      onChange={() => {
                        setTargetType('WALK_IN')
                        setPositionOverride('')
                      }}
                      className="text-teal-700 focus:ring-teal-700 accent-teal-700"
                    />
                    Walk-in Personnel
                  </label>
                </div>
              </div>

              {targetType === 'REGISTERED' ? (
                <div className="space-y-1.5">
                  <label className={labelClass} htmlFor="onBehalfUserSelect">
                    Select Employee *
                  </label>
                  <select
                    id="onBehalfUserSelect"
                    value={effectiveUserId || ''}
                    onChange={(e) => {
                      setSelectedUserId(e.target.value)
                      setPositionOverride(null)
                    }}
                    className={inputBaseClass}
                  >
                    {eligibleOnBehalfProfiles.length === 0 ? (
                      <option value="">No active approved employees found</option>
                    ) : (
                      eligibleOnBehalfProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {formatLastFirst(p.full_name)} ({p.position || p.role})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              ) : (
                <div className="relative space-y-1.5">
                  <label className={labelClass} htmlFor="walkInNameInput">
                    Walk-in Full Name *
                  </label>
                  <FieldErrorPopover id="walkInName-error" show={shouldShowError('walkInName')} message={fieldErrors.walkInName} />
                  <input
                    id="walkInNameInput"
                    type="text"
                    value={walkInName}
                    aria-invalid={shouldShowError('walkInName')}
                    aria-describedby={shouldShowError('walkInName') ? 'walkInName-error' : undefined}
                    onBlur={() => markTouched('walkInName')}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder="e.g. Juan M. Dela Cruz"
                    className={`${inputBaseClass} ${
                      shouldShowError('walkInName') ? 'border-rose-400 bg-rose-50/40' : ''
                    }`}
                  />
                </div>
              )}
            </section>
          )}

          {/* ============================================================== */}
          {/* SECTIONS 1 TO 5: HEADER INFORMATION                            */}
          {/* ============================================================== */}
          <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <h3 className="text-2xs uppercase tracking-wider font-bold text-slate-800">
                Sections 1–5 &bull; Employee &amp; Agency Header
              </h3>
              <button
                type="button"
                onClick={() => setShowSalaryField((v) => !v)}
                className="inline-flex items-center gap-1 text-2xs font-semibold text-slate-500 hover:text-teal-800 transition-colors"
              >
                {showSalaryField ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                {showSalaryField ? 'Hide 5. Salary' : 'Show 5. Salary (Optional)'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
              {/* 1. Office / Agency */}
              <div className="space-y-1.5">
                <label className={labelClass}>1. Office / Department</label>
                <div title={settings.office_name} className={readOnlyBoxClass}>
                  <Building className="h-4 w-4 text-slate-400 shrink-0" />
                  <span className="truncate">{settings.office_name}</span>
                </div>
              </div>

              {/* 2. Name (Last, First, Middle) */}
              <div className="space-y-1.5">
                <label className={labelClass}>2. Name (Last, First, Middle)</label>
                <div
                  title={formatLastFirst(effectiveEmployeeName) || 'Applicant Name'}
                  className={readOnlyBoxClass}
                >
                  <User className="h-4 w-4 text-slate-400 shrink-0" />
                  <span className="truncate">
                    {formatLastFirst(effectiveEmployeeName) || 'Applicant Name'}
                  </span>
                </div>
              </div>

              {/* 3. Date of Filing */}
              <div className="space-y-1.5">
                <label className={labelClass}>3. Date of Filing</label>
                <div className={readOnlyBoxClass}>
                  <Calendar className="h-4 w-4 text-slate-400 shrink-0" />
                  <span className="truncate">{todayFormatted}</span>
                </div>
              </div>

              {/* 4. Position */}
              <div className="relative space-y-1.5">
                <label className={labelClass} htmlFor="positionAtFilingInput">
                  4. Position *
                </label>
                <FieldErrorPopover id="position-error" show={shouldShowError('positionAtFiling')} message={fieldErrors.positionAtFiling} />
                <input
                  id="positionAtFilingInput"
                  type="text"
                  value={positionAtFiling}
                  aria-invalid={shouldShowError('positionAtFiling')}
                  aria-describedby={shouldShowError('positionAtFiling') ? 'position-error' : undefined}
                  onBlur={() => markTouched('positionAtFiling')}
                  onChange={(e) => setPositionOverride(e.target.value)}
                  placeholder="e.g. Nurse II, Midwife III"
                  className={`${inputBaseClass} ${
                    shouldShowError('positionAtFiling') ? 'border-rose-400 bg-rose-50/40' : ''
                  }`}
                />
              </div>

              {/* 5. Salary (Optional / Hidden if not needed by MHO) */}
              {showSalaryField && (
                <div className="space-y-1.5">
                  <label className={labelClass}>5. Salary (Optional)</label>
                  <div className={readOnlyBoxClass}>
                    <Banknote className="h-4 w-4 text-slate-400 shrink-0" />
                    <span className="truncate font-mono">
                      {monthlySalary !== null
                        ? `PHP ${monthlySalary.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`
                        : 'Optional / Not Disclosed'}
                    </span>
                  </div>
                </div>
              )}

              {/* Assigned Facility (Read-Only) */}
              <div className="space-y-1.5">
                <label className={labelClass}>Assigned Facility</label>
                <div className={readOnlyBoxClass}>
                  <Building className="h-4 w-4 text-teal-600 shrink-0" />
                  <span className="truncate">
                    {(() => {
                      const facId = effectiveApplicantProfile?.facility_id
                      if (!facId) return 'Unassigned'
                      return facilities.find((f) => f.id === facId)?.name || 'Assigned Facility'
                    })()}
                  </span>
                </div>
              </div>

              {/* Assigned Barangay (Read-Only) */}
              <div className="space-y-1.5">
                <label className={labelClass}>Assigned Barangay</label>
                <div className={readOnlyBoxClass}>
                  <MapPin className="h-4 w-4 text-teal-600 shrink-0" />
                  <span className="truncate">
                    {(() => {
                      const brgyId = effectiveApplicantProfile?.barangay_id
                      if (!brgyId) return 'Unassigned / Central Office'
                      return barangays.find((b) => b.id === brgyId)?.name || 'Assigned Station'
                    })()}
                  </span>
                </div>
              </div>

              {/* Direct Supervisor (Read-Only) */}
              <div className="space-y-1.5">
                <label className={labelClass}>Direct Supervisor (7.B)</label>
                <div className={readOnlyBoxClass}>
                  <UserCheck className="h-4 w-4 text-slate-400 shrink-0" />
                  <span className="truncate">
                    {(() => {
                      const supId = effectiveApplicantProfile?.supervisor_id
                      if (!supId) {
                        return effectiveApplicantProfile?.role === 'MHO_HEAD'
                          ? 'Next Higher Authority / Active OIC (Direct)'
                          : 'MHO Head / Active OIC (Direct)'
                      }
                      return availableProfiles.find((p) => p.id === supId)?.full_name || 'Assigned Supervisor'
                    })()}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* ============================================================== */}
          {/* SECTION 6: DETAILS OF APPLICATION                              */}
          {/* ============================================================== */}
          <section className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="bg-slate-100 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-2xs uppercase tracking-wider font-bold text-slate-800">
                Section 6 &bull; Details of Application
              </h3>
              {selectedTypeConfig && (
                <LeaveTypeBadge codeOrName={selectedTypeConfig.code} showName={false} />
              )}
            </div>

            <div className="p-4 space-y-5">
              {/* 6.A Type of Leave */}
              <div className="space-y-2">
                <label className={labelClass} htmlFor="leaveTypeSelect">
                  6.A Type of Leave to be Availed of *
                </label>
                <select
                  id="leaveTypeSelect"
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                  className={inputBaseClass}
                >
                  {leaveTypes.map((t) => (
                    <option key={t.code} value={t.code}>
                      [{t.code}] {t.name}
                    </option>
                  ))}
                </select>
                {selectedTypeConfig?.legal_basis && (
                  <p className="text-2xs text-slate-500 italic">
                    Legal Basis: {selectedTypeConfig.legal_basis}
                  </p>
                )}
                {selectedTypeConfig?.requires_advance_filing && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">5-Day Advance Filing Notice:</span>{' '}
                      {selectedTypeConfig.name} must be filed at least{' '}
                      {selectedTypeConfig.min_advance_days} calendar days before the start date.
                      Earliest allowed start date: <strong className="underline">{minStartDate}</strong>.
                    </div>
                  </div>
                )}

                {leaveType === 'OTHER' && (
                  <div className="relative space-y-1.5 pt-1">
                    <label className={labelClass} htmlFor="otherLeaveTypeInput">
                      Specific Leave Category *
                    </label>
                    <FieldErrorPopover id="otherLeaveType-error" show={shouldShowError('otherLeaveType')} message={fieldErrors.otherLeaveType} />
                    <input
                      id="otherLeaveTypeInput"
                      type="text"
                      value={otherLeaveType}
                      aria-invalid={shouldShowError('otherLeaveType')}
                      aria-describedby={shouldShowError('otherLeaveType') ? 'otherLeaveType-error' : undefined}
                      onBlur={() => markTouched('otherLeaveType')}
                      onChange={(e) => setOtherLeaveType(e.target.value)}
                      placeholder="e.g. Special Leave Benefit..."
                      className={`${inputBaseClass} ${
                        shouldShowError('otherLeaveType') ? 'border-rose-400 bg-rose-50/40' : ''
                      }`}
                    />
                  </div>
                )}
              </div>

              {/* 6.B Details of Leave */}
              <div className="border-t border-slate-200 pt-4 space-y-3">
                <span className="text-2xs uppercase tracking-wider font-bold text-slate-800 block">
                  6.B Details of Leave
                </span>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                  {/* VL / FL / SPL */}
                  {isVLorSPL && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div className="space-y-1.5">
                        <span className={labelClass}>Location *</span>
                        <div className="h-10 flex items-center gap-4 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800">
                          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                            <input
                              type="radio"
                              name="detailLocation"
                              value="within_philippines"
                              checked={detailLocation === 'within_philippines'}
                              onChange={() => setDetailLocation('within_philippines')}
                              className="text-teal-700 accent-teal-700"
                            />
                            Within the Philippines
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                            <input
                              type="radio"
                              name="detailLocation"
                              value="abroad"
                              checked={detailLocation === 'abroad'}
                              onChange={() => setDetailLocation('abroad')}
                              className="text-teal-700 accent-teal-700"
                            />
                            Abroad
                          </label>
                        </div>
                      </div>
                      <div className="relative space-y-1.5">
                        <label className={labelClass} htmlFor="detailSpecifyLocation">
                          Specify Location / Destination *
                        </label>
                        <FieldErrorPopover id="detailSpecifyLoc-error" show={shouldShowError('detailSpecify')} message={fieldErrors.detailSpecify} />
                        <input
                          id="detailSpecifyLocation"
                          type="text"
                          value={detailSpecify}
                          aria-invalid={shouldShowError('detailSpecify')}
                          aria-describedby={shouldShowError('detailSpecify') ? 'detailSpecifyLoc-error' : undefined}
                          onBlur={() => markTouched('detailSpecify')}
                          onChange={(e) => setDetailSpecify(e.target.value)}
                          placeholder={
                            detailLocation === 'within_philippines'
                              ? 'e.g. Davao City, Cagayan de Oro'
                              : 'e.g. Tokyo, Japan'
                          }
                          className={`${inputBaseClass} ${
                            shouldShowError('detailSpecify') ? 'border-rose-400 bg-rose-50/40' : ''
                          }`}
                        />
                      </div>
                    </div>
                  )}

                  {/* Sick Leave */}
                  {isSL && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div className="space-y-1.5">
                        <span className={labelClass}>Medical Care Type *</span>
                        <div className="h-10 flex items-center gap-4 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800">
                          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                            <input
                              type="radio"
                              name="detailCareType"
                              value="in_hospital"
                              checked={detailCareType === 'in_hospital'}
                              onChange={() => setDetailCareType('in_hospital')}
                              className="text-teal-700 accent-teal-700"
                            />
                            In Hospital
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                            <input
                              type="radio"
                              name="detailCareType"
                              value="out_patient"
                              checked={detailCareType === 'out_patient'}
                              onChange={() => setDetailCareType('out_patient')}
                              className="text-teal-700 accent-teal-700"
                            />
                            Out Patient
                          </label>
                        </div>
                      </div>
                      <div className="relative space-y-1.5">
                        <label className={labelClass} htmlFor="detailIllnessInput">
                          Specify Illness / Diagnosis *
                        </label>
                        <FieldErrorPopover id="detailIllness-error" show={shouldShowError('detailIllness')} message={fieldErrors.detailIllness} />
                        <input
                          id="detailIllnessInput"
                          type="text"
                          value={detailIllness}
                          aria-invalid={shouldShowError('detailIllness')}
                          aria-describedby={shouldShowError('detailIllness') ? 'detailIllness-error' : undefined}
                          onBlur={() => markTouched('detailIllness')}
                          onChange={(e) => setDetailIllness(e.target.value)}
                          placeholder="e.g. Acute Upper Respiratory Tract Infection"
                          className={`${inputBaseClass} ${
                            shouldShowError('detailIllness') ? 'border-rose-400 bg-rose-50/40' : ''
                          }`}
                        />
                      </div>
                    </div>
                  )}

                  {/* SLBW */}
                  {isSLBW && (
                    <div className="relative space-y-1.5">
                      <label className={labelClass} htmlFor="slbwIllnessInput">
                        Illness / Gynecological Disorder *
                      </label>
                      <FieldErrorPopover id="slbwIllness-error" show={shouldShowError('detailIllness')} message={fieldErrors.detailIllness} />
                      <input
                        id="slbwIllnessInput"
                        type="text"
                        value={detailIllness}
                        aria-invalid={shouldShowError('detailIllness')}
                        aria-describedby={shouldShowError('detailIllness') ? 'slbwIllness-error' : undefined}
                        onBlur={() => markTouched('detailIllness')}
                        onChange={(e) => setDetailIllness(e.target.value)}
                        placeholder="Specify gynecological disorder / surgical procedure..."
                        className={`${inputBaseClass} ${
                          shouldShowError('detailIllness') ? 'border-rose-400 bg-rose-50/40' : ''
                        }`}
                      />
                    </div>
                  )}

                  {/* Study Leave */}
                  {isStudy && (
                    <div className="space-y-1.5">
                      <label className={labelClass} htmlFor="studyPurposeSelect">
                        Study Leave Purpose *
                      </label>
                      <select
                        id="studyPurposeSelect"
                        value={detailStudyPurpose}
                        onChange={(e) =>
                          setDetailStudyPurpose(
                            e.target.value as 'masters_completion' | 'bar_board_review'
                          )
                        }
                        className={inputBaseClass}
                      >
                        <option value="masters_completion">Completion of Master&apos;s Degree</option>
                        <option value="bar_board_review">BAR / Board Examination Review</option>
                      </select>
                    </div>
                  )}

                  {/* OTHER */}
                  {isOther && (
                    <div className="relative space-y-1.5">
                      <label className={labelClass} htmlFor="otherSpecifyInput">
                        Specific Details / Justification *
                      </label>
                      <FieldErrorPopover id="otherSpecify-error" show={shouldShowError('detailSpecify')} message={fieldErrors.detailSpecify} />
                      <input
                        id="otherSpecifyInput"
                        type="text"
                        value={detailSpecify}
                        aria-invalid={shouldShowError('detailSpecify')}
                        aria-describedby={shouldShowError('detailSpecify') ? 'otherSpecify-error' : undefined}
                        onBlur={() => markTouched('detailSpecify')}
                        onChange={(e) => setDetailSpecify(e.target.value)}
                        placeholder="Provide required details..."
                        className={`${inputBaseClass} ${
                          shouldShowError('detailSpecify') ? 'border-rose-400 bg-rose-50/40' : ''
                        }`}
                      />
                    </div>
                  )}

                  {/* Statutory / other leave types note */}
                  {!isVLorSPL && !isSL && !isSLBW && !isStudy && !isOther && (
                    <p className="text-2xs text-slate-600">
                      No additional Section 6.B location or illness sub-fields are required for{' '}
                      <strong className="text-slate-900">
                        {selectedTypeConfig?.name || leaveType}
                      </strong>
                      . Attach supporting statutory documents upon submission if applicable.
                    </p>
                  )}

                  {/* Other Purpose (Monetization / Terminal Leave) */}
                  <div className="space-y-1.5">
                    <label className={labelClass} htmlFor="otherPurposeSelect">
                      Other Purpose (Optional)
                    </label>
                    <select
                      id="otherPurposeSelect"
                      value={detailOtherPurpose}
                      onChange={(e) =>
                        setDetailOtherPurpose(
                          e.target.value as '' | 'monetization' | 'terminal_leave'
                        )
                      }
                      className={inputBaseClass}
                    >
                      <option value="">None / Standard Leave</option>
                      <option value="monetization">Monetization of Leave Credits</option>
                      <option value="terminal_leave">Terminal Leave</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* 6.C Working Days & Inclusive Dates + 6.D Commutation */}
              <div className="border-t border-slate-200 pt-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* 6.C */}
                <div className="lg:col-span-8 space-y-2">
                  <span className="text-2xs uppercase tracking-wider font-bold text-slate-800 block">
                    6.C Number of Working Days Applied For &amp; Inclusive Dates
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                    <div className="relative space-y-1.5">
                      <label className={labelClass} htmlFor="startDateInput">
                        Start Date *
                      </label>
                      <FieldErrorPopover
                        id="startDate-error"
                        show={(shouldShowError('startDate') || isTooEarlyForAdvanceNotice) && Boolean(fieldErrors.startDate)}
                        message={fieldErrors.startDate}
                      />
                      <input
                        id="startDateInput"
                        type="date"
                        min={selectedTypeConfig?.requires_advance_filing ? minStartDate : undefined}
                        value={startDate}
                        aria-invalid={shouldShowError('startDate') || isTooEarlyForAdvanceNotice}
                        onBlur={() => markTouched('startDate')}
                        onChange={(e) => setStartDate(e.target.value)}
                        className={`${inputBaseClass} ${
                          shouldShowError('startDate') || isTooEarlyForAdvanceNotice
                            ? 'border-rose-400 bg-rose-50/40'
                            : ''
                        }`}
                      />
                    </div>

                    <div className="relative space-y-1.5">
                      <label className={labelClass} htmlFor="endDateInput">
                        End Date *
                      </label>
                      <FieldErrorPopover id="endDate-error" show={shouldShowError('endDate')} message={fieldErrors.endDate} />
                      <input
                        id="endDateInput"
                        type="date"
                        min={
                          startDate ||
                          (selectedTypeConfig?.requires_advance_filing ? minStartDate : undefined)
                        }
                        value={endDate}
                        aria-invalid={shouldShowError('endDate')}
                        onBlur={() => markTouched('endDate')}
                        onChange={(e) => setEndDate(e.target.value)}
                        className={`${inputBaseClass} ${
                          shouldShowError('endDate') ? 'border-rose-400 bg-rose-50/40' : ''
                        }`}
                      />
                    </div>

                    <div className="relative space-y-1.5">
                      <span className={labelClass}>Working Days</span>
                      <FieldErrorPopover
                        id="workingDays-error"
                        show={shouldShowError('workingDays') || Boolean(fieldErrors.balance)}
                        message={fieldErrors.balance || fieldErrors.workingDays}
                      />
                      <div className="h-10 px-3 rounded-lg border border-slate-300 bg-slate-50 flex items-center justify-between shadow-2xs">
                        <span className="flex items-center gap-1.5 text-slate-600 text-2xs font-medium">
                          <Clock className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                          <span>Total</span>
                        </span>
                        <span
                          className={`font-bold text-sm ${
                            totalDays > 0 ? 'text-teal-900' : 'text-slate-400'
                          }`}
                        >
                          {totalDays} day(s)
                        </span>
                      </div>
                    </div>
                  </div>

                  {blackoutMatches.length > 0 && (
                    <div
                      className={`mt-2 rounded-lg border px-3 py-2 text-2xs flex items-start gap-2 ${
                        blockedByBlackout
                          ? 'border-rose-300 bg-rose-50 text-rose-900'
                          : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <div>
                        {blackoutMatches.map((m) => (
                          <div key={`${m.periodId}-${m.occurrenceStart}`}>
                            <strong>{m.name}</strong> ({m.occurrenceStart} &rarr; {m.occurrenceEnd}):{' '}
                            {m.isExempt
                              ? `${leaveType} is exempt from this peak blackout period.`
                              : m.mode === 'hard_block'
                              ? 'Filing is restricted during this peak period.'
                              : 'Peak-period staffing advisory applies to these dates.'}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* 6.D Commutation */}
                <div className="lg:col-span-4 space-y-2">
                  <span className="text-2xs uppercase tracking-wider font-bold text-slate-800 block">
                    6.D Commutation
                  </span>
                  <div className="space-y-1.5">
                    <span className={labelClass}>Request Status *</span>
                    <div className="h-10 px-3 rounded-lg border border-slate-300 bg-white flex items-center gap-4 text-xs font-medium text-slate-800 shadow-2xs">
                      <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                        <input
                          type="radio"
                          name="commutation"
                          value="not_requested"
                          checked={commutation === 'not_requested'}
                          onChange={() => setCommutation('not_requested')}
                          className="text-teal-700 accent-teal-700"
                        />
                        Not Requested
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                        <input
                          type="radio"
                          name="commutation"
                          value="requested"
                          checked={commutation === 'requested'}
                          onChange={() => setCommutation('requested')}
                          className="text-teal-700 accent-teal-700"
                        />
                        Requested
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* Additional Remarks */}
              <div className="border-t border-slate-200 pt-4 space-y-1.5">
                <label className={labelClass} htmlFor="remarksTextarea">
                  Applicant Remarks / Notes (Optional)
                </label>
                <textarea
                  id="remarksTextarea"
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Optional supporting notes or hand-over instructions..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-hidden focus:ring-2 focus:ring-teal-700/15"
                />
              </div>
            </div>
          </section>

          {/* Live DSS Advisory Evaluation (Management Preview) */}
          {startDate && endDate && ['MHO_ADMIN', 'MHO_HEAD'].includes(currentUser?.role) && (
            <DssAdvisoryCard
              viewModel={dssViewModel}
              isLoading={isDssLoading}
              isAdmin={currentUser?.role === 'MHO_ADMIN'}
            />
          )}

          {/* ============================================================== */}
          {/* SECTION 7: ACTION ON APPLICATION (READ-ONLY FOR APPLICANT)     */}
          {/* ============================================================== */}
          <section className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50/40">
            <div className="bg-slate-100 px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-2xs uppercase tracking-wider font-bold text-slate-800">
                Section 7 &bull; Action on Application
              </h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2.5 py-0.5 text-3xs font-semibold text-slate-600">
                <Lock className="h-3 w-3" />
                Read-Only for Applicant (Filled by HRMO / Supervisor / MHO Head)
              </span>
            </div>

            <div className="p-4 space-y-4">
              {/* 7.A Certification of Leave Credits */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-2xs font-bold uppercase tracking-wider text-slate-700">
                    7.A Certification of Leave Credits
                  </span>
                  <span className="text-3xs text-slate-500">
                    As of {creditsPreview ? creditsPreview.asOf : todayIso}
                  </span>
                </div>
                <div className="p-3">
                  {creditsPreview ? (
                    <table className="w-full text-center border-collapse text-2xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <th className="py-1.5 px-2 text-left">Leave Particulars</th>
                          <th className="py-1.5 px-2">Vacation Leave</th>
                          <th className="py-1.5 px-2">Sick Leave</th>
                          <th className="py-1.5 px-2 bg-slate-100">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-800">
                        <tr>
                          <td className="py-1.5 px-2 text-left font-medium text-slate-600">
                            Total Earned
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            {creditsPreview.vlEarned.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            {creditsPreview.slEarned.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2 font-mono font-semibold bg-slate-50/70">
                            {creditsPreview.totalEarned.toFixed(2)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-left font-medium text-slate-600">
                            Less this application
                          </td>
                          <td className="py-1.5 px-2 font-mono text-rose-600">
                            {creditsPreview.vlLess.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-rose-600">
                            {creditsPreview.slLess.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2 font-mono font-semibold text-rose-700 bg-slate-50/70">
                            {creditsPreview.totalLess.toFixed(2)}
                          </td>
                        </tr>
                        <tr className="font-bold bg-teal-50/40 text-teal-950">
                          <td className="py-1.5 px-2 text-left text-teal-900">Balance</td>
                          <td className="py-1.5 px-2 font-mono">
                            {creditsPreview.vlBalance.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            {creditsPreview.slBalance.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-teal-900 bg-teal-100/50">
                            {creditsPreview.totalBalance.toFixed(2)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  ) : (
                    <div className="text-2xs text-slate-500 italic py-2">
                      Walk-in applicant: leave credit balance certification is maintained offline by HRMO.
                    </div>
                  )}
                  <div className="mt-2 pt-2 border-t border-slate-100 flex justify-end text-right">
                    <div>
                      <div className="font-bold text-slate-700 text-2xs uppercase">
                        {settings.hrmo_name}
                      </div>
                      <div className="text-3xs text-slate-500">{settings.hrmo_title}</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 7.B Recommendation & 7.C / 7.D Approval/Disapproval (Read-Only Preview) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 7.B Recommendation */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 opacity-85">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <span className="text-2xs font-bold uppercase tracking-wider text-slate-700">
                      7.B Recommendation
                    </span>
                    <span className="text-3xs text-slate-400">Direct Supervisor</span>
                  </div>
                  <div className="space-y-1.5 text-2xs text-slate-500">
                    <label className="flex items-center gap-2 cursor-not-allowed">
                      <input type="checkbox" disabled className="rounded border-slate-300" />
                      <span>For approval</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-not-allowed">
                      <input type="checkbox" disabled className="rounded border-slate-300" />
                      <span>For disapproval due to: ______________________</span>
                    </label>
                  </div>
                </div>

                {/* 7.C & 7.D */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 opacity-85">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <span className="text-2xs font-bold uppercase tracking-wider text-slate-700">
                      7.C Approved For / 7.D Disapproved Due To
                    </span>
                    <span className="text-3xs text-slate-400">MHO Head / OIC</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-2xs text-slate-500">
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-600">7.C Approved for:</div>
                      <div>____ days with pay</div>
                      <div>____ days without pay</div>
                      <div>____ others (Specify)</div>
                    </div>
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-600">7.D Disapproved due to:</div>
                      <div className="border-b border-slate-200 pt-3" />
                      <div className="border-b border-slate-200 pt-3" />
                    </div>
                  </div>
                  <div className="pt-1 text-right">
                    <div className="font-bold text-slate-700 text-2xs uppercase">
                      {settings.mho_name}
                    </div>
                    <div className="text-3xs text-slate-500">{settings.mho_title}</div>
                  </div>
                </div>
              </div>
              {/* Compact RA 10173 Data Privacy Link */}
              <div className="px-1 pt-1">
                <PrivacyNoticeLink prefixText="Leave and medical details are protected under" linkLabel="RA No. 10173 (Read Full Privacy Notice)" />
              </div>
            </div>
          </section>

          {/* ============================================================== */}
          {/* STICKY SUBMIT BAR                                              */}
          {/* ============================================================== */}
          <div className="sticky bottom-3 z-20 rounded-2xl border border-slate-200 bg-white/95 backdrop-blur-sm px-4 py-3 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <span>Applied Duration:</span>
                <span className="font-bold text-teal-800">{totalDays} working day(s)</span>
                {holidayDates.length > 0 && (
                  <span className="text-3xs text-slate-500">(weekends &amp; holidays excluded)</span>
                )}
              </div>
              {isTooEarlyForAdvanceNotice ? (
                <p className="text-2xs font-semibold text-rose-600">
                  Blocked: {selectedTypeConfig?.min_advance_days || 5}-day advance notice required
                  (earliest {minStartDate}).
                </p>
              ) : fieldErrors.balance ? (
                <p className="text-2xs font-semibold text-rose-600">{fieldErrors.balance}</p>
              ) : (
                <p className="text-2xs text-slate-500">
                  Fields marked with * are required under CS Form No. 6 (Revised 2020).
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={(e) => handleSubmit(e, 'DRAFT')}
                disabled={
                  isSubmitting ||
                  isInitialLoading ||
                  isApplicantSeparated ||
                  totalDays <= 0 ||
                  isTooEarlyForAdvanceNotice ||
                  Boolean(fieldErrors.balance)
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                {isOnline ? 'Save as Draft' : 'Queue Draft Offline'}
              </button>
              <button
                type="submit"
                disabled={
                  isSubmitting ||
                  isInitialLoading ||
                  isApplicantSeparated ||
                  totalDays <= 0 ||
                  isTooEarlyForAdvanceNotice ||
                  Boolean(fieldErrors.balance)
                }
                className="inline-flex items-center justify-center gap-2 rounded-full bg-teal-700 px-6 py-2.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    {isOnline ? 'Submit Leave Application' : 'Queue Leave Offline'}
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>

      <ConfirmDialog
        isOpen={Boolean(discardOfflineTarget)}
        title={MESSAGES.leaveFiling.discardOfflineConfirmTitle}
        message={
          discardOfflineTarget
            ? MESSAGES.leaveFiling.discardOfflineConfirmBody(
                discardOfflineTarget.summary.employeeName,
                discardOfflineTarget.summary.leaveType
              )
            : ''
        }
        confirmLabel="Discard Queued Leave"
        variant="danger"
        onConfirm={() => {
          if (!discardOfflineTarget) return
          setOfflineQueue(removeOfflineLeaveItem(discardOfflineTarget.localId))
          setDiscardOfflineTarget(null)
          showToast({ type: 'info', message: MESSAGES.leaveFiling.offlineDiscarded })
        }}
        onCancel={() => setDiscardOfflineTarget(null)}
      />
    </div>
  )
}

function parseDssFromColumnSafe(
  recommendation: string,
  reason: string,
  ctx: {
    leaveTypeName: string
    startDate: string
    endDate: string
    requestedDays: number
  }
) {
  return parseDssFromRpc(recommendation, reason, ctx)
}

export default LeaveFilingPage
