import React, { useMemo, useState } from 'react'
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  ShieldAlert,
  Trash2,
  X,
  Loader2,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useToast } from '../context/ToastContext'
import { getErrorMessage } from '../lib/messages'
import {
  findBlackoutOverlaps,
  getCalendarMonthGrid,
  isDateInRange,
  type BlackoutPeriodLike,
} from '../utils/calendarUtils'
import { Modal } from './Modal'
import type { Database } from '../types/database.types'

type MhoEvent = Database['public']['Tables']['mho_events']['Row']
type PeakBlackout = Database['public']['Tables']['peak_blackout_periods']['Row']

interface EventCalendarPanelProps {
  events: MhoEvent[]
  blackoutPeriods: PeakBlackout[]
  canManage: boolean
  userId: string
  onRefresh: () => void | Promise<void>
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

export const EventCalendarPanel: React.FC<EventCalendarPanelProps> = ({
  events,
  blackoutPeriods,
  canManage,
  userId,
  onRefresh,
}) => {
  const { showToast } = useToast()
  const [cursor, setCursor] = useState(() => new Date())
  const year = cursor.getFullYear()
  const month = cursor.getMonth()
  const weeks = useMemo(() => getCalendarMonthGrid(year, month), [year, month])

  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [blackoutModalOpen, setBlackoutModalOpen] = useState(false)
  const [isBusy, setIsBusy] = useState(false)

  // Event form
  const [evTitle, setEvTitle] = useState('')
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [evEndDate, setEvEndDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [evType, setEvType] = useState<'EVENT' | 'HOLIDAY' | 'CAMPAIGN' | 'MEETING'>('EVENT')
  const [evDesc, setEvDesc] = useState('')

  // Blackout form
  const [blkName, setBlkName] = useState('')
  const [blkStart, setBlkStart] = useState(() => new Date().toISOString().slice(0, 10))
  const [blkEnd, setBlkEnd] = useState(() => new Date().toISOString().slice(0, 10))
  const [blkMode, setBlkMode] = useState<'hard_block' | 'warn_only'>('hard_block')
  const [blkYearly, setBlkYearly] = useState(true)
  const [blkExempt, setBlkExempt] = useState('SL, ML, PL, SLBW, VAWC, CALAMITY')

  const monthBlackouts = useMemo(() => {
    const startStr = `${year}-${String(month + 1).padStart(2, '0')}-01`
    const lastDay = new Date(year, month + 1, 0).getDate()
    const endStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    return findBlackoutOverlaps(
      startStr,
      endStr,
      '__NONE__',
      blackoutPeriods as unknown as BlackoutPeriodLike[]
    )
  }, [blackoutPeriods, year, month])

  const monthEvents = useMemo(() => {
    const startStr = `${year}-${String(month + 1).padStart(2, '0')}-01`
    const lastDay = new Date(year, month + 1, 0).getDate()
    const endStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    return events.filter((e) => e.event_date <= endStr && e.end_date >= startStr)
  }, [events, year, month])

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!evTitle.trim()) {
      showToast({ type: 'error', message: 'Event title is required.' })
      return
    }
    if (evEndDate < evDate) {
      showToast({ type: 'error', message: 'End date cannot precede start date.' })
      return
    }
    setIsBusy(true)
    try {
      const { error } = await supabase.from('mho_events').insert({
        title: evTitle.trim(),
        event_date: evDate,
        end_date: evEndDate,
        event_type: evType,
        description: evDesc.trim() || null,
        created_by: userId,
      })
      if (error) throw error
      showToast({ type: 'success', message: `Added event "${evTitle.trim()}".` })
      setEvTitle('')
      setEvDesc('')
      setEventModalOpen(false)
      await onRefresh()
    } catch (err) {
      showToast({ type: 'error', message: getErrorMessage(err) })
    } finally {
      setIsBusy(false)
    }
  }

