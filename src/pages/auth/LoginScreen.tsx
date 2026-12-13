import React, { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { motion, useReducedMotion } from 'framer-motion'
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  ArrowRight,
  ArrowLeft,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { supabase } from '../../lib/supabase'
import { PrivacyNoticeLink } from '../../components/PrivacyNoticeLink'
import { FieldErrorPopover, PasswordRulesPopover } from '../../components/FieldPopover'
import { MESSAGES, getErrorMessage } from '../../lib/messages'
import { loginSchema, type LoginFormValues } from '../../lib/validation'
import mhoLogoPng from '../../assets/MHO_logo_cropped.png'
import lguMhoLogo from '../../assets/LGU_MHO_logo.jpg'
import visualBesideLogin from '../../assets/Visual_beside_login.jpg'

type AuthMode = 'login' | 'signup'

const GoogleIcon: React.FC = () => (
  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
    />
  </svg>
)

// Map Supabase auth errors to friendly, actionable messages
const formatAuthError = (err: unknown): string => {
  if (!(err instanceof Error)) {
    return MESSAGES.auth.unexpectedError
  }

  const msg = err.message.toLowerCase()

  if (msg.includes('invalid login credentials') || msg.includes('invalid credentials')) {
    return 'Invalid email or password. If you originally signed up using Google, please click "Sign in with Google" below, or check your password.'
  }
  if (msg.includes('email not confirmed')) {
    return 'Your email address has not been confirmed yet. Please check your inbox for the confirmation email.'
  }
  if (msg.includes('user already registered') || msg.includes('already exists')) {
    return 'An account with this email already exists. Please try signing in or use Google sign-in.'
  }
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Too many login attempts. Please wait a few moments and try again.'
  }
  if (msg.includes('network') || msg.includes('failed to fetch')) {
    return 'Unable to reach the server. Please check your internet connection.'
  }

  return err.message
}

