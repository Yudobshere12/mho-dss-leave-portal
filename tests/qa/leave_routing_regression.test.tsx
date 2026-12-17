import React from 'react'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ToastProvider } from '../../src/context/ToastContext'
import { DevRoleProvider } from '../../src/context/DevRoleContext'
import { LeaveFilingPage } from '../../src/pages/leaves/LeaveFilingPage'
import { ApprovalQueueScreen } from '../../src/pages/leaves/ApprovalQueueScreen'
import { ExecutiveDashboard } from '../../src/pages/dashboard/ExecutiveDashboard'
import type { Database } from '../../src/types/database.types'

type Profile = Database['public']['Tables']['profiles']['Row']

const HEAD_ID = '10000000-0000-4000-8000-000000000001'
const ADMIN_ID = '10000000-0000-4000-8000-000000000002'
const SUP_ID = '10000000-0000-4000-8000-000000000003'
const STAFF_SUP_ID = '10000000-0000-4000-8000-000000000004'
const STAFF_NOSUP_ID = '10000000-0000-4000-8000-000000000005'
const TERM_ID = '10000000-0000-4000-8000-000000000006'
const PEND_ID = '10000000-0000-4000-8000-000000000007'

const makeProfile = (overrides: Partial<Profile>): Profile => ({
  id: STAFF_SUP_ID,
  full_name: 'Default User',
  email: 'user@mho.local',
  role: 'STAFF',
  status: 'approved',
  position: 'Nurse II',
  staff_cadre: 'Nurse',
  employment_status: 'Permanent',
  barangay_id: null,
  supervisor_id: null,
  vacation_credits: 15,
  sick_credits: 15,
  emergency_credits: 5,
  is_active: true,
  separation_status: 'Active',
  license_number: null,
  license_type: null,
  license_expiry_date: null,
  privacy_consent_at: '2026-01-01T00:00:00Z',
  privacy_consent_version: '2026-v1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

const DIRECTORY: Profile[] = [
  makeProfile({ id: HEAD_ID, full_name: 'Dr. Joanne Head', role: 'MHO_HEAD', position: 'Municipal Health Officer' }),
  makeProfile({ id: ADMIN_ID, full_name: 'Roberto Admin', role: 'MHO_ADMIN', position: 'Administrative Officer V' }),
  makeProfile({ id: SUP_ID, full_name: 'Dr. Elena Supervisor', role: 'STAFF', position: 'Rural Health Physician' }),
  makeProfile({ id: STAFF_SUP_ID, full_name: 'Juan Staff WithSup', role: 'STAFF', supervisor_id: SUP_ID }),
  makeProfile({ id: STAFF_NOSUP_ID, full_name: 'Pedro Staff NoSup', role: 'STAFF', supervisor_id: null }),
  makeProfile({ id: TERM_ID, full_name: 'Terminated Employee', role: 'STAFF', is_active: false, separation_status: 'Terminated' }),
  makeProfile({ id: PEND_ID, full_name: 'Pending Employee', role: 'STAFF', status: 'pending' }),
]

let mockAuthState: {
  user: { id: string } | null
  profile: Profile | null
  role: 'STAFF' | 'MHO_ADMIN' | 'MHO_HEAD' | null
  status: 'approved' | 'pending' | 'rejected' | null
  loading: boolean
} = {
  user: { id: HEAD_ID },
  profile: DIRECTORY[0],
  role: 'MHO_HEAD',
  status: 'approved',
  loading: false,
}

const queriedTables: string[] = []
const rpcCalls: Array<{ fn: string; args: unknown }> = []
let mockRouteCheck = { ok: true, message: 'OK', routing_stage: 'FINAL_HEAD', reviewer_name: 'MHO Head' }
let mockBlackoutPeriods: Array<Record<string, unknown>> = []
let mockLeaveApps: Array<Record<string, unknown>> = []
let mockInsertResult: { data: Array<Record<string, unknown>> | null; error: { message: string } | null } = {
  data: [
    {
      id: 99,
      control_number: 'Leave-2026-000099',
      status: 'SUBMITTED',
      user_id: STAFF_NOSUP_ID,
      leave_type: 'SL',
      start_date: '2026-12-21',
      end_date: '2026-12-21',
      working_days: 1,
      created_at: '2026-12-14T00:00:00Z',
    },
  ],
  error: null,
}

vi.mock('../../src/context/AuthContext', () => ({
  useAuth: () => ({
    ...mockAuthState,
    session: mockAuthState.user ? { user: mockAuthState.user } : null,
    refreshProfile: vi.fn().mockResolvedValue(mockAuthState.profile),
  }),
}))

function createQueryChain(table: string) {
  const filters: Record<string, unknown> = {}
  const resolveList = async () => {
    if (table === 'profiles') return { data: DIRECTORY, error: null }
    if (table === 'leave_balances') return { data: [], error: null }
    if (table === 'leave_types') {
      return {
        data: [
          { id: 1, code: 'VL', name: 'Vacation Leave', charged_to: 'VL', requires_advance_filing: true, advance_notice_days: 5, is_active: true, sort_order: 1 },
          { id: 2, code: 'SL', name: 'Sick Leave', charged_to: 'SL', requires_advance_filing: false, advance_notice_days: 0, is_active: true, sort_order: 2 },
          { id: 3, code: 'ML', name: 'Maternity Leave', charged_to: 'NONE', requires_advance_filing: false, advance_notice_days: 0, is_active: true, sort_order: 3 },
        ],
        error: null,
      }
    }
    if (table === 'leave_applications') return { data: mockLeaveApps, error: null }
    if (table === 'peak_blackout_periods') return { data: mockBlackoutPeriods, error: null }
    if (table === 'mho_events') return { data: [], error: null }
    if (table === 'facilities') return { data: [], error: null }
    if (table === 'barangays') return { data: [], error: null }
    if (table === 'approval_delegations') return { data: [], error: null }
    if (table === 'system_settings') {
      if (filters.key === 'higher_authority_user_id') {
        return { data: { value: '' }, error: null }
      }
      if (filters.key === 'min_duty_staff') {
        return { data: { value: '2' }, error: null }
      }
      return {
        data: [
          { key: 'office_name', value: 'MHO Manolo Fortich' },
          { key: 'mho_name', value: 'Dr. Joanne Head' },
          { key: 'mho_title', value: 'Municipal Health Officer' },
          { key: 'min_duty_staff', value: '5' },
          { key: 'advance_notice_days', value: '5' },
          { key: 'higher_authority_user_id', value: '' },
        ],
        error: null,
      }
    }
    if (table === 'employee_compensation') return { data: null, error: null }
    return { data: [], error: null }
  }

  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: (col: string, val: unknown) => {
      filters[col] = val
      return chain
    },
    in: () => chain,
    is: () => chain,
    lte: () => chain,
    gte: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: () => resolveList(),
    single: () => resolveList(),
    insert: () => ({
      select: async () => mockInsertResult,
    }),
    then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
      resolveList().then(resolve, reject),
  }
  return chain
}

vi.mock('../../src/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      queriedTables.push(table)
      return createQueryChain(table)
    },
    rpc: async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args })
      if (fn === 'validate_leave_submission_routing') {
        return { data: [mockRouteCheck], error: null }
      }
      if (fn === 'get_dss_recommendation') {
        return { data: [{ recommendation: 'AUTO_APPROVE_ELIGIBLE', reason: 'Eligible.' }], error: null }
      }
      return { data: [], error: null }
    },
  },
}))

