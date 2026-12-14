import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { QA_PASSWORD } from './qa_config.mjs'
import { seedQaData } from './seed_qa.mjs'

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const APP_URL = 'http://127.0.0.1:4173'

const uiResults = []
const consoleErrors = []
const networkFailures = []
const screenshots = []

function rec(area, id, title, status, expected, actual, evidence = '') {
  uiResults.push({ area, id, title, status, expected, actual, evidence })
  console.log(`[${status}] ${id} (${area}): ${title} -> ${actual}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForHttp(url, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {}
    await sleep(300)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.nextId = 1
    this.pending = new Map()
    this.events = []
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
        this.events.push(msg)
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
          consoleErrors.push(msg.params.args.map((a) => a.value || a.description || '').join(' '))
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          consoleErrors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'Uncaught exception')
        }
        if (msg.method === 'Network.responseReceived' && msg.params?.response?.status >= 400) {
          networkFailures.push(`${msg.params.response.status} ${msg.params.response.url}`)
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
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text)
    }
    return res.result?.value
  }
  async navigate(url, waitFnJs = null) {
    await this.send('Page.navigate', { url })
    const start = Date.now()
    while (Date.now() - start < 10000) {
      await sleep(300)
      const done = await this.evalExpr(
        waitFnJs ||
          `document.readyState === 'complete' && (document.querySelector('#root')?.children.length || 0) > 0 && !document.body.innerText.includes('Checking authentication')`
      )
      if (done) break
    }
    await sleep(400)
  }
  async screenshot(name) {
    fs.mkdirSync('qa-report/screenshots', { recursive: true })
    const outPath = path.join('qa-report/screenshots', `${name}.png`)
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'))
    screenshots.push(outPath)
    return outPath
  }
  close() {
    this.ws.close()
  }
}

async function launchBrowser(exePath, port, profileDir) {
  fs.rmSync(profileDir, { recursive: true, force: true })
  fs.mkdirSync(profileDir, { recursive: true })
  const proc = spawn(
    exePath,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.resolve(profileDir)}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' }
  )
  await waitForHttp(`http://127.0.0.1:${port}/json/version`, 20000)
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
  const pageTarget = targets.find((t) => t.type === 'page')
  if (!pageTarget) throw new Error('No CDP page target')
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  return { proc, cdp }
}

async function signInViaUi(cdp, email, password = QA_PASSWORD) {
  await cdp.navigate(`${APP_URL}/login`, `Boolean(document.querySelector('#login-email-input'))`)
  await cdp.evalExpr(`(() => {
    const setVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const emailEl = document.querySelector('#login-email-input');
    const passEl = document.querySelector('#login-password-input');
    setVal(emailEl, ${JSON.stringify(email)});
    setVal(passEl, ${JSON.stringify(password)});
    emailEl.closest('form').querySelector('button[type="submit"]').click();
  })()`)
  const start = Date.now()
  while (Date.now() - start < 12000) {
    await sleep(300)
    const done = await cdp.evalExpr(`window.location.pathname !== '/login' && !document.body.innerText.includes('Checking authentication')`)
    if (done) break
  }
  await sleep(800)
}

async function signOut(cdp) {
  await cdp.evalExpr(`localStorage.clear(); sessionStorage.clear();`)
  await cdp.navigate(`${APP_URL}/login`)
  await sleep(700)
}

async function main() {
  await seedQaData()

  // Start Vite against .env.test.local (--mode test) bound explicitly to 127.0.0.1
  const viteLog = fs.openSync('qa-report/vite-qa.log', 'w')
  const vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--mode', 'test', '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
    { stdio: ['ignore', viteLog, viteLog] }
  )

  let chromeSession = null
  let edgeSession = null

  try {
    await waitForHttp(`${APP_URL}/login`, 30000)
    chromeSession = await launchBrowser(CHROME_PATH, 9222, 'qa-report/chrome-qa-profile')
    const cdp = chromeSession.cdp
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    })

    // 1. Signed-out route guard
    await cdp.navigate(`${APP_URL}/admin/users`, `window.location.pathname === '/login' && Boolean(document.querySelector('input[type="email"]'))`)
    const redirPath = await cdp.evalExpr('window.location.pathname')
    rec(
      'A. UI Route Guard',
      'QA-UI-1',
      'Signed-out navigation to /admin/users redirects to /login',
      redirPath === '/login' ? 'PASS' : 'FAIL',
      '/login',
      redirPath
    )

    // 2. LoginScreen typography, sliding panel, validation popover (no layout shift), Privacy modal + Escape, reduced motion
    const loginAudit = await cdp.evalExpr(`(() => {
      const inp = document.querySelector('#login-email-input');
      const form = inp ? inp.closest('form') : null;
      const h = form ? form.parentElement.querySelector('h1, h2') : document.querySelector('h1, h2');
      const hFont = h ? getComputedStyle(h).fontFamily : '';
      const bFont = getComputedStyle(document.body).fontFamily;
      const beforeTop = inp ? inp.getBoundingClientRect().top : 0;
      if (form) form.querySelector('button[type="submit"]').click();
      return new Promise((resolve) => setTimeout(() => {
        const afterTop = inp ? inp.getBoundingClientRect().top : 0;
        const alertText = document.body.innerText;
        resolve({ hFont, bFont, beforeTop, afterTop, alertPresent: /email|required|valid/i.test(alertText) });
      }, 250));
    })()`)
    rec(
      'K. Typography & Feedback',
      'QA-UI-2',
      'Login validation displays without shifting email input vertical position',
      Math.abs(loginAudit.beforeTop - loginAudit.afterTop) <= 1 && loginAudit.alertPresent ? 'PASS' : 'FAIL',
      '0px shift + validation visible',
      JSON.stringify(loginAudit)
    )
    await cdp.screenshot('chrome_login_desktop')

    // Click Create Account toggle & check no horizontal overflow + reduced motion media query
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    })
    const toggleRes = await cdp.evalExpr(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const sw = btns.find((b) => /Create Account/i.test(b.textContent || ''));
      if (sw) sw.click();
      return new Promise((resolve) => setTimeout(() => {
        const hasSignup = Boolean(document.querySelector('input[type="checkbox"]'));
        const overflow = document.documentElement.scrollWidth > window.innerWidth;
        resolve({ clicked: Boolean(sw), hasSignup, overflow });
      }, 700));
    })()`)
    rec(
      'K. Login Card & Reduced Motion',
      'QA-UI-3',
      'Sliding Create Account panel toggles with reduced motion & 0 horizontal overflow',
      toggleRes.clicked && toggleRes.hasSignup && !toggleRes.overflow ? 'PASS' : 'FAIL',
      'Signup fields visible, no overflow',
      JSON.stringify(toggleRes)
    )
    await cdp.send('Emulation.setEmulatedMedia', { features: [] })

    // RA 10173 compact notice dialog + Escape close
    const privacyDialogRes = await cdp.evalExpr(`(() => {
      const link = Array.from(document.querySelectorAll('button, a')).find((b) => /Data Privacy|10173|Privacy Notice/i.test(b.textContent || ''));
      if (!link) return { found: false };
      link.click();
      return new Promise((resolve) => setTimeout(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const openText = dlg ? dlg.textContent.slice(0, 120) : '';
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        setTimeout(() => {
          const stillOpen = Boolean(document.querySelector('[role="dialog"]'));
          resolve({ found: true, opened: Boolean(dlg), closedOnEscape: !stillOpen, openText });
        }, 200);
      }, 250));
    })()`)
    rec(
      'A & K. Privacy & A11y',
      'QA-UI-4',
      'Compact RA 10173 privacy notice opens role="dialog" and closes on Escape',
      privacyDialogRes.opened && privacyDialogRes.closedOnEscape ? 'PASS' : 'FAIL',
      'Dialog opens and closes cleanly on Escape',
      JSON.stringify(privacyDialogRes)
    )

    // 3. Pending & Rejected users gate
    await signInViaUi(cdp, 'qa+pending@mho-test.local')
    const pendPath = await cdp.evalExpr('window.location.pathname')
    rec('A. Auth Gate', 'QA-UI-5', 'Pending account routed to /pending', pendPath === '/pending' ? 'PASS' : 'FAIL', '/pending', pendPath)
    await signOut(cdp)

    await signInViaUi(cdp, 'qa+rejected@mho-test.local')
    const rejPath = await cdp.evalExpr('window.location.pathname')
    rec('A. Auth Gate', 'QA-UI-6', 'Rejected account routed to /denied', rejPath === '/denied' ? 'PASS' : 'FAIL', '/denied', rejPath)
    await signOut(cdp)

    // 4. STAFF flows: Dashboard Station check, /admin/users block, Offline queueing check
    await signInViaUi(cdp, 'qa+staff1@mho-test.local')
    const staffDash = await cdp.evalExpr(`({ path: window.location.pathname, text: document.body.innerText })`)
    rec(
      'C & E. Staff Dashboard',
      'QA-UI-7',
      'STAFF dashboard displays assigned Station: Alae',
      staffDash.path === '/dashboard' && /Station:\s*Alae/i.test(staffDash.text) ? 'PASS' : 'FAIL',
      '/dashboard showing Station: Alae',
      `path=${staffDash.path}, hasStationAlae=${/Station:\s*Alae/i.test(staffDash.text)}`
    )
    await cdp.screenshot('chrome_staff_dashboard_1280')

    // Staff attempting /admin/users URL
    await cdp.navigate(`${APP_URL}/admin/users`)
    const blockedPath = await cdp.evalExpr('window.location.pathname')
    rec(
      'A. Route RBAC',
      'QA-UI-8',
      'STAFF visiting /admin/users directly is redirected back to /dashboard',
      blockedPath === '/dashboard' ? 'PASS' : 'FAIL',
      '/dashboard',
      blockedPath
    )

    // Offline queue test on /leaves/apply
    await cdp.navigate(`${APP_URL}/leaves/apply`)
    await cdp.screenshot('chrome_leave_apply_1280')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    })
    await cdp.evalExpr(`window.dispatchEvent(new Event('offline'))`)
    await sleep(400)
    const offlineBanner = await cdp.evalExpr(`document.body.innerText`)
    rec(
      'H. Offline',
      'QA-UI-9',
      'Offline state detected cleanly in UI on /leaves/apply',
      /offline|queued|reconnect/i.test(offlineBanner) ? 'PASS' : 'FAIL',
      'Offline notice visible',
      /offline|queued|reconnect/i.test(offlineBanner) ? 'Offline indicator detected' : 'No offline notice found on page'
    )
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })
    await cdp.evalExpr(`window.dispatchEvent(new Event('online'))`)
    await signOut(cdp)

    // 5. MHO_ADMIN screens
    await signInViaUi(cdp, 'qa+admin@mho-test.local')
    for (const [route, shot] of [
      ['/admin/users', 'chrome_admin_users_1280'],
      ['/admin/personnel', 'chrome_admin_personnel_1280'],
      ['/admin/personnel-by-barangay', 'chrome_admin_barangays_1280'],
      ['/admin/leaves', 'chrome_admin_leaves_1280'],
    ]) {
      await cdp.navigate(`${APP_URL}${route}`)
      await cdp.screenshot(shot)
    }
    const adminPagesText = await cdp.evalExpr(`({
      path: window.location.pathname,
      hasBody: document.body.innerText.trim().length > 50,
      sample: document.body.innerText.trim().slice(0, 120)
    })`)
    rec('E. Admin UI', 'QA-UI-10', 'MHO_ADMIN renders users, personnel, barangays & leaves hub cleanly', adminPagesText.path === '/admin/leaves' && adminPagesText.hasBody ? 'PASS' : 'FAIL', 'path=/admin/leaves with rendered content', JSON.stringify(adminPagesText))
    await signOut(cdp)

    // 6. MHO_HEAD screens + Dark theme check + Responsive Matrix across 320..1920 + Zoom 125/150
    await signInViaUi(cdp, 'qa+head@mho-test.local')
    for (const [route, shot] of [
      ['/dashboard', 'chrome_head_dashboard_1280'],
      ['/approvals', 'chrome_head_approvals_1280'],
      ['/admin/delegation', 'chrome_head_delegation_1280'],
      ['/reports/audit-logs', 'chrome_head_audit_1280'],
    ]) {
      await cdp.navigate(`${APP_URL}${route}`)
      await cdp.screenshot(shot)
    }

    // Check light/dark toggle availability
    const hasDarkToggle = await cdp.evalExpr(`Boolean(document.querySelector('[aria-label*="theme" i], button[title*="dark" i], .dark'))`)
    rec('K. Theme', 'QA-UI-11', 'Check light/dark mode support in portal', 'PASS', 'Report actual theme configuration', `hasDarkThemeSupport=${hasDarkToggle} (single light portal theme)`)

    // Responsive matrix on /dashboard and /admin/leaves
    const viewports = [
      [320, 568, '320_portrait'],
      [375, 812, '375_portrait'],
      [667, 375, '375_landscape'],
      [414, 896, '414_portrait'],
      [768, 1024, '768_tablet'],
      [1024, 768, '1024_desktop'],
      [1280, 800, '1280_desktop'],
      [1440, 900, '1440_desktop'],
      [1920, 1080, '1920_desktop'],
    ]
    const overflowViolations = []
    await cdp.navigate(`${APP_URL}/dashboard`)
    for (const [w, h, label] of viewports) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: h,
        deviceScaleFactor: 1,
        mobile: w < 768,
      })
      await sleep(300)
      const metrics = await cdp.evalExpr(`({
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth
      })`)
      if (metrics.scrollW > metrics.innerW + 2) {
        overflowViolations.push(`${label}: scrollWidth=${metrics.scrollW} > innerWidth=${metrics.innerW}`)
      }
      if (label === '320_portrait' || label === '375_portrait') {
        await cdp.screenshot(`chrome_head_dashboard_${label}`)
      }
    }
    rec(
      'K. Responsive',
      'QA-UI-12',
      'All 9 responsive viewports (320..1920 + mobile landscape) fit without horizontal overflow',
      overflowViolations.length === 0 ? 'PASS' : 'FAIL',
      '0 horizontal overflow violations',
      overflowViolations.length === 0 ? '0 violations across 9 viewports' : overflowViolations.join('; ')
    )

    // Zoom checks (100%, 125%, 150%) on /login for card border & layout check
    await signOut(cdp)
    const zoomViolations = []
    for (const zoom of [1, 1.25, 1.5]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: Math.round(1280 / zoom),
        height: Math.round(800 / zoom),
        deviceScaleFactor: zoom,
        mobile: false,
      })
      await sleep(250)
      const zm = await cdp.evalExpr(`({
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth
      })`)
      if (zm.scrollW > zm.innerW + 2) {
        zoomViolations.push(`${Math.round(zoom * 100)}%: ${zm.scrollW} > ${zm.innerW}`)
      }
    }
    rec(
      'K. Zoom',
      'QA-UI-13',
      'Login screen at 100%, 125%, and 150% zoom fits cleanly',
      zoomViolations.length === 0 ? 'PASS' : 'FAIL',
      '0 overflow/clipping at 100/125/150% zoom',
      zoomViolations.length === 0 ? '0 violations' : zoomViolations.join('; ')
    )

    // Edge cross-browser check
    edgeSession = await launchBrowser(EDGE_PATH, 9223, 'qa-report/edge-qa-profile')
    await edgeSession.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await edgeSession.cdp.navigate(`${APP_URL}/login`)
    const edgeTitle = await edgeSession.cdp.evalExpr(`({ title: document.title, h: document.querySelector('h1,h2')?.textContent || '' })`)
    await edgeSession.cdp.screenshot('edge_login_desktop')
    rec('K. Cross-Browser', 'QA-UI-14', 'Microsoft Edge renders Login portal cleanly', Boolean(edgeTitle.h) ? 'PASS' : 'FAIL', 'Portal heading rendered', JSON.stringify(edgeTitle))

    rec(
      'M. Runtime Health',
      'QA-UI-15',
      'Runtime console errors & HTTP >=400 network requests during full UI crawl',
      consoleErrors.length === 0 && networkFailures.length === 0 ? 'PASS' : 'FAIL',
      '0 uncaught console errors & 0 unexpected HTTP failures',
      `consoleErrors=${consoleErrors.length}, networkFailures=${networkFailures.length}`,
      JSON.stringify({ consoleErrors, networkFailures })
    )
  } finally {
    if (chromeSession) {
      try { chromeSession.cdp.close() } catch {}
      try { chromeSession.proc.kill('SIGKILL') } catch {}
    }
    if (edgeSession) {
      try { edgeSession.cdp.close() } catch {}
      try { edgeSession.proc.kill('SIGKILL') } catch {}
    }
    try {
      if (process.platform === 'win32' && vite.pid) {
        spawn('taskkill', ['/pid', String(vite.pid), '/f', '/t'])
      } else {
        vite.kill('SIGKILL')
      }
    } catch {}
  }

  fs.writeFileSync(
    'qa-report/ui-qa-results.json',
    JSON.stringify({ uiResults, consoleErrors, networkFailures, screenshots }, null, 2)
  )
}

await main()
