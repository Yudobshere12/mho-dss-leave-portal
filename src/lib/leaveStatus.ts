import { useEffect, useState, useCallback } from 'react'
import { supabase } from './supabase'
import type { Database, UserRole } from '../types/database.types'

type ApprovalDelegation = Database['public']['Tables']['approval_delegations']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

export const LEAVE_STATUSES = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  RECOMMENDED: 'RECOMMENDED',
  NOT_RECOMMENDED: 'NOT_RECOMMENDED',
  APPROVED: 'APPROVED',
  DISAPPROVED: 'DISAPPROVED',
  CANCELLED: 'CANCELLED',
} as const

export const PENDING_QUEUE_STATUSES = [
  LEAVE_STATUSES.SUBMITTED,
  'PENDING',
  LEAVE_STATUSES.RECOMMENDED,
  LEAVE_STATUSES.NOT_RECOMMENDED,
] as const

export function normalizeLeaveStatus(status: string | null | undefined): string {
  if (!status) return 'SUBMITTED'
  if (status === 'PENDING') return 'SUBMITTED'
  if (status === 'REJECTED') return 'DISAPPROVED'
  return status
}

export function getLeaveStatusLabel(status: string | null | undefined): string {
  switch (normalizeLeaveStatus(status)) {
    case 'DRAFT':
      return 'Draft'
    case 'SUBMITTED':
      return 'Submitted (Awaiting Supervisor)'
    case 'RECOMMENDED':
      return 'Recommended (For MHO Head)'
    case 'NOT_RECOMMENDED':
      return 'Not Recommended (For MHO Head)'
    case 'APPROVED':
      return 'Approved'
    case 'DISAPPROVED':
      return 'Disapproved'
    case 'CANCELLED':
      return 'Cancelled'
    default:
      return status || 'Submitted'
  }
}

export function getLeaveStatusBadgeClass(status: string | null | undefined): string {
  switch (normalizeLeaveStatus(status)) {
    case 'DRAFT':
      return 'bg-slate-100 text-slate-700 border border-slate-300'
    case 'SUBMITTED':
      return 'bg-amber-50 text-amber-800 border border-amber-200'
    case 'RECOMMENDED':
      return 'bg-teal-50 text-teal-800 border border-teal-200'
    case 'NOT_RECOMMENDED':
      return 'bg-orange-50 text-orange-800 border border-orange-200'
    case 'APPROVED':
      return 'bg-emerald-50 text-emerald-800 border border-emerald-200'
    case 'DISAPPROVED':
      return 'bg-red-50 text-red-800 border border-red-200'
    case 'CANCELLED':
      return 'bg-slate-200 text-slate-600 border border-slate-300'
    default:
      return 'bg-amber-50 text-amber-800 border border-amber-200'
  }
}

export function isCancellableBeforeApproval(status: string | null | undefined): boolean {
  const norm = normalizeLeaveStatus(status)
  return ['DRAFT', 'SUBMITTED', 'RECOMMENDED', 'NOT_RECOMMENDED'].includes(norm)
}

export function isFinalizedLeaveStatus(status: string | null | undefined): boolean {
  const norm = normalizeLeaveStatus(status)
  return ['APPROVED', 'DISAPPROVED', 'CANCELLED'].includes(norm)
}

export function getActingAsLabel(actingAs: string | null | undefined): string {
  switch (actingAs) {
    case 'supervisor':
      return 'Direct Supervisor'
    case 'mho_head':
      return 'MHO Head'
    case 'acting_head':
      return 'Acting MHO Head / OIC'
    case 'higher_authority':
      return 'Higher Authority'
    case 'admin':
      return 'MHO Admin'
    case 'applicant':
      return 'Applicant'
    default:
      return actingAs || 'System'
  }
}

export interface FinalDecisionCheckInput {
  callerId: string | null | undefined
  callerRole: UserRole | null | undefined
  isActiveDelegate: boolean
  isHigherAuthority: boolean
  applicantUserId: string | null | undefined
  applicantRole: UserRole | null | undefined
}

/** Matches PostgreSQL approve_leave / reject_leave authorization rules. */
export function canTakeFinalDecisionOnApplication({
  callerId,
  callerRole,
  isActiveDelegate,
  isHigherAuthority,
  applicantUserId,
  applicantRole,
}: FinalDecisionCheckInput): boolean {
  if (!callerId) return false
  if (applicantUserId && applicantUserId === callerId) return false
  if (callerRole === 'MHO_HEAD' || isActiveDelegate) return true
  if (isHigherAuthority && applicantRole === 'MHO_HEAD') return true
  return false
}

export interface ApprovalAuthorityState {
  activeDelegation: ApprovalDelegation | null
  isActiveDelegate: boolean
  isSupervisor: boolean
  isHigherAuthority: boolean
  canAccessApprovals: boolean
  pendingCount: number
  refreshAuthority: () => Promise<void>
}

function getTodayManilaIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

