import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Clock,
  CheckCircle2,
  XCircle,
  FileText,
  Calendar,
  Download,
  PlusCircle,
  ArrowRight,
  TrendingUp,
  Activity,
  AlertTriangle,
  Eye,
} from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useDevRole } from '../../context/DevRoleContext'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { isActionAllowed, isRouteAllowed } from '../../lib/permissions'
import { getErrorMessage } from '../../lib/messages'
import { DEFAULT_SYSTEM_SETTINGS } from '../../lib/systemSettings'
import { useBarangays } from '../../lib/barangays'
import { useFacilities } from '../../lib/facilities'
import { supabase } from '../../lib/supabase'
import { exportToCsv } from '../../utils/csv'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { LeaveTypeBadge } from '../../components/LeaveTypeBadge'
import { CSForm6DetailModal } from '../../components/CSForm6DetailModal'
import { EventCalendarPanel } from '../../components/EventCalendarPanel'
import { ExecutiveDashboardSkeleton } from './ExecutiveDashboardSkeleton'
import { useSkeletonDelayedLoading } from '../../hooks/useSkeletonLoading'
import { getLeaveTypeTheme } from '../../lib/leaveTypes'
import { useSystemSettings } from '../../lib/systemSettings'
import { downloadCsForm6Pdf, resolveCsForm6Signatories } from '../../lib/leavePdf'
import {
  normalizeLeaveStatus,
  getLeaveStatusLabel,
  getLeaveStatusBadgeClass,
} from '../../lib/leaveStatus'
import { isActiveEmployed } from '../../utils/workforce'
import { analyzePeakLoad } from '../../utils/peakLoad'
import type { Database } from '../../types/database.types'

type LeaveApplication = Database['public']['Tables']['leave_applications']['Row']

