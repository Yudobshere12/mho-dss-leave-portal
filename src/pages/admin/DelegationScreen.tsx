import React, { useState, useEffect, useCallback, useMemo } from 'react'
import {
  UserCheck,
  Shield,
  Calendar,
  PlusCircle,
  RotateCcw,
  Loader2,
  AlertTriangle,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useDevRole } from '../../context/DevRoleContext'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { DEFAULT_SYSTEM_SETTINGS } from '../../lib/systemSettings'
import { MESSAGES, getErrorMessage } from '../../lib/messages'
import { delegationSchema, getZodFieldErrors } from '../../lib/validation'
import { isActiveEmployed } from '../../utils/workforce'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { NotAuthorizedFallback } from '../../components/NotAuthorizedFallback'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { FieldErrorPopover } from '../../components/FieldPopover'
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
  const { showToast } = useToast()
  const activeRole = authRole || currentUser.role
  const isAuthorized = activeRole === 'MHO_ADMIN' || activeRole === 'MHO_HEAD'

  const [todayIso] = useState<string>(() => getTodayManilaIso())
  const [delegations, setDelegations] = useState<ApprovalDelegation[]>([])
  const [profiles, setProfiles] = useState<Profile[]>(availableProfiles)
  const [higherAuthorityId, setHigherAuthorityId] = useState<string>('')
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  // Assign Delegation Form
  const [delegateId, setDelegateId] = useState<string>('')
  const [startDate, setStartDate] = useState<string>(todayIso)
  const [endDate, setEndDate] = useState<string>(todayIso)
  const [reason, setReason] = useState<string>('')
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'delegateId' | 'startDate' | 'endDate' | 'reason', string>>>({})
  const [isSaving, setIsSaving] = useState<boolean>(false)
  const [isSavingHigher, setIsSavingHigher] = useState<boolean>(false)
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [confirmRevokeDel, setConfirmRevokeDel] = useState<ApprovalDelegation | null>(null)

  // System Settings & Signatory Configuration
  const [minDutyStaff, setMinDutyStaff] = useState<string>(String(DEFAULT_SYSTEM_SETTINGS.min_duty_staff))
  const [officeName, setOfficeName] = useState<string>(DEFAULT_SYSTEM_SETTINGS.office_name)
  const [hrmoName, setHrmoName] = useState<string>(DEFAULT_SYSTEM_SETTINGS.hrmo_name)
  const [hrmoTitle, setHrmoTitle] = useState<string>(DEFAULT_SYSTEM_SETTINGS.hrmo_title)
  const [mhoName, setMhoName] = useState<string>(DEFAULT_SYSTEM_SETTINGS.mho_name)
  const [mhoTitle, setMhoTitle] = useState<string>(DEFAULT_SYSTEM_SETTINGS.mho_title)
  const [licenseLeadDays, setLicenseLeadDays] = useState<string>(
    DEFAULT_SYSTEM_SETTINGS.license_alert_lead_days.join(', ')
  )
  const [optRetireAge, setOptRetireAge] = useState<string>(
    String(DEFAULT_SYSTEM_SETTINGS.optional_retirement_age)
  )
  const [mandRetireAge, setMandRetireAge] = useState<string>(
    String(DEFAULT_SYSTEM_SETTINGS.mandatory_retirement_age)
  )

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
          if (row.key === 'license_alert_lead_days') {
            try {
              const arr = JSON.parse(row.value)
              if (Array.isArray(arr)) setLicenseLeadDays(arr.join(', '))
            } catch {
              setLicenseLeadDays(row.value)
            }
          }
          if (row.key === 'optional_retirement_age') setOptRetireAge(row.value || '60')
          if (row.key === 'mandatory_retirement_age') setMandRetireAge(row.value || '65')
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
    () => profiles.filter((p) => p.id !== mhoHeadProfile?.id && isActiveEmployed(p)),
    [profiles, mhoHeadProfile]
  )

  const effectiveDelegateId = delegateId || eligibleDelegates[0]?.id || ''

  const resolveName = (id: string | null | undefined) => {
    if (!id) return 'Unknown'
    return profiles.find((p) => p.id === id)?.full_name || id.slice(0, 8)
  }

  const handleAssignDelegation = async (e: React.FormEvent) => {
    e.preventDefault()
    setFieldErrors({})
    const errs = getZodFieldErrors(delegationSchema, {
      delegateId: effectiveDelegateId,
      startDate,
      endDate,
      reason,
    })
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs)
      return
    }

    setIsSaving(true)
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
      showToast({
        type: 'success',
        message: MESSAGES.delegation.assignedSuccess(resolveName(effectiveDelegateId), startDate, endDate),
      })
    } catch (err) {
      showToast({
        type: 'error',
        message: MESSAGES.delegation.assignFailed(getErrorMessage(err)),
      })
    } finally {
      setIsSaving(false)
    }
  }

  const handleConfirmRevoke = async () => {
    if (!confirmRevokeDel) return
    const delegationId = confirmRevokeDel.id
    setRevokingId(delegationId)
    try {
      const { error } = await supabase.rpc('revoke_approval_delegation', {
        p_delegation_id: delegationId,
      })
      if (error) throw new Error(error.message)
      setConfirmRevokeDel(null)
      await loadData()
      showToast({
        type: 'success',
        message: MESSAGES.delegation.revokedSuccess,
      })
    } catch (err) {
      showToast({
        type: 'error',
        message: MESSAGES.delegation.revokeFailed(getErrorMessage(err)),
      })
    } finally {
      setRevokingId(null)
    }
  }

  const handleSaveHigherAuthority = async () => {
    setIsSavingHigher(true)
    try {
      const { error } = await supabase.from('system_settings').upsert({
        key: 'higher_authority_user_id',
        value: higherAuthorityId,
        description:
          'Optional user UUID of next higher authority who can decide on MHO Head leave applications',
        updated_at: new Date().toISOString(),
      })
      if (error) throw new Error(error.message)
      showToast({
        type: 'success',
        message: MESSAGES.delegation.higherAuthSaved,
      })
    } catch (err) {
      showToast({
        type: 'error',
        message: MESSAGES.delegation.higherAuthFailed(getErrorMessage(err)),
      })
    } finally {
      setIsSavingHigher(false)
    }
  }

  const handleSaveSystemSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSavingSettings(true)
    try {
      const now = new Date().toISOString()
      const entries = [
        { key: 'min_duty_staff', value: String(Math.max(1, parseInt(minDutyStaff, 10) || DEFAULT_SYSTEM_SETTINGS.min_duty_staff)), updated_at: now },
        { key: 'office_name', value: officeName.trim() || DEFAULT_SYSTEM_SETTINGS.office_name, updated_at: now },
        { key: 'hrmo_name', value: hrmoName.trim() || DEFAULT_SYSTEM_SETTINGS.hrmo_name, updated_at: now },
        { key: 'hrmo_title', value: hrmoTitle.trim() || DEFAULT_SYSTEM_SETTINGS.hrmo_title, updated_at: now },
        { key: 'mho_name', value: mhoName.trim() || DEFAULT_SYSTEM_SETTINGS.mho_name, updated_at: now },
        { key: 'mho_title', value: mhoTitle.trim() || DEFAULT_SYSTEM_SETTINGS.mho_title, updated_at: now },
        {
          key: 'license_alert_lead_days',
          value: JSON.stringify(
            licenseLeadDays
              .split(',')
              .map((s) => parseInt(s.trim(), 10))
              .filter((n) => Number.isFinite(n) && n > 0)
          ),
          updated_at: now,
        },
        {
          key: 'optional_retirement_age',
          value: String(Math.max(50, parseInt(optRetireAge, 10) || 60)),
          updated_at: now,
        },
        {
          key: 'mandatory_retirement_age',
          value: String(Math.max(60, parseInt(mandRetireAge, 10) || 65)),
          updated_at: now,
        },
      ]
      const { error } = await supabase.from('system_settings').upsert(entries)
      if (error) throw new Error(error.message)
      showToast({ type: 'success', message: MESSAGES.delegation.settingsSaved })
    } catch (err) {
      showToast({
        type: 'error',
        message: MESSAGES.delegation.settingsFailed(getErrorMessage(err)),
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Assign New Acting Head */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <UserCheck className="h-4 w-4 text-teal-700" />
              <h2 className="type-section-title text-slate-900">
                Assign Acting MHO Head / OIC
              </h2>
            </div>

            <form onSubmit={handleAssignDelegation} noValidate className="space-y-4 text-xs">
              <div className="relative space-y-1.5">
                <label className="block font-bold text-slate-700" htmlFor="delegateSelect">
                  Designated Acting Head / OIC *
                </label>
                <FieldErrorPopover id="delegate-error" message={fieldErrors.delegateId} />
                <select
                  id="delegateSelect"
                  value={effectiveDelegateId}
                  onChange={(e) => {
                    setDelegateId(e.target.value)
                    setFieldErrors((p) => ({ ...p, delegateId: undefined }))
                  }}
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
                <div className="relative space-y-1.5">
                  <label className="block font-bold text-slate-700" htmlFor="delStartDate">
                    Start Date *
                  </label>
                  <FieldErrorPopover id="delStart-error" message={fieldErrors.startDate} />
                  <input
                    id="delStartDate"
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value)
                      setFieldErrors((p) => ({ ...p, startDate: undefined }))
                    }}
                    className={`h-10 w-full rounded-lg border bg-white px-3 text-xs text-slate-900 focus:outline-hidden ${
                      fieldErrors.startDate ? 'border-red-400 focus:border-red-600' : 'border-slate-300 focus:border-teal-700'
                    }`}
                  />
                </div>
                <div className="relative space-y-1.5">
                  <label className="block font-bold text-slate-700" htmlFor="delEndDate">
                    End Date *
                  </label>
                  <FieldErrorPopover id="delEnd-error" message={fieldErrors.endDate} />
                  <input
                    id="delEndDate"
                    type="date"
                    min={startDate}
                    value={endDate}
                    onChange={(e) => {
                      setEndDate(e.target.value)
                      setFieldErrors((p) => ({ ...p, endDate: undefined }))
                    }}
                    className={`h-10 w-full rounded-lg border bg-white px-3 text-xs text-slate-900 focus:outline-hidden ${
                      fieldErrors.endDate ? 'border-red-400 focus:border-red-600' : 'border-slate-300 focus:border-teal-700'
                    }`}
                  />
                </div>
              </div>

              <div className="relative space-y-1.5">
                <label className="block font-bold text-slate-700" htmlFor="delReason">
                  Reason / Office Order Reference *
                </label>
                <FieldErrorPopover id="delReason-error" message={fieldErrors.reason} />
                <textarea
                  id="delReason"
                  rows={2}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value)
                    setFieldErrors((p) => ({ ...p, reason: undefined }))
                  }}
                  placeholder="e.g. MHO Head on official travel / leave per Office Order No. 2026-14"
                  className={`w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 focus:outline-hidden ${
                    fieldErrors.reason ? 'border-red-400 focus:border-red-600' : 'border-slate-300 focus:border-teal-700'
                  }`}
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
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block font-bold text-slate-700 mb-1" htmlFor="leadDaysInput">
                  PRC Alert Days
                </label>
                <input
                  id="leadDaysInput"
                  type="text"
                  value={licenseLeadDays}
                  onChange={(e) => setLicenseLeadDays(e.target.value)}
                  placeholder="90, 60, 30"
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1" htmlFor="optRetireInput">
                  Opt. Retire Age
                </label>
                <input
                  id="optRetireInput"
                  type="number"
                  min={50}
                  max={70}
                  value={optRetireAge}
                  onChange={(e) => setOptRetireAge(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1" htmlFor="mandRetireInput">
                  Mand. Retire Age
                </label>
                <input
                  id="mandRetireInput"
                  type="number"
                  min={60}
                  max={75}
                  value={mandRetireAge}
                  onChange={(e) => setMandRetireAge(e.target.value)}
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
                            onClick={() => setConfirmRevokeDel(del)}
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

      <ConfirmDialog
        isOpen={Boolean(confirmRevokeDel)}
        title={MESSAGES.delegation.revokeConfirmTitle}
        message={
          confirmRevokeDel
            ? MESSAGES.delegation.revokeConfirmBody(resolveName(confirmRevokeDel.delegate_id))
            : ''
        }
        confirmLabel="Revoke Delegation"
        variant="danger"
        isBusy={Boolean(revokingId)}
        onConfirm={handleConfirmRevoke}
        onCancel={() => setConfirmRevokeDel(null)}
      />
    </div>
  )
}

export default DelegationScreen
