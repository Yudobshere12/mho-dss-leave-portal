import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'

export type ToastType = 'success' | 'error' | 'warning' | 'info'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastInput {
  type: ToastType
  title?: string
  message: string
  durationMs?: number
  action?: ToastAction
}

interface ToastRecord extends ToastInput {
  id: string
}

interface ToastContextValue {
  showToast: (input: ToastInput) => string
  dismissToast: (id: string) => void
  clearToasts: () => void
}

const DEFAULT_DURATIONS: Record<ToastType, number> = {
  success: 4500,
  info: 4500,
  warning: 8000,
  error: 0, // Errors persist until dismissed so users have time to read
}

const NOOP_TOAST_CONTEXT: ToastContextValue = {
  showToast: () => '',
  dismissToast: () => undefined,
  clearToasts: () => undefined,
}

const ToastContext = createContext<ToastContextValue>(NOOP_TOAST_CONTEXT)

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastRecord[]>([])
  const timersRef = useRef<Record<string, number>>({})
  const lastShownRef = useRef<{ key: string; at: number } | null>(null)

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current[id]
    if (timer) {
      window.clearTimeout(timer)
      delete timersRef.current[id]
    }
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const clearToasts = useCallback(() => {
    Object.values(timersRef.current).forEach((timer) => window.clearTimeout(timer))
    timersRef.current = {}
    setToasts([])
  }, [])

  const showToast = useCallback(
    (input: ToastInput): string => {
      const now = Date.now()
      const dedupeKey = `${input.type}:${input.message}`
      if (
        lastShownRef.current &&
        lastShownRef.current.key === dedupeKey &&
        now - lastShownRef.current.at < 800
      ) {
        return ''
      }
      lastShownRef.current = { key: dedupeKey, at: now }

      const id = `toast-${now}-${Math.random().toString(36).slice(2, 7)}`
      const durationMs = input.durationMs ?? DEFAULT_DURATIONS[input.type]

      setToasts((prev) => [{ ...input, id }, ...prev].slice(0, 4))

      if (durationMs > 0) {
        timersRef.current[id] = window.setTimeout(() => {
          dismissToast(id)
        }, durationMs)
      }

      return id
    },
    [dismissToast]
  )

  const value = useMemo(
    () => ({ showToast, dismissToast, clearToasts }),
    [showToast, dismissToast, clearToasts]
  )

  return (
    <ToastContext.Provider value={value}>
      {children}

      {/* Fixed viewport toast stack — zero layout shift */}
      <div
        aria-label="Notifications"
        className="fixed top-4 right-4 z-[70] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
      >
        {toasts.map((t) => {
          const isAlert = t.type === 'error' || t.type === 'warning'
          const styleMap: Record<ToastType, { box: string; iconColor: string; Icon: React.ComponentType<{ className?: string }> }> = {
            success: {
              box: 'border-emerald-200 bg-white text-slate-900 ring-1 ring-emerald-600/15',
              iconColor: 'text-emerald-600',
              Icon: CheckCircle2,
            },
            error: {
              box: 'border-red-200 bg-white text-slate-900 ring-1 ring-red-600/20',
              iconColor: 'text-red-600',
              Icon: XCircle,
            },
            warning: {
              box: 'border-amber-200 bg-white text-slate-900 ring-1 ring-amber-600/20',
              iconColor: 'text-amber-600',
              Icon: AlertTriangle,
            },
            info: {
              box: 'border-sky-200 bg-white text-slate-900 ring-1 ring-sky-600/15',
              iconColor: 'text-sky-600',
              Icon: Info,
            },
          }
          const { box, iconColor, Icon } = styleMap[t.type]

          return (
            <div
              key={t.id}
              role={isAlert ? 'alert' : 'status'}
              aria-live={isAlert ? 'assertive' : 'polite'}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border p-3.5 shadow-lg animate-in fade-in slide-in-from-top-2 duration-150 ${box}`}
            >
              <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${iconColor}`} aria-hidden="true" />
              <div className="flex-1 min-w-0 text-xs">
                {t.title && <div className="font-bold text-slate-900 mb-0.5">{t.title}</div>}
                <p className="text-slate-700 leading-relaxed break-words">{t.message}</p>
                {t.action && (
                  <button
                    type="button"
                    onClick={() => {
                      t.action?.onClick()
                    }}
                    className="mt-2 inline-flex items-center rounded-full bg-teal-700 px-3 py-1 text-2xs font-semibold text-white hover:bg-teal-800 transition-colors"
                  >
                    {t.action.label}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss notification"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext)
}
