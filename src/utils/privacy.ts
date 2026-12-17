export const RA10173_PRIVACY_NOTICE =
  'In compliance with Republic Act No. 10173 (Data Privacy Act of 2012), employee personal, employment, license, and compensation records collected by the Municipal Health Office of Manolo Fortich are processed solely for official leave administration, workforce scheduling, and statutory reporting.'

/** Mask email address for general directory views and unprivileged exports. */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return '—'
  const atIndex = email.indexOf('@')
  if (atIndex <= 1) return email
  const local = email.slice(0, atIndex)
  const domain = email.slice(atIndex)
  const visible = local.slice(0, 2)
  return `${visible}${'*'.repeat(Math.max(2, local.length - 2))}${domain}`
}

/** Mask contact phone numbers leaving only the last 4 digits visible. */
export function maskContactNumber(phone: string | null | undefined): string {
  if (!phone || !phone.trim()) return 'Not set'
  const trimmed = phone.trim()
  if (trimmed.length <= 4) return '****'
  return `${'*'.repeat(Math.max(4, trimmed.length - 4))}${trimmed.slice(-4)}`
}

/** Format or redact monthly salary per RA 10173 confidentiality rules. */
export function formatProtectedSalary(
  amount: number | null | undefined,
  reveal: boolean
): string {
  if (amount === null || amount === undefined) return 'Not set'
  if (!reveal) return 'PHP •••••• (Protected)'
  return `PHP ${amount.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export const SENSITIVE_PII_FIELDS = [
  'monthly_salary',
  'contact_number',
  'email',
  'license_number',
  'home_address',
  'date_of_birth',
] as const

/** Return true only when caller is the record owner or MHO_ADMIN / MHO_HEAD. */
export function canViewRawConfidentialData(
  viewerRole: string | null | undefined,
  viewerId?: string | null,
  ownerId?: string | null
): boolean {
  if (viewerRole === 'MHO_ADMIN' || viewerRole === 'MHO_HEAD') return true
  return Boolean(viewerId && ownerId && viewerId === ownerId)
}

/** Defensively redact sensitive PII keys from audit payload snapshots or logs. */
export function redactSensitiveRecord<T extends Record<string, unknown> | null | undefined>(
  record: T
): T {
  if (!record || typeof record !== 'object') return record
  const clone: Record<string, unknown> = { ...record }
  for (const key of SENSITIVE_PII_FIELDS) {
    if (key in clone && clone[key] !== null && clone[key] !== undefined) {
      clone[key] = '[REDACTED]'
    }
  }
  return clone as T
}
