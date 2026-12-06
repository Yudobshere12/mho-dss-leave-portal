import React from 'react'
import { useDevRole } from '../context/DevRoleContext'
import { useAuth } from '../context/AuthContext'
import { useApprovalAuthority } from '../lib/leaveStatus'
import { UserCheck, Menu, User, Shield } from 'lucide-react'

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

      <div className="flex items-center gap-4">
        {/* User profile info */}
        <div className="flex items-center gap-2.5">
          <div className="hidden text-right md:block">
            <div className="text-xs font-semibold text-slate-800">{currentUser.full_name}</div>
            <div className="text-2xs text-slate-500">{currentUser.position || currentUser.email}</div>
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
        </div>
      </div>
    </header>
  )
}

export default Header
