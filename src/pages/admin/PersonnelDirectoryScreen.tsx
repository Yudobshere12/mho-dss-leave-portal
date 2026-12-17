import React, { useState } from 'react'
import { Users, Search, Download, Settings, RotateCcw, Eye, EyeOff } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { exportToCsv } from '../../utils/csv'
import { useDevRole } from '../../context/DevRoleContext'
import { useAuth } from '../../context/AuthContext'
import { isActionAllowed } from '../../lib/permissions'
import { useFacilities } from '../../lib/facilities'
import { useSystemSettings } from '../../lib/systemSettings'
import { maskEmail } from '../../utils/privacy'
import {
  getLicenseStatus,
  isPlantillaStatus,
  isActiveEmployed,
} from '../../utils/workforce'
import type { SeparationStatus } from '../../types/database.types'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { PersonnelDirectorySkeleton } from './PersonnelDirectorySkeleton'
import { useSkeletonDelayedLoading } from '../../hooks/useSkeletonLoading'

interface PersonnelRow {
  [key: string]: unknown
  id: string
  employee_id?: string | null
  full_name: string
  email: string
  role: string
  position: string | null
  facility_id?: string | null
  barangay_id?: string | null
  employment_status: string
  staff_cadre: string
  separation_status: SeparationStatus
  license_number: string | null
  license_expiry_date: string | null
  is_active: boolean
  vacation_credits: number
  sick_credits: number
  emergency_credits: number
  vacation_used: number
  sick_used: number
  emergency_used: number
}

async function fetchPersonnel(): Promise<PersonnelRow[]> {
  const { data: profiles, error: pe } = await supabase
    .from('profiles')
    .select(
      'id, employee_id, full_name, email, role, position, facility_id, barangay_id, employment_status, staff_cadre, separation_status, license_number, license_expiry_date, is_active, vacation_credits, sick_credits, emergency_credits'
    )
    .order('full_name')

  if (pe) throw pe

  const { data: balances, error: be } = await supabase
    .from('leave_balances')
    .select('user_id, vacation_credits, sick_credits, emergency_credits')

  if (be) throw be

  const yearStart = new Date(new Date().getFullYear(), 0, 1).toISOString()
  const { data: approved, error: ae } = await supabase
    .from('leave_applications')
    .select('user_id, leave_type, total_days')
    .eq('status', 'APPROVED')
    .gte('start_date', yearStart)

  if (ae) throw ae

  const balanceMap: Record<string, { vacation: number; sick: number; emergency: number }> = {}
  for (const b of balances ?? []) {
    balanceMap[b.user_id] = {
      vacation: Number(b.vacation_credits),
      sick: Number(b.sick_credits),
      emergency: Number(b.emergency_credits),
    }
  }

  const usageMap: Record<string, Record<string, number>> = {}
  for (const a of approved ?? []) {
    const uid = a.user_id
    if (!uid) continue
    if (!usageMap[uid]) usageMap[uid] = {}
    const isVL = a.leave_type === 'VL' || a.leave_type === 'FL' || a.leave_type === 'Vacation Leave'
    const isSL = a.leave_type === 'SL' || a.leave_type === 'Sick Leave'
    const isEL = a.leave_type === 'CALAMITY' || a.leave_type === 'Emergency Leave'
    const leaveKey = isVL ? 'vacation' : isSL ? 'sick' : isEL ? 'emergency' : 'other'
    usageMap[uid][leaveKey] = (usageMap[uid][leaveKey] ?? 0) + Number(a.total_days)
  }

  return (profiles ?? []).map((p) => ({
    id: p.id,
    employee_id: p.employee_id ?? null,
    full_name: p.full_name,
    email: p.email,
    role: p.role,
    position: p.position,
    facility_id: p.facility_id ?? null,
    barangay_id: p.barangay_id ?? null,
    employment_status: p.employment_status ?? 'Permanent',
    staff_cadre: p.staff_cadre ?? 'Other',
    separation_status: (p.separation_status as SeparationStatus) ?? 'Active',
    license_number: p.license_number ?? null,
    license_expiry_date: p.license_expiry_date ?? null,
    is_active: p.is_active,
    vacation_credits: balanceMap[p.id]?.vacation ?? p.vacation_credits,
    sick_credits: balanceMap[p.id]?.sick ?? p.sick_credits,
    emergency_credits: balanceMap[p.id]?.emergency ?? p.emergency_credits,
    vacation_used: usageMap[p.id]?.['vacation'] ?? 0,
    sick_used: usageMap[p.id]?.['sick'] ?? 0,
    emergency_used: usageMap[p.id]?.['emergency'] ?? 0,
  }))
}

