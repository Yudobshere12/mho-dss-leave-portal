import React from 'react'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ToastProvider } from '../../context/ToastContext'
import { LoginScreen } from './LoginScreen'

const mockSignInWithGoogle = vi.fn()
const mockSignUp = vi.fn()
const mockSignInWithPassword = vi.fn()

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    session: null,
    status: null,
    signInWithGoogle: mockSignInWithGoogle,
    signUp: mockSignUp,
  }),
}))

vi.mock('../../lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: (...args: unknown[]) => mockSignInWithPassword(...args),
    },
  },
}))

function renderLogin(initialEntry = '/login') {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/login" element={<LoginScreen />} />
          <Route path="/forgot-password" element={<div>Forgot Password Page</div>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>
  )
}

describe('LoginScreen sliding two-part card', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSignInWithPassword.mockResolvedValue({ error: null })
    mockSignUp.mockResolvedValue(undefined)
    mockSignInWithGoogle.mockResolvedValue(undefined)
  })

  it('starts in Sign In mode with overlay on left and Create Account hidden/inert', () => {
    renderLogin('/login')

    const swiper = screen.getByLabelText('Portal Mode Switcher Panel')
    expect(swiper.className).toContain('translate-x-0')

    const loginEmail = document.getElementById('login-email-input') as HTMLInputElement
    const signupEmail = document.getElementById('signup-email-input') as HTMLInputElement
    expect(loginEmail.tabIndex).not.toBe(-1)
    expect(signupEmail.tabIndex).toBe(-1)
    expect(screen.getByRole('link', { name: /Forgot password\?/i })).toHaveAttribute(
      'href',
      '/forgot-password'
    )
  })

  it('opens directly in Create Account mode via ?mode=signup (refresh persistence)', () => {
    renderLogin('/login?mode=signup')

    const swiper = screen.getByLabelText('Portal Mode Switcher Panel')
    expect(swiper.className).toContain('translate-x-full')

    const loginEmail = document.getElementById('login-email-input') as HTMLInputElement
    const signupEmail = document.getElementById('signup-email-input') as HTMLInputElement
    expect(signupEmail.tabIndex).not.toBe(-1)
    expect(loginEmail.tabIndex).toBe(-1)
  })

  it('slides overlay smoothly on rapid switch clicks without getting stuck', () => {
    renderLogin('/login')
    const swiper = screen.getByLabelText('Portal Mode Switcher Panel')

    const toSignupBtn = within(swiper).getByRole('button', { name: /Create Account/i })
    fireEvent.click(toSignupBtn)
    expect(swiper.className).toContain('translate-x-full')

    const toLoginBtn = within(swiper).getByRole('button', { name: /Sign In/i })
    fireEvent.click(toLoginBtn)
    expect(swiper.className).toContain('translate-x-0')

    fireEvent.click(within(swiper).getByRole('button', { name: /Create Account/i }))
    expect(swiper.className).toContain('translate-x-full')
  })

  it('validates fields with floating popovers and enforces RA 10173 consent on signup', async () => {
    renderLogin('/login?mode=signup')

    const signupEmail = document.getElementById('signup-email-input') as HTMLInputElement
    const signupPass = document.getElementById('signup-password-input') as HTMLInputElement

    // Focus shows compact password checklist popover
    fireEvent.focus(signupPass)
    expect(screen.getByText(/At least 8 characters long/i)).toBeInTheDocument()

    // Invalid submit triggers floating validation popovers
    fireEvent.click(screen.getByRole('button', { name: /^Create Account$/i }))
    await waitFor(() => {
      expect(screen.getByText(/Email is required/i)).toBeInTheDocument()
      expect(screen.getByText(/Password must be at least 8 characters long/i)).toBeInTheDocument()
    })

    // Fill valid credentials, uncheck consent -> toast warning blocks signup
    fireEvent.change(signupEmail, { target: { value: 'nurse@mho.gov.ph' } })
    fireEvent.change(signupPass, { target: { value: 'StrongPass123' } })
    const consentCheckbox = screen.getByLabelText(/I consent to employee record processing/i)
    fireEvent.click(consentCheckbox)

    fireEvent.click(screen.getByRole('button', { name: /^Create Account$/i }))
    await waitFor(() => {
      expect(screen.getByText(/You must acknowledge the RA 10173/i)).toBeInTheDocument()
    })
    expect(mockSignUp).not.toHaveBeenCalled()

    // Re-check consent -> calls signUp and returns to Sign In
    fireEvent.click(consentCheckbox)
    fireEvent.click(screen.getByRole('button', { name: /^Create Account$/i }))
    await waitFor(() => {
      expect(mockSignUp).toHaveBeenCalledWith('nurse@mho.gov.ph', 'StrongPass123')
    })
  })

  it('submits email/password login and Google OAuth', async () => {
    renderLogin('/login')

    fireEvent.change(document.getElementById('login-email-input') as HTMLInputElement, {
      target: { value: 'head@mho.gov.ph' },
    })
    fireEvent.change(document.getElementById('login-password-input') as HTMLInputElement, {
      target: { value: 'Password123' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }))

    await waitFor(() => {
      expect(mockSignInWithPassword).toHaveBeenCalledWith({
        email: 'head@mho.gov.ph',
        password: 'Password123',
      })
    })

    fireEvent.click(screen.getByRole('button', { name: /Sign in with Google/i }))
    await waitFor(() => {
      expect(mockSignInWithGoogle).toHaveBeenCalledTimes(1)
    })
  })
})
