import { PDFDocument, StandardFonts, rgb, degrees, PageSizes } from 'pdf-lib'
import type { Database, CreditsSnapshot } from '../types/database.types'

type LeaveApplication = Database['public']['Tables']['leave_applications']['Row']
type Profile = Database['public']['Tables']['profiles']['Row']

export interface ResolvedCsForm6Signatories {
  supervisorName: string | null
  approverName: string
  approverTitle: string
}

/**
 * Resolves the actual Direct Supervisor (7.B) and deciding Executive Approver (7.C/7.D)
 * so Acting MHO Head / OIC and Next Higher Authority decisions display on CS Form No. 6.
 */
export function resolveCsForm6Signatories(
  application: LeaveApplication | null | undefined,
  profiles: Profile[] = [],
  fallbackMhoName = 'Joanne Marie V. Dueñas',
  fallbackMhoTitle = 'Municipal Health Officer'
): ResolvedCsForm6Signatories {
  if (!application) {
    return { supervisorName: null, approverName: fallbackMhoName, approverTitle: fallbackMhoTitle }
  }

  const applicantProfile = application.user_id
    ? profiles.find((p) => p.id === application.user_id)
    : undefined
  const supId = application.recommended_by || applicantProfile?.supervisor_id || null
  const supervisorName = supId ? profiles.find((p) => p.id === supId)?.full_name ?? null : null

  const approverProfile = application.processed_by_admin_id
    ? profiles.find((p) => p.id === application.processed_by_admin_id)
    : undefined

  if (application.acting_as === 'acting_head') {
    return {
      supervisorName,
      approverName: approverProfile?.full_name || fallbackMhoName,
      approverTitle: 'Acting MHO Head / OIC',
    }
  }
  if (application.acting_as === 'higher_authority') {
    return {
      supervisorName,
      approverName: approverProfile?.full_name || fallbackMhoName,
      approverTitle: approverProfile?.position?.trim() || 'Next Higher Authority',
    }
  }
  return {
    supervisorName,
    approverName: approverProfile?.full_name || fallbackMhoName,
    approverTitle: fallbackMhoTitle,
  }
}

export interface CsForm6PdfOptions {
  mode: 'blank' | 'filled'
  application?: LeaveApplication | null
  officeName?: string
  municipality?: string
  hrmoName?: string
  hrmoTitle?: string
  mhoName?: string
  mhoTitle?: string
  approverName?: string | null
  approverTitle?: string | null
  supervisorName?: string | null
  barangayName?: string | null
  salaryText?: string | null
}

function toWinAnsiSafe(input: string | null | undefined): string {
  if (!input) return ''
  return input
    .replace(/\u20B1/g, 'PHP ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2192/g, 'to')
    .replace(/\u2022/g, '-')
    .replace(/[^\x20-\xFF]/g, '')
}

function parseNameParts(fullName: string | null | undefined): {
  last: string
  first: string
  middle: string
} {
  if (!fullName || !fullName.trim()) {
    return { last: '', first: '', middle: '' }
  }
  const trimmed = fullName.trim()
  if (trimmed.includes(',')) {
    const [lastPart, restPart = ''] = trimmed.split(',', 2)
    const restTokens = restPart.trim().split(/\s+/).filter(Boolean)
    const middle = restTokens.length > 1 ? restTokens[restTokens.length - 1] : ''
    const first = restTokens.length > 1 ? restTokens.slice(0, -1).join(' ') : restTokens[0] || ''
    return { last: lastPart.trim(), first, middle }
  }
  const tokens = trimmed.split(/\s+/).filter(Boolean)
  if (tokens.length === 1) return { last: tokens[0], first: '', middle: '' }
  if (tokens.length === 2) return { last: tokens[1], first: tokens[0], middle: '' }
  const last = tokens[tokens.length - 1]
  const middle = tokens[tokens.length - 2]
  const first = tokens.slice(0, -2).join(' ')
  return { last, first, middle }
}

export function buildCsForm6Filename(
  employeeName?: string | null,
  dateStr?: string | null,
  mode: 'blank' | 'filled' = 'filled'
): string {
  const isoDate =
    dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)
      ? dateStr.slice(0, 10)
      : new Date().toISOString().slice(0, 10)

  if (mode === 'blank' || !employeeName || !employeeName.trim()) {
    return `CS-Form-6_Blank_${isoDate}.pdf`
  }

  const { last } = parseNameParts(employeeName)
  const cleanLast = (last || employeeName)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Applicant'

  return `CS-Form-6_${cleanLast}_${isoDate}.pdf`
}

