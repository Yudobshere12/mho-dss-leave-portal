import React, { useEffect, useState } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import { RA10173_PRIVACY_NOTICE } from '../utils/privacy'

interface PrivacyNoticeLinkProps {
  /** Compact inline label prefix shown before the clickable notice link. */
  prefixText?: string
  /** Hyperlink text that opens the full RA No. 10173 Data Privacy Notice modal. */
  linkLabel?: string
  /** Optional consent control or supplementary inline element rendered underneath in compact spacing. */
  children?: React.ReactNode
}

/**
 * Compact one-line RA No. 10173 privacy notice trigger that opens the full
 * Data Privacy Act disclosure dialog on click, avoiding multi-line form clutter.
 */
export const PrivacyNoticeLink: React.FC<PrivacyNoticeLinkProps> = ({
  prefixText = 'Protected under',
  linkLabel = 'RA No. 10173 (Data Privacy Notice)',
  children,
}) => {
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen])

  return (
    <>
      <div className="text-3xs text-slate-600 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-teal-700 shrink-0" aria-hidden="true" />
          <span>{prefixText}</span>
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            className="font-semibold text-teal-800 underline underline-offset-2 hover:text-teal-950 focus:outline-hidden focus:ring-2 focus:ring-teal-700/30 rounded-xs"
          >
            {linkLabel}
          </button>
        </div>
        {children}
      </div>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-2xs"
          onClick={() => setIsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ra10173-modal-title"
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-3 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-teal-700 shrink-0" />
                <h3
                  id="ra10173-modal-title"
                  className="text-xs font-bold uppercase tracking-wider text-slate-900"
                >
                  Data Privacy Act (RA No. 10173) Notice
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close privacy notice"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
              <p>{RA10173_PRIVACY_NOTICE}</p>
              <div className="rounded-xl border border-teal-100 bg-teal-50/60 p-3 space-y-1 text-2xs text-teal-950">
                <p className="font-bold">Applied System Safeguards</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  <li>Role-restricted PostgreSQL Row-Level Security (RLS) access control.</li>
                  <li>Isolated salary storage visible only to authorized administrators and owners.</li>
                  <li>Masked personal fields in public directories, CSV exports, and audit logs.</li>
                </ul>
              </div>
              <p className="text-2xs text-slate-500">
                You retain the rights to be informed, access, and request correction of your MHO
                personnel records in accordance with Republic Act No. 10173.
              </p>
            </div>

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
