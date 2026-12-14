import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
import { execSync } from 'node:child_process'
import { PDFDocument } from 'pdf-lib'
import {
  QA_SUPABASE_URL,
  QA_SUPABASE_ANON_KEY,
  QA_SUPABASE_SERVICE_ROLE_KEY,
  QA_PASSWORD,
} from './qa_config.mjs'
import { seedQaData } from './seed_qa.mjs'

const adminClient = createClient(QA_SUPABASE_URL, QA_SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const extra = []
function rec(area, id, title, status, expected, actual, evidence = '') {
  extra.push({ area, id, title, status, expected, actual, evidence })
  console.log(`[${status}] ${id} (${area}): ${title} -> ${actual}`)
}

async function signInAs(email) {
  const client = createClient(QA_SUPABASE_URL, QA_SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error } = await client.auth.signInWithPassword({ email, password: QA_PASSWORD })
  if (error) throw error
  return client
}

function manilaDateOffset(days) {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function nextWeekdayPair(minDaysAhead) {
  let offset = minDaysAhead
  while (true) {
    const iso = manilaDateOffset(offset)
    const dow = new Date(`${iso}T00:00:00Z`).getUTCDay()
    if (dow >= 1 && dow <= 4) return [iso, manilaDateOffset(offset + 1)]
    offset += 1
  }
}

async function main() {
  const seed = await seedQaData()
  const ids = seed.userIds
  const head = await signInAs('qa+head@mho-test.local')
  const admin = await signInAs('qa+admin@mho-test.local')
  const sup = await signInAs('qa+supervisor@mho-test.local')
  const staff1 = await signInAs('qa+staff1@mho-test.local')
  const staff2 = await signInAs('qa+staff2@mho-test.local')

  // 1. Verify NOT_RECOMMENDED -> DISAPPROVED (reject_leave) + empty reason rejected + credits untouched
  const [d1, d2] = nextWeekdayPair(80)
  const { data: rejApp } = await staff1
    .from('leave_applications')
    .insert({
      user_id: ids.staff1,
      employee_name: 'Juan QA Nurse',
      leave_type: 'VL',
      start_date: d1,
      end_date: d2,
      total_days: 2,
      working_days: 2,
      reason: 'QA Disapproval path',
      status: 'SUBMITTED',
      details: { location: 'within_philippines', specify: 'Manolo' },
    })
    .select('*')
    .single()
  const { data: notRec } = await sup.rpc('recommend_leave', {
    p_leave_id: rejApp.id,
    p_recommendation: 'for_disapproval',
    p_reason: 'Peak BHU schedule',
  })
  const { error: emptyDisErr } = await head.rpc('reject_leave', {
    p_leave_id: rejApp.id,
    p_disapproval_reason: '   ',
  })
  const { data: disRes } = await head.rpc('reject_leave', {
    p_leave_id: rejApp.id,
    p_disapproval_reason: 'Denied due to staffing prioritization',
  })
  rec(
    'B. Lifecycle',
    'QA-B28',
    'NOT_RECOMMENDED -> DISAPPROVED requires reason & keeps credits intact',
    notRec?.status === 'NOT_RECOMMENDED' && emptyDisErr && disRes?.status === 'DISAPPROVED' ? 'PASS' : 'FAIL',
    'NOT_RECOMMENDED -> empty reason rejected -> DISAPPROVED',
    `rec=${notRec?.status}, emptyErr=${Boolean(emptyDisErr)}, final=${disRes?.status}`,
    disRes?.disapproval_reason || ''
  )

  // 2. Verify MHO_ADMIN cannot approve STAFF leave
  const [d3, d4] = nextWeekdayPair(85)
  const { data: admTarget } = await staff1
    .from('leave_applications')
    .insert({
      user_id: ids.staff1,
      employee_name: 'Juan QA Nurse',
      leave_type: 'VL',
      start_date: d3,
      end_date: d4,
      total_days: 2,
      working_days: 2,
      reason: 'QA Admin approval block',
      status: 'SUBMITTED',
      details: { location: 'within_philippines', specify: 'Manolo' },
    })
    .select('*')
    .single()
  await sup.rpc('recommend_leave', {
    p_leave_id: admTarget.id,
    p_recommendation: 'for_approval',
    p_reason: 'OK',
  })
  const { error: admAppErr } = await admin.rpc('approve_leave', {
    p_leave_id: admTarget.id,
    p_approved_days_with_pay: 2,
    p_approved_days_without_pay: 0,
    p_remarks: 'Admin unauthorized approval',
  })
  rec(
    'B. Lifecycle',
    'QA-B29',
    'MHO_ADMIN blocked from approving STAFF leave',
    admAppErr ? 'PASS' : 'FAIL',
    'Least privilege violation',
    admAppErr ? admAppErr.message : 'MHO_ADMIN approved staff leave!',
    admAppErr?.message || ''
  )

  // Pre-approval cancel by STAFF
  const { data: preCan, error: preCanErr } = await staff1.rpc('cancel_leave', {
    p_leave_id: admTarget.id,
    p_reason: 'Staff changed plans before approval',
  })
  rec(
    'B. Lifecycle',
    'QA-B30',
    'STAFF cancels own RECOMMENDED leave before final approval',
    !preCanErr && preCan?.status === 'CANCELLED' ? 'PASS' : 'FAIL',
    'status=CANCELLED',
    preCanErr ? preCanErr.message : `status=${preCan?.status}`,
    ''
  )

  // 3. Direct SQL Staff-Mix Imbalance Warning & Facility Coverage Warning verification
  // Ensure staff2 has plenty of VL credits and staff1 has an approved leave on d5..d6 in Alae
  const [d5, d6] = nextWeekdayPair(90)
  await adminClient.from('leave_balances').update({ vacation_credits: 10 }).eq('user_id', ids.staff2)
  const { data: mixPrep } = await staff1
    .from('leave_applications')
    .insert({
      user_id: ids.staff1,
      employee_name: 'Juan QA Nurse',
      leave_type: 'VL',
      start_date: d5,
      end_date: d6,
      total_days: 2,
      working_days: 2,
      reason: 'QA Staff-mix nurse 1 leave',
      status: 'SUBMITTED',
      details: { location: 'within_philippines', specify: 'Alae' },
    })
    .select('*')
    .single()
  await sup.rpc('recommend_leave', { p_leave_id: mixPrep.id, p_recommendation: 'for_approval', p_reason: 'Prep' })
  await head.rpc('approve_leave', { p_leave_id: mixPrep.id, p_approved_days_with_pay: 2, p_approved_days_without_pay: 0, p_remarks: 'Approved' })

  const { data: mixSched } = await staff2.rpc('evaluate_schedule_conflict', {
    p_user_id: ids.staff2,
    p_start_date: d5,
    p_end_date: d6,
  })
  const mixRow = Array.isArray(mixSched) ? mixSched[0] : mixSched
  rec(
    'F. DSS',
    'QA-F2',
    'evaluate_schedule_conflict flags Facility/Staff-Mix Imbalance when 0 Nurses remain in Alae (Physician remains)',
    mixRow?.warning === true ? 'PASS' : 'FAIL',
    'warning=true citing Facility Coverage or Staff-Mix Imbalance',
    JSON.stringify(mixRow),
    JSON.stringify(mixRow)
  )

  // Also test Expired License deployment restriction in RPC `update_personnel_assignment`
  const alae = seed.barangays['Alae']
  const { error: expDeployErr } = await admin.rpc('update_personnel_assignment', {
    p_user_id: ids.expired,
    p_barangay_id: alae.id,
    p_position: 'Midwife I',
    p_employment_status: 'Permanent',
    p_contact_number: null,
  })
  rec(
    'E. Admin',
    'QA-E5',
    'Server-side update_personnel_assignment RPC blocks or allows deploying expired-license employee to BHU',
    expDeployErr ? 'PASS' : 'FAIL',
    'Server enforces expired-license deployment block (matching UI check)',
    expDeployErr
      ? `Blocked in RPC: ${expDeployErr.message}`
      : 'UI blocks expired-license deploy, but server RPC update_personnel_assignment allowed it!',
    expDeployErr?.message || 'RPC returned success'
  )

  // 4. Test MHO_HEAD writing system_settings on DelegationScreen endpoint
  const { error: headSettingsErr } = await head.from('system_settings').upsert({
    key: 'min_duty_staff',
    value: '2',
  })
  rec(
    'E. Admin',
    'QA-E6',
    'MHO_HEAD attempting to save system_settings (as allowed in DelegationScreen UI)',
    !headSettingsErr ? 'PASS' : 'FAIL',
    'Succeeds if UI grants MHO_HEAD access, OR UI restricts to MHO_ADMIN',
    headSettingsErr ? `RLS Blocked MHO_HEAD: ${headSettingsErr.message}` : 'Allowed',
    headSettingsErr?.message || ''
  )

  // 5. Verify all 8 audit_logs table triggers actually fire
  // Note: 0015 attaches triggers on profiles, leave_applications, leave_balances, employee_compensation, system_settings, leave_types, approval_delegations, barangays
  await adminClient.from('leave_types').update({ name: 'Vacation Leave' }).eq('code', 'VL')
  await adminClient.from('barangays').update({ authorized_slots: 4 }).eq('id', alae.id)
  const audTables = execSync(
    'docker exec supabase_db_supabase-qa psql -U postgres -d postgres -t -A -c "SELECT string_agg(DISTINCT table_name, \',\' ORDER BY table_name) FROM public.audit_logs WHERE table_name IS NOT NULL;"',
    { encoding: 'utf8' }
  ).trim()
  const countTables = audTables ? audTables.split(',').length : 0
  rec(
    'G. Audit',
    'QA-G3',
    'Audit trigger coverage across all 8 core tables',
    countTables === 8 ? 'PASS' : 'FAIL',
    '8 audited tables firing audit_logs rows',
    `${countTables} table(s) observed: ${audTables}`,
    audTables
  )

  // 6. PDF generation check via Vitest / compiled TS or pdf-lib directly
  // Invoke vitest on leavePdf or parse generated PDF bytes from dist/app? Let's run a small tsx/vite check via Node? Better: inspect leavePdf logic + run a quick PDF byte parse via npx vite-node or vitest!
  // Let's write a small QA vitest test file tests/qa/pdf_verify.test.ts and run vitest on it so leavePdf.ts TypeScript runs directly cleanly!
  fs.writeFileSync('qa-report/extra-qa-results.json', JSON.stringify(extra, null, 2))
}

await main()
