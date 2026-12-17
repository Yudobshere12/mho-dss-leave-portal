import React, { useState, useEffect, useMemo } from 'react'
import {
  UserCog,
  Search,
  RotateCcw,
  Edit2,
  CreditCard,
  Loader2,
  X,
  CheckCircle2,
  XCircle,
  Clock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../context/AuthContext'
import { useDevRole } from '../../context/DevRoleContext'
import { useToast } from '../../context/ToastContext'
import { supabase } from '../../lib/supabase'
import { useBarangays, isValidUuid, EMPLOYMENT_STATUS_OPTIONS } from '../../lib/barangays'
import { useFacilities } from '../../lib/facilities'
import { useSystemSettings } from '../../lib/systemSettings'
import { MESSAGES, getErrorMessage } from '../../lib/messages'
import {
  userEditSchema,
  adminProfileExtraSchema,
  getZodFieldErrors,
} from '../../lib/validation'
import {
  STAFF_CADRE_OPTIONS,
  SEPARATION_STATUS_OPTIONS,
  LICENSE_TYPE_OPTIONS,
  evaluateRetirementEligibility,
  getLicenseStatus,
  inferStaffCadre,
  hasPaidLeaveEntitlement,
  isActiveEmployed,
} from '../../utils/workforce'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { NotAuthorizedFallback } from '../../components/NotAuthorizedFallback'
import { Modal } from '../../components/Modal'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { FieldErrorPopover } from '../../components/FieldPopover'
import { PrivacyNoticeLink } from '../../components/PrivacyNoticeLink'
import { UserManagementSkeleton } from './UserManagementSkeleton'
import { useSkeletonDelayedLoading } from '../../hooks/useSkeletonLoading'
import type {
  Database,
  UserRole,
  UserStatus,
  StaffCadre,
  SeparationStatus,
  SeparationCategory,
} from '../../types/database.types'

type Profile = Database['public']['Tables']['profiles']['Row']

export const UserManagementScreen: React.FC = () => {
  const queryClient = useQueryClient()
  const { user: authUser, role: authRole, refreshProfile } = useAuth()
  const { currentUser, refreshProfiles: refreshAvailableProfiles } = useDevRole()
  const { showToast } = useToast()
  const { barangays } = useBarangays()
  const { facilities } = useFacilities()
  const { settings } = useSystemSettings()

  // Component-level Guard: MHO_ADMIN only
  const activeRole = authRole || currentUser.role
  const currentUserId = authUser?.id || currentUser.id

  const [activeTab, setActiveTab] = useState<'PENDING' | 'ALL'>('PENDING')
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const showSkeleton = useSkeletonDelayedLoading(isLoading)
  const [confirmRejectUser, setConfirmRejectUser] = useState<Profile | null>(null)
  const [editFieldErrors, setEditFieldErrors] = useState<Partial<Record<'fullName', string>>>({})

  // Quick Action Pending Review state (stores role selection per pending row)
  const [reviewRoles, setReviewRoles] = useState<Record<string, UserRole>>({})
  const [processingUserIds, setProcessingUserIds] = useState<Record<string, boolean>>({})

  // Filters for Main Directory Tab
  const [searchTerm, setSearchTerm] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'approved' | 'pending' | 'rejected'>('ALL')

  // Edit Modal State (Admin editing an existing approved user's role or position)
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)
  const [selectedProfile, setSelectedProfile] = useState<Profile | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Edit Form Fields
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<UserRole>('STAFF')
  const [status, setStatus] = useState<UserStatus>('approved')
  const [position, setPosition] = useState('')
  const [facilityId, setFacilityId] = useState('')
  const [barangayId, setBarangayId] = useState('')
  const [supervisorId, setSupervisorId] = useState('')
  const [employmentStatus, setEmploymentStatus] = useState('Permanent')
  const [staffCadre, setStaffCadre] = useState<StaffCadre>('Other')
  const [separationStatus, setSeparationStatus] = useState<SeparationStatus>('Active')
  const [separationCategory, setSeparationCategory] = useState<SeparationCategory>('Active')
  const [separationDate, setSeparationDate] = useState('')
  const [separationReason, setSeparationReason] = useState('')
  const [editTimeline, setEditTimeline] = useState<Array<{ id: number; event_type: string; effective_date: string; notes: string | null }>>([])
  const [licenseNumber, setLicenseNumber] = useState('')
  const [licenseType, setLicenseType] = useState('')
  const [licenseExpiryDate, setLicenseExpiryDate] = useState('')
  const [contactNumber, setContactNumber] = useState('')
  const [homeAddress, setHomeAddress] = useState('')
  const [dateOfBirth, setDateOfBirth] = useState('')
  const [monthlySalary, setMonthlySalary] = useState<number | ''>('')
  const [vacationCredits, setVacationCredits] = useState<number>(15.0)
  const [sickCredits, setSickCredits] = useState<number>(15.0)
  const [emergencyCredits, setEmergencyCredits] = useState<number>(5.0)
  const [isActive, setIsActive] = useState<boolean>(true)

  const fetchProfiles = async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false })

      if (error) {
        throw new Error(error.message)
      }
      setProfiles(data || [])
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMessage(msg)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    fetchProfiles()
  }, [])

  // Pending users count for tab badge
  const pendingUsers = useMemo(() => {
    return profiles.filter((p) => p.status === 'pending')
  }, [profiles])

  // Filtered profiles for "All Users" tab
  const filteredProfiles = useMemo(() => {
    return profiles.filter((p) => {
      const searchMatch =
        !searchTerm.trim() ||
        (p.full_name && p.full_name.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (p.email && p.email.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (p.position && p.position.toLowerCase().includes(searchTerm.toLowerCase()))

      const roleMatch = roleFilter === 'ALL' || p.role === roleFilter
      const statusMatch = statusFilter === 'ALL' || p.status === statusFilter

      return searchMatch && roleMatch && statusMatch
    })
  }, [profiles, searchTerm, roleFilter, statusFilter])

  // Guard: if not MHO_ADMIN, render unauthorized screen (after hooks)
  if (activeRole !== 'MHO_ADMIN') {
    return (
      <div className="space-y-6">
        <PageHeader title="User Management" />
        <NotAuthorizedFallback message="Only users with the MHO_ADMIN role can access User Management and approve accounts." />
      </div>
    )
  }

  // Handle Approve / Reject via review_user RPC
  const executeReviewUser = async (targetUser: Profile, newStatus: 'approved' | 'rejected') => {
    if (targetUser.id === currentUserId) {
      showToast({
        type: 'error',
        message: MESSAGES.users.selfRoleGuard,
      })
      return
    }

    const assignedRole = reviewRoles[targetUser.id] || targetUser.role || 'STAFF'
    setProcessingUserIds((prev) => ({ ...prev, [targetUser.id]: true }))

    try {
      const { error } = await supabase.rpc('review_user', {
        p_user_id: targetUser.id,
        p_status: newStatus,
        p_role: assignedRole,
      })

      if (error) {
        throw new Error(error.message)
      }

      setProfiles((prev) =>
        prev.map((p) =>
          p.id === targetUser.id
            ? {
                ...p,
                status: newStatus,
                role: assignedRole,
                reviewed_by: currentUserId,
                reviewed_at: new Date().toISOString(),
              }
            : p
        )
      )

      showToast({
        type: 'success',
        message: MESSAGES.users.reviewedSuccess(targetUser.full_name || targetUser.email, newStatus, assignedRole),
      })
      setConfirmRejectUser(null)
    } catch (err: unknown) {
      showToast({
        type: 'error',
        message: MESSAGES.users.reviewFailed(getErrorMessage(err)),
      })
    } finally {
      setProcessingUserIds((prev) => ({ ...prev, [targetUser.id]: false }))
    }
  }

  // Edit user modal open
  const handleOpenEdit = async (p: Profile) => {
    setSelectedProfile(p)
    setFullName(p.full_name || '')
    setEmail(p.email || '')
    setRole(p.role)
    setStatus(p.status)
    setPosition(p.position || '')
    setFacilityId(p.facility_id || '')
    setBarangayId(p.barangay_id || '')
    setSupervisorId(p.supervisor_id || '')
    setEmploymentStatus(p.employment_status || 'Permanent')
    setStaffCadre(inferStaffCadre(p.position, p.staff_cadre))
    setSeparationStatus((p.separation_status as SeparationStatus) || 'Active')
    setSeparationCategory((p.separation_category as SeparationCategory) || 'Active')
    setSeparationDate(p.separation_date || '')
    setSeparationReason(p.separation_reason || '')
    setEditTimeline([])
    setLicenseNumber(p.license_number || '')
    setLicenseType(p.license_type || '')
    setLicenseExpiryDate(p.license_expiry_date || '')
    setContactNumber(p.contact_number || '')
    setHomeAddress('')
    setDateOfBirth('')
    setMonthlySalary('')
    setVacationCredits(p.vacation_credits ?? 15.0)
    setSickCredits(p.sick_credits ?? 15.0)
    setEmergencyCredits(p.emergency_credits ?? 5.0)
    setIsActive(p.is_active ?? true)
    setEditFieldErrors({})
    setIsEditModalOpen(true)

    // Fetch confidential salary and private details if caller is MHO_ADMIN
    if (activeRole === 'MHO_ADMIN') {
      try {
        const [{ data: salaryData }, { data: privData }, { data: histData }] = await Promise.all([
          supabase
            .from('employee_compensation')
            .select('monthly_salary')
            .eq('user_id', p.id)
            .maybeSingle(),
          supabase
            .from('employee_private_details')
            .select('home_address, date_of_birth')
            .eq('user_id', p.id)
            .maybeSingle(),
          supabase
            .from('employee_employment_history')
            .select('id, event_type, effective_date, notes')
            .eq('user_id', p.id)
            .order('effective_date', { ascending: false }),
        ])

        if (salaryData && typeof salaryData.monthly_salary === 'number') {
          setMonthlySalary(salaryData.monthly_salary)
        }
        if (privData && typeof privData.home_address === 'string') {
          setHomeAddress(privData.home_address)
        }
        if (privData && typeof privData.date_of_birth === 'string') {
          setDateOfBirth(privData.date_of_birth)
        }
        if (Array.isArray(histData)) {
          setEditTimeline(histData)
        }
      } catch {
        // Table might be pending migration or empty
      }
    }
  }

  const handleCloseModal = () => {
    setIsEditModalOpen(false)
    setSelectedProfile(null)
  }

  // Submit Edit Form
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedProfile) return

    // Prevent admin from editing their own role or status
    if (selectedProfile.id === currentUserId) {
      if (role !== selectedProfile.role || status !== selectedProfile.status) {
        showToast({
          type: 'error',
          message: MESSAGES.users.selfRoleGuard,
        })
        return
      }
    }

    const errs = getZodFieldErrors(userEditSchema, { fullName })
    if (Object.keys(errs).length > 0) {
      setEditFieldErrors(errs)
      return
    }
    const extraErrs = getZodFieldErrors(adminProfileExtraSchema, {
      contactNumber,
      homeAddress,
      licenseNumber,
    })
    const firstExtraErr = Object.values(extraErrs)[0]
    if (firstExtraErr) {
      showToast({ type: 'error', message: firstExtraErr })
      return
    }
    if ((barangayId || facilityId) && separationStatus === 'Active') {
      const todayIso = new Date().toISOString().slice(0, 10)
      const lic = getLicenseStatus(licenseExpiryDate || null, todayIso)
      if (lic.restrictDeployment) {
        showToast({
          type: 'error',
          title: 'Expired License Restriction',
          message: `Cannot assign an active employee with an expired professional license (${licenseExpiryDate}) to a Facility or Barangay.`,
        })
        return
      }
    }
    setEditFieldErrors({})

    if (barangayId && !isValidUuid(barangayId)) {
      showToast({
        type: 'error',
        message: MESSAGES.users.barangaySyncRequired,
      })
      return
    }

    setIsSubmitting(true)

    try {
      const resolvedIsActive = separationStatus === 'Active' ? isActive : false
      const payload: Partial<Profile> = {
        full_name: fullName.trim(),
        role,
        status,
        position: position.trim() || null,
        facility_id: facilityId || null,
        barangay_id: barangayId || null,
        supervisor_id: supervisorId && supervisorId !== selectedProfile.id ? supervisorId : null,
        employment_status: employmentStatus || 'Permanent',
        staff_cadre: inferStaffCadre(position, staffCadre),
        separation_status: separationStatus,
        separation_category: separationStatus !== 'Active' ? separationCategory : 'Active',
        separation_date: separationStatus !== 'Active' ? separationDate || null : null,
        separation_reason: separationStatus !== 'Active' ? separationReason.trim() || null : null,
        is_archived: separationStatus !== 'Active',
        license_number: licenseNumber.trim() || null,
        license_type: licenseType.trim() || null,
        license_expiry_date: licenseExpiryDate || null,
        contact_number: contactNumber.trim() || null,
        vacation_credits: Number(vacationCredits),
        sick_credits: Number(sickCredits),
        emergency_credits: Number(emergencyCredits),
        is_active: resolvedIsActive,
        updated_at: new Date().toISOString(),
      }

      const { data: updatedProfile, error: profError } = await supabase
        .from('profiles')
        .update(payload)
        .eq('id', selectedProfile.id)
        .select('*')
        .maybeSingle()

      if (profError) throw new Error(profError.message)
      if (!updatedProfile) {
        throw new Error(MESSAGES.users.profileUpdateNoRows)
      }

      // Also sync leave credits to leave_balances table and confirm write errors
      const { error: balError } = await supabase
        .from('leave_balances')
        .update({
          vacation_credits: Number(vacationCredits),
          sick_credits: Number(sickCredits),
          emergency_credits: Number(emergencyCredits),
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', selectedProfile.id)
        .select('user_id')
        .maybeSingle()

      if (balError) throw new Error(balError.message)

      // Save confidential compensation & home address if MHO_ADMIN
      let salaryWarning = false
      if (activeRole === 'MHO_ADMIN' && monthlySalary !== '') {
        try {
          const { error: compError } = await supabase
            .from('employee_compensation')
            .upsert({
              user_id: selectedProfile.id,
              monthly_salary: Number(monthlySalary),
              updated_at: new Date().toISOString(),
            })
          if (compError) throw compError
        } catch {
          salaryWarning = true
        }
      }

      if (activeRole === 'MHO_ADMIN' && (homeAddress.trim() !== '' || dateOfBirth !== '')) {
        try {
          await supabase.from('employee_private_details').upsert({
            user_id: selectedProfile.id,
            home_address: homeAddress.trim() || null,
            date_of_birth: dateOfBirth || null,
            updated_at: new Date().toISOString(),
          })
        } catch {
          // Non-fatal in environments without 0020 applied yet
        }
      }

      setProfiles((prev) =>
        prev.map((p) => (p.id === selectedProfile.id ? updatedProfile : p))
      )
      await queryClient.invalidateQueries({ queryKey: ['personnel-directory'] })
      void refreshAvailableProfiles()
      if (selectedProfile.id === currentUserId) {
        void refreshProfile()
      }

      if (salaryWarning) {
        showToast({
          type: 'warning',
          message: MESSAGES.users.profileSalaryWarning(updatedProfile.full_name || fullName),
        })
      } else {
        showToast({
          type: 'success',
          message: MESSAGES.users.profileUpdated(updatedProfile.full_name || fullName),
        })
      }

      handleCloseModal()
    } catch (err: unknown) {
      showToast({
        type: 'error',
        message: MESSAGES.users.profileUpdateFailed(getErrorMessage(err)),
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        action={
          <button
            onClick={fetchProfiles}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {/* Tabs Header */}
      <div className="flex items-center border-b border-slate-200 gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('PENDING')}
          className={`relative flex items-center gap-2 pb-3 pt-1 px-4 text-xs font-bold transition-colors ${
            activeTab === 'PENDING'
              ? 'text-teal-800 border-b-2 border-teal-700'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <Clock className="h-4 w-4" />
          <span>Pending Approvals</span>
          {pendingUsers.length > 0 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-extrabold bg-amber-500 text-white animate-pulse">
              {pendingUsers.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ALL')}
          className={`relative flex items-center gap-2 pb-3 pt-1 px-4 text-xs font-bold transition-colors ${
            activeTab === 'ALL'
              ? 'text-teal-800 border-b-2 border-teal-700'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <UserCheck className="h-4 w-4" />
          <span>All Registered Users</span>
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-medium bg-slate-100 text-slate-600">
            {profiles.length}
          </span>
        </button>
      </div>

      {showSkeleton ? (
        <UserManagementSkeleton />
      ) : errorMessage ? (
        <ErrorState message={errorMessage} onRetry={fetchProfiles} />
      ) : activeTab === 'PENDING' ? (
        /* ========================================================================= */
        /* PENDING APPROVALS TAB                                                     */
        /* ========================================================================= */
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <p>
              Users below have signed in with Google and are awaiting administrator review and role assignment before they can access the portal.
            </p>
            <span className="font-semibold text-slate-700">
              {pendingUsers.length} {pendingUsers.length === 1 ? 'user' : 'users'} awaiting review
            </span>
          </div>

          {pendingUsers.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-card">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 mb-3">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 mb-1">All Caught Up</h3>
              <p className="text-xs text-slate-500">
                There are no pending accounts awaiting approval at this time.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-3xs font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">User</th>
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4">Signup Date</th>
                      <th className="py-3 px-4">Assign Role</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendingUsers.map((p) => {
                      const isProcessing = !!processingUserIds[p.id]
                      const assignedRole = reviewRoles[p.id] || p.role || 'STAFF'
                      const isSelf = p.id === currentUserId

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3.5 px-4 font-semibold text-slate-900">
                            <div className="flex items-center gap-3">
                              {p.avatar_url ? (
                                <img
                                  src={p.avatar_url}
                                  alt=""
                                  className="h-8 w-8 rounded-full object-cover border border-slate-200"
                                />
                              ) : (
                                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-50 text-teal-800 border border-teal-200 font-bold text-2xs">
                                  {(p.full_name || p.email)
                                    .slice(0, 2)
                                    .toUpperCase()}
                                </div>
                              )}
                              <div>
                                <div className="font-bold text-slate-900">
                                  {p.full_name || 'New Google Sign-in'}
                                </div>
                                <div className="text-2xs text-slate-400">ID: {p.id.slice(0, 8)}...</div>
                              </div>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 text-slate-700 font-medium">
                            {p.email}
                          </td>

                          <td className="py-3.5 px-4 text-slate-500">
                            {p.created_at ? new Date(p.created_at).toLocaleDateString() : 'Recent'}
                          </td>

                          <td className="py-3.5 px-4">
                            <select
                              value={assignedRole}
                              disabled={isProcessing || isSelf}
                              onChange={(e) =>
                                setReviewRoles((prev) => ({
                                  ...prev,
                                  [p.id]: e.target.value as UserRole,
                                }))
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 focus:border-teal-700 focus:ring-1 focus:ring-teal-700 disabled:opacity-60"
                            >
                              <option value="STAFF">STAFF</option>
                              <option value="MHO_ADMIN">MHO_ADMIN</option>
                              <option value="MHO_HEAD">MHO_HEAD</option>
                            </select>
                          </td>

                          <td className="py-3.5 px-4 text-right">
                            {isSelf ? (
                              <span className="text-2xs text-slate-400 italic">Self Account</span>
                            ) : (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() => executeReviewUser(p, 'approved')}
                                  className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white shadow-2xs hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                                >
                                  {isProcessing ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  )}
                                  <span>Approve</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() => setConfirmRejectUser(p)}
                                  className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 transition-colors"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  <span>Reject</span>
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* ========================================================================= */
        /* ALL USERS TAB                                                             */
        /* ========================================================================= */
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search name, email, position..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full rounded-full border border-slate-300 bg-slate-50 pl-9 pr-4 py-1.5 text-xs text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-teal-700/20"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:border-teal-700"
              >
                <option value="ALL">All Roles</option>
                <option value="STAFF">STAFF</option>
                <option value="MHO_ADMIN">MHO_ADMIN</option>
                <option value="MHO_HEAD">MHO_HEAD</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:border-teal-700"
              >
                <option value="ALL">All Statuses</option>
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>

              {(searchTerm || roleFilter !== 'ALL' || statusFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('')
                    setRoleFilter('ALL')
                    setStatusFilter('ALL')
                  }}
                  className="rounded-full border border-slate-200 px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100"
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          {filteredProfiles.length === 0 ? (
            <EmptyState
              title="No Users Found"
              description="No user records matched your criteria."
            />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-3xs font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Position &amp; Barangay</th>
                      <th className="py-3 px-4">Leave Credits (VL / SL / EL)</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProfiles.map((p) => {
                      const isSelf = p.id === currentUserId

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3.5 px-4 font-semibold text-slate-900">
                            <div className="flex items-center gap-3">
                              {p.avatar_url ? (
                                <img
                                  src={p.avatar_url}
                                  alt=""
                                  className="h-8 w-8 rounded-full object-cover border border-slate-200"
                                />
                              ) : (
                                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-50 text-teal-800 border border-teal-200 font-bold text-2xs">
                                  {(p.full_name || p.email).slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <div>
                                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                                  {p.full_name || 'Staff Member'}
                                  {p.employee_id && (
                                    <span className="rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-3xs px-2 py-0.2 font-mono font-bold">
                                      {p.employee_id}
                                    </span>
                                  )}
                                  {isSelf && (
                                    <span className="rounded-full bg-teal-100 text-teal-800 text-3xs px-2 py-0.2 font-extrabold">
                                      YOU
                                    </span>
                                  )}
                                </div>
                                <div className="text-2xs text-slate-400">{p.email}</div>
                              </div>
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-2xs font-bold text-slate-700">
                              <ShieldCheck className="h-3 w-3 text-teal-700" />
                              {p.role}
                            </span>
                          </td>

                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-bold uppercase ${
                                p.status === 'approved'
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : p.status === 'pending'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-red-50 text-red-800 border border-red-200'
                              }`}
                            >
                              {p.status}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 text-slate-600">
                            <div>{p.position || '—'}</div>
                            <div className="text-2xs text-slate-500 mt-0.5 space-x-1.5">
                              <span>
                                {p.facility_id
                                  ? facilities.find((f) => f.id === p.facility_id)?.name || 'Assigned Facility'
                                  : 'No Facility'}
                              </span>
                              <span>&bull;</span>
                              <span>
                                {p.barangay_id
                                  ? barangays.find((b) => b.id === p.barangay_id)?.name || 'Assigned Station'
                                  : 'Unassigned'}
                              </span>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 text-slate-700 font-mono text-2xs">
                            <span className="font-semibold text-teal-900">{p.vacation_credits ?? 15}</span>
                            <span className="text-slate-300"> / </span>
                            <span className="font-semibold text-emerald-800">{p.sick_credits ?? 15}</span>
                            <span className="text-slate-300"> / </span>
                            <span className="font-semibold text-amber-800">{p.emergency_credits ?? 5}</span>
                          </td>

                          <td className="py-3.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(p)}
                              className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs"
                            >
                              <Edit2 className="h-3.5 w-3.5 text-slate-500" />
                              <span>Edit</span>
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* EDIT USER MODAL                                                           */}
      {/* ========================================================================= */}
      <Modal
        isOpen={Boolean(isEditModalOpen && selectedProfile)}
        onClose={handleCloseModal}
        title={selectedProfile ? `Edit User: ${selectedProfile.full_name || selectedProfile.email}` : 'Edit User'}
        maxWidthClass="max-w-lg"
        preventClose={isSubmitting}
      >
        {selectedProfile && (
          <div className="p-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
              <div className="flex items-center gap-2">
                <UserCog className="h-5 w-5 text-teal-700" />
                <h3 className="font-display font-bold text-slate-900 text-lg">
                  Edit User: {selectedProfile.full_name || selectedProfile.email}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                aria-label="Close edit user dialog"
                className="rounded-lg p-1 min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} noValidate className="space-y-4 text-xs">
              <div className="relative">
                <label className="block font-semibold text-slate-700 mb-1" htmlFor="editFullNameInput">
                  Full Name *
                </label>
                <FieldErrorPopover id="editFullName-error" message={editFieldErrors.fullName} />
                <input
                  id="editFullNameInput"
                  type="text"
                  value={fullName}
                  aria-invalid={Boolean(editFieldErrors.fullName)}
                  onChange={(e) => {
                    setFullName(e.target.value)
                    if (editFieldErrors.fullName) setEditFieldErrors({})
                  }}
                  className={`w-full rounded-xl border bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:bg-white ${
                    editFieldErrors.fullName ? 'border-red-400 focus:border-red-600' : 'border-slate-300 focus:border-teal-700'
                  }`}
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  disabled
                  value={email}
                  className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs text-slate-500 cursor-not-allowed"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Role * {selectedProfile.id === currentUserId && '(Locked for self)'}
                  </label>
                  <select
                    value={role}
                    disabled={selectedProfile.id === currentUserId}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="STAFF">STAFF</option>
                    <option value="MHO_ADMIN">MHO_ADMIN</option>
                    <option value="MHO_HEAD">MHO_HEAD</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Status * {selectedProfile.id === currentUserId && '(Locked for self)'}
                  </label>
                  <select
                    value={status}
                    disabled={selectedProfile.id === currentUserId}
                    onChange={(e) => setStatus(e.target.value as UserStatus)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="approved">Approved</option>
                    <option value="pending">Pending</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Position Title</label>
                  <input
                    type="text"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="e.g. Staff Nurse II"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  />
                </div>

                {activeRole === 'MHO_ADMIN' && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Monthly Salary (PHP) &bull; Confidential
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={monthlySalary}
                      onChange={(e) => setMonthlySalary(e.target.value === '' ? '' : parseFloat(e.target.value))}
                      placeholder="e.g. 35000.00"
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700 font-mono"
                    />
                  </div>
                )}
              </div>

              <PrivacyNoticeLink
                prefixText="Confidential personnel, salary, and license edits are protected under"
                linkLabel="RA No. 10173 (Data Privacy Notice)"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Assigned Facility
                  </label>
                  <select
                    value={facilityId}
                    onChange={(e) => setFacilityId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  >
                    <option value="">Unassigned Facility</option>
                    {facilities.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Assigned Barangay</label>
                  <select
                    value={barangayId}
                    onChange={(e) => setBarangayId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  >
                    <option value="">Unassigned / Central MHO</option>
                    {barangays.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Employment Status</label>
                  <select
                    value={employmentStatus}
                    onChange={(e) => setEmploymentStatus(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  >
                    {EMPLOYMENT_STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Contact Number</label>
                  <input
                    type="text"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    placeholder="0917-123-4567"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  />
                </div>
              </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Home Address (NDA Protected)
                  </label>
                  <input
                    type="text"
                    value={homeAddress}
                    onChange={(e) => setHomeAddress(e.target.value)}
                    placeholder="House / Street, Barangay, Manolo Fortich"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Date of Birth (NDA Protected)
                  </label>
                  <input
                    type="date"
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  />
                </div>

              {dateOfBirth && (() => {
                const ret = evaluateRetirementEligibility(
                  dateOfBirth,
                  new Date().toISOString().slice(0, 10),
                  settings.optional_retirement_age,
                  settings.mandatory_retirement_age,
                  Boolean(selectedProfile.service_extended_until_65)
                )
                if (ret.status === 'below_retirement' || ret.status === 'unknown') return null
                return (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-2xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{ret.label}</span>
                    {separationStatus === 'Active' && (
                      <div className="flex flex-wrap gap-1.5">
                        {ret.status === 'optional_eligible' && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const { error } = await supabase.rpc('record_retirement_decision', {
                                  p_user_id: selectedProfile.id,
                                  p_decision: 'EXTEND_TO_65',
                                  p_reason: 'Service extended until mandatory age',
                                })
                                if (error) throw error
                                showToast({ type: 'success', message: 'Recorded service extension until age 65.' })
                                await fetchProfiles()
                              } catch (err) {
                                showToast({ type: 'error', message: getErrorMessage(err) })
                              }
                            }}
                            className="rounded-full border border-teal-300 bg-white px-2.5 py-0.5 text-3xs font-bold text-teal-800 hover:bg-teal-50"
                          >
                            Extend Service to {settings.mandatory_retirement_age}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const { error } = await supabase.rpc('record_retirement_decision', {
                                p_user_id: selectedProfile.id,
                                p_decision: 'RETIRE',
                                p_reason:
                                  ret.status === 'mandatory_due'
                                    ? `Mandatory retirement at age ${settings.mandatory_retirement_age}`
                                    : 'Optional retirement approved',
                              })
                              if (error) throw error
                              setSeparationStatus('Retired')
                              setIsActive(false)
                              showToast({ type: 'success', message: 'Employee transitioned to Retired status.' })
                              await fetchProfiles()
                            } catch (err) {
                              showToast({ type: 'error', message: getErrorMessage(err) })
                            }
                          }}
                          className="rounded-full bg-rose-700 px-2.5 py-0.5 text-3xs font-bold text-white hover:bg-rose-800"
                        >
                          Mark Retired
                        </button>
                      </div>
                    )}
                  </div>
                )
              })()}

              {!hasPaidLeaveEntitlement(employmentStatus) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-2xs text-amber-900">
                  <strong>Non-Plantilla ({employmentStatus}):</strong> Under CSC rules, Contractual / Job Order personnel do not accrue standard paid VL/SL credits unless explicitly authorized.
                </div>
              )}

              {/* Cadre & Professional License Monitoring */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Staff Cadre / Role Mix</label>
                  <select
                    value={staffCadre}
                    onChange={(e) => setStaffCadre(e.target.value as StaffCadre)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  >
                    {STAFF_CADRE_OPTIONS.map((cadre) => (
                      <option key={cadre} value={cadre}>
                        {cadre}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Separation / Lifecycle Status</label>
                  <select
                    value={separationStatus}
                    onChange={(e) => {
                      const next = e.target.value as SeparationStatus
                      setSeparationStatus(next)
                      if (next === 'Active') {
                        setSeparationCategory('Active')
                      } else if (separationCategory === 'Active') {
                        setSeparationCategory(
                          next === 'Retired'
                            ? 'Optional Retirement'
                            : next === 'Terminated'
                            ? 'Administrative Offense / Termination'
                            : 'Resignation'
                        )
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  >
                    {SEPARATION_STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {separationStatus !== 'Active' && (
                <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/50 p-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-rose-900 mb-1">Separation / Archive Reason Category</label>
                      <select
                        value={separationCategory}
                        onChange={(e) => setSeparationCategory(e.target.value as SeparationCategory)}
                        className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="Optional Retirement">Optional Retirement (Age 60+)</option>
                        <option value="Mandatory Retirement">Mandatory Retirement (Age 65)</option>
                        <option value="Resignation">Voluntary Resignation</option>
                        <option value="End of Contract">End of Contract / COS / JO</option>
                        <option value="Administrative Offense / Termination">Administrative Offense / Dismissal</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-rose-900 mb-1">Separation Date</label>
                      <input
                        type="date"
                        value={separationDate}
                        onChange={(e) => setSeparationDate(e.target.value)}
                        className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-rose-900 mb-1">
                      Separation Details / Offense Remarks (NDA-Restricted)
                    </label>
                    <input
                      type="text"
                      value={separationReason}
                      onChange={(e) => setSeparationReason(e.target.value)}
                      placeholder="e.g. Voluntary resignation / Mandatory age-65 retirement / Administrative offense"
                      className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <p className="text-3xs text-rose-800">
                    Separated accounts are non-destructively archived (active filing &amp; duty counts disabled; historical leave &amp; audit trails retained).
                  </p>
                </div>
              )}

              {editTimeline.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                  <div className="text-2xs font-bold uppercase tracking-wider text-slate-600">
                    Recent Employment Timeline
                  </div>
                  <ul className="space-y-1 text-2xs">
                    {editTimeline.slice(0, 4).map((ev) => (
                      <li key={ev.id} className="flex justify-between gap-2 text-slate-700">
                        <span className="truncate">
                          <strong>{ev.event_type}</strong>{ev.notes ? `: ${ev.notes}` : ''}
                        </span>
                        <span className="font-mono text-3xs text-slate-500 shrink-0">{ev.effective_date}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">License Type</label>
                  <select
                    value={licenseType}
                    onChange={(e) => setLicenseType(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  >
                    <option value="">N/A / Non-Licensed</option>
                    {LICENSE_TYPE_OPTIONS.map((lt) => (
                      <option key={lt} value={lt}>
                        {lt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">License No.</label>
                  <input
                    type="text"
                    value={licenseNumber}
                    onChange={(e) => setLicenseNumber(e.target.value)}
                    placeholder="e.g. PRC-0123456"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">License Expiry Date</label>
                  <input
                    type="date"
                    value={licenseExpiryDate}
                    onChange={(e) => setLicenseExpiryDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Direct Supervisor (7.B Recommender)
                </label>
                <select
                  value={supervisorId}
                  onChange={(e) => setSupervisorId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-700"
                >
                  <option value="">None / Direct to MHO Head</option>
                  {profiles
                    .filter((sup) => sup.id !== selectedProfile.id && sup.status === 'approved' && isActiveEmployed(sup))
                    .map((sup) => (
                      <option key={sup.id} value={sup.id}>
                        {sup.full_name} ({sup.position || sup.role})
                      </option>
                    ))}
                </select>
              </div>

              {/* Leave Credits Calibration Box */}
              <div className="rounded-xl border border-teal-100 bg-teal-50/50 p-3.5 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-teal-900 text-2xs">
                  <CreditCard className="h-3.5 w-3.5 text-teal-700" />
                  Leave Credit Allocations
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-semibold text-teal-900 text-2xs mb-1">Vacation (VL)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="100"
                      required
                      value={vacationCredits}
                      onChange={(e) => setVacationCredits(parseFloat(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-teal-950 focus:border-teal-700"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-emerald-800 text-2xs mb-1">Sick (SL)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="100"
                      required
                      value={sickCredits}
                      onChange={(e) => setSickCredits(parseFloat(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-emerald-900 focus:border-teal-700"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-amber-800 text-2xs mb-1">Emergency (EL)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="100"
                      required
                      value={emergencyCredits}
                      onChange={(e) => setEmergencyCredits(parseFloat(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-amber-900 focus:border-teal-700"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="isActiveToggle"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="rounded text-teal-700 focus:ring-teal-700 accent-teal-700"
                />
                <label htmlFor="isActiveToggle" className="font-semibold text-slate-800 cursor-pointer text-xs">
                  Account is Active
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleCloseModal}
                  className="rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50 transition-colors"
                >
                  {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(confirmRejectUser)}
        title={MESSAGES.users.rejectConfirmTitle}
        message={
          confirmRejectUser
            ? MESSAGES.users.rejectConfirmBody(confirmRejectUser.full_name || confirmRejectUser.email)
            : ''
        }
        confirmLabel="Reject Account"
        variant="danger"
        isBusy={Boolean(confirmRejectUser && processingUserIds[confirmRejectUser.id])}
        onConfirm={() => {
          if (confirmRejectUser) return executeReviewUser(confirmRejectUser, 'rejected')
        }}
        onCancel={() => setConfirmRejectUser(null)}
      />
    </div>
  )
}

export default UserManagementScreen
