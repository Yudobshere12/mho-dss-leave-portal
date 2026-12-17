import React, { useState, useMemo, useCallback, useEffect } from 'react'
import {
  MapPin,
  Search,
  RotateCcw,
  Users,
  CalendarClock,
  AlertTriangle,
  Edit2,
  UserPlus,
  Phone,
  X,
  Loader2,
  Building2,
  Eye,
  EyeOff,
  ShieldAlert,
} from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { useDevRole } from '../../context/DevRoleContext'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import {
  useBarangays,
  isValidUuid,
  EMPLOYMENT_STATUS_OPTIONS,
  type BarangayRecord,
} from '../../lib/barangays'
import { useFacilities } from '../../lib/facilities'
import { MESSAGES, getErrorMessage } from '../../lib/messages'
import { facilitySchema, getZodFieldErrors } from '../../lib/validation'
import {
  computeFacilityVacancies,
  getLicenseStatus,
  isActiveEmployed,
  isPlantillaStatus,
  STAFF_CADRE_OPTIONS,
  type FacilityVacancySummary,
} from '../../utils/workforce'
import { maskContactNumber, maskEmail } from '../../utils/privacy'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { NotAuthorizedFallback } from '../../components/NotAuthorizedFallback'
import { Modal } from '../../components/Modal'
import { FieldErrorPopover } from '../../components/FieldPopover'
import { PersonnelDirectorySkeleton } from './PersonnelDirectorySkeleton'
import { useSkeletonDelayedLoading } from '../../hooks/useSkeletonLoading'
import type { Database } from '../../types/database.types'

type Profile = Database['public']['Tables']['profiles']['Row']
type LeaveApplication = Database['public']['Tables']['leave_applications']['Row']

function toIsoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

interface BarangayGroup {
  key: string
  barangay: BarangayRecord | null
  title: string
  municipality: string
  unitType: 'Main MHO' | 'BHU'
  employees: Profile[]
  totalPersonnel: number
  onLeaveTodayCount: number
  upcomingNext30Count: number
  hasCoverageGap: boolean
  vacancySummary: FacilityVacancySummary
}