export const LoginScreen: React.FC = () => {
  // ── All hooks MUST be called before any early return ──
  const { session, status, signInWithGoogle, signUp } = useAuth()
  const { showToast } = useToast()
  const prefersReducedMotion = useReducedMotion()
  const [searchParams, setSearchParams] = useSearchParams()

  const mode: AuthMode = searchParams.get('mode') === 'signup' ? 'signup' : 'login'
  const isSignup = mode === 'signup'

  const [showLoginPassword, setShowLoginPassword] = useState(false)
  const [showSignupPassword, setShowSignupPassword] = useState(false)
  const [isSignupPasswordFocused, setIsSignupPasswordFocused] = useState(false)
  const [signupPasswordDraft, setSignupPasswordDraft] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false)
  const [privacyConsent, setPrivacyConsent] = useState(true)

  // Subtle GPU perspective tilt on desktop pointer hover only
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 })
  const [canHoverTilt, setCanHoverTilt] = useState(false)

  const loginEmailInputRef = useRef<HTMLInputElement | null>(null)
  const signupEmailInputRef = useRef<HTMLInputElement | null>(null)
  const hasInteractedSwitchRef = useRef(false)

  const loginForm = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '', remember: false },
  })

  const signupForm = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '', remember: false },
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)')
    const sync = () => setCanHoverTilt(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  // Focus first field of newly visible form when mode switches interactively
  useEffect(() => {
    if (!hasInteractedSwitchRef.current) return
    const focusTimer = window.setTimeout(() => {
      const target = isSignup ? signupEmailInputRef.current : loginEmailInputRef.current
      target?.focus()
    }, 60)
    return () => window.clearTimeout(focusTimer)
  }, [isSignup])

  // ── Early redirect based on session & approval status ──
  if (session) {
    if (status === 'pending') {
      return <Navigate to="/pending" replace />
    }
    if (status === 'rejected') {
      return <Navigate to="/denied" replace />
    }
    return <Navigate to="/dashboard" replace />
  }

  const anyLoading = isSubmitting || isGoogleSubmitting

  // ── Mode Switching (URL query param keeps refresh + Back button in sync) ──
  const switchMode = (targetMode: AuthMode) => {
    if (targetMode === mode) return
    hasInteractedSwitchRef.current = true
    loginForm.clearErrors()
    signupForm.clearErrors()
    setIsSignupPasswordFocused(false)
    setSearchParams(targetMode === 'signup' ? { mode: 'signup' } : {})
  }

  // ── Auth Handlers ──
  const handleLoginSubmit = async (data: LoginFormValues) => {
    setIsSubmitting(true)
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: data.email,
        password: data.password,
      })
      if (error) throw error
    } catch (err: unknown) {
      showToast({
        type: 'error',
        title: 'Authentication Error',
        message: formatAuthError(err),
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSignupSubmit = async (data: LoginFormValues) => {
    if (!privacyConsent) {
      showToast({
        type: 'warning',
        title: 'Privacy Notice',
        message: MESSAGES.auth.privacyConsentRequired,
      })
      return
    }
    setIsSubmitting(true)
    try {
      await signUp(data.email, data.password)
      showToast({
        type: 'success',
        title: 'Account Created',
        message: MESSAGES.auth.signupSuccess,
      })
      hasInteractedSwitchRef.current = true
      signupForm.reset()
      setSignupPasswordDraft('')
      setSearchParams({})
    } catch (err: unknown) {
      showToast({
        type: 'error',
        title: 'Authentication Error',
        message: formatAuthError(err),
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleGoogleSignIn = async () => {
    setIsGoogleSubmitting(true)
    try {
      await signInWithGoogle()
    } catch (err: unknown) {
      showToast({
        type: 'error',
        title: 'Google Sign-In Failed',
        message: getErrorMessage(err, MESSAGES.auth.googleInitFailed),
      })
    } finally {
      setIsGoogleSubmitting(false)
    }
  }

  // Subtle tilt handlers (disabled on touch devices and reduced motion)
  const handleCardMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canHoverTilt || prefersReducedMotion) return
    const rect = e.currentTarget.getBoundingClientRect()
    const normX = (e.clientX - rect.left) / rect.width - 0.5
    const normY = (e.clientY - rect.top) / rect.height - 0.5
    setTilt({
      rx: Number((-normY * 2.2).toFixed(2)),
      ry: Number((normX * 2.2).toFixed(2)),
    })
  }

  const handleCardMouseLeave = () => {
    if (tilt.rx !== 0 || tilt.ry !== 0) {
      setTilt({ rx: 0, ry: 0 })
    }
  }

  const loginEmailReg = loginForm.register('email')
  const signupEmailReg = signupForm.register('email')
  const signupPasswordReg = signupForm.register('password', {
    onChange: (e) => setSignupPasswordDraft(e.target.value),
    onBlur: () => setIsSignupPasswordFocused(false),
  })

  const cardTransformStyle: React.CSSProperties =
    canHoverTilt && !prefersReducedMotion
      ? {
          transform: `perspective(1400px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
          transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }
      : {}

  const inputClass = (hasErr: boolean) =>
    `w-full rounded-xl border bg-slate-50 pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-teal-700/20 disabled:opacity-60 ${
      hasErr
        ? 'border-red-300 focus:border-red-600 focus:ring-red-600/20'
        : 'border-slate-300 focus:border-teal-700'
    }`

  return (
    <div className="relative min-h-[100dvh] w-full bg-slate-950 flex flex-col justify-center items-center p-3 sm:p-6 lg:p-8 overflow-x-hidden">
      {/* Ambient Background Orbs (static under prefers-reduced-motion) */}
      <motion.div
        animate={
          prefersReducedMotion
            ? undefined
            : { x: [0, 60, -40, 0], y: [0, -70, 30, 0], scale: [1, 1.25, 0.9, 1] }
        }
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-teal-500/25 blur-3xl pointer-events-none"
      />
      <motion.div
        animate={
          prefersReducedMotion
            ? undefined
            : { x: [0, -80, 50, 0], y: [0, 80, -40, 0], scale: [1, 1.3, 0.95, 1] }
        }
        transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute -bottom-32 -right-32 w-[30rem] h-[30rem] rounded-full bg-emerald-500/20 blur-3xl pointer-events-none"
      />

      {/* Decorative Grid Mesh */}
      <div
        className="absolute inset-0 opacity-[0.04] pointer-events-none"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.7) 1px, transparent 0)',
          backgroundSize: '32px 32px',
        }}
      />

      {/* Main Card Shell: solid opaque dark base eliminates sub-pixel white border seams; subtle 3D bevel + layered depth */}
      <div
        onMouseMove={handleCardMouseMove}
        onMouseLeave={handleCardMouseLeave}
        style={cardTransformStyle}
        className="relative z-10 w-full max-w-[1040px] rounded-3xl bg-teal-950 overflow-hidden isolate border border-slate-800/90 shadow-[0_6px_16px_rgba(2,6,23,0.45),0_28px_64px_-12px_rgba(2,6,23,0.85)]"
      >
        {/* Subtle 3D top specular highlight & bottom dark edge inside card */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-30 rounded-3xl shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_-1px_0_rgba(2,6,23,0.65)]"
        />

        {/* Mobile Compact Header Banner (< md): no horizontal slide on small screens */}
        <div className="md:hidden relative bg-teal-950 text-white px-5 py-4 border-b border-teal-800/60 overflow-hidden">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <img src={mhoLogoPng} alt="MHO Logo" className="h-9 w-auto object-contain shrink-0" />
              <div className="min-w-0">
                <span className="font-display text-base font-bold text-white block truncate leading-tight">
                  MHO Leave DSS Portal
                </span>
                <p className="text-3xs text-teal-200/80 truncate">Municipal Health Office</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => switchMode(isSignup ? 'login' : 'signup')}
              className="shrink-0 inline-flex items-center gap-1 rounded-full border border-teal-400/40 bg-teal-900/70 px-3 py-1.5 text-2xs font-semibold text-white hover:bg-teal-800 transition-colors"
            >
              {isSignup ? 'Sign In' : 'Create Account'}
            </button>
          </div>
          <p className="mt-2 text-2xs text-teal-100/85">
            {isSignup
              ? 'Already have an account? Switch back to sign in.'
              : 'New user? Switch to create your portal account.'}
          </p>
        </div>

        {/* Desktop Fixed-Height Two-Part Stage (mobile stacks single visible form cleanly) */}
        <div className="relative md:h-[630px] w-full">
          {/* Desktop Sliding White Surface Backing — slides synchronously opposite the dark overlay so white never bleeds under dark rounded corners */}
          <div
            aria-hidden="true"
            className={`hidden md:block absolute inset-y-0 left-0 w-1/2 bg-white will-change-transform transition-transform duration-[600ms] ease-in-out motion-reduce:transition-none ${
              isSignup ? 'translate-x-0' : 'translate-x-full'
            }`}
          />

          {/* Forms Grid Layer */}
          <div className="relative z-10 h-full grid grid-cols-1 md:grid-cols-2">
            {/* LEFT SLOT: CREATE ACCOUNT FORM */}
            <div
              inert={!isSignup ? true : undefined}
              aria-hidden={!isSignup}
              className={`${
                isSignup ? 'flex' : 'hidden md:flex'
              } h-full flex-col justify-between bg-white md:bg-transparent p-6 sm:p-8 md:px-10 md:py-9 overflow-y-auto transition-[opacity,transform] duration-[600ms] ease-in-out motion-reduce:transition-none ${
                isSignup
                  ? 'opacity-100 translate-x-0 pointer-events-auto'
                  : 'opacity-0 md:-translate-x-5 pointer-events-none'
              }`}
            >
              <div>
                <div className="mb-5">
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                    Create Account
                  </h1>
                  <div className="mt-1.5 h-1 w-12 rounded-full bg-teal-700" />
                  <p className="text-xs text-slate-500 mt-2 font-medium">
                    Create a new account to get started.
                  </p>
                </div>

                <form
                  onSubmit={signupForm.handleSubmit(handleSignupSubmit)}
                  className="space-y-3.5"
                  noValidate
                >
                  <div className="relative">
                    <label
                      htmlFor="signup-email-input"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Email Address
                    </label>
                    <FieldErrorPopover
                      id="signup-email-error"
                      message={signupForm.formState.errors.email?.message}
                    />
                    <div className="relative">
                      <Mail className="h-4 w-4 absolute left-3.5 top-3 text-slate-400" />
                      <input
                        id="signup-email-input"
                        type="email"
                        autoComplete="email"
                        placeholder="name@example.com"
                        tabIndex={isSignup ? undefined : -1}
                        aria-invalid={Boolean(signupForm.formState.errors.email)}
                        aria-describedby={
                          signupForm.formState.errors.email ? 'signup-email-error' : undefined
                        }
                        disabled={anyLoading}
                        {...signupEmailReg}
                        ref={(el) => {
                          signupEmailReg.ref(el)
                          signupEmailInputRef.current = el
                        }}
                        className={inputClass(Boolean(signupForm.formState.errors.email))}
                      />
                    </div>
                  </div>

                  <div className="relative">
                    <label
                      htmlFor="signup-password-input"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Password
                    </label>
                    <FieldErrorPopover
                      id="signup-password-error"
                      message={signupForm.formState.errors.password?.message}
                    />
                    <div className="relative">
                      <Lock className="h-4 w-4 absolute left-3.5 top-3 text-slate-400" />
                      <input
                        id="signup-password-input"
                        type={showSignupPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="••••••••"
                        tabIndex={isSignup ? undefined : -1}
                        aria-invalid={Boolean(signupForm.formState.errors.password)}
                        aria-describedby={
                          signupForm.formState.errors.password ? 'signup-password-error' : undefined
                        }
                        disabled={anyLoading}
                        onFocus={() => setIsSignupPasswordFocused(true)}
                        {...signupPasswordReg}
                        className={`${inputClass(Boolean(signupForm.formState.errors.password))} pr-10`}
                      />
                      <button
                        type="button"
                        tabIndex={isSignup ? undefined : -1}
                        onClick={() => setShowSignupPassword(!showSignupPassword)}
                        aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                        disabled={anyLoading}
                        className="absolute right-3.5 top-2.5 text-slate-400 hover:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-teal-700 rounded p-0.5"
                      >
                        {showSignupPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                      <PasswordRulesPopover
                        visible={
                          isSignup &&
                          isSignupPasswordFocused &&
                          !signupForm.formState.errors.password
                        }
                        value={signupPasswordDraft}
                      />
                    </div>
                  </div>

                  {/* RA 10173 Data Privacy Consent */}
                  <div className="rounded-lg border border-teal-100 bg-teal-50/40 px-3 py-2">
                    <PrivacyNoticeLink
                      prefixText="Records are processed under"
                      linkLabel="RA No. 10173 (View Notice)"
                    >
                      <label className="flex items-center gap-2 font-semibold text-teal-950 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          tabIndex={isSignup ? undefined : -1}
                          checked={privacyConsent}
                          onChange={(e) => setPrivacyConsent(e.target.checked)}
                          className="rounded accent-teal-700"
                        />
                        I consent to employee record processing under RA No. 10173.
                      </label>
                    </PrivacyNoticeLink>
                  </div>

                  <div className="pt-1">
                    <button
                      type="submit"
                      tabIndex={isSignup ? undefined : -1}
                      disabled={anyLoading}
                      className="w-full flex items-center justify-center gap-2 rounded-full bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-60 disabled:cursor-not-allowed transition-colors focus:outline-hidden focus:ring-2 focus:ring-teal-700/30"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Creating account...
                        </>
                      ) : (
                        'Create Account'
                      )}
                    </button>
                  </div>
                </form>

                <div className="relative my-3.5 flex items-center justify-center">
                  <div className="w-full border-t border-slate-200" />
                  <span className="absolute bg-white px-3 text-2xs font-medium uppercase tracking-wider text-slate-400">
                    or
                  </span>
                </div>

                <button
                  type="button"
                  tabIndex={isSignup ? undefined : -1}
                  onClick={handleGoogleSignIn}
                  disabled={anyLoading}
                  className="w-full flex items-center justify-center gap-3 rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 shadow-2xs hover:bg-slate-50 hover:border-slate-300 disabled:opacity-60 disabled:cursor-not-allowed transition-colors focus:outline-hidden focus:ring-2 focus:ring-slate-300"
                >
                  {isGoogleSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-slate-500" />
                      <span>Connecting to Google...</span>
                    </>
                  ) : (
                    <>
                      <GoogleIcon />
                      <span>Sign up with Google</span>
                    </>
                  )}
                </button>
              </div>

              <div className="pt-4 mt-4 border-t border-slate-100 text-center text-xs text-slate-500">
                Already have an account?{' '}
                <button
                  type="button"
                  tabIndex={isSignup ? undefined : -1}
                  onClick={() => switchMode('login')}
                  className="font-semibold text-teal-700 hover:text-teal-800 hover:underline"
                >
                  Sign in
                </button>
              </div>
            </div>

            {/* RIGHT SLOT: SIGN IN FORM */}
            <div
              inert={isSignup ? true : undefined}
              aria-hidden={isSignup}
              className={`${
                !isSignup ? 'flex' : 'hidden md:flex'
              } h-full flex-col justify-between bg-white md:bg-transparent p-6 sm:p-8 md:px-10 md:py-9 overflow-y-auto transition-[opacity,transform] duration-[600ms] ease-in-out motion-reduce:transition-none ${
                !isSignup
                  ? 'opacity-100 translate-x-0 pointer-events-auto'
                  : 'opacity-0 md:translate-x-5 pointer-events-none'
              }`}
            >
              <div>
                <div className="mb-5">
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                    Sign In
                  </h1>
                  <div className="mt-1.5 h-1 w-12 rounded-full bg-teal-700" />
                  <p className="text-xs text-slate-500 mt-2 font-medium">
                    Sign in to access your leave dashboard.
                  </p>
                </div>

                <form
                  onSubmit={loginForm.handleSubmit(handleLoginSubmit)}
                  className="space-y-4"
                  noValidate
                >
                  <div className="relative">
                    <label
                      htmlFor="login-email-input"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Email Address
                    </label>
                    <FieldErrorPopover
                      id="login-email-error"
                      message={loginForm.formState.errors.email?.message}
                    />
                    <div className="relative">
                      <Mail className="h-4 w-4 absolute left-3.5 top-3 text-slate-400" />
                      <input
                        id="login-email-input"
                        type="email"
                        autoComplete="email"
                        placeholder="name@example.com"
                        tabIndex={!isSignup ? undefined : -1}
                        aria-invalid={Boolean(loginForm.formState.errors.email)}
                        aria-describedby={
                          loginForm.formState.errors.email ? 'login-email-error' : undefined
                        }
                        disabled={anyLoading}
                        {...loginEmailReg}
                        ref={(el) => {
                          loginEmailReg.ref(el)
                          loginEmailInputRef.current = el
                        }}
                        className={inputClass(Boolean(loginForm.formState.errors.email))}
                      />
                    </div>
                  </div>

                  <div className="relative">
                    <label
                      htmlFor="login-password-input"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Password
                    </label>
                    <FieldErrorPopover
                      id="login-password-error"
                      message={loginForm.formState.errors.password?.message}
                    />
                    <div className="relative">
                      <Lock className="h-4 w-4 absolute left-3.5 top-3 text-slate-400" />
                      <input
                        id="login-password-input"
                        type={showLoginPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        placeholder="••••••••"
                        tabIndex={!isSignup ? undefined : -1}
                        aria-invalid={Boolean(loginForm.formState.errors.password)}
                        aria-describedby={
                          loginForm.formState.errors.password ? 'login-password-error' : undefined
                        }
                        disabled={anyLoading}
                        {...loginForm.register('password')}
                        className={`${inputClass(Boolean(loginForm.formState.errors.password))} pr-10`}
                      />
                      <button
                        type="button"
                        tabIndex={!isSignup ? undefined : -1}
                        onClick={() => setShowLoginPassword(!showLoginPassword)}
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                        disabled={anyLoading}
                        className="absolute right-3.5 top-2.5 text-slate-400 hover:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-teal-700 rounded p-0.5"
                      >
                        {showLoginPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Remember me & Forgot password */}
                  <div className="flex items-center justify-between text-xs pt-0.5">
                    <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-600 select-none">
                      <input
                        type="checkbox"
                        tabIndex={!isSignup ? undefined : -1}
                        disabled={anyLoading}
                        {...loginForm.register('remember')}
                        className="rounded text-teal-700 focus:ring-teal-700 accent-teal-700 cursor-pointer"
                      />
                      Remember me
                    </label>
                    <Link
                      to="/forgot-password"
                      tabIndex={!isSignup ? undefined : -1}
                      className="font-semibold text-teal-700 hover:text-teal-800 hover:underline"
                    >
                      Forgot password?
                    </Link>
                  </div>

                  {/* Compact RA 10173 Privacy Trigger */}
                  <div className="rounded-lg border border-teal-100 bg-teal-50/40 px-3 py-2">
                    <PrivacyNoticeLink
                      prefixText="Records are processed under"
                      linkLabel="RA No. 10173 (View Notice)"
                    />
                  </div>

                  <div className="pt-1">
                    <button
                      type="submit"
                      tabIndex={!isSignup ? undefined : -1}
                      disabled={anyLoading}
                      className="w-full flex items-center justify-center gap-2 rounded-full bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-60 disabled:cursor-not-allowed transition-colors focus:outline-hidden focus:ring-2 focus:ring-teal-700/30"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Signing in...
                        </>
                      ) : (
                        'Sign In'
                      )}
                    </button>
                  </div>
                </form>

                <div className="relative my-3.5 flex items-center justify-center">
                  <div className="w-full border-t border-slate-200" />
                  <span className="absolute bg-white px-3 text-2xs font-medium uppercase tracking-wider text-slate-400">
                    or
                  </span>
                </div>

                <button
                  type="button"
                  tabIndex={!isSignup ? undefined : -1}
                  onClick={handleGoogleSignIn}
                  disabled={anyLoading}
                  className="w-full flex items-center justify-center gap-3 rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 shadow-2xs hover:bg-slate-50 hover:border-slate-300 disabled:opacity-60 disabled:cursor-not-allowed transition-colors focus:outline-hidden focus:ring-2 focus:ring-slate-300"
                >
                  {isGoogleSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-slate-500" />
                      <span>Connecting to Google...</span>
                    </>
                  ) : (
                    <>
                      <GoogleIcon />
                      <span>Sign in with Google</span>
                    </>
                  )}
                </button>
              </div>

              <div className="pt-4 mt-4 border-t border-slate-100 text-center text-xs text-slate-500">
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  tabIndex={!isSignup ? undefined : -1}
                  onClick={() => switchMode('signup')}
                  className="font-semibold text-teal-700 hover:text-teal-800 hover:underline"
                >
                  Create account
                </button>
              </div>
            </div>
          </div>

          {/* DESKTOP SLIDING OVERLAY PANEL ("SWIPER") — Left in Sign In mode, slides Right in Create Account mode */}
          <div
            aria-label="Portal Mode Switcher Panel"
            className={`hidden md:flex flex-col justify-between p-10 text-white bg-teal-950 overflow-hidden absolute inset-y-0 left-0 w-1/2 z-20 will-change-transform transition-transform duration-[600ms] ease-in-out motion-reduce:transition-none shadow-[0_14px_38px_rgba(2,6,23,0.55)] ${
              isSignup ? 'translate-x-full' : 'translate-x-0'
            }`}
          >
            {/* Opaque image + gradient layer sealed tightly inside overflow-hidden */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none">
              <img
                src={visualBesideLogin}
                alt="Municipal Health Office Visual"
                className="h-full w-full object-cover scale-105 blur-[2px] opacity-35"
              />
              <div className="absolute inset-0 bg-gradient-to-b from-teal-950/90 via-teal-900/75 to-slate-950/95" />
            </div>

            {/* Subtle 3D inner highlights on the raised sliding panel */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),inset_0_0_0_1px_rgba(255,255,255,0.06)]"
            />

            {/* Top Brand Header */}
            <div className="relative z-10 space-y-4">
              <div className="inline-flex items-center gap-3">
                <img
                  src={mhoLogoPng}
                  alt="MHO Logo"
                  className="h-14 w-auto object-contain drop-shadow-lg"
                />
                <span className="text-sm font-semibold text-white/40">/</span>
                <img
                  src={lguMhoLogo}
                  alt="LGU MHO Logo"
                  className="h-10 w-10 object-contain rounded-full drop-shadow-md"
                />
              </div>

              <div className="space-y-2.5">
                <div className="inline-block px-3 py-0.5 rounded-full bg-teal-400/20 border border-teal-300/30 text-teal-200 text-2xs font-semibold tracking-wide uppercase">
                  Municipal Health Office
                </div>
                <h2 className="font-display text-3xl lg:text-4xl font-bold text-white tracking-tight leading-tight drop-shadow-sm">
                  MHO Leave DSS Portal
                </h2>
                <p className="text-sm text-teal-100/90 leading-relaxed max-w-sm">
                  Municipal Health Office Leave Management &amp; Decision Support System
                </p>
              </div>
            </div>

            {/* Bottom Cross-Fading Switch Prompt + Button */}
            <div className="relative z-10 min-h-[140px]">
              {/* Sign In Mode -> Invite to Create Account */}
              <div
                aria-hidden={isSignup}
                className={`absolute inset-0 flex flex-col justify-end space-y-3 transition-opacity duration-[500ms] ease-in-out motion-reduce:transition-none ${
                  !isSignup ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
              >
                <div className="space-y-1">
                  <p className="font-display text-xl font-semibold text-white">
                    New to MHO Leave DSS Portal?
                  </p>
                  <p className="text-xs text-teal-100/80 leading-relaxed max-w-sm">
                    Create a new account to access the leave portal and file applications under CS Form No. 6.
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    tabIndex={!isSignup ? undefined : -1}
                    onClick={() => switchMode('signup')}
                    disabled={anyLoading}
                    className="inline-flex items-center gap-2 rounded-full border border-white/40 bg-white/10 px-6 py-2.5 text-xs font-semibold text-white hover:bg-white/20 transition-colors focus:outline-hidden focus:ring-2 focus:ring-white/50 disabled:opacity-50"
                  >
                    <span>Create Account</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Create Account Mode -> Invite back to Sign In */}
              <div
                aria-hidden={!isSignup}
                className={`absolute inset-0 flex flex-col justify-end space-y-3 transition-opacity duration-[500ms] ease-in-out motion-reduce:transition-none ${
                  isSignup ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
              >
                <div className="space-y-1">
                  <p className="font-display text-xl font-semibold text-white">
                    Already have an account?
                  </p>
                  <p className="text-xs text-teal-100/80 leading-relaxed max-w-sm">
                    Sign in to access your leave dashboard and monitor active applications.
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    tabIndex={isSignup ? undefined : -1}
                    onClick={() => switchMode('login')}
                    disabled={anyLoading}
                    className="inline-flex items-center gap-2 rounded-full border border-white/40 bg-white/10 px-6 py-2.5 text-xs font-semibold text-white hover:bg-white/20 transition-colors focus:outline-hidden focus:ring-2 focus:ring-white/50 disabled:opacity-50"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Sign In</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
