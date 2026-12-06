import React from 'react'
import { CheckCircle2, Clock, XCircle, Ban, FileEdit } from 'lucide-react'
import { normalizeLeaveStatus, getActingAsLabel } from '../lib/leaveStatus'
import type { Database } from '../types/database.types'

type ApprovalLog = Database['public']['Tables']['approval_logs']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

interface LeaveStatusTimelineProps {
  status: string
  recommendation?: string | null
  logs?: ApprovalLog[]
  profiles?: Profile[]
}

export const LeaveStatusTimeline: React.FC<LeaveStatusTimelineProps> = ({
  status,
  recommendation,
  logs = [],
  profiles = [],
}) => {
  const norm = normalizeLeaveStatus(status)
  const isCancelled = norm === 'CANCELLED'
  const isDisapproved = norm === 'DISAPPROVED'
  const isApproved = norm === 'APPROVED'
  const isNotRecommended = norm === 'NOT_RECOMMENDED' || recommendation === 'for_disapproval'

  const steps = [
    {
      key: 'DRAFT',
      label: 'Draft',
      done: norm !== 'DRAFT',
      active: norm === 'DRAFT',
    },
    {
      key: 'SUBMITTED',
      label: 'Submitted',
      done: ['RECOMMENDED', 'NOT_RECOMMENDED', 'APPROVED', 'DISAPPROVED'].includes(norm),
      active: norm === 'SUBMITTED',
    },
    {
      key: 'RECOMMENDATION',
      label: isNotRecommended ? 'Not Recommended' : 'Recommended',
      done: ['APPROVED', 'DISAPPROVED'].includes(norm),
      active: norm === 'RECOMMENDED' || norm === 'NOT_RECOMMENDED',
      warning: isNotRecommended,
    },
    {
      key: 'FINAL',
      label: isDisapproved ? 'Disapproved' : isCancelled ? 'Cancelled' : 'Approved',
      done: isApproved,
      active: isDisapproved || isCancelled,
      rejected: isDisapproved,
      cancelled: isCancelled,
    },
  ]

  const resolveActorName = (actorId: string | null) => {
    if (!actorId) return 'System'
    return profiles.find((p) => p.id === actorId)?.full_name || `${actorId.slice(0, 8)}...`
  }

  return (
    <div className="space-y-4">
      {/* Visual Stepper */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {steps.map((step, idx) => {
          let pillClass = 'border-slate-200 bg-slate-50 text-slate-400'
          let icon = <Clock className="h-3.5 w-3.5 shrink-0" />

          if (step.rejected) {
            pillClass = 'border-red-300 bg-red-50 text-red-800'
            icon = <XCircle className="h-3.5 w-3.5 text-red-600 shrink-0" />
          } else if (step.cancelled) {
            pillClass = 'border-slate-300 bg-slate-200 text-slate-700'
            icon = <Ban className="h-3.5 w-3.5 text-slate-600 shrink-0" />
          } else if (step.done) {
            pillClass = step.warning
              ? 'border-orange-200 bg-orange-50 text-orange-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            icon = step.warning ? (
              <XCircle className="h-3.5 w-3.5 text-orange-600 shrink-0" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            )
          } else if (step.active) {
            pillClass = step.warning
              ? 'border-orange-300 bg-orange-50 text-orange-900 ring-1 ring-orange-200'
              : 'border-teal-300 bg-teal-50 text-teal-900 ring-1 ring-teal-200'
            icon =
              step.key === 'DRAFT' ? (
                <FileEdit className="h-3.5 w-3.5 text-slate-600 shrink-0" />
              ) : (
                <Clock className="h-3.5 w-3.5 text-teal-700 shrink-0" />
              )
          }

          return (
            <div
              key={step.key}
              className={`rounded-xl border px-3 py-2 flex items-center gap-2 text-2xs font-bold ${pillClass}`}
            >
              {icon}
              <div className="min-w-0">
                <div className="text-3xs opacity-70 uppercase">Step {idx + 1}</div>
                <div className="truncate">{step.label}</div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Approval Logs History */}
      {logs.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
          <div className="text-3xs font-bold uppercase tracking-wider text-slate-500">
            Approval Action Log
          </div>
          <div className="space-y-2">
            {logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 rounded-lg bg-white border border-slate-200 px-3 py-2 text-2xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-slate-900">{log.action}</span>
                    <span className="text-slate-400">&bull;</span>
                    <span className="font-semibold text-teal-800">
                      {resolveActorName(log.actor_id)}
                    </span>
                    <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-3xs font-semibold text-slate-600">
                      {getActingAsLabel(log.acting_as)}
                    </span>
                  </div>
                  {log.remarks && (
                    <div className="text-slate-600 italic">&ldquo;{log.remarks}&rdquo;</div>
                  )}
                </div>
                <div className="text-3xs font-mono text-slate-400 shrink-0">
                  {new Date(log.timestamp).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