export const PersonnelByBarangayScreen: React.FC = () => {
  const queryClient = useQueryClient()
  const { currentUser, refreshProfiles: refreshAvailableProfiles } = useDevRole()
  const { user: authUser, role: authRole, refreshProfile } = useAuth()
  const activeRole = authRole || currentUser.role
  const activeUserId = authUser?.id || currentUser.id
  const isMhoAuthorized = activeRole === 'MHO_ADMIN' || activeRole === 'MHO_HEAD'

  const { barangays, isLoading: barangaysLoading, refreshBarangays } = useBarangays()
  const { facilities } = useFacilities()
  const facilityNameMap = useMemo(() => new Map(facilities.map((f) => [f.id, f.name])), [facilities])

  const [todayDate] = useState<Date>(() => new Date())
  const todayIso = useMemo(() => toIsoDate(todayDate), [todayDate])
  const next30Iso = useMemo(() => {
    const d = new Date(todayDate)
    d.setDate(d.getDate() + 30)
    return toIsoDate(d)
  }, [todayDate])

  const [profiles, setProfiles] = useState<Profile[]>([])
  const [approvedLeaves, setApprovedLeaves] = useState<LeaveApplication[]>([])
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const { showToast } = useToast()
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [facFieldErrors, setFacFieldErrors] = useState<Partial<Record<'name', string>>>({})

  // Filters & Privacy Toggle
  const [barangayFilter, setBarangayFilter] = useState<string>('ALL')
  const [searchTerm, setSearchTerm] = useState<string>('')
  const [revealSensitive, setRevealSensitive] = useState<boolean>(false)

  // Assignment Modal State
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingEmployeeId, setEditingEmployeeId] = useState<string>('')
  const [formBarangayId, setFormBarangayId] = useState<string>('')
  const [formPosition, setFormPosition] = useState<string>('')
  const [formEmploymentStatus, setFormEmploymentStatus] = useState<string>('Permanent')
  const [formContactNumber, setFormContactNumber] = useState<string>('')
  const [isSaving, setIsSaving] = useState<boolean>(false)

  // BHU / Facility Scaling & Quota Modal State
  const [isFacilityModalOpen, setIsFacilityModalOpen] = useState(false)
  const [facId, setFacId] = useState<string | null>(null)
  const [facName, setFacName] = useState('')
  const [facMunicipality, setFacMunicipality] = useState('Manolo Fortich')
  const [facUnitType, setFacUnitType] = useState<'Main MHO' | 'BHU'>('BHU')
  const [facAuthorizedSlots, setFacAuthorizedSlots] = useState<number>(2)
  const [facMinDutyStaff, setFacMinDutyStaff] = useState<number>(1)
  const [isSavingFacility, setIsSavingFacility] = useState(false)

  const fetchData = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const [profilesRes, leavesRes] = await Promise.all([
        supabase.from('profiles').select('*').order('full_name', { ascending: true }),
        supabase
          .from('leave_applications')
          .select('*')
          .eq('status', 'APPROVED')
          .gte('end_date', todayIso)
          .lte('start_date', next30Iso),
      ])

      if (profilesRes.error) throw new Error(profilesRes.error.message)
      if (leavesRes.error) throw new Error(leavesRes.error.message)

      setProfiles(profilesRes.data || [])
      setApprovedLeaves(leavesRes.data || [])
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setIsLoading(false)
    }
  }, [todayIso, next30Iso])

  useEffect(() => {
    if (isMhoAuthorized) {
      fetchData()
    } else {
      setIsLoading(false)
    }
  }, [isMhoAuthorized, fetchData])

  const showSkeleton = useSkeletonDelayedLoading(isLoading || barangaysLoading)

  // Active leave map covering today & upcoming leaves within 30 days
  const leaveLookup = useMemo(() => {
    const onLeaveTodayMap = new Map<string, LeaveApplication>()
    const upcomingCountMap = new Map<string, number>()

    for (const leave of approvedLeaves) {
      if (!leave.user_id) continue
      if (leave.start_date <= todayIso && leave.end_date >= todayIso) {
        onLeaveTodayMap.set(leave.user_id, leave)
      }
      if (leave.start_date > todayIso && leave.start_date <= next30Iso) {
        upcomingCountMap.set(leave.user_id, (upcomingCountMap.get(leave.user_id) ?? 0) + 1)
      }
    }

    return { onLeaveTodayMap, upcomingCountMap }
  }, [approvedLeaves, todayIso, next30Iso])

  // Build grouped barangay structure
  const groupedBarangays = useMemo<BarangayGroup[]>(() => {
    const query = searchTerm.trim().toLowerCase()
    const matchesSearch = (p: Profile) => {
      if (!query) return true
      return (
        p.full_name.toLowerCase().includes(query) ||
        (p.position ?? '').toLowerCase().includes(query) ||
        (p.employment_status ?? '').toLowerCase().includes(query) ||
        (p.contact_number ?? '').toLowerCase().includes(query) ||
        p.email.toLowerCase().includes(query)
      )
    }

    const groups: BarangayGroup[] = []

    const computeGroupMetrics = (
      key: string,
      barangay: BarangayRecord | null,
      title: string,
      municipality: string,
      allInGroup: Profile[]
    ): BarangayGroup => {
      const filteredEmployees = allInGroup.filter(matchesSearch)
      const activeEmployees = allInGroup.filter((e) => isActiveEmployed(e))
      const activeTotal = activeEmployees.length
      let onLeaveTodayCount = 0
      let upcomingNext30Count = 0
      const onLeaveIds = new Set<string>()

      for (const emp of activeEmployees) {
        if (leaveLookup.onLeaveTodayMap.has(emp.id)) {
          onLeaveTodayCount++
          onLeaveIds.add(emp.id)
        }
        upcomingNext30Count += leaveLookup.upcomingCountMap.get(emp.id) ?? 0
      }

      const activeAvailable = Math.max(0, activeTotal - onLeaveTodayCount)
      const minRequired = barangay?.min_duty_staff ?? 1
      const hasCoverageGap =
        activeTotal > 0 &&
        (activeAvailable === 0 || (onLeaveTodayCount > 0 && activeAvailable < minRequired))
      const vacancySummary = computeFacilityVacancies(barangay, allInGroup, onLeaveIds)

      return {
        key,
        barangay,
        title,
        municipality,
        unitType: barangay?.unit_type ?? 'BHU',
        employees: filteredEmployees,
        totalPersonnel: activeTotal,
        onLeaveTodayCount,
        upcomingNext30Count,
        hasCoverageGap,
        vacancySummary,
      }
    }

    for (const b of barangays) {
      if (barangayFilter !== 'ALL' && barangayFilter !== b.id) continue
      const assigned = profiles.filter((p) => p.barangay_id === b.id)
      const group = computeGroupMetrics(b.id, b, b.name, b.municipality, assigned)
      // When searching or filtering ALL, show barangays that either match filter directly or have matching employees
      if (barangayFilter === b.id || !query || group.employees.length > 0) {
        groups.push(group)
      }
    }

    if (barangayFilter === 'ALL' || barangayFilter === 'UNASSIGNED') {
      const unassigned = profiles.filter((p) => !p.barangay_id)
      const unassignedGroup = computeGroupMetrics(
        'UNASSIGNED',
        null,
        'Unassigned / Central Office Pool',
        'Manolo Fortich',
        unassigned
      )
      if (
        barangayFilter === 'UNASSIGNED' ||
        unassignedGroup.employees.length > 0 ||
        (!query && unassigned.length > 0)
      ) {
        groups.push(unassignedGroup)
      }
    }

    return groups
  }, [barangays, profiles, barangayFilter, searchTerm, leaveLookup])

  const overallTotals = useMemo(() => {
    const activeProfiles = profiles.filter((p) => isActiveEmployed(p))
    const assignedCount = activeProfiles.filter((p) => Boolean(p.barangay_id)).length
    const onLeaveCount = activeProfiles.filter((p) => leaveLookup.onLeaveTodayMap.has(p.id)).length
    const upcomingCount = activeProfiles.reduce(
      (sum, p) => sum + (leaveLookup.upcomingCountMap.get(p.id) ?? 0),
      0
    )
    const barangaysWithStaff = new Set(
      activeProfiles.map((p) => p.barangay_id).filter((id): id is string => Boolean(id))
    ).size
    const totalAuthorizedSlots = barangays.reduce(
      (sum, b) => sum + Math.max(0, b.authorized_slots ?? 0),
      0
    )
    const totalVacancies = groupedBarangays.reduce(
      (sum, g) => sum + g.vacancySummary.vacantCount,
      0
    )
    const mixImbalanceCount = groupedBarangays.filter(
      (g) => g.vacancySummary.imbalances.length > 0
    ).length
    const expiredLicenseCount = activeProfiles.filter(
      (p) => getLicenseStatus(p.license_expiry_date, todayIso).status === 'expired'
    ).length
    return {
      totalEmployees: activeProfiles.length,
      assignedCount,
      onLeaveCount,
      upcomingCount,
      barangaysWithStaff,
      totalAuthorizedSlots,
      totalVacancies,
      mixImbalanceCount,
      expiredLicenseCount,
    }
  }, [profiles, leaveLookup, barangays, groupedBarangays, todayIso])

  const openAssignModal = (employee?: Profile) => {
    const target = employee || profiles[0]
    if (!target) return
    setEditingEmployeeId(target.id)
    setFormBarangayId(target.barangay_id || '')
    setFormPosition(target.position || '')
    setFormEmploymentStatus(target.employment_status || 'Permanent')
    setFormContactNumber(target.contact_number || '')
    setIsModalOpen(true)
  }

  const handleEmployeeSelectInModal = (userId: string) => {
    setEditingEmployeeId(userId)
    const found = profiles.find((p) => p.id === userId)
    if (found) {
      setFormBarangayId(found.barangay_id || '')
      setFormPosition(found.position || '')
      setFormEmploymentStatus(found.employment_status || 'Permanent')
      setFormContactNumber(found.contact_number || '')
    }
  }

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingEmployeeId) return

    const targetProfile = profiles.find((p) => p.id === editingEmployeeId)
    if (targetProfile && formBarangayId) {
      const lic = getLicenseStatus(targetProfile.license_expiry_date, todayIso)
      if (lic.restrictDeployment) {
        showToast({
          type: 'error',
          title: 'Deployment Restricted',
          message: `${targetProfile.full_name} has an expired professional license (${targetProfile.license_expiry_date}). Renew license in User Management before deploying to a BHU.`,
        })
        return
      }
    }

    if (formBarangayId && !isValidUuid(formBarangayId)) {
      showToast({
        type: 'error',
        message: MESSAGES.users.barangaySyncRequired,
      })
      return
    }

    setIsSaving(true)

    try {
      const { data: updated, error } = await supabase.rpc('update_personnel_assignment', {
        p_user_id: editingEmployeeId,
        p_barangay_id: formBarangayId || null,
        p_position: formPosition.trim() || null,
        p_employment_status: formEmploymentStatus || 'Permanent',
        p_contact_number: formContactNumber.trim(),
      })

      if (error) {
        // Fallback direct update for MHO_ADMIN if RPC isn't present in an environment
        const { data: fallbackUpdated, error: updateErr } = await supabase
          .from('profiles')
          .update({
            barangay_id: formBarangayId || null,
            position: formPosition.trim() || null,
            employment_status: formEmploymentStatus || 'Permanent',
            contact_number: formContactNumber.trim() || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', editingEmployeeId)
          .select('*')
          .maybeSingle()

        if (updateErr) throw new Error(updateErr.message)
        if (!fallbackUpdated) {
          throw new Error(MESSAGES.users.profileUpdateNoRows)
        }
        setProfiles((prev) =>
          prev.map((p) => (p.id === fallbackUpdated.id ? fallbackUpdated : p))
        )
      } else if (updated) {
        setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
      }

      await fetchData()
      await queryClient.invalidateQueries({ queryKey: ['personnel-directory'] })
      void refreshAvailableProfiles()
      if (editingEmployeeId === activeUserId) {
        void refreshProfile()
      }
      const targetName =
        profiles.find((p) => p.id === editingEmployeeId)?.full_name || 'Employee'
      const brgyName =
        barangays.find((b) => b.id === formBarangayId)?.name || 'Unassigned'
      showToast({
        type: 'success',
        message: MESSAGES.barangay.assignSaved(targetName, brgyName),
      })
      setIsModalOpen(false)
    } catch (err) {
      showToast({
        type: 'error',
        message: MESSAGES.barangay.assignFailed(getErrorMessage(err)),
      })
    } finally {
      setIsSaving(false)
    }
  }

  const openFacilityModal = (b?: BarangayRecord | null) => {
    setFacId(b?.id ?? null)
    setFacName(b?.name ?? '')
    setFacMunicipality(b?.municipality ?? 'Manolo Fortich')
    setFacUnitType(b?.unit_type ?? 'BHU')
    setFacAuthorizedSlots(b?.authorized_slots ?? 2)
    setFacMinDutyStaff(b?.min_duty_staff ?? 1)
    setFacFieldErrors({})
    setIsFacilityModalOpen(true)
  }

  const handleSaveFacility = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs = getZodFieldErrors(facilitySchema, {
      name: facName,
      authorizedSlots: facAuthorizedSlots,
      minDutyStaff: facMinDutyStaff,
    })
    if (Object.keys(errs).length > 0) {
      setFacFieldErrors(errs)
      return
    }
    setFacFieldErrors({})
    setIsSavingFacility(true)
    try {
      const { error } = await supabase.rpc('upsert_facility_bhu', {
        p_id: facId,
        p_name: facName.trim() || null,
        p_municipality: facMunicipality.trim() || 'Manolo Fortich',
        p_unit_type: facUnitType,
        p_facility_name: facName.trim() ? `${facName.trim()} (${facUnitType})` : null,
        p_authorized_slots: facAuthorizedSlots,
        p_min_duty_staff: facMinDutyStaff,
      })
      if (error) throw new Error(error.message)
      await refreshBarangays()
      await fetchData()
      setIsFacilityModalOpen(false)
      showToast({ type: 'success', message: MESSAGES.barangay.facilitySaved })
    } catch (err) {
      showToast({
        type: 'error',
        message: MESSAGES.barangay.facilityFailed(getErrorMessage(err)),
      })
    } finally {
      setIsSavingFacility(false)
    }
  }

  if (!isMhoAuthorized) {
    return (
      <div className="space-y-6">
        <PageHeader title="Personnel by Barangay" />
        <NotAuthorizedFallback message="Only MHO Admin and MHO Head can view and manage barangay personnel deployments." />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Personnel by Barangay"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                refreshBarangays()
                fetchData()
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setRevealSensitive((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
            >
              {revealSensitive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {revealSensitive ? 'Mask Contacts' : 'Reveal Contacts'}
            </button>
            <button
              type="button"
              onClick={() => openFacilityModal(null)}
              className="inline-flex items-center gap-1.5 rounded-full border border-teal-300 bg-teal-50 px-3.5 py-1.5 text-xs font-semibold text-teal-800 shadow-2xs hover:bg-teal-100 transition-colors"
            >
              <Building2 className="h-3.5 w-3.5" />
              Add BHU / Facility
            </button>
            <button
              type="button"
              onClick={() => openAssignModal()}
              disabled={profiles.length === 0}
              className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50 transition-colors"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Assign / Reassign
            </button>
          </div>
        }
      />

      {/* Municipality & Facility Staffing Dashboard Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">Active Personnel</div>
          <div className="mt-1 type-kpi-value text-slate-900">
            {overallTotals.totalEmployees}
          </div>
          <div className="text-3xs text-slate-500 mt-0.5">
            {overallTotals.assignedCount} deployed across {overallTotals.barangaysWithStaff} unit(s)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">BHU / Stations</div>
          <div className="mt-1 type-kpi-value text-teal-800">{barangays.length}</div>
          <div className="text-3xs text-slate-500 mt-0.5">MHO &amp; Barangay Health Units</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">Vacancies</div>
          <div className="mt-1 type-kpi-value text-indigo-700">
            {overallTotals.totalAuthorizedSlots > 0 ? overallTotals.totalVacancies : '—'}
          </div>
          <div className="text-3xs text-slate-500 mt-0.5">
            {overallTotals.totalAuthorizedSlots > 0
              ? `Of ${overallTotals.totalAuthorizedSlots} authorized slots`
              : 'Configure facility quotas'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">On Leave Today</div>
          <div className="mt-1 type-kpi-value text-amber-600">
            {overallTotals.onLeaveCount}
          </div>
          <div className="text-3xs text-slate-500 mt-0.5">
            {overallTotals.upcomingCount} upcoming (30d)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">Staff-Mix Alerts</div>
          <div
            className={`mt-1 type-kpi-value ${
              overallTotals.mixImbalanceCount > 0 ? 'text-amber-600' : 'text-emerald-600'
            }`}
          >
            {overallTotals.mixImbalanceCount}
          </div>
          <div className="text-3xs text-slate-500 mt-0.5">Facilities with cadre imbalance</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">Expired Licenses</div>
          <div
            className={`mt-1 type-kpi-value ${
              overallTotals.expiredLicenseCount > 0 ? 'text-rose-600' : 'text-emerald-600'
            }`}
          >
            {overallTotals.expiredLicenseCount}
          </div>
          <div className="text-3xs text-slate-500 mt-0.5">Deployment restricted</div>
        </div>
      </div>

      {/* 5-Facility Staffing Complement & Vacancy Overview */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-soft space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            MHO Assigned Facilities — Complement &amp; Vacancy Overview ({facilities.length})
          </h2>
          <span className="text-3xs text-slate-500">
            Based on active assigned personnel vs. configured facility slots
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {facilities.map((fac) => {
            const assigned = profiles.filter((p) => p.facility_id === fac.id)
            const summary = computeFacilityVacancies(
              { authorized_slots: fac.authorized_slots, role_quotas: fac.role_quotas },
              assigned
            )
            return (
              <div
                key={fac.id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1 text-2xs"
              >
                <div className="font-bold text-slate-900 truncate" title={fac.name}>
                  {fac.name}
                </div>
                <div className="text-slate-600">
                  Filled: <strong>{summary.filledCount}</strong> / {summary.authorizedSlots} slots
                </div>
                <div className="flex items-center justify-between text-3xs">
                  <span
                    className={
                      summary.vacantCount > 0 ? 'font-semibold text-indigo-700' : 'font-semibold text-emerald-700'
                    }
                  >
                    Vacancy: {summary.vacantCount} ({summary.vacancyRate.toFixed(1)}%)
                  </span>
                  <span className="text-slate-500">Min: {fac.min_duty_staff}</span>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-soft grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
        <div className="relative sm:col-span-2">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search employee name, position, employment status, or contact..."
            className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:bg-white focus:outline-hidden"
          />
        </div>

        <select
          value={barangayFilter}
          onChange={(e) => setBarangayFilter(e.target.value)}
          aria-label="Filter by Barangay"
          className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 focus:border-teal-700 focus:bg-white focus:outline-hidden"
        >
          <option value="ALL">All Barangays ({barangays.length})</option>
          <option value="UNASSIGNED">Unassigned / Central Office</option>
          {barangays.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>

      {/* Barangay Groups */}
      {showSkeleton ? (
        <PersonnelDirectorySkeleton />
      ) : errorMessage ? (
        <ErrorState message={errorMessage} onRetry={fetchData} />
      ) : groupedBarangays.length === 0 ? (
        <EmptyState
          title="No Matching Personnel or Barangays"
          description="Try clearing your search or selecting another barangay filter."
        />
      ) : (
        <div className="space-y-4">
          {groupedBarangays.map((group) => (
            <section
              key={group.key}
              className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden"
            >
              {/* Per-Barangay Summary Header */}
              <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-700 border border-teal-200">
                    <MapPin className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span>{group.title}</span>
                      {group.hasCoverageGap && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 text-rose-800 border border-rose-200 px-2 py-0.5 text-3xs font-bold">
                          <AlertTriangle className="h-3 w-3" />
                          Coverage Gap
                        </span>
                      )}
                    </h2>
                    <span className="text-3xs text-slate-500">{group.municipality}, Bukidnon</span>
                  </div>
                </div>

                {/* Summary Pills */}
                <div className="flex flex-wrap items-center gap-2 text-2xs font-semibold">
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-3xs font-bold text-slate-700">
                    {group.unitType}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-200 px-2.5 py-1 text-slate-700">
                    <Users className="h-3 w-3 text-teal-700" />
                    Filled: <strong>{group.vacancySummary.filledCount}</strong>
                    {group.vacancySummary.authorizedSlots > 0 && (
                      <span>/ {group.vacancySummary.authorizedSlots}</span>
                    )}
                  </span>
                  {group.vacancySummary.authorizedSlots > 0 && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 ${
                        group.vacancySummary.vacantCount > 0
                          ? 'bg-indigo-50 border-indigo-200 text-indigo-800'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      }`}
                    >
                      Vacancies: <strong>{group.vacancySummary.vacantCount}</strong> (
                      {group.vacancySummary.vacancyRate.toFixed(1)}%)
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 ${
                      group.onLeaveTodayCount > 0
                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    On Leave: <strong>{group.onLeaveTodayCount}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-1 text-indigo-800">
                    <CalendarClock className="h-3 w-3" />
                    Next 30d: <strong>{group.upcomingNext30Count}</strong>
                  </span>
                  {group.barangay && (
                    <button
                      type="button"
                      onClick={() => openFacilityModal(group.barangay)}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-3xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Quota
                    </button>
                  )}
                </div>
              </div>

              {/* Role Distribution & Staff-Mix Imbalance Strip */}
              {(group.vacancySummary.filledCount > 0 || group.vacancySummary.imbalances.length > 0) && (
                <div className="px-4 py-2 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-3xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-slate-500 uppercase mr-1">Cadre Mix:</span>
                    {STAFF_CADRE_OPTIONS.map((cadre) => {
                      const count = group.vacancySummary.cadreCounts[cadre]
                      if (count === 0) return null
                      return (
                        <span
                          key={cadre}
                          className="rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 font-semibold text-slate-700"
                        >
                          {cadre}: {count}
                        </span>
                      )
                    })}
                  </div>
                  {group.vacancySummary.imbalances.map((alert, idx) => (
                    <span
                      key={idx}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-bold border ${
                        alert.severity === 'critical'
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      <ShieldAlert className="h-3 w-3" />
                      {alert.message}
                    </span>
                  ))}
                </div>
              )}

              {group.employees.length === 0 ? (
                <div className="px-4 py-4 text-xs text-slate-400 italic">
                  No personnel currently assigned to {group.title}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50/70 text-slate-500 uppercase font-semibold border-b border-slate-200 text-3xs">
                      <tr>
                        <th className="px-4 py-2.5">Name</th>
                        <th className="px-4 py-2.5">Position / Designation</th>
                        <th className="px-4 py-2.5">Employment Status</th>
                        <th className="px-4 py-2.5">Contact Number</th>
                        <th className="px-4 py-2.5">Availability</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {group.employees.map((emp) => {
                        const activeLeave = leaveLookup.onLeaveTodayMap.get(emp.id)
                        const upcomingCount = leaveLookup.upcomingCountMap.get(emp.id) ?? 0
                        const lic = getLicenseStatus(emp.license_expiry_date, todayIso)
                        const plantilla = isPlantillaStatus(emp.employment_status)
                        const separated = emp.separation_status && emp.separation_status !== 'Active'
                        return (
                          <tr key={emp.id} className="hover:bg-slate-50/60">
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-slate-900">{emp.full_name}</div>
                              <div className="text-3xs text-slate-400">
                                {revealSensitive ? emp.email : maskEmail(emp.email)}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-slate-700">
                              <div>{emp.position || '—'}</div>
                              <div className="text-3xs text-slate-500">
                                {emp.facility_id ? facilityNameMap.get(emp.facility_id) || 'Assigned Facility' : 'No facility assigned'}
                              </div>
                              {lic.status !== 'not_applicable' && (
                                <span
                                  className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-3xs font-semibold ${
                                    lic.status === 'expired'
                                      ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                      : lic.status === 'expiring_soon'
                                      ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                                  }`}
                                >
                                  {lic.label}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={`inline-block rounded-md border px-2 py-0.5 text-3xs font-semibold ${
                                  plantilla
                                    ? 'bg-teal-50 border-teal-200 text-teal-800'
                                    : 'bg-amber-50 border-amber-200 text-amber-800'
                                }`}
                              >
                                {plantilla ? `Plantilla • ${emp.employment_status || 'Permanent'}` : emp.employment_status}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-2xs text-slate-600">
                              {emp.contact_number ? (
                                <span className="inline-flex items-center gap-1">
                                  <Phone className="h-3 w-3 text-slate-400" />
                                  {revealSensitive
                                    ? emp.contact_number
                                    : maskContactNumber(emp.contact_number)}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {separated ? (
                                  <span className="inline-flex items-center rounded-full bg-rose-50 text-rose-800 border border-rose-200 px-2.5 py-0.5 text-3xs font-bold">
                                    {emp.separation_status}
                                  </span>
                                ) : activeLeave ? (
                                  <span
                                    title={`Approved leave: ${activeLeave.start_date} to ${activeLeave.end_date}`}
                                    className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 px-2.5 py-0.5 text-3xs font-bold"
                                  >
                                    On Leave ({activeLeave.start_date} – {activeLeave.end_date})
                                  </span>
                                ) : emp.is_active ? (
                                  <span className="inline-flex items-center rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-0.5 text-3xs font-bold">
                                    Active
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-full bg-slate-100 text-slate-600 border border-slate-200 px-2.5 py-0.5 text-3xs font-semibold">
                                    Inactive
                                  </span>
                                )}
                                {upcomingCount > 0 && (
                                  <span className="text-3xs text-indigo-700 font-semibold">
                                    +{upcomingCount} upcoming
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => openAssignModal(emp)}
                                className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-2xs font-semibold text-slate-700 hover:bg-teal-50 hover:border-teal-300 hover:text-teal-800 transition-colors"
                              >
                                <Edit2 className="h-3 w-3" />
                                Edit / Reassign
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {/* Assign / Edit Barangay Assignment Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Assign / Update Barangay Deployment"
        maxWidthClass="max-w-md"
        preventClose={isSaving}
      >
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <MapPin className="h-5 w-5 text-teal-700" />
              <h3 className="font-display text-lg font-bold text-slate-900">
                Assign / Update Barangay Deployment
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              aria-label="Close modal"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSaveAssignment} noValidate className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700" htmlFor="assignEmployeeSelect">
                  Employee *
                </label>
                <select
                  id="assignEmployeeSelect"
                  value={editingEmployeeId}
                  onChange={(e) => handleEmployeeSelectInModal(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.role})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700" htmlFor="assignBarangaySelect">
                  Assigned Barangay (Manolo Fortich)
                </label>
                <select
                  id="assignBarangaySelect"
                  value={formBarangayId}
                  onChange={(e) => setFormBarangayId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                >
                  <option value="">Unassigned / Central MHO</option>
                  {barangays.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700" htmlFor="assignPositionInput">
                    Position / Designation
                  </label>
                  <input
                    id="assignPositionInput"
                    type="text"
                    value={formPosition}
                    onChange={(e) => setFormPosition(e.target.value)}
                    placeholder="e.g. Rural Health Midwife"
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700" htmlFor="assignEmpStatusSelect">
                    Employment Status
                  </label>
                  <select
                    id="assignEmpStatusSelect"
                    value={formEmploymentStatus}
                    onChange={(e) => setFormEmploymentStatus(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                  >
                    {EMPLOYMENT_STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700" htmlFor="assignContactInput">
                  Contact Number
                </label>
                <input
                  id="assignContactInput"
                  type="text"
                  value={formContactNumber}
                  onChange={(e) => setFormContactNumber(e.target.value)}
                  placeholder="e.g. 0917-123-4567"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-hidden"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-full border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-5 py-1.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50"
                >
                  {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Assignment
                </button>
              </div>
            </form>
        </div>
      </Modal>
      {/* BHU / Facility Quota & Multi-BHU Scaling Modal */}
      <Modal
        isOpen={isFacilityModalOpen}
        onClose={() => setIsFacilityModalOpen(false)}
        title={facId ? 'Configure Facility / BHU Quotas' : 'Add Barangay Health Unit (BHU)'}
        maxWidthClass="max-w-md"
        preventClose={isSavingFacility}
      >
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-teal-700" />
              <h3 className="font-display text-lg font-bold text-slate-900">
                {facId ? 'Configure Facility / BHU Quotas' : 'Add Barangay Health Unit (BHU)'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setIsFacilityModalOpen(false)}
              aria-label="Close facility modal"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSaveFacility} noValidate className="space-y-3 text-xs">
            <div className="relative">
              <label className="block font-bold text-slate-700 mb-1" htmlFor="facNameInput">
                Barangay / Unit Name *
              </label>
              <FieldErrorPopover id="facName-error" message={facFieldErrors.name} />
              <input
                id="facNameInput"
                type="text"
                disabled={Boolean(facId)}
                value={facName}
                aria-invalid={Boolean(facFieldErrors.name)}
                onChange={(e) => {
                  setFacName(e.target.value)
                  if (facFieldErrors.name) setFacFieldErrors({})
                }}
                placeholder="e.g. Poblacion BHU II"
                className={`h-9 w-full rounded-lg border bg-white px-3 text-xs disabled:bg-slate-100 ${
                  facFieldErrors.name ? 'border-red-400' : 'border-slate-300'
                }`}
              />
            </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Municipality / LGU</label>
                  <input
                    type="text"
                    disabled={Boolean(facId)}
                    value={facMunicipality}
                    onChange={(e) => setFacMunicipality(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Unit Type</label>
                  <select
                    value={facUnitType}
                    onChange={(e) => setFacUnitType(e.target.value as 'Main MHO' | 'BHU')}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  >
                    <option value="BHU">BHU (Barangay Health Unit)</option>
                    <option value="Main MHO">Main MHO</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Authorized Plantilla Slots</label>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={facAuthorizedSlots}
                    onChange={(e) => setFacAuthorizedSlots(parseInt(e.target.value, 10) || 0)}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Min Duty Staff</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={facMinDutyStaff}
                    onChange={(e) => setFacMinDutyStaff(parseInt(e.target.value, 10) || 1)}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsFacilityModalOpen(false)}
                  className="rounded-full border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingFacility}
                  className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-5 py-1.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50"
                >
                  {isSavingFacility && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Facility
                </button>
              </div>
            </form>
        </div>
      </Modal>
    </div>
  )
}

export default PersonnelByBarangayScreen
