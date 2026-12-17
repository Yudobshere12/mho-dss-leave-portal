import type { UserRole } from '../types/database.types'

export const USER_ROLES = {
  STAFF: 'STAFF',
  MHO_ADMIN: 'MHO_ADMIN',
  MHO_HEAD: 'MHO_HEAD',
} as const satisfies Record<string, UserRole>

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  STAFF: 'Staff',
  MHO_ADMIN: 'MHO Admin',
  MHO_HEAD: 'MHO Head',
}

export type AppRoute =
  | '/dashboard'
  | '/profile'
  | '/leaves/apply'
  | '/admin/leaves/file'
  | '/approvals'
  | '/admin/leaves'
  | '/admin/personnel'
  | '/admin/personnel-by-barangay'
  | '/admin/delegation'
  | '/admin/users'
  | '/reports/audit-logs'

export type AppAction =
  | 'leave:file_self'
  | 'leave:file_on_behalf'
  | 'leave:approve_reject'
  | 'leave:export'
  | 'personnel:manage'
  | 'users:manage'
  | 'dashboard:view_aggregate'
  | 'dashboard:quick_actions'

export interface RolePermissions {
  routes: AppRoute[]
  actions: AppAction[]
}

export const ROLE_PERMISSIONS: Record<UserRole, RolePermissions> = {
  STAFF: {
    routes: ['/dashboard', '/profile', '/leaves/apply'],
    actions: ['leave:file_self'],
  },
  MHO_ADMIN: {
    routes: [
      '/dashboard',
      '/profile',
      '/leaves/apply',
      '/admin/leaves/file',
      '/admin/leaves',
      '/admin/personnel',
      '/admin/personnel-by-barangay',
      '/admin/delegation',
      '/admin/users',
    ],
    actions: [
      'leave:file_self',
      'leave:file_on_behalf',
      'leave:export',
      'personnel:manage',
      'users:manage',
      'dashboard:view_aggregate',
      'dashboard:quick_actions',
    ],
  },
  MHO_HEAD: {
    routes: [
      '/dashboard',
      '/profile',
      '/leaves/apply',
      '/approvals',
      '/admin/leaves',
      '/admin/personnel',
      '/admin/personnel-by-barangay',
      '/admin/delegation',
      '/reports/audit-logs',
    ],
    actions: [
      'leave:file_self',
      'leave:approve_reject',
      'leave:export',
      'dashboard:view_aggregate',
      'dashboard:quick_actions',
    ],
  },
}

export function isRouteAllowed(role: UserRole | null | undefined, route: string): boolean {
  if (!role) return false
  const perms = ROLE_PERMISSIONS[role]
  if (!perms) return false
  return perms.routes.includes(route as AppRoute)
}

export function isActionAllowed(role: UserRole | null | undefined, action: AppAction): boolean {
  if (!role) return false
  const perms = ROLE_PERMISSIONS[role]
  if (!perms) return false
  return perms.actions.includes(action)
}
