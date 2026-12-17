import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  User,
  BadgeCheck,
  Phone,
  Mail,
  MapPin,
  Briefcase,
  Award,
  Save,
  Loader2,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { useDevRole } from '../../context/DevRoleContext'
import { useToast } from '../../context/ToastContext'
import { useBarangays } from '../../lib/barangays'
import { useFacilities } from '../../lib/facilities'
import { useSystemSettings } from '../../lib/systemSettings'
import { USER_ROLE_LABELS } from '../../lib/permissions'
import { myProfileSchema, getZodFieldErrors } from '../../lib/validation'
import { MESSAGES, getErrorMessage } from '../../lib/messages'
import { getLicenseStatus, isActiveEmployed } from '../../utils/workforce'
import { PageHeader } from '../../components/PageHeader'
import { ErrorState } from '../../components/ErrorState'
import { FieldErrorPopover } from '../../components/FieldPopover'
import { PrivacyNoticeLink } from '../../components/PrivacyNoticeLink'

interface EmploymentHistoryRow {
  id: number
  event_type: string
  previous_employment_status: string | null
  new_employment_status: string | null
  previous_position: string | null
  new_position: string | null
  effective_date: string
  notes: string | null
}

export const MyProfileScreen: React.FC = () => {
  const { user: authUser, profile: authProfile, refreshProfile } = useAuth()
  const { currentUser, availableProfiles, refreshProfiles } = useDevRole()
  const { showToast } = useToast()
  const { barangays } = useBarangays()
  const { facilities } = useFacilities()
  const { settings } = useSystemSettings()

  const activeProfile = authProfile || currentUser
  const activeUserId = authUser?.id || activeProfile.id

  const [contactNumber, setContactNumber] = useState(activeProfile.contact_number || '')
  const [homeAddress, setHomeAddress] = useState('')
  const [isLoadingPrivate, setIsLoadingPrivate] = useState(true)
  const [employmentHistory, setEmploymentHistory] = useState<EmploymentHistoryRow[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<'contactNumber' | 'homeAddress', string>>
  >({})

  const loadPrivateProfile = useCallback(async () => {
    setIsLoadingPrivate(true)
    setLoadError(null)
    try {
      const { data: priv, error: privErr } = await supabase
        .from('employee_private_details')
        .select('home_address')
        .eq('user_id', activeUserId)
        .maybeSingle()

      if (privErr) {
        throw new Error(privErr.message)
      }
      setContactNumber(activeProfile.contact_number || '')
      setHomeAddress(priv?.home_address || '')

      try {
        const histQuery = supabase
          .from('employee_employment_history')
          .select(
            'id, event_type, previous_employment_status, new_employment_status, previous_position, new_position, effective_date, notes'
          )
          .eq('user_id', activeUserId)
        if (
          histQuery &&
          typeof (histQuery as unknown as { order?: unknown }).order === 'function'
        ) {
          const { data: hist } = await histQuery.order('effective_date', { ascending: false })
          setEmploymentHistory(Array.isArray(hist) ? hist : [])
        } else {
          setEmploymentHistory([])
        }
      } catch {
        setEmploymentHistory([])
      }
    } catch (err) {
      setLoadError(getErrorMessage(err))
    } finally {
      setIsLoadingPrivate(false)
    }
  }, [activeUserId, activeProfile.contact_number])

  useEffect(() => {
    void loadPrivateProfile()
  }, [loadPrivateProfile])

  const supervisorName = useMemo(() => {
    if (!activeProfile.supervisor_id) return 'Municipal Health Officer (Direct to MHO Head)'
    return (
      availableProfiles.find((p) => p.id === activeProfile.supervisor_id)?.full_name ||
      'Assigned Supervisor'
    )
  }, [activeProfile.supervisor_id, availableProfiles])

  const barangayName = useMemo(() => {
    if (!activeProfile.barangay_id) return 'Central MHO / Unassigned Station'
    return (
      barangays.find((b) => b.id === activeProfile.barangay_id)?.name || 'Assigned Barangay Station'
    )
  }, [activeProfile.barangay_id, barangays])

  const facilityName = useMemo(() => {
    if (!activeProfile.facility_id) return 'Not yet assigned'
    return facilities.find((f) => f.id === activeProfile.facility_id)?.name || 'Assigned Facility'
  }, [activeProfile.facility_id, facilities])

  const [todayIso] = useState<string>(() => new Date().toISOString().slice(0, 10))
  const licenseStatus = useMemo(
    () =>
      getLicenseStatus(
        activeProfile.license_expiry_date,
        todayIso,
        Math.max(30, ...settings.license_alert_lead_days),
        settings.license_renewal_grace_working_days
      ),
    [
      activeProfile.license_expiry_date,
      todayIso,
      settings.license_alert_lead_days,
      settings.license_renewal_grace_working_days,
    ]
  )

  const accountTypeLabel = useMemo(() => {
    if (activeProfile.role === 'MHO_HEAD') return 'MHO Head Account'
    if (activeProfile.role === 'MHO_ADMIN') return 'Administrator Account'
    return 'Staff Account'
  }, [activeProfile.role])

  const employmentLifecycleLabel = activeProfile.separation_status || 'Active'
  const isEmployedActive = isActiveEmployed(activeProfile)

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs = getZodFieldErrors(myProfileSchema, {
      contactNumber,
      homeAddress,
    })
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs)
      return
    }
    setFieldErrors({})
    setIsSaving(true)

    try {
      const { error } = await supabase.rpc('update_my_profile', {
        p_contact_number: contactNumber.trim() || null,
        p_home_address: homeAddress.trim() || null,
      })
      if (error) throw new Error(error.message)

      await Promise.all([refreshProfile(), refreshProfiles(), loadPrivateProfile()])
      showToast({
        type: 'success',
        title: 'Profile Updated',
        message: MESSAGES.profile.updatedSuccess,
      })
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Profile Update Failed',
        message: MESSAGES.profile.updateFailed(getErrorMessage(err)),
      })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="My Profile" />

      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void loadPrivateProfile()} />
      ) : (
        <div className="space-y-5">
          {/* 1. Header / Account Info */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-card">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4 min-w-0">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-800 border border-teal-200 font-display text-xl font-bold">
                  {(activeProfile.full_name || 'U')
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-lg font-bold text-slate-900 truncate">
                      {activeProfile.full_name}
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-2.5 py-0.5 text-2xs font-mono font-bold text-white">
                      <BadgeCheck className="h-3 w-3" aria-hidden="true" />
                      {activeProfile.employee_id || 'Pending ID'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {activeProfile.position || USER_ROLE_LABELS[activeProfile.role]} •{' '}
                    <span className="font-medium text-slate-800">{accountTypeLabel}</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-2xs font-bold uppercase ${
                    isEmployedActive
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {employmentLifecycleLabel}
                </span>
              </div>
            </div>
          </section>

          <form onSubmit={handleSave} noValidate className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* 2. Personal Information (Self-editable contact number & home address) */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-card space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-slate-900">Personal Information</h3>
                </div>
                <span className="text-3xs font-semibold uppercase tracking-wider text-teal-800 bg-teal-50 border border-teal-200 rounded-full px-2.5 py-0.5">
                  NDA Protected
                </span>
              </div>

              <PrivacyNoticeLink
                prefixText="Personal details updated here are confidential under"
                linkLabel="RA No. 10173 (Data Privacy Notice)"
              />

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-2xs font-semibold text-slate-500 mb-1">
                    Email Address (Account Login)
                  </label>
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700">
                    <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="truncate">{activeProfile.email}</span>
                  </div>
                </div>

                <div className="relative">
                  <label
                    htmlFor="myProfileContact"
                    className="block text-2xs font-semibold text-slate-700 mb-1"
                  >
                    Contact Number
                  </label>
                  <FieldErrorPopover
                    id="myProfileContact-err"
                    message={fieldErrors.contactNumber}
                  />
                  <div className="relative">
                    <Phone
                      className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5"
                      aria-hidden="true"
                    />
                    <input
                      id="myProfileContact"
                      type="tel"
                      value={contactNumber}
                      disabled={isLoadingPrivate || isSaving}
                      onChange={(e) => {
                        setContactNumber(e.target.value)
                        if (fieldErrors.contactNumber) {
                          setFieldErrors((prev) => ({ ...prev, contactNumber: undefined }))
                        }
                      }}
                      placeholder="e.g. 09171234567"
                      className="w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden focus:ring-2 focus:ring-teal-700/20 disabled:opacity-60"
                    />
                  </div>
                </div>

                <div className="relative">
                  <label
                    htmlFor="myProfileAddress"
                    className="block text-2xs font-semibold text-slate-700 mb-1"
                  >
                    Home Address
                  </label>
                  <FieldErrorPopover
                    id="myProfileAddress-err"
                    message={fieldErrors.homeAddress}
                  />
                  <textarea
                    id="myProfileAddress"
                    rows={2}
                    value={homeAddress}
                    disabled={isLoadingPrivate || isSaving}
                    onChange={(e) => {
                      setHomeAddress(e.target.value)
                      if (fieldErrors.homeAddress) {
                        setFieldErrors((prev) => ({ ...prev, homeAddress: undefined }))
                      }
                    }}
                    placeholder="House / Street, Barangay, Manolo Fortich, Bukidnon"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden focus:ring-2 focus:ring-teal-700/20 disabled:opacity-60"
                  />
                </div>

                <div className="pt-1 flex justify-end">
                  <button
                    type="submit"
                    disabled={isLoadingPrivate || isSaving}
                    className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-5 py-2 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50 transition-colors"
                  >
                    {isSaving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{isSaving ? 'Saving...' : 'Save Personal Info'}</span>
                  </button>
                </div>
              </div>
            </section>

            {/* 3 & 4. Employment & Professional Information (Admin-Controlled) */}
            <div className="space-y-5">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-card space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Briefcase className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-slate-900">Employment Information</h3>
                  </div>
                  <span className="text-3xs text-slate-400 font-medium">Admin Managed</span>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt className="text-2xs text-slate-500">Position / Cadre</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">
                      {activeProfile.position || '—'} ({activeProfile.staff_cadre || 'Other'})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-2xs text-slate-500">Employment Type</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">
                      {activeProfile.employment_status || 'Permanent'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-2xs text-slate-500">Assigned Facility</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">{facilityName}</dd>
                  </div>
                  <div>
                    <dt className="text-2xs text-slate-500">Assigned Barangay / Station</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5 flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-teal-700 shrink-0" aria-hidden="true" />
                      <span>{barangayName}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-2xs text-slate-500">Direct Supervisor</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">{supervisorName}</dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-card space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Award className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-slate-900">Professional Information</h3>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-3xs font-bold border ${
                      licenseStatus.status === 'expired'
                        ? 'bg-red-50 text-red-800 border-red-200'
                        : licenseStatus.status === 'expiring_soon' || licenseStatus.status === 'grace_window'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : licenseStatus.status === 'valid'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    {licenseStatus.label}
                  </span>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt className="text-2xs text-slate-500">PRC License Number</dt>
                    <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                      {activeProfile.license_number || 'Not recorded'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-2xs text-slate-500">License Expiration Date</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">
                      {activeProfile.license_expiry_date || '—'}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-2xs text-slate-500">License / Eligibility Type</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">
                      {activeProfile.license_type || '—'}
                    </dd>
                  </div>
                </dl>

                {licenseStatus.status === 'grace_window' && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-2xs text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Your PRC license is within the configurable{' '}
                      {settings.license_renewal_grace_working_days} working-day renewal window (
                      {licenseStatus.elapsedWorkingDays ?? 0} working day(s) elapsed). Submit renewal
                      details to MHO Admin before the processing window ends.
                    </span>
                  </div>
                )}

                {licenseStatus.status === 'expired' && (
                  <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-2xs text-red-900">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                    <span>
                      Your professional license is expired. Please coordinate with MHO Admin to
                      update your PRC renewal details.
                    </span>
                  </div>
                )}

                {employmentHistory.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <h4 className="text-2xs font-bold uppercase tracking-wider text-slate-500">
                      Employment Timeline
                    </h4>
                    <ul className="space-y-1.5 text-2xs">
                      {employmentHistory.slice(0, 6).map((item) => (
                        <li
                          key={item.id}
                          className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-100"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-slate-800">{item.event_type}</span>
                            {item.notes && (
                              <span className="text-slate-600"> &mdash; {item.notes}</span>
                            )}
                          </div>
                          <span className="font-mono text-3xs text-slate-500 shrink-0">
                            {item.effective_date}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

export default MyProfileScreen
