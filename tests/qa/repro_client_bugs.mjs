import { createClient } from '@supabase/supabase-js'
import {
  QA_SUPABASE_URL,
  QA_SUPABASE_ANON_KEY,
  QA_PASSWORD,
} from './qa_config.mjs'
import { seedQaData } from './seed_qa.mjs'

const ALL_TYPES = [
  { code: 'VL', advance: 5, details: { location: 'within_philippines', specify: 'Cagayan de Oro' } },
  { code: 'FL', advance: 5, details: { location: 'within_philippines', specify: 'Manolo Fortich' } },
  { code: 'SL', advance: 0, details: { care_type: 'out_patient', illness: 'Fever' } },
  { code: 'ML', advance: 0, details: {} },
  { code: 'PL', advance: 0, details: {} },
  { code: 'SPL', advance: 5, details: { location: 'within_philippines', specify: 'Home' } },
  { code: 'SOLO', advance: 0, details: {} },
  { code: 'STUDY', advance: 0, details: { study_purpose: 'masters_completion' } },
  { code: 'VAWC', advance: 0, details: {} },
  { code: 'REHAB', advance: 0, details: {} },
  { code: 'SLBW', advance: 0, details: { illness: 'Gynecologic recovery' } },
  { code: 'CALAMITY', advance: 0, details: {} },
  { code: 'ADOPT', advance: 0, details: {} },
  { code: 'WL', advance: 5, details: {} },
  { code: 'CTO', advance: 5, details: {} },
  { code: 'OTHER', advance: 0, details: { specify: 'Special personal matter' } },
]

async function signIn(email) {
  const c = createClient(QA_SUPABASE_URL, QA_SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error } = await c.auth.signInWithPassword({ email, password: QA_PASSWORD })
  if (error) throw error
  return c
}

