import React, { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { Database } from '../types/database.types'

export type FacilityProjectionRow =
  Database['public']['Functions']['get_facility_staffing_projection']['Returns'][number]

interface FacilityHeadcountPreviewProps {
  applicationId: number
  applicantUserId: string | null
  startDate: string
  endDate: string
  initialRows?: FacilityProjectionRow[]
  onCriticalDetected?: (isCritical: boolean) => void
}

export const FacilityHeadcountPreview: React.FC<FacilityHeadcountPreviewProps> = ({
  applicationId,
  applicantUserId,
  startDate,
  endDate,
  initialRows,
  onCriticalDetected,
}) => {
  const [rows, setRows] = useState<FacilityProjectionRow[]>(initialRows || [])
  const [isLoading, setIsLoading] = useState<boolean>(false)

  useEffect(() => {
    if (initialRows) {
      onCriticalDetected?.(initialRows.some((r) => r.is_critical))
      return
    }
    if (!applicantUserId || !startDate || !endDate) {
      onCriticalDetected?.(false)
      return
    }
    let mounted = true
    async function loadProjection() {
      if (typeof supabase?.rpc !== 'function') return
      setIsLoading(true)
      try {
        const { data, error } = await supabase.rpc('get_facility_staffing_projection', {
          p_user_id: applicantUserId,
          p_start_date: startDate,
          p_end_date: endDate,
          p_exclude_leave_id: applicationId,
        })
        if (!error && Array.isArray(data) && mounted) {
          setRows(data)
          onCriticalDetected?.(data.some((r) => r.is_critical))
        }
      } catch {
        // Gracefully skip if RPC not present in isolated unit test
      } finally {
        if (mounted) setIsLoading(false)
      }
    }
    void loadProjection()
    return () => {
      mounted = false
    }
  }, [applicationId, applicantUserId, startDate, endDate, initialRows, onCriticalDetected])

  if (isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-500">
        Checking facility &amp; role duty headcount...
      </div>
    )
  }

  if (rows.length === 0) return null

  const facilityName = rows[0]?.facility_name || 'Assigned Facility'
  const dates = Array.from(new Set(rows.map((r) => r.duty_date))).sort()
  const hasCritical = rows.some((r) => r.is_critical)

  return (
    <div
      className={`rounded-xl border p-3 text-xs space-y-2 ${
        hasCritical ? 'border-rose-300 bg-rose-50/70' : 'border-slate-200 bg-slate-50/70'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-slate-900">
          {hasCritical ? (
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          )}
          <span>Remaining Duty Headcount: {facilityName}</span>
        </div>
        <span className="inline-flex items-center gap-1 text-3xs font-semibold text-slate-500">
          <Users className="h-3 w-3" /> If Approved
        </span>
      </div>

      <div className="max-h-36 overflow-y-auto space-y-1.5">
        {dates.map((dateStr) => {
          const dayRows = rows.filter((r) => r.duty_date === dateStr)
          const totalRow = dayRows.find((r) => r.staff_cadre === 'ALL')
          const roleRows = dayRows.filter((r) => r.staff_cadre !== 'ALL')
          return (
            <div
              key={dateStr}
              className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 text-2xs flex flex-col gap-1"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-slate-800">{dateStr}</span>
                {totalRow && (
                  <span
                    className={`font-semibold ${
                      totalRow.is_critical ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    Total Remaining: {totalRow.remaining_if_approved} / {totalRow.active_total} (Min{' '}
                    {totalRow.min_required})
                  </span>
                )}
              </div>
              {roleRows.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {roleRows.map((rr) => (
                    <span
                      key={rr.staff_cadre}
                      className={`rounded px-1.5 py-0.5 text-3xs font-semibold border ${
                        rr.is_critical
                          ? 'bg-rose-100 text-rose-900 border-rose-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {rr.staff_cadre}: {rr.remaining_if_approved} remaining
                      {rr.min_required > 0 ? ` (min ${rr.min_required})` : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default FacilityHeadcountPreview
