import { createClient } from '@supabase/supabase-js'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  QA_SUPABASE_URL,
  QA_SUPABASE_ANON_KEY,
  QA_SUPABASE_SERVICE_ROLE_KEY,
  QA_PASSWORD,
} from './qa_config.mjs'
import { seedQaData } from './seed_qa.mjs'
import { cleanupQaData } from './cleanup_qa.mjs'

if (!QA_SUPABASE_URL.startsWith('http://127.0.0.1:') && !QA_SUPABASE_URL.startsWith('http://localhost:')) {
  throw new Error(`SAFETY ABORT: Refusing to run QA against non-local URL: ${QA_SUPABASE_URL}`)
}

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const APP_URL = 'http://127.0.0.1:4173'
const service = createClient(QA_SUPABASE_URL, QA_SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const ALL_TYPES = [
  { code: 'VL', advance: 5, details: { location: 'within_philippines', specify: 'Cagayan de Oro' } },
  { code: 'FL', advance: 5, details: { location: 'within_philippines', specify: 'Manolo Fortich' } },
  { code: 'SL', advance: 0, details: { care_type: 'out_patient', illness: 'Seasonal flu' } },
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
  { code: 'OTHER', advance: 0, details: { specify: 'Official personal errand' } },
]

const checks = []
let passed = 0
let failed = 0

function assertCheck(name, condition, detail = '') {
  if (condition) {
    passed++
    checks.push({ name, status: 'PASS', detail })
    console.log(`[PASS] ${name}${detail ? ` -> ${detail}` : ''}`)
  } else {
    failed++
    checks.push({ name, status: 'FAIL', detail })
    console.error(`[FAIL] ${name}${detail ? ` -> ${detail}` : ''}`)
  }
}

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForHttp(url, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url)
      if (r.ok) return
    } catch {}
    await sleep(300)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

class CdpClient {
  constructor(wsUrl, consoleErrors, httpErrors) {
    this.ws = new WebSocket(wsUrl)
    this.nextId = 1
    this.pending = new Map()
    this.consoleErrors = consoleErrors
    this.httpErrors = httpErrors
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve)
      this.ws.addEventListener('error', reject)
    })
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      } else if (msg.method) {
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
          this.consoleErrors.push(msg.params.args.map((a) => a.value || a.description || '').join(' '))
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          this.consoleErrors.push(
            msg.params.exceptionDetails?.exception?.description ||
              msg.params.exceptionDetails?.text ||
              'Uncaught exception'
          )
        }
        if (msg.method === 'Network.responseReceived' && msg.params?.response?.status >= 400) {
          this.httpErrors.push(`${msg.params.response.status} ${msg.params.response.url}`)
        }
      }
    })
  }
  async send(method, params = {}) {
    await this.ready
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evalExpr(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text)
    }
    return res.result?.value
  }
  async waitFor(predicateJs, timeoutMs = 15000) {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      try {
        if (await this.evalExpr(predicateJs)) return true
      } catch {}
      await sleep(200)
    }
    return false
  }
  async close() {
    this.ws.close()
  }
}