export const ExecutiveDashboard: React.FC = () => {
  const { currentUser, availableProfiles } = useDevRole()
  const { role: authRole, profile: liveProfile, refreshProfile } = useAuth()
  const { showToast } = useToast()
  const { settings } = useSystemSettings()
  const { barangays } = useBarangays()
  const { facilities } = useFacilities()
  const activeRole = authRole || currentUser.role
  const [mhoEvents, setMhoEvents] = useState<Database['public']['Tables']['mho_events']['Row'][]>([])
  const [blackoutPeriods, setBlackoutPeriods] = useState<Database['public']['Tables']['peak_blackout_periods']['Row'][]>([])

  const loadEventsAndBlackouts = useCallback(async () => {
    try {
      const [evRes, blkRes] = await Promise.all([
        supabase.from('mho_events').select('*').order('event_date', { ascending: true }),
        supabase.from('peak_blackout_periods').select('*').eq('is_active', true).order('start_date', { ascending: true }),
      ])
      if (!evRes.error && Array.isArray(evRes.data)) setMhoEvents(evRes.data)
      if (!blkRes.error && Array.isArray(blkRes.data)) setBlackoutPeriods(blkRes.data)
    } catch {
      // Ignore in test mocks without these tables
    }
  }, [])

  useEffect(() => {
    void loadEventsAndBlackouts()
  }, [loadEventsAndBlackouts])
  const location = useLocation()
  const navigate = useNavigate()

  // Use the live profile if available to ensure live balances are always up-to-date
  const effectiveProfile = liveProfile ?? currentUser

  // Central permissions checks
  const isStaff = activeRole === 'STAFF'
  const canViewAggregate = isActionAllowed(activeRole, 'dashboard:view_aggregate')
  const canQuickAction = isActionAllowed(activeRole, 'dashboard:quick_actions')
  const canFileLeave = isRouteAllowed(activeRole, '/leaves/apply')
  const canApprove = isRouteAllowed(activeRole, '/approvals')
  const canViewMonitor = isRouteAllowed(activeRole, '/admin/leaves')

  const [todayStr] = useState<string>(() => new Date().toISOString().slice(0, 10))
  const [applications, setApplications] = useState<LeaveApplication[]>([])
  const [minStaffThreshold, setMinStaffThreshold] = useState<number>(DEFAULT_SYSTEM_SETTINGS.min_duty_staff)
  const [viewDetailApp, setViewDetailApp] = useState<LeaveApplication | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const showSkeleton = useSkeletonDelayedLoading(isLoading)

  useEffect(() => {
    const unauthorizedRoute = (location.state as { unauthorizedRoute?: string } | null)?.unauthorizedRoute
    if (unauthorizedRoute) {
      showToast({
        type: 'warning',
        title: 'Access Restricted',
        message: `You do not have permission to access ${unauthorizedRoute}. Redirected to dashboard.`,
      })
      navigate(location.pathname, { replace: true, state: null })
    }
  }, [location.state, location.pathname, navigate, showToast])

  const loadData = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      // Re-sync current profile and leave credits
      refreshProfile().catch(console.error)

      let query = supabase
        .from('leave_applications')
        .select('*')
        .order('created_at', { ascending: false })

      // STAFF least-privilege: fetch only their own applications
      if (isStaff) {
        query = query.eq('user_id', currentUser.id)
      }

      const { data: appsData, error: appsError } = await query

      if (appsError) {
        throw new Error(appsError.message)
      }
      setApplications(appsData || [])

      if (canViewAggregate) {
        const { data: settingData } = await supabase
          .from('system_settings')
          .select('value')
          .eq('key', 'min_duty_staff')
          .single()

        if (settingData && settingData.value) {
          setMinStaffThreshold(parseInt(settingData.value, 10))
        }
      }
    } catch (err) {
      setErrorMessage(getErrorMessage(err))
    } finally {
      setIsLoading(false)
    }
  }, [isStaff, currentUser.id, canViewAggregate, refreshProfile])

  useEffect(() => {
    loadData()
  }, [loadData])

  const assignedBarangayLabel = useMemo(() => {
    const brgyId = effectiveProfile.barangay_id
    if (!brgyId) return 'Unassigned / Central Office'
    return barangays.find((b) => b.id === brgyId)?.name || 'Assigned Station'
  }, [effectiveProfile.barangay_id, barangays])

  const assignedFacilityLabel = useMemo(() => {
    const facId = effectiveProfile.facility_id
    if (!facId) return 'Unassigned'
    return facilities.find((f) => f.id === facId)?.name || 'Assigned Facility'
  }, [effectiveProfile.facility_id, facilities])

  const facilityBreakdown = useMemo(() => {
    if (!canViewAggregate) return []
    const activeAll = availableProfiles.filter((p) => isActiveEmployed(p))
    const todayOnLeaveSet = new Set(
      applications
        .filter(
          (a) =>
            normalizeLeaveStatus(a.status) === 'APPROVED' &&
            a.user_id !== null &&
            a.start_date <= todayStr &&
            a.end_date >= todayStr
        )
        .map((a) => a.user_id as string)
    )
    const rows = facilities.map((fac) => {
      const assigned = activeAll.filter((p) => p.facility_id === fac.id)
      const onLeave = assigned.filter((p) => todayOnLeaveSet.has(p.id)).length
      const onDuty = Math.max(0, assigned.length - onLeave)
      return {
        id: fac.id,
        name: fac.name,
        assignedCount: assigned.length,
        onDuty,
        minDuty: fac.min_duty_staff,
        isLow: assigned.length > 0 && onDuty < fac.min_duty_staff,
      }
    })
    return rows
  }, [canViewAggregate, availableProfiles, applications, facilities, todayStr])

  // Balance Summary & Metrics follow below
  const stats = useMemo(() => {
    const total = applications.length
    const pending = applications.filter((a) =>
      ['SUBMITTED', 'RECOMMENDED', 'NOT_RECOMMENDED'].includes(normalizeLeaveStatus(a.status))
    ).length
    const approved = applications.filter((a) => normalizeLeaveStatus(a.status) === 'APPROVED').length
    const rejected = applications.filter((a) => normalizeLeaveStatus(a.status) === 'DISAPPROVED').length

    const categoryMap: Record<string, number> = {}
    applications.forEach((a) => {
      categoryMap[a.leave_type] = (categoryMap[a.leave_type] || 0) + 1
    })

    const categories = Object.entries(categoryMap)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)

    const upcomingApproved = applications
      .filter((a) => normalizeLeaveStatus(a.status) === 'APPROVED')
      .sort((a, b) => a.start_date.localeCompare(b.start_date))

    const recentSubmissions = applications.slice(0, 5)

    return {
      total,
      pending,
      approved,
      rejected,
      categories,
      upcomingApproved,
      recentSubmissions,
    }
  }, [applications])

  // Staffing Coverage
  const staffingCoverage = useMemo(() => {
    const totalActiveStaff = availableProfiles.filter(
      (p) => p.role === 'STAFF' && isActiveEmployed(p)
    ).length

    const onLeaveToday = applications.filter(
      (a) =>
        normalizeLeaveStatus(a.status) === 'APPROVED' &&
        a.user_id !== null &&
        a.start_date <= todayStr &&
        a.end_date >= todayStr
    )

    const onLeaveCount = new Set(onLeaveToday.map((a) => a.user_id)).size
    const currentOnDuty = Math.max(0, totalActiveStaff - onLeaveCount)
    const isUnderThreshold = currentOnDuty < minStaffThreshold

    return {
      totalActiveStaff,
      onLeaveCount,
      currentOnDuty,
      isUnderThreshold,
      minThreshold: minStaffThreshold,
    }
  }, [availableProfiles, applications, minStaffThreshold, todayStr])

  const peakLoadSummary = useMemo(() => {
    if (!canViewAggregate) return null
    return analyzePeakLoad(
      applications,
      staffingCoverage.totalActiveStaff,
      staffingCoverage.minThreshold
    )
  }, [canViewAggregate, applications, staffingCoverage.totalActiveStaff, staffingCoverage.minThreshold])

  const handleExportSummaryCsv = () => {
    if (applications.length === 0) return
    exportToCsv(
      `mho_executive_summary_${new Date().toISOString().slice(0, 10)}`,
      applications,
      [
        { key: 'control_number', label: 'Control Number' },
        { key: 'id', label: 'ID' },
        { key: 'employee_name', label: 'Employee Name' },
        { key: 'position_at_filing', label: 'Position' },
        { key: 'leave_type', label: 'Category' },
        { key: 'start_date', label: 'Start Date' },
        { key: 'end_date', label: 'End Date' },
        { key: 'working_days', label: 'Working Days' },
        { key: 'commutation', label: 'Commutation' },
        { key: 'status', label: 'Status' },
        { key: 'dss_recommendation', label: 'DSS Recommendation' },
        { key: 'date_of_filing', label: 'Date Filed' },
      ]
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={isStaff ? 'Employee Leave Overview' : 'Executive Overview'}
        action={
          canQuickAction ? (
            <>
              <button
                onClick={handleExportSummaryCsv}
                disabled={applications.length === 0}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
              {canFileLeave && (
                <Link
                  to="/leaves/apply"
                  className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 transition-colors"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  File Leave
                </Link>
              )}
            </>
          ) : undefined
        }
      />

      {/* Balance Summary Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-teal-800">
              Leave Balances &bull; {effectiveProfile.full_name} ({effectiveProfile.role})
            </div>
            <div className="text-2xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>Available authorized leave credits</span>
              <span>&bull;</span>
              <span>
                Facility: <strong className="text-slate-700">{assignedFacilityLabel}</strong>
              </span>
              <span>&bull;</span>
              <span>
                Station: <strong className="text-slate-700">{assignedBarangayLabel}</strong>
              </span>
            </div>
          </div>
          <div className="flex gap-3">
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2 text-center min-w-[80px]">
              <div className="text-2xs font-semibold text-slate-500 uppercase">Vacation</div>
              <div className="text-lg font-bold text-teal-800">
                {Number(effectiveProfile.vacation_credits ?? 0).toFixed(1)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2 text-center min-w-[80px]">
              <div className="text-2xs font-semibold text-slate-500 uppercase">Sick</div>
              <div className="text-lg font-bold text-emerald-700">
                {Number(effectiveProfile.sick_credits ?? 0).toFixed(1)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2 text-center min-w-[80px]">
              <div className="text-2xs font-semibold text-slate-500 uppercase">Emergency</div>
              <div className="text-lg font-bold text-amber-700">
                {Number(effectiveProfile.emergency_credits ?? 0).toFixed(1)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {showSkeleton ? (
        <ExecutiveDashboardSkeleton />
      ) : errorMessage ? (
        <ErrorState message={errorMessage} onRetry={loadData} />
      ) : (
        <>
          {/* Key Metric Stat Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-2xs font-bold text-slate-500 uppercase">Pending Review</span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
                  <Clock className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 type-kpi-value text-amber-600">{stats.pending}</div>
              {canApprove && (
                <div className="mt-1 text-2xs">
                  <Link to="/approvals" className="font-semibold text-amber-700 hover:underline">
                    Open Queue &rarr;
                  </Link>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-2xs font-bold text-slate-500 uppercase">Approved</span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 type-kpi-value text-emerald-600">{stats.approved}</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-2xs font-bold text-slate-500 uppercase">Rejected</span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
                  <XCircle className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 type-kpi-value text-rose-600">{stats.rejected}</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-2xs font-bold text-slate-500 uppercase">Total Submissions</span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                  <FileText className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 type-kpi-value text-teal-800">{stats.total}</div>
            </div>
          </div>

          {/* Duty Coverage - Visible only to management (MHO_ADMIN and MHO_HEAD) */}
          {canViewAggregate && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
              <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-teal-700" />
                  <h2 className="type-section-title text-slate-900">
                    Duty Staff Coverage Monitor
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-2xs font-bold ${
                    staffingCoverage.isUnderThreshold
                      ? 'bg-red-50 text-red-800 border border-red-200'
                      : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  }`}
                >
                  {staffingCoverage.isUnderThreshold ? (
                    <>
                      <AlertTriangle className="h-3 w-3 text-red-600" /> Below Recommended Staffing
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3 w-3 text-emerald-600" /> Staffing Satisfied
                    </>
                  )}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-500 font-semibold block text-2xs uppercase">On Leave Today</span>
                  <span className="text-xl font-bold text-amber-600">{staffingCoverage.onLeaveCount}</span>
                </div>
                <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-500 font-semibold block text-2xs uppercase">On Duty</span>
                  <span
                    className={`text-xl font-bold ${
                      staffingCoverage.isUnderThreshold ? 'text-red-600' : 'text-emerald-600'
                    }`}
                  >
                    {staffingCoverage.currentOnDuty}
                  </span>
                </div>
              </div>

              {facilityBreakdown.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-1">
                  {facilityBreakdown.map((fac) => (
                    <div
                      key={fac.id}
                      className={`rounded-lg border p-2.5 text-2xs ${
                        fac.isLow
                          ? 'border-red-200 bg-red-50/70'
                          : 'border-slate-200 bg-slate-50/80'
                      }`}
                    >
                      <div className="font-bold text-slate-800 truncate" title={fac.name}>
                        {fac.name}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-3xs text-slate-600">
                        <span>
                          On duty: <strong className="text-slate-900">{fac.onDuty}</strong> / {fac.assignedCount}
                        </span>
                        <span className="text-slate-400">Min {fac.minDuty}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Peak-Period Load & Year-End Forecast (Management only) */}
          {canViewAggregate && peakLoadSummary && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-teal-700" />
                  <h2 className="type-section-title text-slate-900">
                    Expected Peak-Period Leave Load
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-3xs font-bold border ${
                    peakLoadSummary.isAssumptionBased
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {peakLoadSummary.isAssumptionBased
                    ? 'Assumption-Adjusted Projection'
                    : 'Observed Historical Data'}
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-500 font-semibold block text-2xs uppercase">Peak Month</span>
                  <span className="text-lg font-bold text-slate-900">{peakLoadSummary.peakMonth.monthLabel}</span>
                </div>
                <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-500 font-semibold block text-2xs uppercase">Peak Concurrent Off</span>
                  <span className="text-lg font-bold text-amber-700">
                    {peakLoadSummary.peakMonth.peakConcurrentStaffOff} staff
                  </span>
                </div>
                <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-500 font-semibold block text-2xs uppercase">Year-End (Nov–Dec)</span>
                  <span className="text-lg font-bold text-teal-800">{peakLoadSummary.yearEndLoadCount} filings</span>
                </div>
                <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                  <span className="text-slate-500 font-semibold block text-2xs uppercase">Congestion Ratio</span>
                  <span className="text-lg font-bold text-indigo-700">
                    {Math.round(peakLoadSummary.peakMonth.congestionRatio * 100)}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5 pt-1">
                {peakLoadSummary.months.map((m) => (
                  <div
                    key={m.monthLabel}
                    title={`${m.monthLabel}: ${m.applicationsCount} app(s), peak ${m.peakConcurrentStaffOff} concurrent off`}
                    className={`rounded-lg border px-1.5 py-2 text-center text-3xs ${
                      m.isCriticalMonth
                        ? 'border-rose-200 bg-rose-50 text-rose-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="font-bold">{m.monthLabel}</div>
                    <div className="font-mono font-semibold mt-0.5">{m.applicationsCount}</div>
                  </div>
                ))}
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-3xs text-slate-600 space-y-0.5">
                {peakLoadSummary.assumptions.map((note, idx) => (
                  <div key={idx}>&bull; {note}</div>
                ))}
              </div>
            </div>
          )}

          {/* Monthly MHO Event Calendar & Peak / Blackout Highlights (All Approved Users) */}
          <EventCalendarPanel
            events={mhoEvents}
            blackoutPeriods={blackoutPeriods}
            canManage={canViewAggregate}
            userId={effectiveProfile.id}
            onRefresh={loadEventsAndBlackouts}
          />

          {/* Middle Row: Distribution & Upcoming */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-teal-700" />
                  <h2 className="type-section-title text-slate-900">
                    Leave Category Distribution
                  </h2>
                </div>
              </div>

              {stats.categories.length === 0 ? (
                <EmptyState title="No leave applications yet" description="Applications filed will appear here." />
              ) : (
                <div className="space-y-3 pt-1">
                  {stats.categories.map((cat) => {
                    const percentage = Math.round((cat.count / stats.total) * 100)
                    const theme = getLeaveTypeTheme(cat.name)
                    return (
                      <div key={cat.name} className="space-y-1 text-xs">
                        <div className="flex justify-between items-center text-slate-700">
                          <span className="font-semibold flex items-center gap-2 text-2xs">
                            <span className={`h-2 w-2 rounded-full ${theme.chartDot}`} />
                            <span className="font-bold text-slate-900">[{theme.code}]</span> {theme.name}
                          </span>
                          <span className="font-bold text-2xs">
                            {cat.count} ({percentage}%)
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${theme.chartBar}`}
                            style={{ width: `${percentage}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-teal-700" />
                  <h2 className="type-section-title text-slate-900">
                    {isStaff ? 'Your Approved Leaves' : 'Upcoming Approved Leaves'}
                  </h2>
                </div>
                {canViewMonitor && (
                  <Link to="/admin/leaves" className="text-2xs font-semibold text-teal-700 hover:underline">
                    View All &rarr;
                  </Link>
                )}
              </div>

              {stats.upcomingApproved.length === 0 ? (
                <EmptyState title="No upcoming leaves" description="Approved upcoming leaves will display here." />
              ) : (
                <div className="space-y-2">
                  {stats.upcomingApproved.slice(0, 4).map((app) => (
                    <div
                      key={app.id}
                      className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between font-semibold text-slate-900 text-2xs">
                        <span>{app.employee_name || 'Walk-in Personnel'}</span>
                        <span className="text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full">
                          {app.total_days} d
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-slate-500 text-2xs">
                        <LeaveTypeBadge codeOrName={app.leave_type} />
                        <span>&bull; {app.start_date} to {app.end_date}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Table: Recent Submissions */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="p-3.5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-teal-700" />
                <h2 className="type-section-title text-slate-900">
                  Recent Submissions
                </h2>
              </div>
              <Link
                to="/admin/leaves"
                className="text-2xs font-semibold text-teal-700 hover:underline flex items-center gap-1"
              >
                All Records <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            {stats.recentSubmissions.length === 0 ? (
              <div className="p-6">
                <EmptyState title="No applications submitted" description="New applications will be listed here." />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-200 text-2xs">
                    <tr>
                      <th className="px-4 py-2.5">Employee Name</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Days</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Date Filed</th>
                      <th className="px-4 py-2.5 text-right">Form 6</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {stats.recentSubmissions.map((rf) => (
                      <tr key={rf.id} className="hover:bg-slate-50/50">
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {rf.employee_name || 'Walk-in Personnel'}
                        </td>
                        <td className="px-4 py-2.5 text-2xs text-slate-600">
                          <LeaveTypeBadge codeOrName={rf.leave_type} />
                        </td>
                        <td className="px-4 py-2.5 font-bold text-teal-800 text-2xs">{rf.total_days} d</td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-2xs font-bold ${getLeaveStatusBadgeClass(
                              rf.status
                            )}`}
                          >
                            {getLeaveStatusLabel(rf.status)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 font-mono text-2xs">
                          {new Date(rf.created_at).toLocaleDateString()}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() => setViewDetailApp(rf)}
                              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-2xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
                            >
                              <Eye className="h-3 w-3" />
                              Details
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const sig = resolveCsForm6Signatories(
                                  rf,
                                  availableProfiles,
                                  settings.mho_name,
                                  settings.mho_title
                                )
                                downloadCsForm6Pdf({
                                  mode: 'filled',
                                  application: rf,
                                  officeName: settings.office_name,
                                  hrmoName: settings.hrmo_name,
                                  hrmoTitle: settings.hrmo_title,
                                  mhoName: settings.mho_name,
                                  mhoTitle: settings.mho_title,
                                  approverName: sig.approverName,
                                  approverTitle: sig.approverTitle,
                                  supervisorName: sig.supervisorName,
                                })
                              }}
                              className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-2xs font-semibold text-teal-800 hover:bg-teal-100 transition-colors"
                            >
                              <Download className="h-3 w-3" />
                              Download Form
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <CSForm6DetailModal
        application={viewDetailApp}
        isOpen={Boolean(viewDetailApp)}
        onClose={() => setViewDetailApp(null)}
        onUpdated={loadData}
        officeName={settings.office_name}
        hrmoName={settings.hrmo_name}
        hrmoTitle={settings.hrmo_title}
        mhoName={settings.mho_name}
        mhoTitle={settings.mho_title}
      />
    </div>
  )
}

export default ExecutiveDashboard
