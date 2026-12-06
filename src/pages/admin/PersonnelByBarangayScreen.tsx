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
  CheckCircle2,
  XCircle,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useDevRole } from '../../context/DevRoleContext'
import { useAuth } from '../../context/AuthContext'
import {
  useBarangays,
  EMPLOYMENT_STATUS_OPTIONS,
  type BarangayRecord,
} from '../../lib/barangays'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { NotAuthorizedFallback } from '../../components/NotAuthorizedFallback'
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
  employees: Profile[]
  totalPersonnel: number
  onLeaveTodayCount: number
  upcomingNext30Count: number
  hasCoverageGap: boolean
}

export const PersonnelByBarangayScreen: React.FC = () => {
  const { currentUser } = useDevRole()
  const { role: authRole } = useAuth()
  const activeRole = authRole || currentUser.role
  const isMhoAuthorized = activeRole === 'MHO_ADMIN' || activeRole === 'MHO_HEAD'

  const { barangays, isLoading: barangaysLoading, refreshBarangays } = useBarangays()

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
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Filters
  const [barangayFilter, setBarangayFilter] = useState<string>('ALL')
  const [searchTerm, setSearchTerm] = useState<string>('')

  // Assignment Modal State
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingEmployeeId, setEditingEmployeeId] = useState<string>('')
  const [formBarangayId, setFormBarangayId] = useState<string>('')
  const [formPosition, setFormPosition] = useState<string>('')
  const [formEmploymentStatus, setFormEmploymentStatus] = useState<string>('Permanent')
  const [formContactNumber, setFormContactNumber] = useState<string>('')
  const [isSaving, setIsSaving] = useState<boolean>(false)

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
      const activeTotal = allInGroup.filter((e) => e.is_active).length
      let onLeaveTodayCount = 0
      let upcomingNext30Count = 0

      for (const emp of allInGroup) {
        if (leaveLookup.onLeaveTodayMap.has(emp.id)) {
          onLeaveTodayCount++
        }
        upcomingNext30Count += leaveLookup.upcomingCountMap.get(emp.id) ?? 0
      }

      const activeAvailable = Math.max(0, activeTotal - onLeaveTodayCount)
      const hasCoverageGap =
        allInGroup.length > 0 && (activeAvailable === 0 || (onLeaveTodayCount > 0 && activeAvailable < 1))

      return {
        key,
        barangay,
        title,
        municipality,
        employees: filteredEmployees,
        totalPersonnel: allInGroup.length,
        onLeaveTodayCount,
        upcomingNext30Count,
        hasCoverageGap,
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
    const assignedCount = profiles.filter((p) => Boolean(p.barangay_id)).length
    const onLeaveCount = profiles.filter((p) => leaveLookup.onLeaveTodayMap.has(p.id)).length
    const upcomingCount = profiles.reduce(
      (sum, p) => sum + (leaveLookup.upcomingCountMap.get(p.id) ?? 0),
      0
    )
    const barangaysWithStaff = new Set(
      profiles.map((p) => p.barangay_id).filter((id): id is string => Boolean(id))
    ).size
    return {
      totalEmployees: profiles.length,
      assignedCount,
      onLeaveCount,
      upcomingCount,
      barangaysWithStaff,
    }
  }, [profiles, leaveLookup])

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

    setIsSaving(true)
    setFeedback(null)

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
        const { error: updateErr } = await supabase
          .from('profiles')
          .update({
            barangay_id: formBarangayId || null,
            position: formPosition.trim() || null,
            employment_status: formEmploymentStatus || 'Permanent',
            contact_number: formContactNumber.trim() || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', editingEmployeeId)

        if (updateErr) throw new Error(updateErr.message)
      } else if (updated) {
        setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
      }

      await fetchData()
      const targetName =
        profiles.find((p) => p.id === editingEmployeeId)?.full_name || 'Employee'
      const brgyName =
        barangays.find((b) => b.id === formBarangayId)?.name || 'Unassigned'
      setFeedback({
        type: 'success',
        message: `Updated assignment for ${targetName} (${brgyName}).`,
      })
      setIsModalOpen(false)
    } catch (err) {
      setFeedback({
        type: 'error',
        message: `Failed to save assignment: ${err instanceof Error ? err.message : String(err)}`,
      })
    } finally {
      setIsSaving(false)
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

      {/* Municipality Overview Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">Total Personnel</div>
          <div className="mt-1 text-2xl font-black text-slate-900">
            {overallTotals.totalEmployees}
          </div>
          <div className="text-3xs text-slate-500 mt-0.5">
            {overallTotals.assignedCount} assigned across {overallTotals.barangaysWithStaff} barangay(s)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">Manolo Fortich Barangays</div>
          <div className="mt-1 text-2xl font-black text-teal-800">{barangays.length}</div>
          <div className="text-3xs text-slate-500 mt-0.5">Official catchment stations</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">On Leave Today</div>
          <div className="mt-1 text-2xl font-black text-amber-600">
            {overallTotals.onLeaveCount}
          </div>
          <div className="text-3xs text-slate-500 mt-0.5">Approved leave covering {todayIso}</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-2xs font-bold uppercase text-slate-500">Upcoming (Next 30 Days)</div>
          <div className="mt-1 text-2xl font-black text-indigo-700">
            {overallTotals.upcomingCount}
          </div>
          <div className="text-3xs text-slate-500 mt-0.5">Scheduled approved leaves</div>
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
                  <span className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-200 px-2.5 py-1 text-slate-700">
                    <Users className="h-3 w-3 text-teal-700" />
                    Total: <strong>{group.totalPersonnel}</strong>
                  </span>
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
                </div>
              </div>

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
                        return (
                          <tr key={emp.id} className="hover:bg-slate-50/60">
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-slate-900">{emp.full_name}</div>
                              <div className="text-3xs text-slate-400">{emp.email}</div>
                            </td>
                            <td className="px-4 py-2.5 text-slate-700">
                              {emp.position || '—'}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className="inline-block rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-3xs font-semibold text-slate-700">
                                {emp.employment_status || 'Permanent'}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-2xs text-slate-600">
                              {emp.contact_number ? (
                                <span className="inline-flex items-center gap-1">
                                  <Phone className="h-3 w-3 text-slate-400" />
                                  {emp.contact_number}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {activeLeave ? (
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
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-modal space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <MapPin className="h-5 w-5 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">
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

            <form onSubmit={handleSaveAssignment} className="space-y-4 text-xs">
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
        </div>
      )}
    </div>
  )
}

export default PersonnelByBarangayScreen