export function useApprovalAuthority(
  userId: string | null | undefined,
  role: UserRole | null | undefined,
  availableProfiles: Profile[] = []
): ApprovalAuthorityState {
  const [activeDelegation, setActiveDelegation] = useState<ApprovalDelegation | null>(null)
  const [isSupervisor, setIsSupervisor] = useState(false)
  const [isHigherAuthority, setIsHigherAuthority] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)

  const refreshAuthority = useCallback(async () => {
    if (!userId || !role) {
      setActiveDelegation(null)
      setIsSupervisor(false)
      setIsHigherAuthority(false)
      setPendingCount(0)
      return
    }

    const todayIso = getTodayManilaIso()

    try {
      // 1. Check active delegation for current user
      const { data: delegations } = await supabase
        .from('approval_delegations')
        .select('*')
        .eq('delegate_id', userId)
        .is('revoked_at', null)
        .lte('start_date', todayIso)
        .gte('end_date', todayIso)
        .order('created_at', { ascending: false })
        .limit(1)

      const currentDel = delegations?.[0] ?? null
      setActiveDelegation(currentDel)

      // 2. Check higher authority setting
      const { data: higherSetting } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', 'higher_authority_user_id')
        .maybeSingle()

      const higherAuth = Boolean(higherSetting?.value && higherSetting.value.trim() === userId)
      setIsHigherAuthority(higherAuth)

      // 3. Check supervised employees
      const { data: supervised } = await supabase
        .from('profiles')
        .select('id')
        .eq('supervisor_id', userId)

      const supervisedIds = new Set<string>(
        (supervised || []).map((s) => s.id).concat(
          availableProfiles.filter((p) => p.supervisor_id === userId).map((p) => p.id)
        )
      )
      const supervisorFlag = supervisedIds.size > 0
      setIsSupervisor(supervisorFlag)

      // 4. Count actionable pending applications for badge
      const isFinalApprover = role === 'MHO_HEAD' || Boolean(currentDel) || higherAuth
      if (!supervisorFlag && !isFinalApprover && role !== 'MHO_ADMIN') {
        setPendingCount(0)
        return
      }

      const { data: pendingApps } = await supabase
        .from('leave_applications')
        .select('id, user_id, status')
        .in('status', ['SUBMITTED', 'PENDING', 'RECOMMENDED', 'NOT_RECOMMENDED'])

      if (!pendingApps) {
        setPendingCount(0)
        return
      }

      const roleByEmployee = new Map<string, UserRole | null>()
      const supervisorByEmployee = new Map<string, string | null>()
      for (const p of availableProfiles) {
        roleByEmployee.set(p.id, p.role ?? null)
        supervisorByEmployee.set(p.id, p.supervisor_id ?? null)
      }

      const missingProfileIds = Array.from(
        new Set(
          pendingApps
            .map((app) => app.user_id)
            .filter((uid): uid is string => typeof uid === 'string' && uid.length > 0)
            .filter((uid) => !roleByEmployee.has(uid))
        )
      )
      if (missingProfileIds.length > 0) {
        const { data: fetchedProfiles } = await supabase
          .from('profiles')
          .select('id, role, supervisor_id')
          .in('id', missingProfileIds)
        for (const p of fetchedProfiles || []) {
          roleByEmployee.set(p.id, p.role ?? null)
          supervisorByEmployee.set(p.id, p.supervisor_id ?? null)
        }
      }

      let actionable = 0
      for (const app of pendingApps) {
        if (app.user_id === userId) continue // Never act on own leave
        const norm = normalizeLeaveStatus(app.status)
        const empSup: string | null = app.user_id
          ? (supervisorByEmployee.get(app.user_id) ?? null)
          : null
        const empRole: UserRole | null = app.user_id
          ? (roleByEmployee.get(app.user_id) ?? null)
          : null

        if (norm === 'SUBMITTED' && empSup === userId) {
          actionable++
        } else if (
          (['RECOMMENDED', 'NOT_RECOMMENDED'].includes(norm) || (norm === 'SUBMITTED' && !empSup)) &&
          canTakeFinalDecisionOnApplication({
            callerId: userId,
            callerRole: role,
            isActiveDelegate: Boolean(currentDel),
            isHigherAuthority: higherAuth,
            applicantUserId: app.user_id,
            applicantRole: empRole,
          })
        ) {
          actionable++
        }
      }
      setPendingCount(actionable)
    } catch {
      // Keep non-blocking on network/dev fallback
    }
  }, [userId, role, availableProfiles])

  useEffect(() => {
    refreshAuthority()
    const interval = setInterval(refreshAuthority, 30000)
    return () => clearInterval(interval)
  }, [refreshAuthority])

  const isActiveDelegate = Boolean(activeDelegation)
  const canAccessApprovals =
    role === 'MHO_HEAD' || isActiveDelegate || isSupervisor || isHigherAuthority

  return {
    activeDelegation,
    isActiveDelegate,
    isSupervisor,
    isHigherAuthority,
    canAccessApprovals,
    pendingCount,
    refreshAuthority,
  }
}