const CreditCell: React.FC<{ credits: number; used: number; color: string }> = ({
  credits,
  used,
  color,
}) => {
  const remaining = credits - used
  const pct = credits > 0 ? Math.max(0, Math.min(1, remaining / credits)) : 0
  return (
    <td className="px-4 py-2.5 text-center">
      <div className={`font-bold text-xs ${color}`}>{remaining.toFixed(1)}</div>
      <div className="text-2xs text-slate-400">of {credits.toFixed(1)}</div>
      <div className="mt-1 h-1 w-12 mx-auto rounded-full bg-slate-100 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${
            pct < 0.3 ? 'bg-red-400' : pct < 0.6 ? 'bg-amber-400' : 'bg-emerald-400'
          }`}
          style={{ width: `${pct * 100}%` }}
        />
      </div>
    </td>
  )
}

const ROLE_COLORS: Record<string, string> = {
  MHO_HEAD: 'bg-teal-50 text-teal-800 border border-teal-200',
  MHO_ADMIN: 'bg-teal-100 text-teal-900 border border-teal-300',
  STAFF: 'bg-slate-100 text-slate-700 border border-slate-200',
}

export const PersonnelDirectoryScreen: React.FC = () => {
  const navigate = useNavigate()
  const { currentUser } = useDevRole()
  const { role: authRole } = useAuth()
  const activeRole = authRole || currentUser.role
  const { facilities } = useFacilities()
  const { settings } = useSystemSettings()
  const licenseWarningDays = Math.max(30, ...settings.license_alert_lead_days)
  const canManagePersonnel = isActionAllowed(activeRole, 'personnel:manage')
  const canRevealSensitive = activeRole === 'MHO_ADMIN' || activeRole === 'MHO_HEAD'

  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<string>('all')
  const [facilityFilter, setFacilityFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [revealSensitive, setRevealSensitive] = useState<boolean>(false)
  const [todayIso] = useState<string>(() => new Date().toISOString().slice(0, 10))

  const { data, isLoading, isError, error, refetch } = useQuery<PersonnelRow[]>({
    queryKey: ['personnel-directory'],
    queryFn: fetchPersonnel,
    retry: 1,
  })

  const showSkeleton = useSkeletonDelayedLoading(isLoading)

  const rows = data ?? []

  const filtered = rows.filter((p) => {
    const q = search.trim().toLowerCase()
    const matchSearch =
      q === '' ||
      p.full_name.toLowerCase().includes(q) ||
      (p.employee_id ?? '').toLowerCase().includes(q) ||
      p.email.toLowerCase().includes(q) ||
      (p.position ?? '').toLowerCase().includes(q)
    const matchRole = roleFilter === 'all' || p.role === roleFilter
    const matchFacility =
      facilityFilter === 'all' ||
      (facilityFilter === 'unassigned' ? !p.facility_id : p.facility_id === facilityFilter)
    const lic = getLicenseStatus(
      p.license_expiry_date,
      todayIso,
      licenseWarningDays,
      settings.license_renewal_grace_working_days
    )
    const matchStatus =
      statusFilter === 'all' ||
      (statusFilter === 'active' && isActiveEmployed(p)) ||
      (statusFilter === 'inactive' && !isActiveEmployed(p)) ||
      (statusFilter === 'retired_terminated' && p.separation_status !== 'Active') ||
      (statusFilter === 'expiring_soon' && lic.status === 'expiring_soon') ||
      (statusFilter === 'grace_window' && lic.status === 'grace_window') ||
      (statusFilter === 'expired_license' && lic.status === 'expired')
    return matchSearch && matchRole && matchFacility && matchStatus
  })

  const facilityNameMap = new Map(facilities.map((f) => [f.id, f.name]))
  const unassignedFacilityCount = rows.filter((r) => isActiveEmployed(r) && !r.facility_id).length
  const flaggedLicenses = rows.filter((r) => {
    if (!isActiveEmployed(r)) return false
    const st = getLicenseStatus(
      r.license_expiry_date,
      todayIso,
      licenseWarningDays,
      settings.license_renewal_grace_working_days
    ).status
    return st === 'expired' || st === 'grace_window' || st === 'expiring_soon'
  })

  const handleExportCsv = () => {
    if (filtered.length === 0) return
    const unmaskedAllowed = canRevealSensitive && revealSensitive
    const rowsForExport = filtered.map((row) => ({
      ...row,
      email: unmaskedAllowed ? row.email : maskEmail(row.email),
      facility_name: row.facility_id ? facilityNameMap.get(row.facility_id) || 'Assigned' : 'Unassigned',
    }))
    exportToCsv(
      `mho_personnel_directory_${todayIso}`,
      rowsForExport,
      [
        { key: 'employee_id', label: 'Employee ID' },
        { key: 'full_name', label: 'Full Name' },
        { key: 'email', label: 'Email' },
        { key: 'role', label: 'Role' },
        { key: 'position', label: 'Position' },
        { key: 'facility_name', label: 'Assigned Facility' },
        { key: 'employment_status', label: 'Employment Category' },
        { key: 'separation_status', label: 'Lifecycle Status' },
        { key: 'license_expiry_date', label: 'License Expiry' },
        { key: 'vacation_credits', label: 'Vacation Credits' },
        { key: 'vacation_used', label: 'Vacation Used' },
        { key: 'sick_credits', label: 'Sick Credits' },
        { key: 'sick_used', label: 'Sick Used' },
        { key: 'emergency_credits', label: 'Emergency Credits' },
        { key: 'emergency_used', label: 'Emergency Used' },
        { key: 'is_active', label: 'Active Status' },
      ]
    )
    void supabase.rpc('log_data_privacy_event', {
      p_action_type: 'RA10173_PERSONNEL_EXPORT',
      p_description: `Exported ${filtered.length} personnel directory record(s) (sensitive unmasked: ${revealSensitive}).`,
    })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Personnel Directory"
        action={
          <>
            <button
              onClick={() => refetch()}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Refresh
            </button>
            {canRevealSensitive && (
              <button
                type="button"
                onClick={() => setRevealSensitive((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
              >
                {revealSensitive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {revealSensitive ? 'Mask PII (RA 10173)' : 'Reveal PII'}
              </button>
            )}
            <button
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
            {canManagePersonnel && (
              <button
                onClick={() => navigate('/admin/users')}
                className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 transition-colors"
              >
                <Settings className="h-3.5 w-3.5" />
                Manage Users
              </button>
            )}
          </>
        }
      />

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, name, email, position…"
            className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-teal-700/20"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 focus:border-teal-700 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-teal-700/20"
        >
          <option value="all">All Roles</option>
          <option value="MHO_HEAD">MHO Head</option>
          <option value="MHO_ADMIN">MHO Admin</option>
          <option value="STAFF">Staff</option>
        </select>
        <select
          value={facilityFilter}
          onChange={(e) => setFacilityFilter(e.target.value)}
          aria-label="Filter by facility"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
        >
          <option value="all">All Facilities</option>
          <option value="unassigned">Unassigned Facility ({unassignedFacilityCount})</option>
          {facilities.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 focus:border-teal-700 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-teal-700/20"
        >
          <option value="all">All Status</option>
          <option value="active">Active Only</option>
          <option value="inactive">Inactive Only</option>
          <option value="retired_terminated">Retired / Terminated / Resigned (Archived)</option>
          <option value="expiring_soon">Expiring License ({licenseWarningDays}d window)</option>
          <option value="grace_window">Renewal Window ({settings.license_renewal_grace_working_days} wd)</option>
          <option value="expired_license">Expired License</option>
        </select>
      </div>

      {canRevealSensitive && flaggedLicenses.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-amber-950">
              PRC License Renewal Watchlist ({flaggedLicenses.length})
            </span>
            <span className="text-2xs text-amber-800">
              Alert thresholds: {settings.license_alert_lead_days.join(' / ')} days
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {flaggedLicenses.map((emp) => {
              const lic = getLicenseStatus(
                emp.license_expiry_date,
                todayIso,
                licenseWarningDays,
                settings.license_renewal_grace_working_days
              )
              return (
                <span
                  key={emp.id}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-2xs font-semibold ${
                    lic.status === 'expired'
                      ? 'bg-red-100 text-red-900 border-red-200'
                      : 'bg-white text-amber-900 border-amber-300'
                  }`}
                >
                  {emp.full_name}: {lic.label}
                </span>
              )
            })}
          </div>
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-teal-700" />
            <h2 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Health Personnel</h2>
          </div>
          <span className="text-2xs text-slate-500 font-medium">
            {filtered.length} of {rows.length} accounts
          </span>
        </div>

        {showSkeleton ? (
          <PersonnelDirectorySkeleton />
        ) : isError ? (
          <ErrorState
            message={error instanceof Error ? error.message : 'Failed to query personnel data.'}
            onRetry={() => refetch()}
          />
        ) : filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No personnel found"
              description="No employee records match the selected filter criteria."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-200 text-2xs">
                <tr>
                  <th className="px-4 py-2.5">Full Name</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Position &amp; Class</th>
                  <th className="px-4 py-2.5 text-center">Vacation Left</th>
                  <th className="px-4 py-2.5 text-center">Sick Left</th>
                  <th className="px-4 py-2.5 text-center">Emergency Left</th>
                  <th className="px-4 py-2.5">Status / License</th>
                  {canManagePersonnel && <th className="px-4 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filtered.map((p) => {
                  const lic = getLicenseStatus(
                    p.license_expiry_date,
                    todayIso,
                    licenseWarningDays,
                    settings.license_renewal_grace_working_days
                  )
                  const plantilla = isPlantillaStatus(p.employment_status)
                  return (
                  <tr key={p.id} className="hover:bg-slate-50/50">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{p.full_name}</span>
                        {p.employee_id && (
                          <span className="font-mono text-3xs rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                            {p.employee_id}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-400 text-2xs">
                        {canRevealSensitive && revealSensitive ? p.email : maskEmail(p.email)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-md px-2 py-0.5 text-2xs font-bold ${
                          ROLE_COLORS[p.role] ?? 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {p.role}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 text-2xs space-y-0.5">
                      <div>{p.position || '—'}</div>
                      <div className="text-3xs text-slate-500">
                        {p.facility_id ? facilityNameMap.get(p.facility_id) || 'Assigned Facility' : 'No facility assigned'}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 text-3xs font-semibold ${
                            plantilla
                              ? 'bg-teal-50 text-teal-800 border border-teal-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {plantilla ? `Plantilla (${p.employment_status})` : p.employment_status}
                        </span>
                      </div>
                    </td>
                    <CreditCell
                      credits={p.vacation_credits}
                      used={p.vacation_used}
                      color="text-teal-800"
                    />
                    <CreditCell
                      credits={p.sick_credits}
                      used={p.sick_used}
                      color="text-emerald-700"
                    />
                    <CreditCell
                      credits={p.emergency_credits}
                      used={p.emergency_used}
                      color="text-amber-700"
                    />
                    <td className="px-4 py-2.5 space-y-1">
                      <div>
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-2xs font-semibold ${
                            p.separation_status !== 'Active'
                              ? 'bg-rose-50 text-rose-800 border border-rose-200'
                              : p.is_active
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {p.separation_status !== 'Active'
                            ? p.separation_status
                            : p.is_active
                            ? 'Active'
                            : 'Inactive'}
                        </span>
                      </div>
                      {lic.status !== 'not_applicable' && (
                        <div>
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-3xs font-semibold ${
                              lic.status === 'expired'
                                ? 'bg-red-100 text-red-800 border border-red-200'
                                : lic.status === 'expiring_soon' || lic.status === 'grace_window'
                                ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {lic.label}
                          </span>
                        </div>
                      )}
                    </td>
                    {canManagePersonnel && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => navigate('/admin/users')}
                          className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-2xs font-medium text-slate-600 hover:bg-teal-50 hover:border-teal-300 hover:text-teal-800 transition-colors"
                        >
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export default PersonnelDirectoryScreen
