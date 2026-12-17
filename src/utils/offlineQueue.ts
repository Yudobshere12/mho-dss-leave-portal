import { useEffect, useState } from 'react'
import type { Database } from '../types/database.types'

type LeaveInsert = Database['public']['Tables']['leave_applications']['Insert']

export interface QueuedOfflineLeave {
  localId: string
  queuedAt: string
  payload: LeaveInsert
  summary: {
    employeeName: string
    leaveType: string
    startDate: string
    endDate: string
    workingDays: number
  }
}

const OFFLINE_QUEUE_STORAGE_KEY = 'mho_offline_leave_queue_v1'

const DISALLOWED_OFFLINE_PII_KEYS = [
  'contact_number',
  'email',
  'home_address',
  'date_of_birth',
  'license_number',
  'monthly_salary',
  'password',
  'token',
] as const

/** Strip extra confidential fields before persisting offline queue items in localStorage. */
export function sanitizeOfflineLeavePayload(payload: LeaveInsert): LeaveInsert {
  const sanitized = { ...(payload as unknown as Record<string, unknown>) }
  for (const key of DISALLOWED_OFFLINE_PII_KEYS) {
    delete sanitized[key]
  }
  return sanitized as unknown as LeaveInsert
}

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    return null
  }
  return null
}

export function getOfflineLeaveQueue(): QueuedOfflineLeave[] {
  const storage = safeStorage()
  if (!storage) return []
  try {
    const raw = storage.getItem(OFFLINE_QUEUE_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as QueuedOfflineLeave[]) : []
  } catch {
    return []
  }
}

export function enqueueOfflineLeave(
  payload: LeaveInsert,
  summary: QueuedOfflineLeave['summary']
): QueuedOfflineLeave {
  const queue = getOfflineLeaveQueue()
  const item: QueuedOfflineLeave = {
    localId: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    queuedAt: new Date().toISOString(),
    payload: sanitizeOfflineLeavePayload(payload),
    summary,
  }
  const next = [item, ...queue]
  safeStorage()?.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(next))
  return item
}

export function removeOfflineLeaveItem(localId: string): QueuedOfflineLeave[] {
  const next = getOfflineLeaveQueue().filter((item) => item.localId !== localId)
  safeStorage()?.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(next))
  return next
}

export function clearOfflineLeaveQueue(): void {
  safeStorage()?.removeItem(OFFLINE_QUEUE_STORAGE_KEY)
}

export async function syncOfflineLeaveQueue(
  submitFn: (payload: LeaveInsert) => Promise<{ error: { message: string } | null }>
): Promise<{ syncedCount: number; failed: Array<{ item: QueuedOfflineLeave; error: string }> }> {
  const queue = getOfflineLeaveQueue()
  let syncedCount = 0
  const failed: Array<{ item: QueuedOfflineLeave; error: string }> = []

  // Process oldest-first so control numbers preserve chronological order
  for (const item of [...queue].reverse()) {
    try {
      const { error } = await submitFn(item.payload)
      if (error) {
        failed.push({ item, error: error.message })
      } else {
        removeOfflineLeaveItem(item.localId)
        syncedCount++
      }
    } catch (err) {
      failed.push({ item, error: err instanceof Error ? err.message : String(err) })
    }
  }

  return { syncedCount, failed }
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )

  useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  return isOnline
}