function manilaDateOffset(days) {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function weekdayOffset(minDays) {
  let off = minDays
  while (true) {
    const iso = manilaDateOffset(off)
    const dow = new Date(`${iso}T00:00:00Z`).getUTCDay()
    if (dow >= 1 && dow <= 5) return iso
    off++
  }
}

async function main() {
  const seed = await seedQaData()
  const ids = seed.userIds
  const head = await signIn('qa+head@mho-test.local')
  const admin = await signIn('qa+admin@mho-test.local')
  const sup = await signIn('qa+supervisor@mho-test.local')
  const staffSup = await signIn('qa+staff1@mho-test.local')
  const staffNoSup = await signIn('qa+staff_nosup@mho-test.local')

  console.log('=== 1. REPRO ALL 16 LEAVE TYPES AS STAFF (NO SUP) -> HEAD APPROVE ===')
  for (let i = 0; i < ALL_TYPES.length; i++) {
    const t = ALL_TYPES[i]
    const day = weekdayOffset(7 + i * 2)
    const ins = await staffNoSup
      .from('leave_applications')
      .insert({
        user_id: ids.staff_nosup,
        employee_name: 'Pedro QA NoSupervisor',
        leave_type: t.code,
        other_leave_type: t.code === 'OTHER' ? 'QA Reason' : null,
        start_date: day,
        end_date: day,
        details: t.details,
        commutation: 'not_requested',
        reason: `Repro ${t.code}`,
        status: 'SUBMITTED',
      })
      .select('id, status, control_number, working_days')
      .single()

    let appErr = null
    if (!ins.error && ins.data) {
      const appRes = await head.rpc('approve_leave', {
        p_leave_id: ins.data.id,
        p_approved_days_with_pay: ins.data.working_days,
        p_approved_days_without_pay: 0,
        p_remarks: `Head approve ${t.code}`,
      })
      appErr = appRes.error?.message || null
    }
    console.log(
      `[staff_nosup ${t.code}] insertErr=${ins.error?.message || 'NONE'} | status=${ins.data?.status} | ctrl=${ins.data?.control_number} | headApproveErr=${appErr || 'NONE'}`
    )
  }

  console.log('\n=== 2. REPRO STAFF WITH SUPERVISOR -> CHECK HEAD/ADMIN/SUPERVISOR VISIBILITY ===')
  const supDay = weekdayOffset(45)
  const supIns = await staffSup
    .from('leave_applications')
    .insert({
      user_id: ids.staff1,
      employee_name: 'Juan QA Nurse',
      leave_type: 'VL',
      start_date: supDay,
      end_date: supDay,
      details: { location: 'within_philippines', specify: 'Manolo' },
      commutation: 'not_requested',
      reason: 'Repro supervised VL',
      status: 'SUBMITTED',
    })
    .select('id, status, control_number')
    .single()
  const { data: headVisibleApps } = await head
    .from('leave_applications')
    .select('id, status, user_id')
    .in('status', ['SUBMITTED', 'PENDING', 'RECOMMENDED', 'NOT_RECOMMENDED'])
  const { data: headAudit } = await head
    .from('audit_logs')
    .select('id, action_type, record_id')
    .eq('table_name', 'leave_applications')
    .eq('record_id', String(supIns.data?.id))
  const { data: supLogs } = await head
    .from('approval_logs')
    .select('id, action, acting_as')
    .eq('application_id', supIns.data?.id)
  console.log('Supervised leave:', supIns.data, 'headVisibleQueueRows=', headVisibleApps?.length, 'audit=', headAudit?.length, 'approval_logs=', supLogs?.length)

  console.log('\n=== 3. REPRO MHO_ADMIN & MHO_HEAD FILING ===')
  const admDay = weekdayOffset(50)
  const admSelf = await admin
    .from('leave_applications')
    .insert({
      user_id: ids.admin,
      employee_name: 'Roberto QA Admin',
      leave_type: 'VL',
      start_date: admDay,
      end_date: admDay,
      details: { location: 'within_philippines', specify: 'Bukidnon' },
      commutation: 'not_requested',
      reason: 'Admin self VL',
      status: 'SUBMITTED',
    })
    .select('id, status, control_number')
    .single()
  const admOnBehalf = await admin
    .from('leave_applications')
    .insert({
      user_id: ids.staff1,
      created_by_admin_id: ids.admin,
      employee_name: 'Juan QA Nurse',
      leave_type: 'SL',
      start_date: admDay,
      end_date: admDay,
      details: { care_type: 'out_patient', illness: 'Flu' },
      commutation: 'not_requested',
      reason: 'Admin on behalf',
      status: 'SUBMITTED',
    })
    .select('id, status, control_number')
    .single()
  const headSelf = await head
    .from('leave_applications')
    .insert({
      user_id: ids.head,
      employee_name: 'Dr. Joanne QA Head',
      leave_type: 'VL',
      start_date: admDay,
      end_date: admDay,
      details: { location: 'within_philippines', specify: 'Cebu' },
      commutation: 'not_requested',
      reason: 'Head self VL',
      status: 'SUBMITTED',
    })
    .select('id, status, control_number')
    .single()
  const headOnBehalf = await head
    .from('leave_applications')
    .insert({
      user_id: null,
      created_by_admin_id: ids.head,
      employee_name: 'WalkIn By Head',
      leave_type: 'VL',
      start_date: admDay,
      end_date: admDay,
      details: { location: 'within_philippines', specify: 'Manolo' },
      commutation: 'not_requested',
      reason: 'Head walk-in',
      status: 'SUBMITTED',
    })
    .select('id, status, control_number')
    .single()

  console.log('Admin SELF:', admSelf.error?.message || admSelf.data)
  console.log('Admin ON_BEHALF:', admOnBehalf.error?.message || admOnBehalf.data)
  console.log('Head SELF:', headSelf.error?.message || headSelf.data)
  console.log('Head ON_BEHALF:', headOnBehalf.error?.message || headOnBehalf.data)
}

await main()
