import React, { useState, useEffect, useCallback, useMemo } from 'react'
import {
  UserCheck,
  Shield,
  Calendar,
  PlusCircle,
  RotateCcw,
  XCircle,
  CheckCircle2,
  Loader2,
  X,
  AlertTriangle,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useDevRole } from '../../context/DevRoleContext'
import { useAuth } from '../../context/AuthContext'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { NotAuthorizedFallback } from '../../components/NotAuthorizedFallback'
import type { Database } from '../../types/database.types'

type ApprovalDelegation = Database['public']['Tables']['approval_delegations']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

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

export const DelegationScreen: React.FC = () => {
  const { currentUser, availableProfiles } = useDevRole()
  const { role: authRole } = useAuth()
  const activeRole = authRole || currentUser.role
  const isAuthorized = activeRole === 'MHO_ADMIN' || activeRole === 'MHO_HEAD'

  const [todayIso] = useState<string>(() => getTodayManilaIso())
  const [delegations, setDelegations] = useState<ApprovalDelegation[]>([])
  const [profiles, setProfiles] = useState<Profile[]>(availableProfiles)
  const [higherAuthorityId, setHigherAuthorityId] = useState<string>('')
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Assign Delegation Form
  const [delegateId, setDelegateId] = useState<string>('')
  const [startDate, setStartDate] = useState<string>(todayIso)
  const [endDate, setEndDate] = useState<string>(todayIso)
  const [reason, setReason] = useState<string>('')
  const [isSaving, setIsSaving] = useState<boolean>(false)
  const [isSavingHigher, setIsSavingHigher] = useState<boolean>(false)
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)

  // System Settings & Signatory Configuration
  const [minDutyStaff, setMinDutyStaff] = useState<string>('2')
  const [officeName, setOfficeName] = useState<string>('Office of the Municipal Health')
  const [hrmoName, setHrmoName] = useState<string>('Catherine C. Gatchalian')
  const [hrmoTitle, setHrmoTitle] = useState<string>('MGDH I - HRMO')
  const [mhoName, setMhoName] = useState<string>('Joanne Marie V. Dueñas')
  const [mhoTitle, setMhoTitle] = useState<string>('Municipal Health Officer')

  const loadData = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const [delRes, profRes, settingsRes] = await Promise.all([
        supabase
          .from('approval_delegations')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('profiles')
          .select('*')
          .eq('status', 'approved')
          .eq('is_active', true)
          .order('full_name', { ascending: true }),
        supabase.from('system_settings').select('key, value'),
      ])

      if (delRes.error) throw new Error(delRes.error.message)
      setDelegations(delRes.data || [])
      if (!profRes.error && profRes.data && profRes.data.length > 0) {
        setProfiles(profRes.data)
      }
      if (!settingsRes.error && settingsRes.data) {
        for (const row of settingsRes.data) {
          if (row.key === 'higher_authority_user_id') setHigherAuthorityId(row.value)
          if (row.key === 'min_duty_staff') setMinDutyStaff(row.value || '2')
          if (row.key === 'office_name') setOfficeName(row.value)
          if (row.key === 'hrmo_name') setHrmoName(row.value)
          if (row.key === 'hrmo_title') setHrmoTitle(row.value)
          if (row.key === 'mho_name') setMhoName(row.value)
          if (row.key === 'mho_title') setMhoTitle(row.value)
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (isAuthorized) {
      loadData()
    } else {
      setIsLoading(false)
    }
  }, [isAuthorized, loadData])

  const mhoHeadProfile = useMemo(
    () => profiles.find((p) => p.role === 'MHO_HEAD') || currentUser,
    [profiles, currentUser]
  )

  const eligibleDelegates = useMemo(
    () => profiles.filter((p) => p.id !== mhoHeadProfile?.id && p.is_active),
    [profiles, mhoHeadProfile]
  )

  const effectiveDelegateId = delegateId || eligibleDelegates[0]?.id || ''

  const resolveName = (id: string | null | undefined) => {
    if (!id) return 'Unknown'
    return profiles.find((p) => p.id === id)?.full_name || id.slice(0, 8)
  }

  const handleAssignDelegation = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!effectiveDelegateId || !startDate || !endDate || !reason.trim()) {
      setFeedback({ type: 'error', message: 'Please fill in delegate, date range, and reason.' })
      return
    }
    if (endDate < startDate) {
      setFeedback({ type: 'error', message: 'End date cannot be earlier than start date.' })
      return
    }

    setIsSaving(true)
    setFeedback(null)
    try {
      const { error } = await supabase.rpc('create_approval_delegation', {
        p_delegate_id: effectiveDelegateId,
        p_start_date: startDate,
        p_end_date: endDate,
        p_reason: reason.trim(),
        p_delegator_id: mhoHeadProfile?.id || null,
      })

      if (error) throw new Error(error.message)

      setReason('')
      await loadData()
      setFeedback({
        type: 'success',
        message: `Assigned ${resolveName(effectiveDelegateId)} as Acting MHO Head / OIC (${startDate} to ${endDate}).`,
      })
    } catch (err) {
      setFeedback({
        type: 'error',
        message: `Failed to assign delegation: ${err instanceof Error ? err.message : String(err)}`,
      })
    } finally {
      setIsSaving(false)
    }
  }

  const handleRevoke = async (delegationId: string) => {
    setRevokingId(delegationId)
    setFeedback(null)
    try {
      const { error } = await supabase.rpc('revoke_approval_delegation', {
        p_delegation_id: delegationId,
      })
      if (error) throw new Error(error.message)
      await loadData()
      setFeedback({
        type: 'success',
        message: 'Acting MHO Head / OIC delegation revoked.',
      })
    } catch (err) {
      setFeedback({
        type: 'error',
        message: `Failed to revoke delegation: ${err instanceof Error ? err.message : String(err)}`,
      })
    } finally {
      setRevokingId(null)
    }
  }

  const handleSaveHigherAuthority = async () => {
    setIsSavingHigher(true)
    setFeedback(null)
    try {
      const { error } = await supabase.from('system_settings').upsert({
        key: 'higher_authority_user_id',
        value: higherAuthorityId,
        description:
          'Optional user UUID of next higher authority who can decide on MHO Head leave applications',
        updated_at: new Date().toISOString(),
      })
      if (error) throw new Error(error.message)
      setFeedback({
        type: 'success',
        message: 'Higher authority approver configuration saved.',
      })
    } catch (err) {
      setFeedback({
        type: 'error',
        message: `Failed to save higher authority setting: ${err instanceof Error ? err.message : String(err)}`,
      })
    } finally {
      setIsSavingHigher(false)
    }
  }

  const handleSaveSystemSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSavingSettings(true)
    setFeedback(null)
    try {
      const now = new Date().toISOString()
      const entries = [
        { key: 'min_duty_staff', value: String(Math.max(1, parseInt(minDutyStaff, 10) || 2)), updated_at: now },
        { key: 'office_name', value: officeName.trim() || 'Office of the Municipal Health', updated_at: now },
        { key: 'hrmo_name', value: hrmoName.trim() || 'Catherine C. Gatchalian', updated_at: now },
        { key: 'hrmo_title', value: hrmoTitle.trim() || 'MGDH I - HRMO', updated_at: now },
        { key: 'mho_name', value: mhoName.trim() || 'Joanne Marie V. Dueñas', updated_at: now },
        { key: 'mho_title', value: mhoTitle.trim() || 'Municipal Health Officer', updated_at: now },
      ]
      const { error } = await supabase.from('system_settings').upsert(entries)
      if (error) throw new Error(error.message)
      setFeedback({ type: 'success', message: 'System DSS thresholds and CS Form 6 signatories updated.' })
    } catch (err) {
      setFeedback({
        type: 'error',
        message: `Failed to update settings: ${err instanceof Error ? err.message : String(err)}`,
      })
    } finally {
      setIsSavingSettings(false)
    }
  }

  if (!isAuthorized) {
    return (
      <div className="space-y-6">
        <PageHeader title="Acting Head Delegation" />
        <NotAuthorizedFallback message="Only MHO Admin and MHO Head can manage Acting Head / OIC delegations." />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Acting Head / OIC Delegation"
        action={
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {feedback && (
        <div
          role="alert"
          className={`flex items-center justify-between gap-3 rounded-xl border p-4 text-xs font-semibold shadow-2xs ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-red-600" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="rounded p-1 hover:bg-black/5"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Assign New Acting Head */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <UserCheck className="h-4 w-4 text-teal-700" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                Assign Acting MHO Head / OIC
              </h2>
            </div>

            <form onSubmit={handleAssignDelegation} className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700" htmlFor="delegateSelect">
                  Designated Acting Head / OIC *
                </label>
                <select
                  id="delegateSelect"
                  value={effectiveDelegateId}
                  onChange={(e) => setDelegateId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                >
                  {eligibleDelegates.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.position || p.role})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700" htmlFor="delStartDate">
                    Start Date *
                  </label>
                  <input
                    id="delStartDate"
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700" htmlFor="delEndDate">
                    End Date *
                  </label>
                  <input
                    id="delEndDate"
                    type="date"
                    required
                    min={startDate}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700" htmlFor="delReason">
                  Reason / Office Order Reference *
                </label>
                <textarea
                  id="delReason"
                  rows={2}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. MHO Head on official travel / leave per Office Order No. 2026-14"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                />
              </div>

              <button
                type="submit"
                disabled={isSaving || eligibleDelegates.length === 0}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-teal-700 px-5 py-2.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50 transition-colors"
              >
                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlusCircle className="h-4 w-4" />}
                Activate Delegation
              </button>
            </form>
          </div>

          {/* Higher Authority Fallback Config */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft space-y-3 text-xs">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <Shield className="h-4 w-4 text-teal-700" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                MHO Head Leave Approver (Higher Authority)
              </h2>
            </div>
            <p className="text-2xs text-slate-500">
              When the Municipal Health Officer (MHO Head) applies for leave, an active Acting Head / OIC delegate or this configured Next Higher Authority (for example the HRMO / MGDH I or LGU executive approver) may decide Sections 7.C/7.D (self-approval is blocked).
            </p>
            <div className="space-y-2">
              <select
                value={higherAuthorityId}
                onChange={(e) => setHigherAuthorityId(e.target.value)}
                aria-label="Higher Authority User"
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
              >
                <option value="">None (Use Active Delegate / OIC Only)</option>
                {eligibleDelegates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name} ({p.position || p.role})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleSaveHigherAuthority}
                disabled={isSavingHigher}
                className="inline-flex items-center gap-1.5 rounded-full border border-teal-300 bg-teal-50 px-4 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50 transition-colors"
              >
                {isSavingHigher && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Higher Authority
              </button>
            </div>
          </div>

          {/* System Settings & DSS Configuration */}
          <form
            onSubmit={handleSaveSystemSettings}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft space-y-3 text-xs"
          >
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <Shield className="h-4 w-4 text-teal-700" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                DSS Thresholds &amp; CS Form 6 Signatories
              </h2>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1" htmlFor="minDutyStaffInput">
                  Min Duty Staff
                </label>
                <input
                  id="minDutyStaffInput"
                  type="number"
                  min={1}
                  max={50}
                  value={minDutyStaff}
                  onChange={(e) => setMinDutyStaff(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1" htmlFor="officeNameInput">
                  Office Name
                </label>
                <input
                  id="officeNameInput"
                  type="text"
                  value={officeName}
                  onChange={(e) => setOfficeName(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">HRMO Signatory (7.A)</label>
                <input
                  type="text"
                  value={hrmoName}
                  onChange={(e) => setHrmoName(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">HRMO Title</label>
                <input
                  type="text"
                  value={hrmoTitle}
                  onChange={(e) => setHrmoTitle(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">MHO Head Signatory (7.D)</label>
                <input
                  type="text"
                  value={mhoName}
                  onChange={(e) => setMhoName(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">MHO Title</label>
                <input
                  type="text"
                  value={mhoTitle}
                  onChange={(e) => setMhoTitle(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={isSavingSettings}
              className="inline-flex items-center gap-1.5 rounded-full border border-teal-300 bg-teal-50 px-4 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50"
            >
              {isSavingSettings && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save System Settings
            </button>
          </form>
        </div>

        {/* Right: Active & Historical Delegations */}
        <div className="lg:col-span-7">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-teal-700" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  Delegation Schedule &amp; History
                </h2>
              </div>
              <span className="text-2xs text-slate-500">
                Today (Manila): <strong className="font-mono">{todayIso}</strong>
              </span>
            </div>

            {errorMessage ? (
              <ErrorState message={errorMessage} onRetry={loadData} />
            ) : isLoading ? (
              <div className="py-8 text-center text-xs text-slate-500">Loading delegations...</div>
            ) : delegations.length === 0 ? (
              <EmptyState
                title="No Delegations Configured"
                description="Assign an Acting MHO Head / OIC on the left when the Municipal Health Officer is away."
              />
            ) : (
              <div className="space-y-3">
                {delegations.map((del) => {
                  const isRevoked = Boolean(del.revoked_at)
                  const isCurrent =
                    !isRevoked && del.start_date <= todayIso && del.end_date >= todayIso
                  const isUpcoming = !isRevoked && del.start_date > todayIso

                  return (
                    <div
                      key={del.id}
                      className={`rounded-xl border p-4 text-xs space-y-2 ${
                        isCurrent
                          ? 'border-teal-300 bg-teal-50/50'
                          : isRevoked
                          ? 'border-slate-200 bg-slate-50/70 opacity-75'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 text-sm">
                              {resolveName(del.delegate_id)}
                            </span>
                            {isCurrent ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-teal-700 text-white px-2.5 py-0.5 text-3xs font-bold">
                                Active &bull; Acting MHO Head / OIC
                              </span>
                            ) : isUpcoming ? (
                              <span className="inline-flex items-center rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 px-2.5 py-0.5 text-3xs font-bold">
                                Scheduled
                              </span>
                            ) : isRevoked ? (
                              <span className="inline-flex items-center rounded-full bg-red-50 text-red-700 border border-red-200 px-2.5 py-0.5 text-3xs font-bold">
                                Revoked
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full bg-slate-100 text-slate-600 border border-slate-200 px-2.5 py-0.5 text-3xs font-bold">
                                Expired
                              </span>
                            )}
                          </div>
                          <div className="text-2xs text-slate-500 mt-0.5">
                            Delegator: <strong>{resolveName(del.delegator_id)}</strong> &bull; Window:{' '}
                            <span className="font-mono font-semibold text-slate-700">
                              {del.start_date} to {del.end_date}
                            </span>
                          </div>
                        </div>

                        {!isRevoked && del.end_date >= todayIso && (
                          <button
                            type="button"
                            disabled={revokingId === del.id}
                            onClick={() => handleRevoke(del.id)}
                            className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-2xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 transition-colors"
                          >
                            {revokingId === del.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <AlertTriangle className="h-3 w-3" />
                            )}
                            Revoke
                          </button>
                        )}
                      </div>

                      <p className="text-2xs text-slate-700 bg-white/80 rounded-lg border border-slate-200/80 px-3 py-2">
                        <strong>Reason:</strong> {del.reason}
                      </p>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export default DelegationScreen
