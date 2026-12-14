import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { QA_PASSWORD } from './qa_config.mjs'
import { seedQaData } from './seed_qa.mjs'

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const APP_URL = 'http://127.0.0.1:4173'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForHttp(url, timeoutMs = 30000) {
  const s = Date.now()
  while (Date.now() - s < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return } catch {}
    await sleep(300)
  }
  throw new Error(`Timeout ${url}`)
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.id = 1
    this.pending = new Map()
    this.netErrs = []
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res)
      this.ws.addEventListener('error', rej)
    })
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id)
        if (m.error) p.rej(new Error(m.error.message))
        else p.res(m.result)
      } else if (m.method === 'Network.responseReceived' && m.params?.response?.status >= 400) {
        this.netErrs.push(`${m.params.response.status} ${m.params.response.url}`)
      }
    })
  }
  async send(method, params = {}) {
    await this.ready
    const id = this.id++
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evalExpr(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result?.value
  }
  close() { this.ws.close() }
}

async function loginUi(cdp, email) {
  await cdp.send('Page.navigate', { url: `${APP_URL}/login` })
  await sleep(600)
  await cdp.evalExpr(`localStorage.clear(); sessionStorage.clear();`)
  await cdp.send('Page.navigate', { url: `${APP_URL}/login` })
  for (let i = 0; i < 40; i++) {
    if (await cdp.evalExpr(`Boolean(document.querySelector('#login-email-input'))`)) break
    await sleep(300)
  }
  await cdp.evalExpr(`(() => {
    const s = (el, v) => {
      if (!el) throw new Error('Input not found');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const em = document.querySelector('#login-email-input');
    const pw = document.querySelector('#login-password-input');
    s(em, ${JSON.stringify(email)});
    s(pw, ${JSON.stringify(QA_PASSWORD)});
    em.closest('form').querySelector('button[type="submit"]').click();
  })()`)
  for (let i = 0; i < 30; i++) {
    const done = await cdp.evalExpr(`window.location.pathname !== '/login' && !document.body.innerText.includes('Checking authentication')`)
    if (done) break
    await sleep(300)
  }
  await sleep(1200)
}

async function main() {
  await seedQaData()
  const viteLog = fs.openSync('qa-report/vite-repro.log', 'w')
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--mode', 'test', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], { stdio: ['ignore', viteLog, viteLog] })
  let chrome = null
  let cdp = null
  try {
    await waitForHttp(`${APP_URL}/login`)
    const profileDir = path.join(os.tmpdir(), 'mho-chrome-repro')
    fs.rmSync(profileDir, { recursive: true, force: true })
    chrome = spawn(CHROME_PATH, ['--headless=new', '--remote-debugging-port=9225', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' })
    await waitForHttp('http://127.0.0.1:9225/json/version')
    const targets = await (await fetch('http://127.0.0.1:9225/json')).json()
    cdp = new Cdp(targets.find(t => t.type === 'page').webSocketDebuggerUrl)
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

    // 1. STAFF with supervisor files ML via UI (without F5)
    await loginUi(cdp, 'qa+staff1@mho-test.local')
    await cdp.send('Page.navigate', { url: `${APP_URL}/leaves/apply` })
    await sleep(1500)
    const staffApplyInfo = await cdp.evalExpr(`({
      pos: document.querySelector('#positionAtFilingInput')?.value,
      supText: document.body.innerText.match(/Direct Supervisor.*?\\n(.*)/)?.[1] || ''
    })`)
    console.log('STAFF1 /leaves/apply:', staffApplyInfo)

    // File ML (starts 2027-02-01..02)
    await cdp.evalExpr(`(() => {
      const sel = document.querySelector('#leaveTypeSelect');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'ML');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const setD = (id, v) => {
        const el = document.querySelector(id);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setD('#startDateInput', '2027-02-01');
      setD('#endDateInput', '2027-02-02');
      setTimeout(() => {
        document.querySelector('form button[type="submit"]').click();
      }, 300);
    })()`)
    await sleep(2200)
    console.log('STAFF1 ML submit toast/text:', await cdp.evalExpr(`document.body.innerText.match(/Application Filed|Submission Failed|Leave-\\d+-\\d+/g)`))

    // 2. MHO_HEAD logs in WITHOUT F5 and opens /approvals
    await loginUi(cdp, 'qa+head@mho-test.local')
    await cdp.send('Page.navigate', { url: `${APP_URL}/approvals` })
    await sleep(1800)
    const headQueueText = await cdp.evalExpr(`document.body.innerText`)
    console.log('MHO_HEAD /approvals WITHOUT refresh (notices Juan QA Nurse?):', {
      hasJuanMl: headQueueText.includes('Juan QA Nurse'),
      hasPedro: headQueueText.includes('Pedro QA NoSupervisor'),
      hasCleanMsg: headQueueText.includes('Approval Queue Clean') || headQueueText.includes('No Applications Ready'),
      headSnippet: headQueueText.slice(0, 600)
    })

    // 3. MHO_ADMIN logs in WITHOUT F5 -> tries /approvals AND /leaves/apply (ON_BEHALF -> Registered Employee)
    await loginUi(cdp, 'qa+admin@mho-test.local')
    await cdp.send('Page.navigate', { url: `${APP_URL}/approvals` })
    await sleep(1200)
    console.log('MHO_ADMIN /approvals URL after guard:', await cdp.evalExpr(`({ path: location.pathname, text: document.body.innerText.slice(0, 200) })`))

    await cdp.send('Page.navigate', { url: `${APP_URL}/leaves/apply` })
    await sleep(1500)
    await cdp.evalExpr(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => /On Behalf/i.test(b.textContent || ''));
      if (btn) btn.click();
    })()`)
    await sleep(600)
    const onBehalfOptions = await cdp.evalExpr(`Array.from(document.querySelectorAll('#onBehalfUserSelect option')).map(o => ({ val: o.value, txt: o.textContent }))`)
    console.log('MHO_ADMIN On-Behalf dropdown options BEFORE F5:', onBehalfOptions)

    // 4. MHO_HEAD tries ON_BEHALF
    await loginUi(cdp, 'qa+head@mho-test.local')
    await cdp.send('Page.navigate', { url: `${APP_URL}/leaves/apply` })
    await sleep(1500)
    const headCanToggleOnBehalf = await cdp.evalExpr(`Boolean(Array.from(document.querySelectorAll('button')).find(b => /On Behalf/i.test(b.textContent || '')))`)
    console.log('MHO_HEAD sees On Behalf button:', headCanToggleOnBehalf)
    console.log('Network >=400 errors during UI repro:', cdp.netErrs)
  } finally {
    if (cdp) try { cdp.close() } catch {}
    if (chrome) try { chrome.kill('SIGKILL') } catch {}
    if (vite?.pid) spawn('taskkill', ['/pid', String(vite.pid), '/f', '/t'])
  }
}

await main()
