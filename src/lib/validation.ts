import { z } from 'zod'
import { MESSAGES } from './messages'

export const DEFAULT_ADVANCE_NOTICE_DAYS = 5

export const emailSchema = z
  .string()
  .trim()
  .min(1, MESSAGES.auth.emailRequired)
  .email(MESSAGES.auth.emailInvalid)

export const passwordSchema = z
  .string()
  .min(8, MESSAGES.auth.passwordMinLength)

export const loginSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  remember: z.boolean(),
})

export type LoginFormValues = z.infer<typeof loginSchema>

export const forgotPasswordSchema = z.object({
  email: emailSchema,
})

export const delegationSchema = z
  .object({
    delegateId: z.string().trim().min(1, MESSAGES.delegation.requiredFields),
    startDate: z.string().trim().min(1, MESSAGES.delegation.requiredFields),
    endDate: z.string().trim().min(1, MESSAGES.delegation.requiredFields),
    reason: z.string().trim().min(1, MESSAGES.delegation.requiredFields),
  })
  .refine((data) => data.endDate >= data.startDate, {
    message: MESSAGES.delegation.endDateBeforeStart,
    path: ['endDate'],
  })

export const facilitySchema = z.object({
  name: z.string().trim().min(1, MESSAGES.barangay.facilityNameRequired),
  authorizedSlots: z.number().min(0).max(200),
  minDutyStaff: z.number().min(0).max(50),
})

export const userEditSchema = z.object({
  fullName: z.string().trim().min(1, MESSAGES.users.fullNameRequired),
})

export const CONTACT_NUMBER_REGEX = /^[0-9+() -]{7,20}$/
export const PRC_LICENSE_REGEX = /^[A-Za-z0-9-]{4,30}$/

export const myProfileSchema = z.object({
  contactNumber: z
    .string()
    .trim()
    .refine((val) => val === '' || CONTACT_NUMBER_REGEX.test(val), {
      message: MESSAGES.profile.invalidContact,
    }),
  homeAddress: z
    .string()
    .trim()
    .max(300, MESSAGES.profile.invalidAddress),
})

export const adminProfileExtraSchema = myProfileSchema.extend({
  licenseNumber: z
    .string()
    .trim()
    .refine((val) => val === '' || PRC_LICENSE_REGEX.test(val), {
      message: MESSAGES.profile.invalidLicense,
    }),
})

export const decisionRecommendSchema = z.object({
  reason: z.string().trim().min(1, MESSAGES.decisions.recReasonRequired),
})

export const decisionDisapproveSchema = z.object({
  disapprovalReason: z.string().trim().min(1, MESSAGES.decisions.disapprovalReasonRequired),
})

/** Extract per-field errors from a Zod schema safeParse without throwing. */
export function getZodFieldErrors<T extends Record<string, unknown>>(
  schema: z.ZodType<T>,
  data: unknown
): Partial<Record<keyof T, string>> {
  const result = schema.safeParse(data)
  if (result.success) return {}
  const fieldErrors: Partial<Record<keyof T, string>> = {}
  for (const issue of result.error.issues) {
    const key = issue.path[0] as keyof T | undefined
    if (key && !fieldErrors[key]) {
      fieldErrors[key] = issue.message
    }
  }
  return fieldErrors
}
