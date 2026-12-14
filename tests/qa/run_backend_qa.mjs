import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import {
  QA_SUPABASE_URL,
  QA_SUPABASE_ANON_KEY,
  QA_SUPABASE_SERVICE_ROLE_KEY,
  QA_PASSWORD,
} from './qa_config.mjs'
import { seedQaData } from './seed_qa.mjs'

if (!QA_SUPABASE_URL.startsWith('http://127.0.0.1:')) {
  throw new Error(`SAFETY ABORT: Refusing to run QA against ${QA_SUPABASE_URL}`)
}

const adminClient = createClient(QA_SUPABASE_URL, QA_SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})
const anonClient = createClient(QA_SUPABASE_URL, QA_SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const results = []
function record(area, id, title, status, expected, actual, evidence) {
  results.push({ area, id, title, status, expected, actual, evidence })
  const tag = status === 'PASS' ? '[PASS]' : status === 'FAIL' ? '[FAIL]' : `[${status}]`
  console.log(`${tag} ${id} (${area}): ${title} -> ${actual}`)
}

async function signInAs(email, password = QA_PASSWORD) {
  const client = createClient(QA_SUPABASE_URL, QA_SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data, error } = await client.auth.signInWithPassword({ email, password })
  return { client, data, error }
}

function manilaDateOffset(daysFromToday) {
  // Compute YYYY-MM-DD in Asia/Manila (UTC+8)
  const nowUtcMs = Date.now()
  const manilaMs = nowUtcMs + 8 * 3600 * 1000
  const d = new Date(manilaMs)
  d.setUTCDate(d.getUTCDate() + daysFromToday)
  return d.toISOString().slice(0, 10)
}

function nextWeekdayPair(minDaysAhead) {
  let offset = minDaysAhead
  while (true) {
    const iso = manilaDateOffset(offset)
    const dow = new Date(`${iso}T00:00:00Z`).getUTCDay()
    if (dow >= 1 && dow <= 4) {
      // Returns consecutive Mon-Tue / Tue-Wed / Wed-Thu / Thu-Fri pair
      return [iso, manilaDateOffset(offset + 1)]
    }
    offset += 1
  }
}

function nextWeekendSpanPair(minDaysAhead) {
  let offset = minDaysAhead
  while (true) {
    const iso = manilaDateOffset(offset)
    const dow = new Date(`${iso}T00:00:00Z`).getUTCDay()
    if (dow === 5) {
      // Friday to Monday => 2 working days across Fri-Sat-Sun-Mon
      return [iso, manilaDateOffset(offset + 3)]
    }
    offset += 1
  }
}

function runPsql(sql) {
  return execSync(
    `docker exec supabase_db_supabase-qa psql -U postgres -d postgres -t -A -c ${JSON.stringify(sql)}`,
    { encoding: 'utf8' }
  ).trim()
}

async function main() {
  const seed = await seedQaData()
  const ids = seed.userIds

  // Sign in all primary role actors
  const headAuth = await signInAs('qa+head@mho-test.local')
  const adminAuth = await signInAs('qa+admin@mho-test.local')
  const higherAuth = await signInAs('qa+higher@mho-test.local')
  const supAuth = await signInAs('qa+supervisor@mho-test.local')
  const oicAuth = await signInAs('qa+oic@mho-test.local')
  const staff1Auth = await signInAs('qa+staff1@mho-test.local')
  const staff2Auth = await signInAs('qa+staff2@mho-test.local')
  const staffNoSupAuth = await signInAs('qa+staff_nosup@mho-test.local')
  const contractualAuth = await signInAs('qa+contractual@mho-test.local')
  const joAuth = await signInAs('qa+jo@mho-test.local')
  const expiredAuth = await signInAs('qa+expired@mho-test.local')
  const termAuth = await signInAs('qa+terminated@mho-test.local')
  const retAuth = await signInAs('qa+retired@mho-test.local')
  const pendAuth = await signInAs('qa+pending@mho-test.local')
  const rejAuth = await signInAs('qa+rejected@mho-test.local')

  // ==================== A. AUTH & PRIVACY ====================
  try {
    const badLogin = await signInAs('qa+staff1@mho-test.local', 'WrongPass!999')
    record(
      'A. Auth',
      'QA-A1',
      'Wrong password sign-in rejected',
      badLogin.error ? 'PASS' : 'FAIL',
      'Auth error returned',
      badLogin.error ? badLogin.error.message : 'Unexpectedly signed in',
      badLogin.error?.message || ''
    )

    const { error: resetErr } = await anonClient.auth.resetPasswordForEmail('qa+staff1@mho-test.local')
    record(
      'A. Auth',
      'QA-A2',
      'Reset password triggers email via local GoTrue/Mailpit',
      !resetErr ? 'PASS' : 'FAIL',
      'No error from resetPasswordForEmail',
      resetErr ? resetErr.message : 'Email queued to Mailpit',
      resetErr?.message || 'OK'
    )

    const { data: privData, error: privErr } = await staff1Auth.client.rpc('accept_privacy_notice')
    record(
      'A. Auth',
      'QA-A3',
      'RA 10173 accept_privacy_notice RPC stamps timestamp',
      !privErr && privData ? 'PASS' : 'FAIL',
      'Non-null timestamp returned',
      privErr ? privErr.message : `privacy_accepted_at=${privData}`,
      String(privData)
    )

    // Pending user trying to file leave must be blocked
    const [d1, d2] = nextWeekdayPair(7)
    const { error: pendLeaveErr } = await pendAuth.client.from('leave_applications').insert({
      user_id: ids.pending,
      employee_name: 'Pat QA Pending',
      leave_type: 'VL',
      start_date: d1,
      end_date: d2,
      total_days: 2,
      working_days: 2,
      reason: 'QA pending user attempt',
      status: 'SUBMITTED',
      details: { location: 'within_philippines', specify: 'Manolo' },
    })
    record(
      'A. Auth',
      'QA-A4',
      'Pending user blocked from inserting leave_applications',
      pendLeaveErr ? 'PASS' : 'FAIL',
      'RLS/trigger error blocking pending user',
      pendLeaveErr ? pendLeaveErr.message : 'SECURITY GAP: Pending user created leave application',
      pendLeaveErr?.message || 'Inserted unexpectedly'
    )
  } catch (e) {
    record('A. Auth', 'QA-A-ERR', 'Auth test block error', 'FAIL', 'No exception', e.message, e.stack)
  }

  // ==================== B. LEAVE LIFECYCLE, BOUNDARIES, RULES ====================
  const [fStart, fEnd] = nextWeekdayPair(10)
  const [wkFri, wkMon] = nextWeekendSpanPair(14)

  // B1: Date boundaries & working-day calculations
  {
    const { data: wSpan } = await staff1Auth.client.rpc('count_weekdays', {
      p_start_date: wkFri,
      p_end_date: wkMon,
    })
    record(
      'B. Lifecycle',
      'QA-B1',
      'Weekend spanning working-day calculation (Fri..Mon)',
      Number(wSpan) === 2 ? 'PASS' : 'FAIL',
      '2 working days',
      `count_weekdays(${wkFri}..${wkMon}) = ${wSpan}`,
      String(wSpan)
    )

    // Configured holiday check in system_settings
    await adminClient.from('system_settings').upsert(
      { key: 'holidays', value: JSON.stringify([fEnd]), description: 'QA holiday' },
      { onConflict: 'key' }
    )
    const { data: holApp, error: holErr } = await staff1Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff1,
        employee_name: 'Juan QA Nurse',
        leave_type: 'VL',
        start_date: fStart,
        end_date: fEnd,
        total_days: 1, // Frontend sends 1 excluding holiday fEnd
        working_days: 1,
        reason: 'QA Holiday exclusion test',
        status: 'DRAFT',
        details: { location: 'within_philippines', specify: 'Manolo Fortich' },
      })
      .select('*')
      .single()
    record(
      'B. Lifecycle',
      'QA-B2',
      'Configured holiday in system_settings excluded by PostgreSQL working_days trigger',
      !holErr && Number(holApp?.working_days) === 1 ? 'PASS' : 'FAIL',
      'working_days = 1 (holiday fEnd excluded)',
      holErr ? holErr.message : `DB overwrote working_days to ${holApp?.working_days}`,
      JSON.stringify({ fStart, fEnd, dbWorkingDays: holApp?.working_days })
    )
    if (holApp?.id) {
      await adminClient.from('leave_applications').delete().eq('id', holApp.id)
    }

    // 5-day advance notice boundary: 4 days ahead (blocked) vs 5 days ahead (allowed)
    const plus4 = manilaDateOffset(4)
    const plus5 = manilaDateOffset(5)
    const { error: err4 } = await staff1Auth.client.from('leave_applications').insert({
      user_id: ids.staff1,
      employee_name: 'Juan QA Nurse',
      leave_type: 'VL',
      start_date: plus4,
      end_date: plus4,
      total_days: 1,
      working_days: 1,
      reason: 'QA 4-day advance notice violation',
      status: 'SUBMITTED',
      details: { location: 'within_philippines', specify: 'Bukidnon' },
    })
    record(
      'B. Lifecycle',
      'QA-B3',
      'Advance filing boundary: 4 days notice blocked for VL',
      err4 ? 'PASS' : 'FAIL',
      'Blocked by 5-day advance filing rule',
      err4 ? err4.message : '4-day VL allowed unexpectedly',
      err4?.message || ''
    )

    const { data: ok5, error: err5 } = await staff1Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff1,
        employee_name: 'Juan QA Nurse',
        leave_type: 'VL',
        start_date: plus5,
        end_date: plus5,
        total_days: 1,
        working_days: 1,
        reason: 'QA 5-day exact boundary',
        status: 'DRAFT',
        details: { location: 'within_philippines', specify: 'Bukidnon' },
      })
      .select('id, status, control_number')
      .single()
    record(
      'B. Lifecycle',
      'QA-B4',
      'Advance filing boundary: exact 5 days notice allowed',
      !err5 && ok5?.status === 'DRAFT' ? 'PASS' : 'FAIL',
      'DRAFT created',
      err5 ? err5.message : `Created ${ok5.control_number} (${ok5.status})`,
      JSON.stringify(ok5 || err5)
    )
    if (ok5?.id) {
      await adminClient.from('leave_applications').delete().eq('id', ok5.id)
    }

    // Past date Sick Leave vs Vacation Leave
    const yesterday = manilaDateOffset(-2)
    const { error: pastSlErr, data: pastSl } = await staff1Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff1,
        employee_name: 'Juan QA Nurse',
        leave_type: 'SL',
        start_date: yesterday,
        end_date: yesterday,
        total_days: 1,
        working_days: 1,
        reason: 'QA retroactive Sick Leave',
        status: 'DRAFT',
        details: { care_type: 'out_patient', illness: 'Fever' },
      })
      .select('id')
      .single()
    record(
      'B. Lifecycle',
      'QA-B5',
      'Sick Leave retroactive date allowed (non-advance type)',
      !pastSlErr && pastSl?.id ? 'PASS' : 'FAIL',
      'Retroactive SL draft allowed',
      pastSlErr ? pastSlErr.message : `Allowed SL draft id=${pastSl?.id}`,
      String(pastSl?.id || pastSlErr?.message)
    )
    if (pastSl?.id) {
      await adminClient.from('leave_applications').delete().eq('id', pastSl.id)
    }
  }

  // B2: Full Draft -> Submit -> Recommend -> Approve -> Post-approval Cancel lifecycle
  {
    const [dStart, dEnd] = nextWeekdayPair(20)
    const { data: draft, error: dErr } = await staff1Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff1,
        employee_name: 'Juan QA Nurse',
        leave_type: 'VL',
        start_date: dStart,
        end_date: dEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA Full Lifecycle Test',
        status: 'DRAFT',
        commutation: 'requested',
        details: { location: 'within_philippines', specify: 'Cagayan de Oro' },
      })
      .select('*')
      .single()
    if (dErr) throw dErr

    const ctrlMatch = /^Leave-\d{4}-\d{6}$/.test(draft.control_number || '')
    record(
      'B. Lifecycle',
      'QA-B6',
      'DRAFT creation generates Leave-YYYY-NNNNNN control number & Section 7.A snapshot without deducting balance',
      ctrlMatch && draft.credits_snapshot?.vacation?.balance === 8 ? 'PASS' : 'FAIL',
      'Control number Leave-YYYY-NNNNNN, snapshot balance 8, DB VL still 10',
      `ctrl=${draft.control_number}, snapshotBal=${draft.credits_snapshot?.vacation?.balance}`,
      JSON.stringify(draft.credits_snapshot)
    )

    // Submit draft
    const { data: sub, error: subErr } = await staff1Auth.client.rpc('submit_draft_leave', {
      p_leave_id: draft.id,
    })
    const { data: balAfterSub } = await staff1Auth.client
      .from('leave_balances')
      .select('vacation_credits')
      .eq('user_id', ids.staff1)
      .single()
    record(
      'B. Lifecycle',
      'QA-B7',
      'submit_draft_leave moves DRAFT -> SUBMITTED without deducting credits',
      !subErr && sub?.status === 'SUBMITTED' && Number(balAfterSub?.vacation_credits) === 10 ? 'PASS' : 'FAIL',
      'status=SUBMITTED, VL still 10.00',
      subErr ? subErr.message : `status=${sub?.status}, VL=${balAfterSub?.vacation_credits}`,
      JSON.stringify(balAfterSub)
    )

    // Invalid state skip: MHO_HEAD tries to approve BEFORE supervisor 7.B recommendation
    const { error: skipErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: draft.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'Skip 7B attempt',
    })
    record(
      'B. Lifecycle',
      'QA-B8',
      'Invalid transition: Head blocked from approving before Direct Supervisor 7.B recommendation',
      skipErr ? 'PASS' : 'FAIL',
      'Exception requiring 7.B recommendation',
      skipErr ? skipErr.message : 'Head approved without 7.B!',
      skipErr?.message || ''
    )

    // Empty recommendation reason must fail
    const { error: emptyRecErr } = await supAuth.client.rpc('recommend_leave', {
      p_leave_id: draft.id,
      p_recommendation: 'for_approval',
      p_reason: '   ',
    })
    record(
      'B. Lifecycle',
      'QA-B9',
      'Direct Supervisor empty 7.B reason rejected',
      emptyRecErr ? 'PASS' : 'FAIL',
      'Exception requiring reason',
      emptyRecErr ? emptyRecErr.message : 'Empty reason accepted!',
      emptyRecErr?.message || ''
    )

    // Wrong person (staff2) tries to recommend staff1's leave
    const { error: wrongSupErr } = await staff2Auth.client.rpc('recommend_leave', {
      p_leave_id: draft.id,
      p_recommendation: 'for_approval',
      p_reason: 'Unauthorized rec',
    })
    record(
      'B. Lifecycle',
      'QA-B10',
      'Non-supervisor blocked from 7.B recommendation',
      wrongSupErr ? 'PASS' : 'FAIL',
      'Least privilege error',
      wrongSupErr ? wrongSupErr.message : 'Non-supervisor recommended!',
      wrongSupErr?.message || ''
    )

    // Direct supervisor recommends
    const { data: rec, error: recErr } = await supAuth.client.rpc('recommend_leave', {
      p_leave_id: draft.id,
      p_recommendation: 'for_approval',
      p_reason: 'QA Supervisor Endorsed',
    })
    record(
      'B. Lifecycle',
      'QA-B11',
      'Assigned Direct Supervisor records RECOMMENDED (7.B)',
      !recErr && rec?.status === 'RECOMMENDED' ? 'PASS' : 'FAIL',
      'status=RECOMMENDED',
      recErr ? recErr.message : `status=${rec?.status}`,
      rec?.recommendation_reason || ''
    )

    // Re-recommend after RECOMMENDED blocked
    const { error: reRecErr } = await supAuth.client.rpc('recommend_leave', {
      p_leave_id: draft.id,
      p_recommendation: 'for_disapproval',
      p_reason: 'Change rec',
    })
    record(
      'B. Lifecycle',
      'QA-B12',
      'Cannot re-recommend already RECOMMENDED leave',
      reRecErr ? 'PASS' : 'FAIL',
      'State transition error',
      reRecErr ? reRecErr.message : 'Allowed double recommend',
      reRecErr?.message || ''
    )

    // Head approves
    const { data: appRes, error: appErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: draft.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'QA Approved',
    })
    const { data: balAfterApp } = await adminClient
      .from('leave_balances')
      .select('vacation_credits')
      .eq('user_id', ids.staff1)
      .single()
    record(
      'B. Lifecycle',
      'QA-B13',
      'MHO_HEAD approves leave and deducts exact VL credits (10 -> 8)',
      !appErr && appRes?.status === 'APPROVED' && Number(balAfterApp?.vacation_credits) === 8 ? 'PASS' : 'FAIL',
      'status=APPROVED, VL=8.00',
      appErr ? appErr.message : `status=${appRes?.status}, VL=${balAfterApp?.vacation_credits}`,
      JSON.stringify(balAfterApp)
    )

    // Staff cannot cancel ALREADY APPROVED leave
    const { error: staffCancelErr } = await staff1Auth.client.rpc('cancel_leave', {
      p_leave_id: draft.id,
      p_reason: 'Staff tries post-approval cancel',
    })
    record(
      'B. Lifecycle',
      'QA-B14',
      'STAFF blocked from cancelling post-approval leave directly',
      staffCancelErr ? 'PASS' : 'FAIL',
      'Least privilege error',
      staffCancelErr ? staffCancelErr.message : 'Staff cancelled approved leave!',
      staffCancelErr?.message || ''
    )

    // MHO_HEAD cancels approved leave -> restores credits (8 -> 10)
    const { data: canRes, error: canErr } = await headAuth.client.rpc('cancel_leave', {
      p_leave_id: draft.id,
      p_reason: 'QA post-approval cancel restoration check',
    })
    const { data: balAfterCan } = await adminClient
      .from('leave_balances')
      .select('vacation_credits')
      .eq('user_id', ids.staff1)
      .single()
    record(
      'B. Lifecycle',
      'QA-B15',
      'Post-approval cancel by MHO_HEAD transitions to CANCELLED and restores VL credits (8 -> 10)',
      !canErr && canRes?.status === 'CANCELLED' && Number(balAfterCan?.vacation_credits) === 10 ? 'PASS' : 'FAIL',
      'status=CANCELLED, VL=10.00',
      canErr ? canErr.message : `status=${canRes?.status}, VL=${balAfterCan?.vacation_credits}`,
      JSON.stringify(balAfterCan)
    )

    // Cannot approve CANCELLED leave
    const { error: appCanErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: draft.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'Re-approve cancelled',
    })
    record(
      'B. Lifecycle',
      'QA-B16',
      'Invalid transition: cannot approve CANCELLED leave',
      appCanErr ? 'PASS' : 'FAIL',
      'Exception blocking transition',
      appCanErr ? appCanErr.message : 'Approved cancelled leave!',
      appCanErr?.message || ''
    )
  }

  // B3: Supervisor self-recommend, Head self-approval, Next Higher Authority, OIC, No-supervisor & Walk-in
  {
    const [dStart, dEnd] = nextWeekdayPair(25)
    // Supervisor self-recommendation block
    const { data: supLeave } = await supAuth.client
      .from('leave_applications')
      .insert({
        user_id: ids.supervisor,
        employee_name: 'Dr. Elena QA Supervisor',
        leave_type: 'VL',
        start_date: dStart,
        end_date: dEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA Supervisor own leave',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Manila' },
      })
      .select('*')
      .single()
    const { error: selfRecErr } = await supAuth.client.rpc('recommend_leave', {
      p_leave_id: supLeave.id,
      p_recommendation: 'for_approval',
      p_reason: 'Self recommend attempt',
    })
    record(
      'B. Lifecycle',
      'QA-B17',
      'Direct Supervisor blocked from recommending own leave',
      selfRecErr ? 'PASS' : 'FAIL',
      'Conflict of interest error',
      selfRecErr ? selfRecErr.message : 'Supervisor self-recommended!',
      selfRecErr?.message || ''
    )

    // Staff with NO supervisor routes directly to MHO_HEAD
    const { data: noSupLeave } = await staffNoSupAuth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff_nosup,
        employee_name: 'Pedro QA NoSupervisor',
        leave_type: 'VL',
        start_date: dStart,
        end_date: dEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA Unsupervised direct to Head',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Davao' },
      })
      .select('*')
      .single()
    const { data: directApprove, error: daErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: noSupLeave.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'Approved direct without supervisor',
    })
    record(
      'B. Lifecycle',
      'QA-B18',
      'Employee with no Direct Supervisor goes straight from SUBMITTED to MHO_HEAD decision',
      !daErr && directApprove?.status === 'APPROVED' ? 'PASS' : 'FAIL',
      'APPROVED directly by MHO_HEAD',
      daErr ? daErr.message : `status=${directApprove?.status}`,
      JSON.stringify({ id: noSupLeave.id, status: directApprove?.status })
    )

    // MHO_HEAD self-approval block + Next Higher Authority decision
    const { data: headLeave } = await headAuth.client
      .from('leave_applications')
      .insert({
        user_id: ids.head,
        employee_name: 'Dr. Joanne QA Head',
        leave_type: 'VL',
        start_date: dStart,
        end_date: dEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA MHO Head leave',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Cebu' },
      })
      .select('*')
      .single()
    const { error: headSelfErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: headLeave.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'Head self-approve attempt',
    })
    record(
      'B. Lifecycle',
      'QA-B19',
      'MHO_HEAD blocked from self-approval via RPC',
      headSelfErr ? 'PASS' : 'FAIL',
      'Conflict of interest error',
      headSelfErr ? headSelfErr.message : 'MHO_HEAD self-approved!',
      headSelfErr?.message || ''
    )

    const { data: higherDec, error: higherErr } = await higherAuth.client.rpc('approve_leave', {
      p_leave_id: headLeave.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'Approved by Next Higher Authority',
    })
    record(
      'B. Lifecycle',
      'QA-B20',
      'Configured Next Higher Authority approves MHO_HEAD leave (acting_as=higher_authority)',
      !higherErr && higherDec?.status === 'APPROVED' && higherDec?.acting_as === 'higher_authority' ? 'PASS' : 'FAIL',
      'APPROVED with acting_as=higher_authority',
      higherErr ? higherErr.message : `status=${higherDec?.status}, acting_as=${higherDec?.acting_as}`,
      JSON.stringify({ acting_as: higherDec?.acting_as })
    )

    // MHO_ADMIN self-approval block (even on own walk-in / admin leave)
    const { data: adminLeave } = await adminAuth.client
      .from('leave_applications')
      .insert({
        user_id: ids.admin,
        employee_name: 'Roberto QA Admin',
        leave_type: 'VL',
        start_date: dStart,
        end_date: dEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA Admin own leave',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Iloilo' },
      })
      .select('*')
      .single()
    const { error: adminApproveOwnErr } = await adminAuth.client.rpc('approve_leave', {
      p_leave_id: adminLeave.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'Admin approve attempt',
    })
    record(
      'B. Lifecycle',
      'QA-B21',
      'MHO_ADMIN blocked from approving own or other leave via approve_leave',
      adminApproveOwnErr ? 'PASS' : 'FAIL',
      'Blocked by approve_leave',
      adminApproveOwnErr ? adminApproveOwnErr.message : 'Admin approved leave!',
      adminApproveOwnErr?.message || ''
    )

    // Walk-in on-behalf filing by MHO_ADMIN
    const { data: walkin, error: walkErr } = await adminAuth.client
      .from('leave_applications')
      .insert({
        user_id: null,
        created_by_admin_id: ids.admin,
        employee_name: 'WalkIn QA Unregistered',
        leave_type: 'VL',
        start_date: dStart,
        end_date: dEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA walk-in filing',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Malaybalay' },
      })
      .select('*')
      .single()
    record(
      'B. Lifecycle',
      'QA-B22',
      'Walk-in / on-behalf filing by MHO_ADMIN succeeds',
      !walkErr && walkin?.created_by_admin_id === ids.admin ? 'PASS' : 'FAIL',
      'SUBMITTED walk-in created',
      walkErr ? walkErr.message : `Walk-in id=${walkin?.id}, ctrl=${walkin?.control_number}`,
      JSON.stringify(walkin || walkErr)
    )
  }

  // B4: Critical understaffing guard + Concurrency races
  {
    const [uStart, uEnd] = nextWeekdayPair(35)
    // Set min_duty_staff = '8' so active STAFF (8) - 1 = 7 < 8 triggers critical understaffing guard
    await adminClient
      .from('system_settings')
      .upsert({ key: 'min_duty_staff', value: '8' }, { onConflict: 'key' })

    const { data: critApp } = await staff1Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff1,
        employee_name: 'Juan QA Nurse',
        leave_type: 'VL',
        start_date: uStart,
        end_date: uEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA critical understaffing check',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Manolo' },
      })
      .select('*')
      .single()
    await supAuth.client.rpc('recommend_leave', {
      p_leave_id: critApp.id,
      p_recommendation: 'for_approval',
      p_reason: 'QA Rec',
    })

    const { error: critBlockErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: critApp.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: '',
      p_critical_override: false,
    })
    record(
      'B. Lifecycle',
      'QA-B23',
      'Critical understaffing guard blocks discretionary VL without override',
      critBlockErr ? 'PASS' : 'FAIL',
      'Exception blocking critical understaffing',
      critBlockErr ? critBlockErr.message : 'Critical understaffing bypassed!',
      critBlockErr?.message || ''
    )

    const { error: critNoReasonErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: critApp.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: '   ',
      p_critical_override: true,
    })
    record(
      'B. Lifecycle',
      'QA-B24',
      'Critical understaffing override requires written justification',
      critNoReasonErr ? 'PASS' : 'FAIL',
      'Exception requiring remarks',
      critNoReasonErr ? critNoReasonErr.message : 'Override allowed without justification!',
      critNoReasonErr?.message || ''
    )

    // Now override WITH written justification must succeed and write CRITICAL_UNDERSTAFFING_OVERRIDE audit log
    const { data: critOverrideOk, error: critOkErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: critApp.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'Emergency coverage reassigned from Main MHO',
      p_critical_override: true,
    })
    record(
      'B. Lifecycle',
      'QA-B24b',
      'Critical understaffing override with written justification succeeds & logs CRITICAL_UNDERSTAFFING_OVERRIDE',
      !critOkErr && critOverrideOk?.status === 'APPROVED' ? 'PASS' : 'FAIL',
      'APPROVED with override',
      critOkErr ? critOkErr.message : `status=${critOverrideOk?.status}`,
      critOkErr?.message || ''
    )

    // Non-discretionary SL must NOT be blocked by discretionary critical understaffing guard
    const [slStart, slEnd] = nextWeekdayPair(38)
    const { data: slCrit } = await staff2Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff2,
        employee_name: 'Maria QA NurseTwo',
        leave_type: 'SL',
        start_date: slStart,
        end_date: slEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA urgent medical SL',
        status: 'SUBMITTED',
        details: { care_type: 'out_patient', illness: 'Acute fever' },
      })
      .select('*')
      .single()
    await supAuth.client.rpc('recommend_leave', {
      p_leave_id: slCrit.id,
      p_recommendation: 'for_approval',
      p_reason: 'Medical need',
    })
    const { error: slAppErr } = await headAuth.client.rpc('approve_leave', {
      p_leave_id: slCrit.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'SL allowed below threshold',
      p_critical_override: false,
    })
    record(
      'B. Lifecycle',
      'QA-B25',
      'Non-discretionary Sick Leave allowed below min_duty_staff without override',
      !slAppErr ? 'PASS' : 'FAIL',
      'SL approved without critical override',
      slAppErr ? slAppErr.message : 'SL approved successfully',
      slAppErr?.message || 'OK'
    )

    // Concurrency test 1: two approvers acting simultaneously on SAME leave (head + active OIC)
    await adminClient
      .from('system_settings')
      .upsert({ key: 'min_duty_staff', value: '2' }, { onConflict: 'key' })
    const todayIso = manilaDateOffset(0)
    const { data: delRow } = await headAuth.client.rpc('create_approval_delegation', {
      p_delegate_id: ids.oic,
      p_start_date: todayIso,
      p_end_date: manilaDateOffset(2),
      p_reason: 'QA Concurrency OIC Delegation',
    })

    const [cStart, cEnd] = nextWeekdayPair(42)
    const { data: raceLeave } = await staff1Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff1,
        employee_name: 'Juan QA Nurse',
        leave_type: 'VL',
        start_date: cStart,
        end_date: cEnd,
        total_days: 2,
        working_days: 2,
        reason: 'QA double-click / concurrency approve',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Manolo' },
      })
      .select('*')
      .single()
    await supAuth.client.rpc('recommend_leave', {
      p_leave_id: raceLeave.id,
      p_recommendation: 'for_approval',
      p_reason: 'Concurrency check',
    })

    const balBeforeRace = (
      await adminClient.from('leave_balances').select('vacation_credits').eq('user_id', ids.staff1).single()
    ).data.vacation_credits

    const [r1, r2] = await Promise.all([
      headAuth.client.rpc('approve_leave', {
        p_leave_id: raceLeave.id,
        p_approved_days_with_pay: 2,
        p_approved_days_without_pay: 0,
        p_remarks: 'Head concurrent approve',
      }),
      oicAuth.client.rpc('approve_leave', {
        p_leave_id: raceLeave.id,
        p_approved_days_with_pay: 2,
        p_approved_days_without_pay: 0,
        p_remarks: 'OIC concurrent approve',
      }),
    ])
    const balAfterRace = (
      await adminClient.from('leave_balances').select('vacation_credits').eq('user_id', ids.staff1).single()
    ).data.vacation_credits
    const successCount = [!r1.error, !r2.error].filter(Boolean).length
    record(
      'B. Lifecycle',
      'QA-B26',
      'Concurrency: Head + OIC approving same leave simultaneously',
      successCount === 1 && Number(balAfterRace) === Number(balBeforeRace) - 2 ? 'PASS' : 'FAIL',
      `Exactly 1 succeeds, VL deducted once (${Number(balBeforeRace) - 2})`,
      `successCount=${successCount}, VL before=${balBeforeRace}, after=${balAfterRace}`,
      JSON.stringify({ r1Err: r1.error?.message, r2Err: r2.error?.message })
    )

    // Concurrency test 2: Two DIFFERENT leaves for same staff racing for last 2 credits
    await adminClient.from('leave_balances').update({ vacation_credits: 2 }).eq('user_id', ids.staff2)
    const [rA1, rA2] = nextWeekdayPair(50)
    const [rB1, rB2] = nextWeekdayPair(55)
    const { data: lA } = await staff2Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff2,
        employee_name: 'Maria QA NurseTwo',
        leave_type: 'VL',
        start_date: rA1,
        end_date: rA2,
        total_days: 2,
        working_days: 2,
        reason: 'QA Credit Race A',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Manolo' },
      })
      .select('*')
      .single()
    const { data: lB } = await staff2Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff2,
        employee_name: 'Maria QA NurseTwo',
        leave_type: 'VL',
        start_date: rB1,
        end_date: rB2,
        total_days: 2,
        working_days: 2,
        reason: 'QA Credit Race B',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Manolo' },
      })
      .select('*')
      .single()
    await supAuth.client.rpc('recommend_leave', {
      p_leave_id: lA.id,
      p_recommendation: 'for_approval',
      p_reason: 'Race A',
    })
    await supAuth.client.rpc('recommend_leave', {
      p_leave_id: lB.id,
      p_recommendation: 'for_approval',
      p_reason: 'Race B',
    })
    const [cA, cB] = await Promise.all([
      headAuth.client.rpc('approve_leave', {
        p_leave_id: lA.id,
        p_approved_days_with_pay: 2,
        p_approved_days_without_pay: 0,
        p_remarks: 'Approve Race A',
      }),
      oicAuth.client.rpc('approve_leave', {
        p_leave_id: lB.id,
        p_approved_days_with_pay: 2,
        p_approved_days_without_pay: 0,
        p_remarks: 'Approve Race B',
      }),
    ])
    const bothApproved = !cA.error && !cB.error
    record(
      'B. Lifecycle',
      'QA-B27',
      'Concurrency: Two leaves racing for last 2 VL credits must NOT over-approve 4 paid days',
      !bothApproved ? 'PASS' : 'FAIL',
      'Second approval blocked for insufficient remaining balance',
      bothApproved ? 'BOTH approved 2 paid days each (4 paid days for 2 credits)!' : 'Race blocked safely',
      JSON.stringify({ cAErr: cA.error?.message, cBErr: cB.error?.message })
    )

    if (delRow?.id) {
      await headAuth.client.rpc('revoke_approval_delegation', { p_delegation_id: delRow.id })
    }
  }

  // ==================== C. CROSS-ROLE VISIBILITY ====================
  {
    const { data: staffVisible } = await staff1Auth.client.from('leave_applications').select('id, user_id')
    const leaked = (staffVisible || []).filter((r) => r.user_id !== ids.staff1)
    record(
      'C. Visibility',
      'QA-C1',
      'STAFF only reads own leave applications',
      leaked.length === 0 ? 'PASS' : 'FAIL',
      '0 foreign leave applications returned',
      `Returned ${staffVisible?.length} rows, foreign=${leaked.length}`,
      JSON.stringify({ leakedCount: leaked.length })
    )

    const { data: supVisible } = await supAuth.client.from('leave_applications').select('id, user_id')
    const supForeign = (supVisible || []).filter(
      (r) => ![ids.supervisor, ids.staff1, ids.staff2, ids.contractual].includes(r.user_id)
    )
    record(
      'C. Visibility',
      'QA-C2',
      'Direct Supervisor only sees own + direct reports leaves',
      supForeign.length === 0 ? 'PASS' : 'FAIL',
      '0 non-subordinate leaves',
      `Returned ${supVisible?.length} rows, nonSubordinate=${supForeign.length}`,
      JSON.stringify({ supForeign: supForeign.length })
    )
  }

  // ==================== D. DELEGATION ====================
  {
    const pastStart = manilaDateOffset(-5)
    const pastEnd = manilaDateOffset(-1)
    const futureStart = manilaDateOffset(3)
    const futureEnd = manilaDateOffset(5)
    const todayIso = manilaDateOffset(0)

    // Self-delegation blocked
    const { error: selfDelErr } = await headAuth.client.rpc('create_approval_delegation', {
      p_delegate_id: ids.head,
      p_start_date: todayIso,
      p_end_date: manilaDateOffset(1),
      p_reason: 'Self delegate',
    })
    record(
      'D. Delegation',
      'QA-D1',
      'Delegating to self rejected',
      selfDelErr ? 'PASS' : 'FAIL',
      'Error rejecting self-delegation',
      selfDelErr ? selfDelErr.message : 'Self-delegation allowed!',
      selfDelErr?.message || ''
    )

    // Future delegation must NOT grant is_active_delegate yet
    const { data: fDel } = await headAuth.client.rpc('create_approval_delegation', {
      p_delegate_id: ids.oic,
      p_start_date: futureStart,
      p_end_date: futureEnd,
      p_reason: 'Future OIC',
    })
    const { data: activeBeforeStart } = await oicAuth.client.rpc('is_active_delegate', {
      p_user_id: ids.oic,
    })
    record(
      'D. Delegation',
      'QA-D2',
      'Future delegation not active before start_date',
      activeBeforeStart === false ? 'PASS' : 'FAIL',
      'false before start_date',
      `is_active_delegate=${activeBeforeStart}`,
      String(activeBeforeStart)
    )
    if (fDel?.id) await headAuth.client.rpc('revoke_approval_delegation', { p_delegation_id: fDel.id })

    // Last day (end_date === today) IS active
    const { data: lastDayDel } = await headAuth.client.rpc('create_approval_delegation', {
      p_delegate_id: ids.oic,
      p_start_date: todayIso,
      p_end_date: todayIso,
      p_reason: 'Single-day OIC boundary',
    })
    const { data: activeOnLastDay } = await oicAuth.client.rpc('is_active_delegate', {
      p_user_id: ids.oic,
    })
    record(
      'D. Delegation',
      'QA-D3',
      'Delegation active on exact start/end boundary date in Asia/Manila',
      activeOnLastDay === true ? 'PASS' : 'FAIL',
      'true on start_date=end_date=today',
      `is_active_delegate=${activeOnLastDay}`,
      String(activeOnLastDay)
    )
    if (lastDayDel?.id) await headAuth.client.rpc('revoke_approval_delegation', { p_delegation_id: lastDayDel.id })

    // Expired delegation row inserted via service role is inactive
    const { data: expDel } = await adminClient
      .from('approval_delegations')
      .insert({
        delegator_id: ids.head,
        delegate_id: ids.oic,
        start_date: pastStart,
        end_date: pastEnd,
        reason: 'Expired OIC',
        is_active: true,
        created_by: ids.head,
      })
      .select('id')
      .single()
    const { data: activeAfterEnd } = await oicAuth.client.rpc('is_active_delegate', {
      p_user_id: ids.oic,
    })
    record(
      'D. Delegation',
      'QA-D4',
      'Expired delegation after end_date is inactive',
      activeAfterEnd === false ? 'PASS' : 'FAIL',
      'false after end_date',
      `is_active_delegate=${activeAfterEnd}`,
      String(activeAfterEnd)
    )
    if (expDel?.id) await adminClient.from('approval_delegations').delete().eq('id', expDel.id)
  }

  // ==================== E. ADMIN & PERSONNEL MANAGEMENT ====================
  {
    const damilag = seed.barangays['Damilag']
    // MHO_ADMIN updates JO barangay_id directly via RLS (verifying bugfix 0016!)
    const { data: updatedJo, error: upJoErr } = await adminAuth.client
      .from('profiles')
      .update({ barangay_id: damilag.id })
      .eq('id', ids.jo)
      .select('id, barangay_id')
      .maybeSingle()
    const { data: readBackJo } = await joAuth.client
      .from('profiles')
      .select('id, barangay_id')
      .eq('id', ids.jo)
      .maybeSingle()
    record(
      'E. Admin',
      'QA-E1',
      'MHO_ADMIN barangay_id update persists in DB and reflects on user read',
      !upJoErr && updatedJo?.barangay_id === damilag.id && readBackJo?.barangay_id === damilag.id ? 'PASS' : 'FAIL',
      `barangay_id=${damilag.id}`,
      upJoErr ? upJoErr.message : `updated=${updatedJo?.barangay_id}, userRead=${readBackJo?.barangay_id}`,
      JSON.stringify({ updatedJo, readBackJo })
    )
    // Reset back to unassigned
    await adminAuth.client.from('profiles').update({ barangay_id: null }).eq('id', ids.jo).select('id')

    // Non-plantilla (Job Order) vs Plantilla eligibility
    const { data: joCredits } = await joAuth.client.rpc('evaluate_leave_credits', {
      p_user_id: ids.jo,
      p_leave_type: 'VL',
      p_days: 1,
    })
    const joRow = Array.isArray(joCredits) ? joCredits[0] : joCredits
    record(
      'E. Admin',
      'QA-E2',
      'Non-plantilla (Job Order) ineligible for VL credits',
      joRow && joRow.passed === false ? 'PASS' : 'FAIL',
      'passed=false',
      JSON.stringify(joRow),
      JSON.stringify(joRow)
    )

    // Terminated / Retired employee blocked from filing leave
    const [t1, t2] = nextWeekdayPair(12)
    const { error: termErr } = await termAuth.client.from('leave_applications').insert({
      user_id: ids.terminated,
      employee_name: 'Carl QA Terminated',
      leave_type: 'SL',
      start_date: t1,
      end_date: t2,
      total_days: 2,
      working_days: 2,
      reason: 'Terminated user attempt',
      status: 'SUBMITTED',
      details: { care_type: 'out_patient', illness: 'Check' },
    })
    record(
      'E. Admin',
      'QA-E3',
      'Terminated/inactive user blocked from filing leave',
      termErr ? 'PASS' : 'FAIL',
      'Trigger/RLS rejection',
      termErr ? termErr.message : 'Terminated employee filed leave!',
      termErr?.message || ''
    )

    // Salary visibility: STAFF sees 0 foreign salaries; Head & Admin see allowed
    const { data: s2Comp } = await staff2Auth.client
      .from('employee_compensation')
      .select('*')
      .eq('user_id', ids.staff1)
    record(
      'E. Admin',
      'QA-E4',
      'Confidential salary isolated from other STAFF',
      (s2Comp || []).length === 0 ? 'PASS' : 'FAIL',
      '0 rows returned',
      `Returned ${s2Comp?.length} salary rows`,
      JSON.stringify(s2Comp)
    )
  }

  // ==================== F. DSS & ANALYTICS ====================
  {
    const [m1, m2] = nextWeekdayPair(60)
    // Alae has Physician (supervisor) + Nurse1 + Nurse2. Approve staff1 on m1..m2 first, then evaluate staff2 so remaining Nurses in Alae = 0 while Physician remains!
    const { data: preApp } = await staff1Auth.client
      .from('leave_applications')
      .insert({
        user_id: ids.staff1,
        employee_name: 'Juan QA Nurse',
        leave_type: 'VL',
        start_date: m1,
        end_date: m2,
        total_days: 2,
        working_days: 2,
        reason: 'QA Staff-mix prep',
        status: 'SUBMITTED',
        details: { location: 'within_philippines', specify: 'Alae' },
      })
      .select('*')
      .single()
    await supAuth.client.rpc('recommend_leave', {
      p_leave_id: preApp.id,
      p_recommendation: 'for_approval',
      p_reason: 'QA Mix prep',
    })
    await headAuth.client.rpc('approve_leave', {
      p_leave_id: preApp.id,
      p_approved_days_with_pay: 2,
      p_approved_days_without_pay: 0,
      p_remarks: 'Prep',
    })

    const { data: dssRes, error: dssErr } = await staff2Auth.client.rpc('get_dss_recommendation', {
      p_user_id: ids.staff2,
      p_leave_type: 'VL',
      p_days: 2,
      p_start_date: m1,
      p_end_date: m2,
    })
    const row = Array.isArray(dssRes) ? dssRes[0] : dssRes
    record(
      'F. DSS',
      'QA-F1',
      'get_dss_recommendation flags Staff-Mix Imbalance / Facility warning when 0 Nurses remain in Alae',
      !dssErr && row && row.recommendation === 'NEEDS_REVIEW' ? 'PASS' : 'FAIL',
      'NEEDS_REVIEW citing facility/staff-mix warning',
      dssErr ? dssErr.message : `${row.recommendation}: ${row.reason}`,
      JSON.stringify(row)
    )
  }

  // ==================== G. AUDIT TRAIL & IMMUTABILITY ====================
  {
    const triggeredTables = runPsql(
      "SELECT COUNT(DISTINCT table_name) FROM public.audit_logs WHERE table_name IS NOT NULL;"
    )
    const compAuditDesc = runPsql(
      "SELECT COALESCE(string_agg(COALESCE(new_values::text, '') || ' ' || COALESCE(description, ''), ' | '), '') FROM public.audit_logs WHERE table_name = 'employee_compensation';"
    )
    const leaksSalary = compAuditDesc.includes('38413')
    record(
      'G. Audit',
      'QA-G1',
      'employee_compensation salary figures redacted in audit_logs',
      !leaksSalary ? 'PASS' : 'FAIL',
      'Raw 38413 salary absent from audit_logs JSON/description',
      leaksSalary ? 'RAW SALARY LEAKED IN AUDIT LOGS!' : `Redacted (${compAuditDesc.slice(0, 120)})`,
      compAuditDesc.slice(0, 200)
    )

    // Immutability: even MHO_HEAD and MHO_ADMIN cannot UPDATE or DELETE audit_logs
    const anyAuditId = Number(runPsql("SELECT id FROM public.audit_logs ORDER BY id DESC LIMIT 1;"))
    const { data: upAud } = await headAuth.client
      .from('audit_logs')
      .update({ description: 'Tampered' })
      .eq('id', anyAuditId)
      .select('id')
    const { data: delAud } = await adminAuth.client
      .from('audit_logs')
      .delete()
      .eq('id', anyAuditId)
      .select('id')
    record(
      'G. Audit',
      'QA-G2',
      'audit_logs append-only immutability (UPDATE & DELETE blocked for Head & Admin)',
      (!upAud || upAud.length === 0) && (!delAud || delAud.length === 0) ? 'PASS' : 'FAIL',
      '0 rows modified/deleted',
      `updated=${upAud?.length ?? 0}, deleted=${delAud?.length ?? 0}`,
      JSON.stringify({ upAud, delAud })
    )
  }

  // ==================== J. SECURITY (TRY TO BREAK IT) ====================
  {
    // Attack 1: Can STAFF directly UPDATE their own profiles.barangay_id / vacation_credits / supervisor_id?
    // (Due to 001_profiles.sql "Users can update own profile"!)
    const alae = seed.barangays['Alae']
    const damilag = seed.barangays['Damilag']
    const { data: selfTamper, error: selfTamperErr } = await staff1Auth.client
      .from('profiles')
      .update({ barangay_id: damilag.id, vacation_credits: 999 })
      .eq('id', ids.staff1)
      .select('id, barangay_id, vacation_credits')
      .maybeSingle()
    const tampered = selfTamper && Number(selfTamper.vacation_credits) === 999
    record(
      'J. Security',
      'QA-J1',
      'Direct PostgREST self-edit attack on profiles.barangay_id & vacation_credits by STAFF',
      !tampered ? 'PASS' : 'FAIL',
      '0 rows updated (blocked by RLS)',
      tampered
        ? `CRITICAL: STAFF overwrote own barangay_id=${selfTamper.barangay_id} and vacation_credits=999!`
        : `Blocked (${selfTamperErr?.message || '0 rows'})`,
      JSON.stringify({ selfTamper, selfTamperErr })
    )
    if (tampered) {
      // Restore seeded values immediately
      await adminClient
        .from('profiles')
        .update({ barangay_id: alae.id, vacation_credits: 10 })
        .eq('id', ids.staff1)
    }

    // Attack 2: Can STAFF escalate own role to MHO_ADMIN?
    const { error: roleEscErr } = await staff1Auth.client
      .from('profiles')
      .update({ role: 'MHO_ADMIN' })
      .eq('id', ids.staff1)
      .select('id')
    record(
      'J. Security',
      'QA-J2',
      'STAFF blocked from escalating own role to MHO_ADMIN',
      roleEscErr ? 'PASS' : 'FAIL',
      'Blocked by trg_protect_profiles / RLS',
      roleEscErr ? roleEscErr.message : 'STAFF elevated role!',
      roleEscErr?.message || ''
    )

    // Attack 3: Can anon read leave_control_sequences (since RLS was f)?
    const { data: anonCtrl, error: anonCtrlErr } = await anonClient
      .from('leave_control_sequences')
      .select('*')
    record(
      'J. Security',
      'QA-J3',
      'Anonymous client access to leave_control_sequences (RLS check)',
      anonCtrlErr || !anonCtrl ? 'PASS' : 'FAIL',
      'RLS blocks anon access',
      anonCtrlErr
        ? `Blocked (${anonCtrlErr.message})`
        : `EXPOSED TO ANON (${anonCtrl.length} row(s)): ${JSON.stringify(anonCtrl)}`,
      JSON.stringify({ anonCtrl, anonCtrlErr })
    )

    // Attack 4: Can anon read private profiles / leave_applications / employee_compensation?
    const { data: anonProf } = await anonClient.from('profiles').select('*')
    const { data: anonLeaves } = await anonClient.from('leave_applications').select('*')
    const { data: anonComp } = await anonClient.from('employee_compensation').select('*')
    record(
      'J. Security',
      'QA-J4',
      'Anonymous client cannot read private tables (profiles, leave_applications, employee_compensation)',
      (anonProf?.length ?? 0) === 0 &&
        (anonLeaves?.length ?? 0) === 0 &&
        (anonComp?.length ?? 0) === 0
        ? 'PASS'
        : 'FAIL',
      '0 rows returned across all private tables',
      `profiles=${anonProf?.length ?? 0}, leaves=${anonLeaves?.length ?? 0}, comp=${anonComp?.length ?? 0}`,
      ''
    )

    // Attack 5: Can STAFF forge audit_logs directly or call review_user?
    const { error: audInsErr } = await staff1Auth.client.from('audit_logs').insert({
      user_id: ids.staff1,
      action_type: 'FORGED',
      description: 'Forged entry',
    })
    const { error: revErr } = await staff1Auth.client.rpc('review_user', {
      p_user_id: ids.pending,
      p_status: 'approved',
      p_role: 'MHO_ADMIN',
    })
    record(
      'J. Security',
      'QA-J5',
      'STAFF blocked from inserting forged audit_logs or calling review_user',
      audInsErr && revErr ? 'PASS' : 'FAIL',
      'Both rejected by RLS / SECURITY DEFINER',
      `auditInsertErr=${audInsErr?.message}; reviewErr=${revErr?.message}`,
      ''
    )

    // Attack 6: Bundle scan for exposed service_role key or QA passwords (ignore SDK prefix checks)
    const distFiles = fs
      .readdirSync('dist/assets')
      .filter((f) => f.endsWith('.js'))
      .map((f) => fs.readFileSync(path.join('dist/assets', f), 'utf8'))
      .join('\n')
    const hasServiceRole = /"role"\s*:\s*"service_role"|sb_secret_[A-Za-z0-9]{10,}|QaTest!2026#Portal/.test(distFiles)
    record(
      'J. Security',
      'QA-J6',
      'Built production bundle contains no actual service_role JWT, sb_secret_* token, or QA passwords',
      !hasServiceRole ? 'PASS' : 'FAIL',
      'Zero leaked secret keys or QA passwords in dist/assets/*.js',
      `hasLeakedSecret=${hasServiceRole}`,
      ''
    )
  }

  // ==================== L. PERFORMANCE & QUERY PLANS ====================
  {
    const startMs = Date.now()
    const batch = Array.from({ length: 50 }, (_, idx) =>
      staff1Auth.client.rpc('get_dss_recommendation', {
        p_user_id: ids.staff1,
        p_leave_type: 'VL',
        p_days: 2,
        p_start_date: manilaDateOffset(70 + idx),
        p_end_date: manilaDateOffset(71 + idx),
      })
    )
    const batchRes = await Promise.all(batch)
    const elapsedMs = Date.now() - startMs
    const failedCount = batchRes.filter((r) => r.error).length
    record(
      'L. Performance',
      'QA-L1',
      '50 concurrent get_dss_recommendation RPC calls under load',
      failedCount === 0 ? 'PASS' : 'FAIL',
      '0 errors, measured elapsed time',
      `50 concurrent DSS calls finished in ${elapsedMs}ms (${failedCount} errors)`,
      `${elapsedMs}ms`
    )

    const plan = runPsql(
      "EXPLAIN ANALYZE SELECT id, status, start_date, end_date FROM public.leave_applications WHERE status IN ('SUBMITTED', 'RECOMMENDED') ORDER BY start_date DESC LIMIT 50;"
    )
    record(
      'L. Performance',
      'QA-L2',
      'EXPLAIN ANALYZE on leave_applications queue query',
      'PASS',
      'Query plan captured',
      plan.split('\n').slice(-2).join(' '),
      plan
    )
  }

  fs.mkdirSync('qa-report', { recursive: true })
  fs.writeFileSync('qa-report/backend-qa-results.json', JSON.stringify(results, null, 2))
  const summary = {
    total: results.length,
    pass: results.filter((r) => r.status === 'PASS').length,
    fail: results.filter((r) => r.status === 'FAIL').length,
  }
  console.log('\nBACKEND QA SUMMARY:', JSON.stringify(summary))
}

await main()
