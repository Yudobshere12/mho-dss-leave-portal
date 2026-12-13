import React from 'react'
import { AlertCircle, CheckCircle2 } from 'lucide-react'

interface FieldErrorPopoverProps {
  id?: string
  message?: string | null
  show?: boolean
  placement?: 'top-right' | 'bottom-left'
}

/**
 * Floating validation popover anchored relative to a form control wrapper.
 * Renders out-of-flow (position: absolute) so showing an error never pushes
 * neighboring inputs or shifts page layout.
 */
export const FieldErrorPopover: React.FC<FieldErrorPopoverProps> = ({
  id,
  message,
  show = true,
  placement = 'top-right',
}) => {
  if (!show || !message) return null

  const positionClass =
    placement === 'bottom-left'
      ? 'left-0 top-full mt-1'
      : 'right-0 bottom-full mb-1'

  return (
    <div
      id={id}
      role="alert"
      className={`pointer-events-none absolute ${positionClass} z-30 max-w-[260px] sm:max-w-xs flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-2xs font-medium text-red-800 shadow-md animate-in fade-in zoom-in-95 duration-100`}
    >
      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600 mt-0.5" aria-hidden="true" />
      <span className="leading-snug">{message}</span>
    </div>
  )
}

interface PasswordRuleItem {
  label: string
  met: boolean
}

interface PasswordRulesPopoverProps {
  visible: boolean
  value: string
  minLength?: number
}

/**
 * Compact focus-triggered password requirements popover.
 * Anchored absolutely below the input so it never shifts surrounding controls.
 */
export const PasswordRulesPopover: React.FC<PasswordRulesPopoverProps> = ({
  visible,
  value,
  minLength = 8,
}) => {
  if (!visible) return null

  const rules: PasswordRuleItem[] = [
    {
      label: `At least ${minLength} characters long`,
      met: value.length >= minLength,
    },
  ]

  return (
    <div
      role="status"
      aria-live="polite"
      className="absolute left-0 top-full mt-1.5 z-40 w-full rounded-xl border border-slate-200 bg-white p-2.5 shadow-lg animate-in fade-in zoom-in-95 duration-100"
    >
      <div className="text-3xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
        Password Requirements
      </div>
      <ul className="space-y-1">
        {rules.map((r) => (
          <li
            key={r.label}
            className={`flex items-center gap-1.5 text-2xs font-medium ${
              r.met ? 'text-emerald-700' : 'text-slate-600'
            }`}
          >
            <CheckCircle2
              className={`h-3.5 w-3.5 shrink-0 ${r.met ? 'text-emerald-600' : 'text-slate-300'}`}
              aria-hidden="true"
            />
            <span>{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