async function main() {
  console.log('=== Step 4 Live Verification (Local Docker Supabase Only) ===')
  await cleanupQaData()
  const seed = await seedQaData()
  const ids = seed.userIds

  const head = await signIn('qa+head@mho-test.local')
  const admin = await signIn('qa+admin@mho-test.local')
  const higher = await signIn('qa+higher@mho-test.local')
  const sup = await signIn('qa+supervisor@mho-test.local')
  const staffSup = await signIn('qa+staff1@mho-test.local')
  const staffNoSup = await signIn('qa+staff_nosup@mho-test.local')
  const terminated = await signIn('qa+terminated@mho-test.local')

  // 1. Test ALL 16 leave types through full lifecycle as STAFF with supervisor -> Sup 7.B -> MHO_HEAD 7.C/D
  let typeSuccessCount = 0
  for (let i = 0; i < ALL_TYPES.length; i++) {
    const t = ALL_TYPES[i]
    // Top up balances so consecutive approvals don't hit insufficient credits across 16 leaves
    await service
      .from('leave_balances')
      .update({ vacation_credits: 20, sick_credits: 20, emergency_credits: 10 })
      .eq('user_id', ids.staff1)

    const day = weekdayOffset(7 + i * 2)
    const { data: preBal } = await service
      .from('leave_balances')
      .select('vacation_credits, sick_credits, emergency_credits')
      .eq('user_id', ids.staff1)
      .single()

    const { data: ins, error: insErr } = await staffSup
      .from('leave_applications')
      .insert({
        user_id: ids.staff1,
        employee_name: 'Juan QA WithSupervisor',
        position_at_filing: 'Nurse I',
        leave_type: t.code,
        other_leave_type: t.code === 'OTHER' ? 'QA Personal Matter' : null,
        start_date: day,
        end_date: day,
        details: t.details,
        commutation: 'not_requested',
        reason: `Verify ${t.code}`,
        status: 'SUBMITTED',
      })
      .select('id, status, control_number, working_days')
      .single()

    if (insErr || !ins?.control_number || ins.status !== 'SUBMITTED') {
      assertCheck(`All 16 types (${t.code}) submit`, false, insErr?.message || JSON.stringify(ins))
      continue
    }

    const { data: postSubmitBal } = await service
      .from('leave_balances')
      .select('vacation_credits, sick_credits, emergency_credits')
      .eq('user_id', ids.staff1)
      .single()

    const creditsUnchangedOnSubmit =
      Number(preBal.vacation_credits) === Number(postSubmitBal.vacation_credits) &&
      Number(preBal.sick_credits) === Number(postSubmitBal.sick_credits) &&
      Number(preBal.emergency_credits) === Number(postSubmitBal.emergency_credits)

    const { data: recData, error: recErr } = await sup.rpc('recommend_leave', {
      p_leave_id: ins.id,
      p_recommendation: 'for_approval',
      p_reason: 'Cleared by Direct Supervisor',
    })
    if (recErr || recData?.status !== 'RECOMMENDED') {
      assertCheck(`All 16 types (${t.code}) recommend`, false, recErr?.message || JSON.stringify(recData))
      continue
    }

    const { data: appData, error: appErr } = await head.rpc('approve_leave', {
      p_leave_id: ins.id,
      p_critical_override: true,
      p_remarks: 'QA batch verification across 16 types',
    })
    if (appErr || appData?.status !== 'APPROVED') {
      assertCheck(`All 16 types (${t.code}) approve`, false, appErr?.message || JSON.stringify(appData))
      continue
    }

    const { count: auditCnt } = await service
      .from('audit_logs')
      .select('id', { count: 'exact', head: true })
      .eq('table_name', 'leave_applications')
      .eq('record_id', String(ins.id))

    const { count: logCnt } = await service
      .from('approval_logs')
      .select('id', { count: 'exact', head: true })
      .eq('application_id', ins.id)

    if (creditsUnchangedOnSubmit && (auditCnt ?? 0) >= 2 && (logCnt ?? 0) >= 3) {
      typeSuccessCount++
    } else {
      assertCheck(
        `All 16 types (${t.code}) audit/logs/credits`,
        false,
        `creditsUnchanged=${creditsUnchangedOnSubmit} audit=${auditCnt} logs=${logCnt}`
      )
    }
  }
  assertCheck(
    'All 16 leave types complete full SUBMITTED -> RECOMMENDED -> APPROVED lifecycle',
    typeSuccessCount === ALL_TYPES.length,
    `${typeSuccessCount}/${ALL_TYPES.length} succeeded`
  )

  // 2. STAFF without supervisor: direct approve, direct disapprove, and cancel approved restoring credits
  const noSupDay1 = weekdayOffset(42)
  const noSupDay2 = weekdayOffset(44)
  const { data: preNoSup } = await service
    .from('leave_balances')
    .select('vacation_credits')
    .eq('user_id', ids.staff_nosup)
    .single()

  const { data: ns1 } = await staffNoSup
    .from('leave_applications')
    .insert({
      user_id: ids.staff_nosup,
      employee_name: 'Pedro QA NoSupervisor',
      leave_type: 'VL',
      start_date: noSupDay1,
      end_date: noSupDay1,
      details: { location: 'within_philippines', specify: 'Manolo Fortich' },
      commutation: 'not_requested',
      reason: 'NoSup approve & cancel test',
      status: 'SUBMITTED',
    })
    .select('id, status, control_number')
    .single()

  const { data: ns1App, error: ns1AppErr } = await head.rpc('approve_leave', {
    p_leave_id: ns1.id,
    p_critical_override: true,
    p_remarks: 'NoSup direct approval check',
  })
  const { data: midNoSup } = await service
    .from('leave_balances')
    .select('vacation_credits')
    .eq('user_id', ids.staff_nosup)
    .single()

  const { data: ns1Can, error: ns1CanErr } = await head.rpc('cancel_leave', {
    p_leave_id: ns1.id,
    p_reason: 'QA credit restore check',
  })
  const { data: postNoSup } = await service
    .from('leave_balances')
    .select('vacation_credits')
    .eq('user_id', ids.staff_nosup)
    .single()

  assertCheck(
    'STAFF without supervisor direct approve + credit deduction + cancel restores credit',
    !ns1AppErr &&
      ns1App?.status === 'APPROVED' &&
      !ns1CanErr &&
      ns1Can?.status === 'CANCELLED' &&
      Number(midNoSup.vacation_credits) === Number(preNoSup.vacation_credits) - 1 &&
      Number(postNoSup.vacation_credits) === Number(preNoSup.vacation_credits),
    `pre=${preNoSup.vacation_credits}, mid=${midNoSup.vacation_credits}, post=${postNoSup.vacation_credits}`
  )

  const { data: ns2 } = await staffNoSup
    .from('leave_applications')
    .insert({
      user_id: ids.staff_nosup,
      employee_name: 'Pedro QA NoSupervisor',
      leave_type: 'SL',
      start_date: noSupDay2,
      end_date: noSupDay2,
      details: { care_type: 'out_patient', illness: 'Headache' },
      commutation: 'not_requested',
      reason: 'Disapprove path check',
      status: 'SUBMITTED',
    })
    .select('id')
    .single()
  const { data: ns2Rej, error: ns2RejErr } = await head.rpc('reject_leave', {
    p_leave_id: ns2.id,
    p_disapproval_reason: 'Critical schedule conflict during clinic day',
  })
  assertCheck(
    'STAFF without supervisor direct disapproval works cleanly',
    !ns2RejErr && ns2Rej?.status === 'DISAPPROVED',
    ns2RejErr?.message || ns2Rej?.status
  )

  // 3. MHO_ADMIN self + walk-in/on-behalf, and MHO_HEAD self -> Higher Authority
  const adminDay = weekdayOffset(46)
  const walkDay = weekdayOffset(48)
  const headDay = weekdayOffset(50)

  const { data: adminSelf, error: adminSelfErr } = await admin
    .from('leave_applications')
    .insert({
      user_id: ids.admin,
      employee_name: 'Roberto QA Admin',
      leave_type: 'SL',
      start_date: adminDay,
      end_date: adminDay,
      details: { care_type: 'out_patient', illness: 'Dental appointment' },
      commutation: 'not_requested',
      reason: 'Admin self leave',
      status: 'SUBMITTED',
    })
    .select('id, status, control_number')
    .single()
  const { data: adminSelfApp, error: adminSelfAppErr } = await head.rpc('approve_leave', {
    p_leave_id: adminSelf?.id,
  })
  assertCheck(
    'MHO_ADMIN can file own leave and MHO_HEAD approves',
    !adminSelfErr && !adminSelfAppErr && adminSelfApp?.status === 'APPROVED',
    adminSelfErr?.message || adminSelfAppErr?.message || adminSelf?.control_number
  )

  const { data: walkIn, error: walkInErr } = await admin
    .from('leave_applications')
    .insert({
      user_id: null,
      employee_name: 'Walk-in Midwife QA',
      position_at_filing: 'Midwife II',
      leave_type: 'SL',
      start_date: walkDay,
      end_date: walkDay,
      details: { care_type: 'out_patient', illness: 'Fever' },
      commutation: 'not_requested',
      reason: 'Paper walk-in',
      status: 'SUBMITTED',
      created_by_admin_id: ids.admin,
    })
    .select('id, status, control_number')
    .single()
  assertCheck(
    'MHO_ADMIN can file walk-in / on-behalf application',
    !walkInErr && walkIn?.status === 'SUBMITTED' && Boolean(walkIn?.control_number),
    walkInErr?.message || walkIn?.control_number
  )

  const { data: headSelf, error: headSelfErr } = await head
    .from('leave_applications')
    .insert({
      user_id: ids.head,
      employee_name: 'Dr. Joanne QA Head',
      position_at_filing: 'Municipal Health Officer',
      leave_type: 'SL',
      start_date: headDay,
      end_date: headDay,
      details: { care_type: 'out_patient', illness: 'Medical checkup' },
      commutation: 'not_requested',
      reason: 'Head own leave',
      status: 'SUBMITTED',
    })
    .select('id, status, control_number')
    .single()

  const { error: headSelfApproveErr } = await head.rpc('approve_leave', { p_leave_id: headSelf?.id })
  const { data: haApprove, error: haApproveErr } = await higher.rpc('approve_leave', {
    p_leave_id: headSelf?.id,
  })
  assertCheck(
    'MHO_HEAD can file own leave; self-approval blocked; Higher Authority approves',
    !headSelfErr && Boolean(headSelfApproveErr) && !haApproveErr && haApprove?.status === 'APPROVED',
    `selfBlocked=${Boolean(headSelfApproveErr)}, haStatus=${haApprove?.status}`
  )

  // 4. Failure cases (missing Higher Authority/OIC, inactive supervisor, <5 days VL, 0 credits, bad date range, invalid transitions)
  await service.from('system_settings').update({ value: '' }).eq('key', 'higher_authority_user_id')
  const { data: routeCheckFail } = await head.rpc('validate_leave_submission_routing', { p_user_id: ids.head })
  const { error: headNoRouteInsertErr } = await head
    .from('leave_applications')
    .insert({
      user_id: ids.head,
      employee_name: 'Dr. Joanne QA Head',
      leave_type: 'SL',
      start_date: weekdayOffset(52),
      end_date: weekdayOffset(52),
      details: { care_type: 'out_patient', illness: 'Checkup' },
      commutation: 'not_requested',
      reason: 'Should fail without Higher Auth or OIC',
      status: 'SUBMITTED',
    })
    .select('id')
  await service.from('system_settings').update({ value: ids.higher }).eq('key', 'higher_authority_user_id')
  assertCheck(
    'MHO_HEAD self-leave blocked cleanly when no Higher Authority or active OIC exists',
    routeCheckFail?.[0]?.ok === false && Boolean(headNoRouteInsertErr),
    `rpc=${routeCheckFail?.[0]?.message}; trigger=${headNoRouteInsertErr?.message}`
  )

  // Inactive supervisor routing check
  await service.from('profiles').update({ is_active: false }).eq('id', ids.supervisor)
  const { data: supInactiveRoute } = await staffSup.rpc('validate_leave_submission_routing', {
    p_user_id: ids.staff1,
  })
  await service.from('profiles').update({ is_active: true }).eq('id', ids.supervisor)
  assertCheck(
    'STAFF with inactive Direct Supervisor flagged as unroutable before submit',
    supInactiveRoute?.[0]?.ok === false,
    supInactiveRoute?.[0]?.message
  )

  // < 5 days VL notice check
  const { error: shortVlErr } = await staffNoSup
    .from('leave_applications')
    .insert({
      user_id: ids.staff_nosup,
      employee_name: 'Pedro QA NoSupervisor',
      leave_type: 'VL',
      start_date: weekdayOffset(1),
      end_date: weekdayOffset(1),
      details: { location: 'within_philippines', specify: 'Home' },
      commutation: 'not_requested',
      reason: 'Too soon VL',
      status: 'SUBMITTED',
    })
    .select('id')
  assertCheck('VL < 5 days advance notice rejected at DB layer', Boolean(shortVlErr), shortVlErr?.message)

  // Invalid date range check
  const dEnd = weekdayOffset(52)
  const dStart = weekdayOffset(60)
  const { error: badRangeErr } = await staffNoSup
    .from('leave_applications')
    .insert({
      user_id: ids.staff_nosup,
      employee_name: 'Pedro QA NoSupervisor',
      leave_type: 'SL',
      start_date: dStart,
      end_date: dEnd,
      details: { care_type: 'out_patient', illness: 'Cold' },
      commutation: 'not_requested',
      reason: 'Backwards dates',
      status: 'SUBMITTED',
    })
    .select('id')
  assertCheck('Invalid date range (end < start) rejected cleanly', Boolean(badRangeErr), badRangeErr?.message)

  // Invalid transition: approving CANCELLED leave
  const { error: invalidTransErr } = await head.rpc('approve_leave', { p_leave_id: ns1.id })
  assertCheck('Invalid state transition (approving CANCELLED leave) rejected', Boolean(invalidTransErr), invalidTransErr?.message)

  // 5. Unauthorized direct token API checks
  const { data: crossRead } = await staffSup.from('leave_applications').select('id').eq('user_id', ids.staff_nosup)
  const { error: staffApproveErr } = await staffSup.rpc('approve_leave', { p_leave_id: walkIn.id })
  const { error: adminApproveErr } = await admin.rpc('approve_leave', { p_leave_id: walkIn.id })
  const { error: termInsertErr } = await terminated
    .from('leave_applications')
    .insert({
      user_id: ids.terminated,
      employee_name: 'Terminated QA Staff',
      leave_type: 'SL',
      start_date: weekdayOffset(58),
      end_date: weekdayOffset(58),
      details: { care_type: 'out_patient', illness: 'Cold' },
      commutation: 'not_requested',
      reason: 'Should fail separated',
      status: 'SUBMITTED',
    })
    .select('id')
  assertCheck(
    'Unauthorized direct token checks (cross-staff read empty, staff/admin cannot approve, terminated blocked)',
    (crossRead?.length ?? 0) === 0 && Boolean(staffApproveErr) && Boolean(adminApproveErr) && Boolean(termInsertErr),
    `crossRead=${crossRead?.length}, staffAppErr=${Boolean(staffApproveErr)}, adminAppErr=${Boolean(adminApproveErr)}, termErr=${Boolean(termInsertErr)}`
  )

  // 6. Headless Chrome UI end-to-end check (zero 401/404 network errors & full visible queue check)
  fs.mkdirSync('qa-report', { recursive: true })
  const viteLog = fs.openSync('qa-report/vite-verify.log', 'w')
  const viteProc = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--mode', 'test', '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
    { stdio: ['ignore', viteLog, viteLog] }
  )
  let chromeProc = null
  let cdp = null
  const consoleErrors = []
  const httpErrors = []

  try {
    await waitForHttp(`${APP_URL}/login`, 30000)
    const userDataDir = path.resolve('qa-report/chrome-verify-profile')
    fs.rmSync(userDataDir, { recursive: true, force: true })
    chromeProc = spawn(
      CHROME_PATH,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--remote-debugging-port=9225',
        `--user-data-dir=${userDataDir}`,
        '--window-size=1280,900',
        'about:blank',
      ],
      { stdio: 'ignore' }
    )
    await waitForHttp('http://127.0.0.1:9225/json/list', 15000)
    const targets = await (await fetch('http://127.0.0.1:9225/json/list')).json()
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0]
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl, consoleErrors, httpErrors)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Network.enable')

    async function uiLogin(email) {
      await cdp.send('Page.navigate', { url: `${APP_URL}/login` })
      await cdp.waitFor('Boolean(document.querySelector("#login-email-input"))', 15000)
      await sleep(300)
      await cdp.evalExpr(`(() => {
        const setVal = (el, val) => {
          const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          d.call(el, val);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        setVal(document.querySelector('#login-email-input'), ${JSON.stringify(email)});
        setVal(document.querySelector('#login-password-input'), ${JSON.stringify(QA_PASSWORD)});
        document.querySelector('#login-email-input').closest('form').querySelector('button[type="submit"]').click();
      })()`)
      await cdp.waitFor('window.location.pathname !== "/login"', 15000)
      await sleep(700)
    }

    async function uiLogout() {
      await cdp.evalExpr(`(() => {
        for (const k of Object.keys(localStorage)) {
          if (k.startsWith('sb-')) localStorage.removeItem(k);
        }
      })()`)
      await cdp.send('Page.navigate', { url: `${APP_URL}/login` })
      await cdp.waitFor('window.location.pathname === "/login"', 10000)
    }

    // Signed-out login screen check: wait 600ms and ensure 0 401/404
    await cdp.send('Page.navigate', { url: `${APP_URL}/login` })
    await cdp.waitFor('Boolean(document.querySelector("#login-email-input"))', 15000)
    await sleep(600)

    // Login as STAFF1 and file SL via UI
    await uiLogin('qa+staff1@mho-test.local')
    await cdp.evalExpr(`(() => {
      const a = Array.from(document.querySelectorAll('a')).find((x) => x.getAttribute('href') === '/leaves/apply');
      if (a) a.click();
    })()`)
    const loadedApply = await cdp.waitFor(
      'window.location.pathname === "/leaves/apply" && Boolean(document.querySelector("#leaveTypeSelect"))',
      15000
    )
    if (!loadedApply) throw new Error('Timed out waiting for /leaves/apply form')
    const uiDay = weekdayOffset(60)
    await cdp.evalExpr(`(() => {
      const setNative = (el, val) => {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const lt = document.querySelector('#leaveTypeSelect') || Array.from(document.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'SL'));
      setNative(lt, 'SL');
    })()`)
    await sleep(300)
    await cdp.evalExpr(`(() => {
      const setNative = (el, val) => {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const ill = document.querySelector('input[placeholder*="respiratory" i], input[placeholder*="illness" i], #detailIllnessInput');
      if (ill) setNative(ill, 'Acute viral fever');
      const dates = Array.from(document.querySelectorAll('input[type="date"]'));
      if (dates[0]) setNative(dates[0], ${JSON.stringify(uiDay)});
      if (dates[1]) setNative(dates[1], ${JSON.stringify(uiDay)});
      const ta = document.querySelector('textarea');
      if (ta) setNative(ta, 'UI verification SL');
    })()`)
    await sleep(300)
    await cdp.evalExpr(`document.querySelector('button[type="submit"]').click()`)
    const toastSeen = await cdp.waitFor('/Application Filed/i.test(document.body.innerText)', 15000)
    assertCheck('UI: STAFF1 files Sick Leave via /apply without 404 or layout failures', toastSeen)

    // Login as MHO_HEAD via UI and check /approvals shows STAFF1 in Stage 2 AND /apply hides On-Behalf
    await uiLogout()
    await uiLogin('qa+head@mho-test.local')
    await cdp.evalExpr(`(() => {
      const a = Array.from(document.querySelectorAll('a')).find((x) => x.getAttribute('href') === '/approvals');
      if (a) a.click();
    })()`)
    const headSeesStage2 = await cdp.waitFor(
      '/In Stage 2/i.test(document.body.innerText) && /Juan QA Nurse/.test(document.body.innerText) && /Dr\\. Elena QA Supervisor/.test(document.body.innerText)',
      15000
    )
    assertCheck('UI: MHO_HEAD /approvals displays STAFF1 submitted leave in Stage 2 tracker', headSeesStage2)

    await cdp.evalExpr(`(() => {
      const a = Array.from(document.querySelectorAll('a')).find((x) => x.getAttribute('href') === '/leaves/apply');
      if (a) a.click();
    })()`)
    await cdp.waitFor('window.location.pathname === "/leaves/apply" && Boolean(document.querySelector("#leaveTypeSelect"))', 10000)
    await sleep(400)
    const headHasNoOnBehalf = await cdp.evalExpr(
      `!Array.from(document.querySelectorAll('button')).some((b) => /File On Behalf/i.test(b.textContent || ''))`
    )
    assertCheck('UI: MHO_HEAD /leaves/apply hides unsupported File On Behalf toggle', headHasNoOnBehalf)

    // MHO_HEAD files own SL leave via UI
    const headUiDay = weekdayOffset(62)
    await cdp.evalExpr(`(() => {
      const setNative = (el, val) => {
        const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setNative(document.querySelector('#leaveTypeSelect'), 'SL');
    })()`)
    await sleep(250)
    await cdp.evalExpr(`(() => {
      const setNative = (el, val) => {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const ill = document.querySelector('input[placeholder*="respiratory" i], input[placeholder*="illness" i], #detailIllnessInput');
      if (ill) setNative(ill, 'Annual checkup');
      const dates = Array.from(document.querySelectorAll('input[type="date"]'));
      if (dates[0]) setNative(dates[0], ${JSON.stringify(headUiDay)});
      if (dates[1]) setNative(dates[1], ${JSON.stringify(headUiDay)});
      const ta = document.querySelector('textarea');
      if (ta) setNative(ta, 'UI verification MHO Head self leave');
    })()`)
    await sleep(250)
    await cdp.evalExpr(`document.querySelector('button[type="submit"]').click()`)
    const headToastSeen = await cdp.waitFor('/Application Filed/i.test(document.body.innerText)', 15000)
    assertCheck('UI: MHO_HEAD successfully files own leave via /leaves/apply', headToastSeen)

    // Login as MHO_ADMIN via UI and verify /leaves/apply On-Behalf dropdown excludes separated/pending
    await uiLogout()
    await uiLogin('qa+admin@mho-test.local')
    await cdp.evalExpr(`(() => {
      const a = Array.from(document.querySelectorAll('a')).find((x) => x.getAttribute('href') === '/leaves/apply');
      if (a) a.click();
    })()`)
    await cdp.waitFor('window.location.pathname === "/leaves/apply" && Boolean(document.querySelector("#leaveTypeSelect"))', 10000)
    const clickedOnBehalf = await cdp.evalExpr(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => /File On Behalf/i.test(b.textContent || ''));
      if (!btn) return false;
      btn.click();
      return true;
    })()`)
    await cdp.waitFor('Boolean(document.querySelector("#onBehalfUserSelect"))', 10000)
    const dropdownOpts = await cdp.evalExpr(
      `Array.from(document.querySelector("#onBehalfUserSelect")?.options || []).map((o) => o.text)`
    )
    const noBadOpts =
      clickedOnBehalf &&
      dropdownOpts.length > 0 &&
      !dropdownOpts.some((t) => /Terminated|Retired|Pending|Rejected/i.test(t))
    assertCheck(
      'UI: MHO_ADMIN On-Behalf dropdown loads real approved employees and excludes separated/pending',
      noBadOpts,
      `count=${dropdownOpts.length}`
    )

    assertCheck(
      'UI: Zero 401/404 network errors & zero console errors across all flows',
      httpErrors.length === 0 && consoleErrors.length === 0,
      `http=${JSON.stringify(httpErrors)} console=${JSON.stringify(consoleErrors)}`
    )
  } finally {
    if (cdp) await cdp.close().catch(() => {})
    if (chromeProc) chromeProc.kill()
    viteProc.kill()
    fs.closeSync(viteLog)
  }

  // 7. Diagnostic check on DB integrity + full cleanup verification
  const { data: stuckRows } = await service
    .from('leave_applications')
    .select('id, status, control_number')
    .eq('status', 'SUBMITTED')
    .is('control_number', null)
  assertCheck('DB integrity: Zero SUBMITTED rows missing control_number', (stuckRows?.length ?? 0) === 0)

  await cleanupQaData()
  const { data: postCleanUsers } = await service.auth.admin.listUsers({ page: 1, perPage: 1000 })
  const remainingCount = (postCleanUsers?.users || []).filter((u) => u.email?.endsWith('@mho-test.local')).length
  assertCheck(
    'QA Cleanup deletes all test users cleanly (auth.admin.deleteUser fixed by 0017)',
    remainingCount === 0,
    `remaining=${remainingCount}`
  )

  console.log(`\n=== SUMMARY: ${passed} PASSED, ${failed} FAILED ===`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
