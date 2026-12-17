import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDevRole } from '../context/DevRoleContext'
import { useAuth } from '../context/AuthContext'
import { useApprovalAuthority } from '../lib/leaveStatus'
import { supabase } from '../lib/supabase'
import { UserCheck, Menu, User, Shield, Bell, Check } from 'lucide-react'
import type { Database } from '../types/database.types'

type AppNotification = Database['public']['Tables']['notifications']['Row']

interface HeaderProps {
  onToggleSidebar?: () => void
}

export const Header: React.FC<HeaderProps> = ({ onToggleSidebar }) => {
  const { currentUser, availableProfiles } = useDevRole()
  const { user: authUser, role: authRole } = useAuth()
  const activeUserId = authUser?.id || currentUser.id
  const activeRole = authRole || currentUser.role
  const { isActiveDelegate, isSupervisor } = useApprovalAuthority(
    activeUserId,
    activeRole,
    availableProfiles
  )

  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [notifOpen, setNotifOpen] = useState(false)

  useEffect(() => {
    let mounted = true
    async function syncAlerts() {
      if (!authUser?.id) return
      try {
        if (activeRole === 'MHO_ADMIN' || activeRole === 'MHO_HEAD') {
          await supabase.rpc('run_daily_workforce_maintenance')
        }
        const { data, error } = await supabase
          .from('notifications')
          .select('*')
          .eq('user_id', activeUserId)
          .order('created_at', { ascending: false })
          .limit(15)
        if (!error && Array.isArray(data) && mounted) {
          setNotifications(data)
        }
      } catch {
        // Ignore in offline / mock test contexts
      }
    }
    void syncAlerts()
    return () => {
      mounted = false
    }
  }, [authUser?.id, activeUserId, activeRole])

  const unreadCount = notifications.filter((n) => !n.is_read).length

  const markNotificationRead = async (id: number) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)))
    try {
      await supabase.from('notifications').update({ is_read: true }).eq('id', id)
    } catch {
      // Ignore in test environments
    }
  }

  const getRoleBadgeColor = (role: string) => {
    switch (role) {
      case 'MHO_HEAD':
        return 'bg-teal-50 text-teal-800 border-teal-200'
      case 'MHO_ADMIN':
        return 'bg-teal-100 text-teal-900 border-teal-300'
      default:
        return 'bg-slate-100 text-slate-800 border-slate-200'
    }
  }

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-slate-200 bg-white px-4 md:px-8 shadow-xs">
      <div className="flex items-center gap-3">
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            className="lg:hidden rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700 min-h-[44px] min-w-[44px] flex items-center justify-center"
            aria-label="Open sidebar"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}

        {/* Current Active Role Badge */}
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getRoleBadgeColor(
            activeRole
          )}`}
        >
          <UserCheck className="h-3.5 w-3.5" />
          {activeRole}
        </span>

        {isActiveDelegate && (
          <span className="inline-flex items-center gap-1 rounded-full bg-teal-700 text-white px-2.5 py-0.5 text-2xs font-bold shadow-2xs">
            <Shield className="h-3 w-3" />
            Acting MHO Head / OIC
          </span>
        )}

        {isSupervisor && activeRole !== 'MHO_HEAD' && (
          <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 px-2.5 py-0.5 text-2xs font-semibold">
            Direct Supervisor
          </span>
        )}
      </div>

      <div className="flex items-center gap-3">
        {/* Notifications Bell */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setNotifOpen((prev) => !prev)}
            aria-label="Notifications"
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-teal-800 transition-colors"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-3xs font-extrabold text-white">
                {unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-2xl border border-slate-200 bg-white shadow-xl z-50 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 bg-slate-50">
                <span className="text-xs font-bold text-slate-900">Alerts &amp; Notifications</span>
                <button
                  type="button"
                  onClick={() => setNotifOpen(false)}
                  className="text-2xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  Close
                </button>
              </div>
              {notifications.length === 0 ? (
                <div className="p-4 text-center text-2xs text-slate-500">
                  No new license or workforce alerts.
                </div>
              ) : (
                <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                  {notifications.map((n) => (
                    <li
                      key={n.id}
                      className={`p-3 text-xs ${n.is_read ? 'bg-white' : 'bg-amber-50/50'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-slate-900">{n.title}</div>
                        {!n.is_read && (
                          <button
                            type="button"
                            onClick={() => void markNotificationRead(n.id)}
                            className="inline-flex items-center gap-0.5 text-3xs font-semibold text-teal-700 hover:underline shrink-0"
                          >
                            <Check className="h-3 w-3" /> Read
                          </button>
                        )}
                      </div>
                      <p className="text-2xs text-slate-600 mt-0.5 leading-snug">{n.message}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* User profile info */}
        <Link
          to="/profile"
          className="flex items-center gap-2.5 rounded-xl px-2 py-1 hover:bg-slate-50 transition-colors"
          title="Open My Profile"
        >
          <div className="hidden text-right md:block">
            <div className="text-xs font-semibold text-slate-800">{currentUser.full_name}</div>
            <div className="text-2xs text-slate-500">
              {currentUser.employee_id ? `${currentUser.employee_id} · ` : ''}
              {currentUser.position || currentUser.email}
            </div>
          </div>
          <div
            className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-50 text-teal-700 border border-teal-200 font-bold text-xs"
            title={currentUser.full_name}
          >
            {currentUser.full_name
              .split(' ')
              .map((n) => n[0])
              .join('')
              .slice(0, 2)
              .toUpperCase() || <User className="h-4 w-4" />}
          </div>
        </Link>
      </div>
    </header>
  )
}

export default Header