const OFFICIAL_6A_ITEMS: Array<{ code: string; label: string; basis: string }> = [
  { code: 'VL', label: 'Vacation Leave', basis: '(Sec. 51, Rule XVI, Omnibus Rules Implementing E.O. No. 292)' },
  { code: 'FL', label: 'Mandatory/Forced Leave', basis: '(Sec. 25, Rule XVI, Omnibus Rules Implementing E.O. No. 292)' },
  { code: 'SL', label: 'Sick Leave', basis: '(Sec. 43, Rule XVI, Omnibus Rules Implementing E.O. No. 292)' },
  { code: 'ML', label: 'Maternity Leave', basis: '(R.A. No. 11210 / IRR issued by CSC, DOLE and SSS)' },
  { code: 'PL', label: 'Paternity Leave', basis: '(R.A. No. 8187 / CSC MC No. 71, s. 1998, as amended)' },
  { code: 'SPL', label: 'Special Privilege Leave', basis: '(Sec. 21, Rule XVI, Omnibus Rules Implementing E.O. No. 292)' },
  { code: 'SOLO', label: 'Solo Parent Leave', basis: '(RA No. 8972 / CSC MC No. 8, s. 2004)' },
  { code: 'STUDY', label: 'Study Leave', basis: '(Sec. 68, Rule XVI, Omnibus Rules Implementing E.O. No. 292)' },
  { code: 'VAWC', label: '10-Day VAWC Leave', basis: '(RA No. 9262 / CSC MC No. 15, s. 2010)' },
  { code: 'REHAB', label: 'Rehabilitation Privilege', basis: '(Sec. 55, Rule XVI, Omnibus Rules Implementing E.O. No. 292)' },
  { code: 'SLBW', label: 'Special Leave Benefits for Women', basis: '(RA No. 9710 / CSC MC No. 25, s. 2010)' },
  { code: 'CALAMITY', label: 'Special Emergency (Calamity) Leave', basis: '(CSC MC No. 2, s. 2012, as amended)' },
  { code: 'ADOPT', label: 'Adoption Leave', basis: '(R.A. No. 8552)' },
]

function normalizeLeaveCode(raw: string | null | undefined): string {
  if (!raw) return ''
  const upper = raw.trim().toUpperCase()
  if (upper === 'VACATION LEAVE') return 'VL'
  if (upper === 'SICK LEAVE') return 'SL'
  if (upper === 'EMERGENCY LEAVE') return 'CALAMITY'
  if (upper === 'MATERNITY LEAVE') return 'ML'
  if (upper === 'PATERNITY LEAVE') return 'PL'
  if (upper === 'SPECIAL PRIVILEGE LEAVE') return 'SPL'
  return upper
}

