import React, { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { ArrowLeft, Mail, Loader2, CheckCircle2, AlertCircle } from 'lucide-react'
import { supabase } from '../../lib/supabase'

export const ForgotPasswordScreen: React.FC = () => {
  const [email, setEmail] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [sentMessage, setSentMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)
    setSentMessage(null)
    if (!email.trim()) {
      setErrorMessage('Please enter your registered email address.')
      return
    }

    setIsSending(true)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/login`,
      })
      if (error) throw new Error(error.message)
      setSentMessage(
        'If an account exists for that email, a password recovery link has been dispatched.'
      )
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setIsSending(false)
    }
  }

  return (
    <div className="min-h-[100dvh] w-full bg-gradient-to-br from-teal-50/70 via-slate-50 to-white flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white shadow-soft border border-slate-100 p-8 space-y-5">
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-700 border border-teal-100 mb-3">
            <Mail className="h-6 w-6" />
          </div>
          <h2 className="text-xl font-bold text-slate-900">Reset Password</h2>
          <div className="mt-1.5 mx-auto h-1 w-10 rounded-full bg-teal-700" />
          <p className="text-xs text-slate-500 mt-3 leading-relaxed">
            Enter your MHO Portal email address and we will send a password recovery link.
          </p>
        </div>

        {sentMessage && (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
            <span>{sentMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleReset} className="space-y-4">
          <div>
            <label htmlFor="reset-email" className="block text-xs font-semibold text-slate-700 mb-1">
              Email Address
            </label>
            <input
              id="reset-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@mho.gov.ph"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-hidden"
            />
          </div>
          <button
            type="submit"
            disabled={isSending}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-teal-700 px-5 py-2.5 text-xs font-semibold text-white shadow-soft hover:bg-teal-800 disabled:opacity-50"
          >
            {isSending && <Loader2 className="h-4 w-4 animate-spin" />}
            Send Reset Link
          </button>
        </form>

        <div className="text-center pt-1">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  )
}

export const RegisterScreen: React.FC = () => {
  return <Navigate to="/login" replace />
}
