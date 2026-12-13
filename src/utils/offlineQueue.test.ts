import { describe, it, expect, beforeEach } from 'vitest'
import {
  enqueueOfflineLeave,
  getOfflineLeaveQueue,
  removeOfflineLeaveItem,
  clearOfflineLeaveQueue,
  syncOfflineLeaveQueue,
} from './offlineQueue'

describe('offlineQueue utilities', () => {
  beforeEach(() => {
    clearOfflineLeaveQueue()
  })

  it('queues, lists, and removes offline leave applications', () => {
    const item = enqueueOfflineLeave(
      {
        user_id: 'u-1',
        employee_name: 'Juan Dela Cruz',
        leave_type: 'VL',
        start_date: '2026-12-20',
        end_date: '2026-12-21',
        total_days: 2,
        status: 'SUBMITTED',
      },
      {
        employeeName: 'Juan Dela Cruz',
        leaveType: 'VL',
        startDate: '2026-12-20',
        endDate: '2026-12-21',
        workingDays: 2,
      }
    )

    expect(getOfflineLeaveQueue()).toHaveLength(1)
    expect(getOfflineLeaveQueue()[0].localId).toBe(item.localId)

    removeOfflineLeaveItem(item.localId)
    expect(getOfflineLeaveQueue()).toHaveLength(0)
  })

  it('syncs queued items on reconnect and preserves failed ones', async () => {
    enqueueOfflineLeave(
      {
        user_id: 'u-1',
        leave_type: 'VL',
        start_date: '2026-12-20',
        end_date: '2026-12-20',
        status: 'SUBMITTED',
      },
      { employeeName: 'First', leaveType: 'VL', startDate: '2026-12-20', endDate: '2026-12-20', workingDays: 1 }
    )
    enqueueOfflineLeave(
      {
        user_id: 'u-1',
        leave_type: 'SL',
        start_date: '2026-12-21',
        end_date: '2026-12-21',
        status: 'SUBMITTED',
      },
      { employeeName: 'Second', leaveType: 'SL', startDate: '2026-12-21', endDate: '2026-12-21', workingDays: 1 }
    )

    let callCount = 0
    const res = await syncOfflineLeaveQueue(async () => {
      callCount++
      if (callCount === 2) {
        return { error: { message: 'Validation failed' } }
      }
      return { error: null }
    })

    expect(res.syncedCount).toBe(1)
    expect(res.failed).toHaveLength(1)
    expect(getOfflineLeaveQueue()).toHaveLength(1)
  })
})
