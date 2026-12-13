import React, { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { ArrowLeft, Mail, Loader2 } from 'lucide-react'
import { useToast } from '../../context/ToastContext'
import { FieldErrorPopover } from '../../components/FieldPopover'
import { MESSAGES, getErrorMessage } from '../../lib/messages'
import { forgotPasswordSchema } from '../../lib/validation'

export const ForgotPasswordScreen: React.FC = () => {
  const { showToast } = useToast()
  const [email, setEmail] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [emailError, setEmailError] = useState<string | null>(null)

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setEmailError(null)

    const parsed = forgotPasswordSchema.safeParse({ email })
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message || MESSAGES.auth.emailInvalid)
      return
    }

    setIsSending(true)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
        redirectTo: `${window.location.origin}/login`,
      })
      if (error) throw new Error(error.message)
      showToast({
        type: 'success',
        title: 'Reset Link Sent',
        message: MESSAGES.auth.passwordResetSent(parsed.data.email),
      })
      setEmail('')
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Reset Failed',
        message: getErrorMessage(err, MESSAGES.auth.passwordResetFailed),
      })
    } finally {
      setIsSending(false)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-card border border-slate-200 space-y-6">
        <div className="space-y-1">
          <h1 className="type-page-title text-slate-900">Reset Password</h1>
          <p className="text-xs text-slate-500">
            Enter your registered email address and we will send a recovery link.
          </p>
        </div>

        <form onSubmit={handleReset} noValidate className="space-y-4 text-xs">
          <div className="relative">
            <label htmlFor="resetEmailInput" className="block font-semibold text-slate-700 mb-1">
              Registered Email Address
            </label>
            <FieldErrorPopover id="reset-email-error" message={emailError} />
            <div className="relative">
              <Mail className="h-4 w-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                id="resetEmailInput"
                type="email"
                value={email}
                aria-invalid={Boolean(emailError)}
                aria-describedby={emailError ? 'reset-email-error' : undefined}
                onChange={(e) => {
                  setEmail(e.target.value)
                  if (emailError) setEmailError(null)
                }}
                placeholder="name@example.com"
                className={`w-full rounded-xl border bg-slate-50 pl-9 pr-3 py-2 text-xs text-slate-900 focus:bg-white focus:outline-hidden ${
                  emailError
                    ? 'border-red-400 focus:border-red-600'
                    : 'border-slate-300 focus:border-teal-700'
                }`}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSending}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50 transition-colors"
          >
            {isSending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Send Password Reset Link
          </button>
        </form>

        <div className="pt-2 border-t border-slate-100">
          <Link
            to="/login"
            className="inline-flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  )
}

export const RegisterScreen: React.FC = () => {
  return <Navigate to="/login" replace />
}
