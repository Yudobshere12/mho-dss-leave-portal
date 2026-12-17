import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ToastProvider } from '../../context/ToastContext'
import { MyProfileScreen } from './MyProfileScreen'
import type { Database } from '../../types/database.types'

type Profile = Database['public']['Tables']['profiles']['Row']

const mockProfile: Profile = {
  id: '00000000-0000-4000-8000-000000000010',
  employee_id: 'MHO-001',
  full_name: 'Maria Santos',
  email: 'maria.santos@mho.gov.ph',
  role: 'STAFF',
  status: 'approved',
  position: 'Nurse II',
  staff_cadre: 'Nurse',
  employment_status: 'Permanent',
  barangay_id: null,
  supervisor_id: null,
  contact_number: '09171234567',
  license_number: 'PRC-RN-10293',
  license_type: 'PRC - RN (Nurse)',
  license_expiry_date: '2028-06-30',
  separation_status: 'Active',
  vacation_credits: 15,
  sick_credits: 15,
  emergency_credits: 5,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const mockRefreshProfile = vi.fn().mockResolvedValue(mockProfile)
const mockRefreshProfiles = vi.fn().mockResolvedValue(undefined)
const mockRpc = vi.fn()
let mockHomeAddress = 'Brgy. Tankulan, Manolo Fortich'

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: mockProfile.id },
    profile: mockProfile,
    refreshProfile: mockRefreshProfile,
  }),
}))

vi.mock('../../context/DevRoleContext', () => ({
  useDevRole: () => ({
    currentUser: mockProfile,
    availableProfiles: [mockProfile],
    refreshProfiles: mockRefreshProfiles,
  }),
}))

vi.mock('../../lib/barangays', () => ({
  useBarangays: () => ({ barangays: [], isLoading: false, refreshBarangays: vi.fn() }),
}))

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'employee_private_details') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({ data: { home_address: mockHomeAddress }, error: null }),
            }),
          }),
        }
      }
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }),
        }),
      }
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}))

describe('MyProfileScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHomeAddress = 'Brgy. Tankulan, Manolo Fortich'
    mockRpc.mockResolvedValue({ data: { ok: true }, error: null })
  })

  it('displays the 4 employee profile sections including MHO-001 employee ID and PRC license', async () => {
    render(
      <ToastProvider>
        <MemoryRouter>
          <MyProfileScreen />
        </MemoryRouter>
      </ToastProvider>
    )

    expect(await screen.findByText('MHO-001')).toBeInTheDocument()
    expect(screen.getByText('Maria Santos')).toBeInTheDocument()
    expect(screen.getByText(/Staff Account/i)).toBeInTheDocument()
    expect(screen.getByText('PRC-RN-10293')).toBeInTheDocument()
    expect(await screen.findByDisplayValue('Brgy. Tankulan, Manolo Fortich')).toBeInTheDocument()
  })

  it('validates contact number format before calling update_my_profile RPC', async () => {
    render(
      <ToastProvider>
        <MemoryRouter>
          <MyProfileScreen />
        </MemoryRouter>
      </ToastProvider>
    )

    const phoneInput = await screen.findByLabelText(/Contact Number/i)
    fireEvent.change(phoneInput, { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: /Save Personal Info/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/valid contact number/i)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('persists valid self-editable contact & address via update_my_profile and refreshes data', async () => {
    render(
      <ToastProvider>
        <MemoryRouter>
          <MyProfileScreen />
        </MemoryRouter>
      </ToastProvider>
    )

    const phoneInput = await screen.findByLabelText(/Contact Number/i)
    const addrInput = await screen.findByLabelText(/Home Address/i)
    fireEvent.change(phoneInput, { target: { value: '09189998877' } })
    fireEvent.change(addrInput, { target: { value: 'Brgy. Alae, Manolo Fortich' } })
    fireEvent.click(screen.getByRole('button', { name: /Save Personal Info/i }))

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith('update_my_profile', {
        p_contact_number: '09189998877',
        p_home_address: 'Brgy. Alae, Manolo Fortich',
      })
    })
    expect(mockRefreshProfile).toHaveBeenCalled()
    expect(mockRefreshProfiles).toHaveBeenCalled()
  })
})