function futureMondayIso() {
  const d = new Date()
  d.setDate(d.getDate() + 14)
  while (d.getDay() === 0 || d.getDay() === 6) {
    d.setDate(d.getDate() + 1)
  }
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

describe('Client Bug Regression Suite (Routing, Holidays 404, Queue & DevRoleContext)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queriedTables.length = 0
    rpcCalls.length = 0
    mockRouteCheck = { ok: true, message: 'OK', routing_stage: 'FINAL_HEAD', reviewer_name: 'MHO Head' }
    mockBlackoutPeriods = []
    mockLeaveApps = []
    mockInsertResult = {
      data: [
        {
          id: 99,
          control_number: 'Leave-2026-000099',
          status: 'SUBMITTED',
          user_id: STAFF_NOSUP_ID,
          leave_type: 'SL',
          start_date: futureMondayIso(),
          end_date: futureMondayIso(),
          working_days: 1,
          created_at: '2026-12-14T00:00:00Z',
        },
      ],
      error: null,
    }
  })

  it('DevRoleContext skips pre-login profiles fetch (eliminates unauthenticated 401) and fetches after approved auth', async () => {
    mockAuthState = { user: null, profile: null, role: null, status: null, loading: false }
    render(
      <DevRoleProvider>
        <div>Signed Out View</div>
      </DevRoleProvider>
    )
    await waitFor(() => expect(screen.getByText('Signed Out View')).toBeInTheDocument())
    expect(queriedTables.includes('profiles')).toBe(false)

    queriedTables.length = 0
    mockAuthState = { user: { id: HEAD_ID }, profile: DIRECTORY[0], role: 'MHO_HEAD', status: 'approved', loading: false }
    render(
      <DevRoleProvider>
        <div>Signed In View</div>
      </DevRoleProvider>
    )
    await waitFor(() => expect(queriedTables.includes('profiles')).toBe(true))
  })

  it('LeaveFilingPage never queries non-existent /holidays table and hides On-Behalf from MHO_HEAD', async () => {
    mockAuthState = { user: { id: HEAD_ID }, profile: DIRECTORY[0], role: 'MHO_HEAD', status: 'approved', loading: false }
    render(
      <ToastProvider>
        <DevRoleProvider>
          <MemoryRouter>
            <LeaveFilingPage />
          </MemoryRouter>
        </DevRoleProvider>
      </ToastProvider>
    )

    await waitFor(() => expect(screen.getByText('Apply for Leave')).toBeInTheDocument())
    expect(queriedTables.includes('holidays')).toBe(false)
    expect(screen.queryByRole('button', { name: /File On Behalf \/ Walk-in/i })).toBeNull()
  })

  it('MHO_ADMIN On-Behalf dropdown excludes separated/pending employees and aborts loudly if routing check fails', async () => {
    mockAuthState = { user: { id: ADMIN_ID }, profile: DIRECTORY[1], role: 'MHO_ADMIN', status: 'approved', loading: false }
    mockRouteCheck = {
      ok: false,
      message: 'No active Higher Authority or OIC delegate is configured for MHO Head leave.',
      routing_stage: 'UNROUTABLE',
      reviewer_name: null as unknown as string,
    }

    render(
      <ToastProvider>
        <DevRoleProvider>
          <MemoryRouter>
            <LeaveFilingPage />
          </MemoryRouter>
        </DevRoleProvider>
      </ToastProvider>
    )

    const onBehalfBtn = await screen.findByRole('button', { name: /File On Behalf \/ Walk-in/i })
    fireEvent.click(onBehalfBtn)

    const select = (await screen.findByLabelText(/Select Employee \*/i)) as HTMLSelectElement
    const optionsText = Array.from(select.options).map((o) => o.text)
    expect(optionsText.some((t) => t.includes('WithSup, Juan Staff'))).toBe(true)
    expect(optionsText.some((t) => t.includes('Terminated'))).toBe(false)
    expect(optionsText.some((t) => t.includes('Pending'))).toBe(false)

    // Choose Sick Leave + valid date + illness + submit -> should call validate_leave_submission_routing & fail cleanly
    const day = futureMondayIso()
    fireEvent.change(screen.getByLabelText(/6\.A Type of Leave/i), { target: { value: 'SL' } })
    fireEvent.change(screen.getByLabelText(/Specify Illness/i), { target: { value: 'Fever' } })
    fireEvent.change(screen.getByLabelText(/Start Date \*/i), { target: { value: day } })
    fireEvent.change(screen.getByLabelText(/End Date \*/i), { target: { value: day } })
    fireEvent.change(screen.getByLabelText(/Applicant Remarks \/ Notes/i), { target: { value: 'Medical rest' } })

    fireEvent.click(screen.getByRole('button', { name: /Submit Leave Application/i }))

    await waitFor(() =>
      expect(screen.getByText(/No active Higher Authority or OIC delegate is configured/i)).toBeInTheDocument()
    )
    expect(rpcCalls.some((c) => c.fn === 'validate_leave_submission_routing')).toBe(true)
  })

  it('ApprovalQueueScreen shows submitted STAFF leaves with supervisor in Stage 2 visibility panel for MHO_HEAD (no phantom missing queue)', async () => {
    mockAuthState = { user: { id: HEAD_ID }, profile: DIRECTORY[0], role: 'MHO_HEAD', status: 'approved', loading: false }
    const day = futureMondayIso()
    mockLeaveApps = [
      {
        id: 101,
        user_id: STAFF_SUP_ID,
        employee_name: 'Juan Staff WithSup',
        position_at_filing: 'Nurse II',
        leave_type: 'VL',
        start_date: day,
        end_date: day,
        working_days: 1,
        total_days: 1,
        status: 'SUBMITTED',
        control_number: 'Leave-2026-000101',
        reason: 'Family matter',
        dss_recommendation: 'AUTO_APPROVE_ELIGIBLE',
        created_at: '2026-12-14T00:00:00Z',
      },
      {
        id: 102,
        user_id: STAFF_NOSUP_ID,
        employee_name: 'Pedro Staff NoSup',
        position_at_filing: 'Nurse II',
        leave_type: 'ML',
        start_date: day,
        end_date: day,
        working_days: 1,
        total_days: 1,
        status: 'SUBMITTED',
        control_number: 'Leave-2026-000102',
        reason: 'Maternity care',
        dss_recommendation: 'AUTO_APPROVE_ELIGIBLE',
        created_at: '2026-12-14T00:00:00Z',
      },
    ]

    render(
      <ToastProvider>
        <DevRoleProvider>
          <MemoryRouter>
            <ApprovalQueueScreen />
          </MemoryRouter>
        </DevRoleProvider>
      </ToastProvider>
    )

    await waitFor(() => expect(screen.getByText('Juan Staff WithSup')).toBeInTheDocument())
    expect(screen.getByText(/Awaiting 7\.B from Dr\. Elena Supervisor/i)).toBeInTheDocument()
    expect(screen.getByText(/In Stage 2/i)).toBeInTheDocument()
    expect(screen.getAllByText('Pedro Staff NoSup')).toHaveLength(1)
    expect(screen.queryByText('Approval Queue Clean')).toBeNull()
  })

  it('ExecutiveDashboard removes Staff Pool and Min Threshold tiles while keeping Duty Coverage & Peak Load functional', async () => {
    mockAuthState = { user: { id: HEAD_ID }, profile: DIRECTORY[0], role: 'MHO_HEAD', status: 'approved', loading: false }
    render(
      <ToastProvider>
        <DevRoleProvider>
          <MemoryRouter>
            <ExecutiveDashboard />
          </MemoryRouter>
        </DevRoleProvider>
      </ToastProvider>
    )

    await waitFor(() => expect(screen.getByText('Duty Staff Coverage Monitor')).toBeInTheDocument())
    expect(screen.getByText('On Leave Today')).toBeInTheDocument()
    expect(screen.getByText('On Duty')).toBeInTheDocument()
    expect(screen.getByText('Expected Peak-Period Leave Load')).toBeInTheDocument()
    expect(screen.getByText('Staffing Satisfied')).toBeInTheDocument()
    expect(screen.queryByText(/^Staff Pool$/i)).toBeNull()
    expect(screen.queryByText(/^Min Threshold$/i)).toBeNull()
  })

  it('STAFF supervisor uses get_safe_personnel_directory RPC instead of direct profiles SELECT', async () => {
    mockAuthState = { user: { id: SUP_ID }, profile: DIRECTORY[2], role: 'STAFF', status: 'approved', loading: false }
    render(
      <DevRoleProvider>
        <div>Staff Supervisor View</div>
      </DevRoleProvider>
    )

    await waitFor(() => expect(rpcCalls.some((c) => c.fn === 'get_safe_personnel_directory')).toBe(true))
    expect(queriedTables.includes('profiles')).toBe(false)
  })

  it('LeaveFilingPage blocks hard_block blackout for non-exempt VL and allows exempt SL', async () => {
    const day = futureMondayIso()
    mockAuthState = { user: { id: STAFF_NOSUP_ID }, profile: DIRECTORY[4], role: 'STAFF', status: 'approved', loading: false }
    mockBlackoutPeriods = [
      {
        id: 77,
        name: 'Municipal Vaccination Blackout',
        start_date: day,
        end_date: day,
        repeats_yearly: false,
        mode: 'hard_block',
        exempt_leave_types: ['SL', 'ML', 'CALAMITY'],
        is_active: true,
      },
    ]

    render(
      <ToastProvider>
        <DevRoleProvider>
          <MemoryRouter>
            <LeaveFilingPage />
          </MemoryRouter>
        </DevRoleProvider>
      </ToastProvider>
    )

    fireEvent.change(await screen.findByLabelText(/6\.A Type of Leave/i), { target: { value: 'VL' } })
    fireEvent.change(screen.getByLabelText(/Start Date \*/i), { target: { value: day } })
    fireEvent.change(screen.getByLabelText(/End Date \*/i), { target: { value: day } })

    expect(await screen.findByText(/Municipal Vaccination Blackout/i)).toBeInTheDocument()
    expect(screen.getByText(/Filing is restricted during this peak period/i)).toBeInTheDocument()

    // Switching to exempt SL shows exempt status cleanly
    fireEvent.change(screen.getByLabelText(/6\.A Type of Leave/i), { target: { value: 'SL' } })
    expect(await screen.findByText(/SL is exempt from this peak blackout period/i)).toBeInTheDocument()
  })
})