  const handleCreateBlackout = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!blkName.trim()) {
      showToast({ type: 'error', message: 'Peak / blackout period name is required.' })
      return
    }
    if (blkEnd < blkStart) {
      showToast({ type: 'error', message: 'End date cannot precede start date.' })
      return
    }
    setIsBusy(true)
    try {
      const exempt = blkExempt
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
      const { error } = await supabase.from('peak_blackout_periods').insert({
        name: blkName.trim(),
        start_date: blkStart,
        end_date: blkEnd,
        mode: blkMode,
        repeats_yearly: blkYearly,
        exempt_leave_types: exempt,
        is_active: true,
        created_by: userId,
      })
      if (error) throw error
      showToast({ type: 'success', message: `Saved peak/blackout period "${blkName.trim()}".` })
      setBlkName('')
      setBlackoutModalOpen(false)
      await onRefresh()
    } catch (err) {
      showToast({ type: 'error', message: getErrorMessage(err) })
    } finally {
      setIsBusy(false)
    }
  }

  const handleDeleteEvent = async (id: number) => {
    try {
      const { error } = await supabase.from('mho_events').delete().eq('id', id)
      if (error) throw error
      showToast({ type: 'success', message: 'Event removed.' })
      await onRefresh()
    } catch (err) {
      showToast({ type: 'error', message: getErrorMessage(err) })
    }
  }

  const handleDeleteBlackout = async (id: number) => {
    try {
      const { error } = await supabase.from('peak_blackout_periods').delete().eq('id', id)
      if (error) throw error
      showToast({ type: 'success', message: 'Peak / blackout period removed.' })
      await onRefresh()
    } catch (err) {
      showToast({ type: 'error', message: getErrorMessage(err) })
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <h2 className="type-section-title text-slate-900">
            Monthly MHO Events &amp; Peak / Blackout Calendar
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setCursor(new Date(year, month - 1, 1))}
              aria-label="Previous calendar month"
              className="p-1 text-slate-600 hover:bg-white rounded-md"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-2 font-bold text-slate-800">
              {MONTHS[month]} {year}
            </span>
            <button
              type="button"
              onClick={() => setCursor(new Date(year, month + 1, 1))}
              aria-label="Next calendar month"
              className="p-1 text-slate-600 hover:bg-white rounded-md"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setEventModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-3 py-1 text-2xs font-semibold text-white hover:bg-teal-800 transition-colors"
              >
                <Plus className="h-3 w-3" /> Add Event
              </button>
              <button
                type="button"
                onClick={() => setBlackoutModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-3 py-1 text-2xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors"
              >
                <ShieldAlert className="h-3 w-3" /> Peak / Blackout
              </button>
            </>
          )}
        </div>
      </div>

      {/* Calendar Legend */}
      <div className="flex flex-wrap items-center gap-3 text-3xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-teal-50 border border-teal-300" />
          MHO Activity / Event
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-rose-100 border border-rose-300" />
          Peak / Restricted Period
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-white ring-1 ring-teal-700" />
          Today
        </span>
      </div>

      {/* Blackout Banner for this month */}
      {monthBlackouts.length > 0 && (
        <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-2xs text-rose-900 space-y-1">
          <div className="font-bold flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-rose-600 shrink-0" />
            Peak / Restricted Filing Periods in {MONTHS[month]}:
          </div>
          <div className="flex flex-wrap gap-2">
            {monthBlackouts.map((b) => (
              <span
                key={`${b.periodId}-${b.occurrenceStart}`}
                className="inline-flex items-center gap-1 rounded-full bg-white border border-rose-200 px-2.5 py-0.5 font-semibold"
              >
                {b.name} ({b.occurrenceStart} &rarr; {b.occurrenceEnd}) &bull;{' '}
                {b.mode === 'hard_block' ? 'Restricted' : 'Peak Warning'}
                {canManage && (
                  <button
                    type="button"
                    aria-label={`Remove ${b.name}`}
                    onClick={() => void handleDeleteBlackout(b.periodId)}
                    className="ml-1 text-rose-500 hover:text-rose-800"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Compact Responsive Grid (fits 320px through 1920px cleanly) */}
      <div className="overflow-x-auto">
        <div className="min-w-[280px] rounded-xl border border-slate-200 overflow-hidden">
          <div className="grid grid-cols-7 bg-slate-50 border-b border-slate-200 text-center text-3xs font-bold uppercase text-slate-500">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
              <div key={i} className="py-1.5">
                {d}
              </div>
            ))}
          </div>
          <div className="divide-y divide-slate-100">
            {weeks.map((week, wIdx) => (
              <div key={wIdx} className="grid grid-cols-7 divide-x divide-slate-100">
                {week.days.map((day) => {
                  const dayEvents = events.filter((ev) =>
                    isDateInRange(day.dateString, ev.event_date, ev.end_date)
                  )
                  const dayBlackouts = findBlackoutOverlaps(
                    day.dateString,
                    day.dateString,
                    '__NONE__',
                    blackoutPeriods as unknown as BlackoutPeriodLike[]
                  )
                  const isBlackout = dayBlackouts.length > 0 && day.isCurrentMonth
                  return (
                    <div
                      key={day.dateString}
                      title={[
                        ...dayBlackouts.map((b) => `Peak/Blackout: ${b.name}`),
                        ...dayEvents.map((e) => `${e.event_type}: ${e.title}`),
                      ].join('\n')}
                      className={`min-h-[44px] sm:min-h-[58px] p-1 text-3xs ${
                        !day.isCurrentMonth
                          ? 'bg-slate-50/50 text-slate-300'
                          : isBlackout
                          ? 'bg-rose-50/80 text-rose-900'
                          : 'bg-white text-slate-700'
                      } ${day.isToday ? 'ring-1 ring-inset ring-teal-700 font-bold' : ''}`}
                    >
                      <div className="flex items-center justify-between">
                        <span>{day.dayNumber}</span>
                        {isBlackout && (
                          <span className="h-1.5 w-1.5 rounded-full bg-rose-600 shrink-0" />
                        )}
                      </div>
                      <div className="mt-0.5 space-y-0.5">
                        {dayEvents.slice(0, 1).map((ev) => (
                          <div
                            key={ev.id}
                            className="truncate rounded bg-teal-50 border border-teal-200 px-1 text-[9px] font-semibold text-teal-900"
                          >
                            {ev.title}
                          </div>
                        ))}
                        {dayEvents.length > 1 && (
                          <div className="text-[9px] font-bold text-teal-700">
                            +{dayEvents.length - 1}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Month Event List */}
      {monthEvents.length > 0 && (
        <ul className="space-y-1.5 text-2xs">
          {monthEvents.map((ev) => (
            <li
              key={ev.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5"
            >
              <div className="min-w-0">
                <span className="font-bold text-slate-900">{ev.title}</span>{' '}
                <span className="text-slate-500 font-mono">
                  ({ev.event_date === ev.end_date ? ev.event_date : `${ev.event_date} – ${ev.end_date}`})
                </span>
              </div>
              {canManage && (
                <button
                  type="button"
                  aria-label={`Delete ${ev.title}`}
                  onClick={() => void handleDeleteEvent(ev.id)}
                  className="text-slate-400 hover:text-rose-600 shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Add Event Modal */}
      <Modal
        isOpen={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        title="Add MHO Calendar Event"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreateEvent} className="p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 className="font-display font-bold text-base text-slate-900">Add MHO Calendar Event</h3>
            <button type="button" onClick={() => setEventModalOpen(false)} aria-label="Close">
              <X className="h-4 w-4 text-slate-400" />
            </button>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Title *</label>
            <input
              type="text"
              value={evTitle}
              onChange={(e) => setEvTitle(e.target.value)}
              placeholder="e.g. Municipal Vaccination Campaign"
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                value={evEndDate}
                onChange={(e) => setEvEndDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Event Category</label>
            <select
              value={evType}
              onChange={(e) => setEvType(e.target.value as MhoEvent['event_type'])}
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            >
              <option value="EVENT">General MHO Event</option>
              <option value="CAMPAIGN">Health Campaign</option>
              <option value="HOLIDAY">Local / Special Holiday</option>
              <option value="MEETING">Staff Meeting / Training</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Description</label>
            <textarea
              rows={2}
              value={evDesc}
              onChange={(e) => setEvDesc(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEventModalOpen(false)}
              className="rounded-full border border-slate-300 px-4 py-1.5 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white"
            >
              {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Event
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Peak / Blackout Period Modal */}
      <Modal
        isOpen={blackoutModalOpen}
        onClose={() => setBlackoutModalOpen(false)}
        title="Configure Peak / Blackout Period"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreateBlackout} className="p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 className="font-display font-bold text-base text-slate-900">
              Configure Peak / Blackout Period
            </h3>
            <button type="button" onClick={() => setBlackoutModalOpen(false)} aria-label="Close">
              <X className="h-4 w-4 text-slate-400" />
            </button>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Period Name *</label>
            <input
              type="text"
              value={blkName}
              onChange={(e) => setBlkName(e.target.value)}
              placeholder="e.g. National Immunization Peak Week"
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={blkStart}
                onChange={(e) => setBlkStart(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                value={blkEnd}
                onChange={(e) => setBlkEnd(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Rule Mode</label>
              <select
                value={blkMode}
                onChange={(e) => setBlkMode(e.target.value as 'hard_block' | 'warn_only')}
                className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
              >
                <option value="hard_block">Hard Block Filing</option>
                <option value="warn_only">Peak Warning Only</option>
              </select>
            </div>
            <label className="flex items-center gap-2 pt-5 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={blkYearly}
                onChange={(e) => setBlkYearly(e.target.checked)}
                className="accent-teal-700"
              />
              Repeats Yearly
            </label>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Exempt Leave Codes</label>
            <input
              type="text"
              value={blkExempt}
              onChange={(e) => setBlkExempt(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBlackoutModalOpen(false)}
              className="rounded-full border border-slate-300 px-4 py-1.5 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white"
            >
              {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Period
            </button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

export default EventCalendarPanel
