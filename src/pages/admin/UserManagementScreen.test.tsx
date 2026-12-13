import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ToastProvider } from '../../context/ToastContext'
import { UserManagementScreen } from './UserManagementScreen'
import type { Database } from '../../types/database.types'

type Profile = Database['public']['Tables']['profiles']['Row']

const BARANGAY_ALAE_ID = '11111111-1111-4111-8111-111111111102'

const mockAdminProfile: Profile = {
  id: '00000000-0000-4000-8000-000000000001',
  full_name: 'Admin User',
  email: 'admin@mho.com',
  role: 'MHO_ADMIN',
  status: 'approved',
  position: 'Administrative Officer V',
  barangay_id: null,
  vacation_credits: 15,
  sick_credits: 15,
  emergency_credits: 5,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const mockStaffProfile: Profile = {
  id: '00000000-0000-4000-8000-000000000002',
  full_name: 'Staff Member',
  email: 'staff@mho.com',
  role: 'STAFF',
  status: 'approved',
  position: 'Nurse II',
  barangay_id: null,
  vacation_credits: 15,
  sick_credits: 15,
  emergency_credits: 5,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

let mockAuthRole: 'MHO_ADMIN' | 'MHO_HEAD' | 'STAFF' = 'MHO_ADMIN'
const mockRefreshProfiles = vi.fn().mockResolvedValue(undefined)
const mockRefreshProfile = vi.fn().mockResolvedValue(null)

let mockProfilesRows: Profile[] = []
let mockProfileUpdateResult: { data: Profile | null; error: { message: string } | null } = {
  data: null,
  error: null,
}

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: mockAdminProfile.id },
    role: mockAuthRole,
    refreshProfile: mockRefreshProfile,
  }),
}))

vi.mock('../../context/DevRoleContext', () => ({
  useDevRole: () => ({
    currentUser: { ...mockAdminProfile, role: mockAuthRole },
    availableProfiles: mockProfilesRows,
    refreshProfiles: mockRefreshProfiles,
  }),
}))

vi.mock('../../lib/barangays', async () => {
  const actual = await vi.importActual<typeof import('../../lib/barangays')>('../../lib/barangays')
  return {
    ...actual,
    useBarangays: () => ({
      barangays: [
        { id: BARANGAY_ALAE_ID, name: 'Alae', municipality: 'Manolo Fortich' },
      ],
      isLoading: false,
      refreshBarangays: vi.fn(),
    }),
  }
})

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: mockProfilesRows, error: null }),
          }),
          update: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: () => Promise.resolve(mockProfileUpdateResult),
              }),
            }),
          }),
        }
      }
      if (table === 'leave_balances') {
        return {
          update: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: () => Promise.resolve({ data: { user_id: mockStaffProfile.id }, error: null }),
              }),
            }),
          }),
        }
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      }
    },
  },
}))

function renderScreen() {
  const qc = new QueryClient()
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter>
          <UserManagementScreen />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

describe('UserManagementScreen barangay persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthRole = 'MHO_ADMIN'
    mockProfilesRows = [mockAdminProfile, { ...mockStaffProfile }]
    mockProfileUpdateResult = { data: null, error: null }
  })

  it('shows explicit error and never false success when 0 rows updated (RLS blocked)', async () => {
    renderScreen()

    fireEvent.click(await screen.findByRole('button', { name: /All Registered Users/i }))
    const editButtons = await screen.findAllByRole('button', { name: /Edit/i })
    fireEvent.click(editButtons[1])

    const barangaySelect = screen.getByDisplayValue('Unassigned / Central MHO')
    fireEvent.change(barangaySelect, { target: { value: BARANGAY_ALAE_ID } })
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/0 rows modified/i)
    })
    expect(screen.queryByText(/updated successfully/i)).toBeNull()
    expect(mockRefreshProfiles).not.toHaveBeenCalled()
  })

  it('updates UI, refreshes caches, and displays assigned barangay when DB confirms update', async () => {
    const updatedRow: Profile = { ...mockStaffProfile, barangay_id: BARANGAY_ALAE_ID }
    mockProfileUpdateResult = { data: updatedRow, error: null }

    renderScreen()

    fireEvent.click(await screen.findByRole('button', { name: /All Registered Users/i }))
    const editButtons = await screen.findAllByRole('button', { name: /Edit/i })
    fireEvent.click(editButtons[1])

    const barangaySelect = screen.getByDisplayValue('Unassigned / Central MHO')
    fireEvent.change(barangaySelect, { target: { value: BARANGAY_ALAE_ID } })
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }))

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/updated successfully/i)
    })
    expect(mockRefreshProfiles).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Alae')).toBeInTheDocument()
  })

  it('blocks STAFF role from accessing UserManagementScreen', () => {
    mockAuthRole = 'STAFF'
    renderScreen()
    expect(screen.getByText(/Not Authorized/i)).toBeInTheDocument()
  })
})