export async function generateCsForm6PdfBytes(options: CsForm6PdfOptions): Promise<Uint8Array> {
  const {
    mode,
    application,
    officeName = 'Office of the Municipal Health',
    municipality = 'Municipality of Manolo Fortich, Bukidnon',
    hrmoName = 'Catherine C. Gatchalian',
    hrmoTitle = 'MGDH I - HRMO',
    mhoName = 'Joanne Marie V. Dueñas',
    mhoTitle = 'Municipal Health Officer',
    approverName,
    approverTitle,
    supervisorName,
    barangayName,
    salaryText,
  } = options

  const isFilled = mode === 'filled' && Boolean(application)
  const app = isFilled ? application! : null

  const pdfDoc = await PDFDocument.create()
  const page = pdfDoc.addPage(PageSizes.A4) // 595.28 x 841.89
  const { width, height } = page.getSize()

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica)
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold)
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique)

  const black = rgb(0.08, 0.09, 0.11)
  const muted = rgb(0.35, 0.39, 0.45)
  const borderGray = rgb(0.25, 0.29, 0.35)
  const fillHeader = rgb(0.93, 0.95, 0.96)
  const tealAccent = rgb(0.06, 0.45, 0.43)

  const margin = 30
  const contentWidth = width - margin * 2

  const drawText = (
    text: string,
    x: number,
    y: number,
    size = 8,
    font = fontRegular,
    color = black
  ) => {
    page.drawText(toWinAnsiSafe(text), { x, y, size, font, color })
  }

  const drawBox = (x: number, yTop: number, w: number, h: number, fill?: typeof fillHeader) => {
    page.drawRectangle({
      x,
      y: yTop - h,
      width: w,
      height: h,
      borderWidth: 0.75,
      borderColor: borderGray,
      color: fill,
    })
  }

  const drawCheckbox = (x: number, y: number, checked: boolean) => {
    page.drawRectangle({
      x,
      y,
      width: 7.5,
      height: 7.5,
      borderWidth: 0.75,
      borderColor: black,
    })
    if (checked) {
      page.drawLine({ start: { x: x + 1.2, y: y + 1.2 }, end: { x: x + 6.3, y: y + 6.3 }, thickness: 1, color: black })
      page.drawLine({ start: { x: x + 1.2, y: y + 6.3 }, end: { x: x + 6.3, y: y + 1.2 }, thickness: 1, color: black })
    }
  }

  // Top Header
  let cursorY = height - 28
  drawText('Civil Service Form No. 6', margin, cursorY, 7.5, fontItalic, muted)
  drawText('Revised 2020', margin, cursorY - 9, 7, fontItalic, muted)

  const centerX = width / 2
  const centerLines = [
    { t: 'Republic of the Philippines', s: 8, f: fontRegular },
    { t: municipality, s: 8, f: fontRegular },
    { t: officeName, s: 9, f: fontBold },
    { t: 'APPLICATION FOR LEAVE', s: 12, f: fontBold },
  ]
  centerLines.forEach((line, idx) => {
    const clean = toWinAnsiSafe(line.t)
    const w = line.f.widthOfTextAtSize(clean, line.s)
    drawText(clean, centerX - w / 2, cursorY - idx * 11, line.s, line.f, black)
  })

  if (app?.control_number) {
    const ctrlText = `Control No.: ${app.control_number}`
    const w = fontBold.widthOfTextAtSize(toWinAnsiSafe(ctrlText), 7.5)
    drawText(ctrlText, width - margin - w, cursorY, 7.5, fontBold, tealAccent)
  }

  cursorY -= 46

  // =========================================================================
  // SECTIONS 1 - 5: HEADER GRID
  // =========================================================================
  const row1H = 32
  const col1W = contentWidth * 0.36
  const col2W = contentWidth - col1W
  drawBox(margin, cursorY, col1W, row1H)
  drawBox(margin + col1W, cursorY, col2W, row1H)

  drawText('1. OFFICE/DEPARTMENT', margin + 5, cursorY - 10, 6.5, fontBold, muted)
  drawText(
    barangayName ? `${officeName} (${barangayName})` : officeName,
    margin + 5,
    cursorY - 23,
    8.5,
    fontBold
  )

  const nameParts = parseNameParts(app?.employee_name)
  drawText('2. NAME :          (Last)                                    (First)                                   (Middle)', margin + col1W + 5, cursorY - 10, 6.5, fontBold, muted)
  if (app) {
    drawText(nameParts.last || '-', margin + col1W + 46, cursorY - 23, 8.5, fontBold)
    drawText(nameParts.first || '-', margin + col1W + 150, cursorY - 23, 8.5, fontBold)
    drawText(nameParts.middle || '-', margin + col1W + 255, cursorY - 23, 8.5, fontBold)
  }

  cursorY -= row1H

  const row2H = 30
  const dateColW = contentWidth * 0.33
  const posColW = contentWidth * 0.39
  const salColW = contentWidth - dateColW - posColW
  drawBox(margin, cursorY, dateColW, row2H)
  drawBox(margin + dateColW, cursorY, posColW, row2H)
  drawBox(margin + dateColW + posColW, cursorY, salColW, row2H)

  drawText('3. DATE OF FILING', margin + 5, cursorY - 10, 6.5, fontBold, muted)
  if (app) {
    drawText(app.date_of_filing || app.created_at?.slice(0, 10) || '', margin + 5, cursorY - 22, 8.5, fontBold)
  }

  drawText('4. POSITION', margin + dateColW + 5, cursorY - 10, 6.5, fontBold, muted)
  if (app) {
    drawText(app.position_at_filing || '', margin + dateColW + 5, cursorY - 22, 8.5, fontBold)
  }

  drawText('5. SALARY', margin + dateColW + posColW + 5, cursorY - 10, 6.5, fontBold, muted)
  if (app && salaryText) {
    drawText(salaryText, margin + dateColW + posColW + 5, cursorY - 22, 8.5, fontBold)
  }

  cursorY -= row2H

  // =========================================================================
  // SECTION 6: DETAILS OF APPLICATION
  // =========================================================================
  const sec6HeaderH = 16
  drawBox(margin, cursorY, contentWidth, sec6HeaderH, fillHeader)
  const sec6Title = '6. DETAILS OF APPLICATION'
  const sec6TitleW = fontBold.widthOfTextAtSize(sec6Title, 8.5)
  drawText(sec6Title, centerX - sec6TitleW / 2, cursorY - 11, 8.5, fontBold)
  cursorY -= sec6HeaderH

  const sec6BodyH = 262
  const halfW = contentWidth / 2
  drawBox(margin, cursorY, halfW, sec6BodyH)
  drawBox(margin + halfW, cursorY, halfW, sec6BodyH)

  // 6.A
  drawText('6.A TYPE OF LEAVE TO BE AVAILED OF', margin + 5, cursorY - 11, 7.5, fontBold)
  const normalizedCode = normalizeLeaveCode(app?.leave_type)
  let y6A = cursorY - 25
  for (const item of OFFICIAL_6A_ITEMS) {
    const isChecked = isFilled && normalizedCode === item.code
    drawCheckbox(margin + 7, y6A - 1, isChecked)
    drawText(item.label, margin + 18, y6A, 6.8, isChecked ? fontBold : fontRegular)
    const lblW = (isChecked ? fontBold : fontRegular).widthOfTextAtSize(toWinAnsiSafe(item.label), 6.8)
    drawText(item.basis, margin + 20 + lblW, y6A, 5.1, fontItalic, muted)
    y6A -= 15.8
  }

  const isOtherType = isFilled && !OFFICIAL_6A_ITEMS.some((i) => i.code === normalizedCode)
  drawCheckbox(margin + 7, y6A - 1, isOtherType)
  drawText('Others:', margin + 18, y6A, 6.8, isOtherType ? fontBold : fontRegular)
  const otherLabel = isOtherType
    ? app?.other_leave_type || app?.leave_type || ''
    : ''
  page.drawLine({
    start: { x: margin + 45, y: y6A - 1 },
    end: { x: margin + halfW - 10, y: y6A - 1 },
    thickness: 0.6,
    color: borderGray,
  })
  if (otherLabel) {
    drawText(otherLabel.slice(0, 42), margin + 48, y6A + 1, 6.8, fontBold)
  }

  // 6.B
  const x6B = margin + halfW + 6
  drawText('6.B DETAILS OF LEAVE', x6B, cursorY - 11, 7.5, fontBold)
  const details = app?.details || {}
  let y6B = cursorY - 26

  drawText('In case of Vacation/Special Privilege Leave:', x6B, y6B, 7, fontItalic, muted)
  y6B -= 13
  const locWithin = isFilled && details.location === 'within_philippines'
  const locAbroad = isFilled && details.location === 'abroad'
  drawCheckbox(x6B + 4, y6B - 1, locWithin)
  drawText(
    `Within the Philippines: ${locWithin && details.specify ? details.specify.slice(0, 32) : '____________________'}`,
    x6B + 15,
    y6B,
    6.8,
    locWithin ? fontBold : fontRegular
  )
  y6B -= 14
  drawCheckbox(x6B + 4, y6B - 1, locAbroad)
  drawText(
    `Abroad (Specify): ${locAbroad && details.specify ? details.specify.slice(0, 34) : '________________________'}`,
    x6B + 15,
    y6B,
    6.8,
    locAbroad ? fontBold : fontRegular
  )

  y6B -= 18
  drawText('In case of Sick Leave:', x6B, y6B, 7, fontItalic, muted)
  y6B -= 13
  const inHosp = isFilled && details.care_type === 'in_hospital'
  const outPat = isFilled && details.care_type === 'out_patient'
  drawCheckbox(x6B + 4, y6B - 1, inHosp)
  drawText(
    `In Hospital (Specify Illness): ${inHosp && details.illness ? details.illness.slice(0, 26) : '_________________'}`,
    x6B + 15,
    y6B,
    6.8,
    inHosp ? fontBold : fontRegular
  )
  y6B -= 14
  drawCheckbox(x6B + 4, y6B - 1, outPat)
  drawText(
    `Out Patient (Specify Illness): ${outPat && details.illness ? details.illness.slice(0, 26) : '_________________'}`,
    x6B + 15,
    y6B,
    6.8,
    outPat ? fontBold : fontRegular
  )

  y6B -= 18
  drawText('In case of Special Leave Benefits for Women:', x6B, y6B, 7, fontItalic, muted)
  y6B -= 13
  const slbwIllness = isFilled && normalizedCode === 'SLBW' ? details.illness || '' : ''
  drawText(
    `(Specify Illness): ${slbwIllness ? slbwIllness.slice(0, 34) : '_____________________________'}`,
    x6B + 4,
    y6B,
    6.8,
    slbwIllness ? fontBold : fontRegular
  )

  y6B -= 18
  drawText('In case of Study Leave:', x6B, y6B, 7, fontItalic, muted)
  y6B -= 13
  const isMasters = isFilled && details.study_purpose === 'masters_completion'
  const isBar = isFilled && details.study_purpose === 'bar_board_review'
  drawCheckbox(x6B + 4, y6B - 1, isMasters)
  drawText("Completion of Master's Degree", x6B + 15, y6B, 6.8, isMasters ? fontBold : fontRegular)
  y6B -= 14
  drawCheckbox(x6B + 4, y6B - 1, isBar)
  drawText('BAR/Board Examination Review', x6B + 15, y6B, 6.8, isBar ? fontBold : fontRegular)

  y6B -= 18
  drawText('Other purpose:', x6B, y6B, 7, fontItalic, muted)
  y6B -= 13
  const isMonetization = isFilled && details.other_purpose === 'monetization'
  const isTerminal = isFilled && details.other_purpose === 'terminal_leave'
  drawCheckbox(x6B + 4, y6B - 1, isMonetization)
  drawText('Monetization of Leave Credits', x6B + 15, y6B, 6.8, isMonetization ? fontBold : fontRegular)
  y6B -= 14
  drawCheckbox(x6B + 4, y6B - 1, isTerminal)
  drawText('Terminal Leave', x6B + 15, y6B, 6.8, isTerminal ? fontBold : fontRegular)

  if (isFilled && app?.reason) {
    y6B -= 16
    drawText(`Remarks: ${app.reason.slice(0, 48)}`, x6B, y6B, 6.5, fontRegular, muted)
  }

  cursorY -= sec6BodyH

  // 6.C & 6.D
  const sec6CDH = 66
  drawBox(margin, cursorY, halfW, sec6CDH)
  drawBox(margin + halfW, cursorY, halfW, sec6CDH)

  drawText('6.C NUMBER OF WORKING DAYS APPLIED FOR', margin + 5, cursorY - 11, 7.2, fontBold)
  const daysVal = app ? String(app.working_days ?? app.total_days) : ''
  drawText(
    daysVal ? `${daysVal} working day(s)` : '___________________________',
    margin + 12,
    cursorY - 24,
    8.5,
    fontBold
  )
  drawText('INCLUSIVE DATES', margin + 5, cursorY - 39, 7, fontBold, muted)
  drawText(
    app ? `${app.start_date} to ${app.end_date}` : '___________________________',
    margin + 12,
    cursorY - 52,
    8.2,
    fontBold
  )

  drawText('6.D COMMUTATION', margin + halfW + 6, cursorY - 11, 7.2, fontBold)
  const commNotReq = isFilled && app?.commutation === 'not_requested'
  const commReq = isFilled && app?.commutation === 'requested'
  drawCheckbox(margin + halfW + 10, cursorY - 26, commNotReq)
  drawText('Not Requested', margin + halfW + 22, cursorY - 25, 7.2, commNotReq ? fontBold : fontRegular)
  drawCheckbox(margin + halfW + 105, cursorY - 26, commReq)
  drawText('Requested', margin + halfW + 117, cursorY - 25, 7.2, commReq ? fontBold : fontRegular)

  page.drawLine({
    start: { x: margin + halfW + 35, y: cursorY - 49 },
    end: { x: margin + contentWidth - 35, y: cursorY - 49 },
    thickness: 0.6,
    color: black,
  })
  const sigAppLbl = '(Signature of Applicant)'
  const sigAppW = fontRegular.widthOfTextAtSize(sigAppLbl, 6.5)
  drawText(sigAppLbl, margin + halfW + halfW / 2 - sigAppW / 2, cursorY - 58, 6.5, fontRegular, muted)

  cursorY -= sec6CDH

  // =========================================================================
  // SECTION 7: ACTION ON APPLICATION
  // =========================================================================
  const sec7HeaderH = 16
  drawBox(margin, cursorY, contentWidth, sec7HeaderH, fillHeader)
  const sec7Title = '7. DETAILS OF ACTION ON APPLICATION'
  const sec7TitleW = fontBold.widthOfTextAtSize(sec7Title, 8.5)
  drawText(sec7Title, centerX - sec7TitleW / 2, cursorY - 11, 8.5, fontBold)
  cursorY -= sec7HeaderH

  // 7.A & 7.B
  const sec7ABH = 128
  drawBox(margin, cursorY, halfW, sec7ABH)
  drawBox(margin + halfW, cursorY, halfW, sec7ABH)

  // 7.A Certification of Leave Credits
  const snapshot = (app?.credits_snapshot || null) as CreditsSnapshot | null
  drawText('7.A CERTIFICATION OF LEAVE CREDITS', margin + 5, cursorY - 11, 7.2, fontBold)
  drawText(
    `As of ${snapshot?.as_of_date || app?.date_of_filing || '______________'}`,
    margin + 35,
    cursorY - 23,
    7,
    fontRegular
  )

  const tblX = margin + 8
  const tblY = cursorY - 31
  const c1 = 96
  const c2 = 76
  const c3 = 76
  const rh = 14
  const headers = ['', 'Vacation Leave', 'Sick Leave']
  headers.forEach((hText, idx) => {
    const x = tblX + (idx === 0 ? 0 : idx === 1 ? c1 : c1 + c2)
    const w = idx === 0 ? c1 : idx === 1 ? c2 : c3
    drawBox(x, tblY, w, rh, fillHeader)
    drawText(hText, x + 4, tblY - 10, 6.5, fontBold)
  })

  const creditRows = [
    [
      'Total Earned',
      snapshot ? Number(snapshot.vacation?.total_earned ?? 0).toFixed(2) : '',
      snapshot ? Number(snapshot.sick?.total_earned ?? 0).toFixed(2) : '',
    ],
    [
      'Less this application',
      snapshot ? Number(snapshot.vacation?.less_this_app ?? 0).toFixed(2) : '',
      snapshot ? Number(snapshot.sick?.less_this_app ?? 0).toFixed(2) : '',
    ],
    [
      'Balance',
      snapshot ? Number(snapshot.vacation?.balance ?? 0).toFixed(2) : '',
      snapshot ? Number(snapshot.sick?.balance ?? 0).toFixed(2) : '',
    ],
  ]

  creditRows.forEach((rowVals, rIdx) => {
    const ry = tblY - rh * (rIdx + 1)
    rowVals.forEach((val, cIdx) => {
      const x = tblX + (cIdx === 0 ? 0 : cIdx === 1 ? c1 : c1 + c2)
      const w = cIdx === 0 ? c1 : cIdx === 1 ? c2 : c3
      drawBox(x, ry, w, rh)
      drawText(val, x + 4, ry - 10, 6.8, cIdx === 0 || rIdx === 2 ? fontBold : fontRegular)
    })
  })

  page.drawLine({
    start: { x: margin + 35, y: cursorY - 103 },
    end: { x: margin + halfW - 35, y: cursorY - 103 },
    thickness: 0.6,
    color: black,
  })
  const hrmoU = toWinAnsiSafe(hrmoName.toUpperCase())
  drawText(hrmoU, margin + halfW / 2 - fontBold.widthOfTextAtSize(hrmoU, 7) / 2, cursorY - 112, 7, fontBold)
  const hrmoT = toWinAnsiSafe(hrmoTitle)
  drawText(hrmoT, margin + halfW / 2 - fontRegular.widthOfTextAtSize(hrmoT, 6.5) / 2, cursorY - 121, 6.5, fontRegular, muted)

  // 7.B Recommendation
  const x7B = margin + halfW + 6
  drawText('7.B RECOMMENDATION', x7B, cursorY - 11, 7.2, fontBold)
  const isApprovedStatus = app?.status === 'APPROVED'
  const recApp = isFilled && app?.recommendation === 'for_approval'
  const recDis = isFilled && app?.recommendation === 'for_disapproval'
  drawCheckbox(x7B + 6, cursorY - 29, recApp)
  drawText('For approval', x7B + 18, cursorY - 28, 7.2, recApp ? fontBold : fontRegular)
  drawCheckbox(x7B + 6, cursorY - 45, recDis)
  drawText('For disapproval due to:', x7B + 18, cursorY - 44, 7.2, recDis ? fontBold : fontRegular)

  const recReasonText =
    isFilled && (recDis || app?.recommendation_reason)
      ? (app?.recommendation_reason || '').slice(0, 110)
      : ''
  if (recReasonText) {
    const line1 = recReasonText.slice(0, 52)
    const line2 = recReasonText.slice(52, 104)
    drawText(line1, x7B + 12, cursorY - 58, 6.8, fontRegular)
    if (line2) drawText(line2, x7B + 12, cursorY - 69, 6.8, fontRegular)
  } else {
    page.drawLine({ start: { x: x7B + 12, y: cursorY - 60 }, end: { x: margin + contentWidth - 12, y: cursorY - 60 }, thickness: 0.5, color: borderGray })
    page.drawLine({ start: { x: x7B + 12, y: cursorY - 72 }, end: { x: margin + contentWidth - 12, y: cursorY - 72 }, thickness: 0.5, color: borderGray })
  }

  page.drawLine({
    start: { x: margin + halfW + 35, y: cursorY - 103 },
    end: { x: margin + contentWidth - 35, y: cursorY - 103 },
    thickness: 0.6,
    color: black,
  })
  const supLabel = toWinAnsiSafe((supervisorName || 'Immediate Supervisor').toUpperCase())
  drawText(supLabel, margin + halfW + halfW / 2 - fontBold.widthOfTextAtSize(supLabel, 7) / 2, cursorY - 112, 7, fontBold)
  const supSub = '(Authorized Official / Direct Supervisor)'
  drawText(supSub, margin + halfW + halfW / 2 - fontRegular.widthOfTextAtSize(supSub, 6.2) / 2, cursorY - 121, 6.2, fontRegular, muted)

  cursorY -= sec7ABH

  // 7.C & 7.D
  const sec7CDH = 128
  drawBox(margin, cursorY, contentWidth, sec7CDH)

  drawText('7.C APPROVED FOR:', margin + 8, cursorY - 14, 7.5, fontBold)
  drawText('7.D DISAPPROVED DUE TO:', margin + halfW + 6, cursorY - 14, 7.5, fontBold)

  const statusStr = String(app?.status || '')
  const isDisapprovedStatus =
    isFilled && (statusStr === 'REJECTED' || statusStr === 'DISAPPROVED')

  const daysPayStr = isApprovedStatus
    ? String(app?.approved_days_with_pay ?? app?.working_days ?? app?.total_days ?? 0)
    : '_____'
  const daysNoPayStr = isApprovedStatus
    ? String(app?.approved_days_without_pay ?? 0)
    : '_____'
  const othersStr = isApprovedStatus && app?.approved_others
    ? app.approved_others.slice(0, 32)
    : '_____'

  drawText(`${daysPayStr} days with pay`, margin + 16, cursorY - 30, 7.5, isApprovedStatus ? fontBold : fontRegular)
  drawText(`${daysNoPayStr} days without pay`, margin + 16, cursorY - 44, 7.5, isApprovedStatus ? fontBold : fontRegular)
  drawText(`${othersStr} others (Specify)`, margin + 16, cursorY - 58, 7.5, isApprovedStatus ? fontBold : fontRegular)

  if (isDisapprovedStatus) {
    const disReason = (app?.disapproval_reason || app?.admin_remarks || 'Disapproved').slice(0, 110)
    drawText(disReason.slice(0, 50), margin + halfW + 10, cursorY - 30, 7.2, fontBold)
    if (disReason.length > 50) {
      drawText(disReason.slice(50, 100), margin + halfW + 10, cursorY - 42, 7.2, fontBold)
    }
  } else {
    page.drawLine({ start: { x: margin + halfW + 10, y: cursorY - 33 }, end: { x: margin + contentWidth - 12, y: cursorY - 33 }, thickness: 0.5, color: borderGray })
    page.drawLine({ start: { x: margin + halfW + 10, y: cursorY - 47 }, end: { x: margin + contentWidth - 12, y: cursorY - 47 }, thickness: 0.5, color: borderGray })
  }

  // Final Approver Signatory
  page.drawLine({
    start: { x: centerX - 115, y: cursorY - 96 },
    end: { x: centerX + 115, y: cursorY - 96 },
    thickness: 0.75,
    color: black,
  })
  const finalApproverName = toWinAnsiSafe((approverName || mhoName).toUpperCase())
  drawText(
    finalApproverName,
    centerX - fontBold.widthOfTextAtSize(finalApproverName, 8) / 2,
    cursorY - 106,
    8,
    fontBold
  )
  const finalApproverTitle = toWinAnsiSafe(approverTitle || mhoTitle)
  drawText(
    finalApproverTitle,
    centerX - fontRegular.widthOfTextAtSize(finalApproverTitle, 7) / 2,
    cursorY - 116,
    7,
    fontRegular,
    muted
  )

  if (app?.processed_at && (isApprovedStatus || isDisapprovedStatus)) {
    const dateLine = `Date Acted: ${app.processed_at.slice(0, 10)}`
    drawText(dateLine, margin + contentWidth - 110, cursorY - 116, 7, fontBold, tealAccent)
  }

  // =========================================================================
  // WATERMARK IF NOT YET APPROVED (Pre-filled mode)
  // =========================================================================
  if (isFilled && app && statusStr !== 'APPROVED') {
    const watermarkText =
      statusStr === 'REJECTED' || statusStr === 'DISAPPROVED'
        ? 'DISAPPROVED'
        : statusStr === 'CANCELLED'
        ? 'CANCELLED'
        : 'DRAFT / PENDING'

    page.drawText(watermarkText, {
      x: width * 0.16,
      y: height * 0.36,
      size: 46,
      font: fontBold,
      color: rgb(0.75, 0.15, 0.15),
      opacity: 0.16,
      rotate: degrees(35),
    })
  }

  return pdfDoc.save()
}

export async function downloadCsForm6Pdf(options: CsForm6PdfOptions): Promise<string> {
  const bytes = await generateCsForm6PdfBytes(options)
  const filename = buildCsForm6Filename(
    options.application?.employee_name,
    options.application?.date_of_filing || options.application?.created_at,
    options.mode
  )

  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)

  return filename
}
