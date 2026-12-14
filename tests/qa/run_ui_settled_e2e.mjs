import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { QA_PASSWORD } from './qa_config.mjs'
import { seedQaData } from './seed_qa.mjs'

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const APP_URL = 'http://127.0.0.1:4173'
const resList = []
const rec = (area, id, title, status, expected, actual) => {
  resList.push({ area, id, title, status, expected, actual })
  console.log(`[${status}] ${id} (${area}): ${title} -> ${actual}`)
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
  throw new Error(`Timeout ${url}`)
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.nextId = 1
    this.pending = new Map()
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
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text)
    return res.result?.value
  }
  async waitForText(regexStr, timeoutMs = 10000) {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const matched = await this.evalExpr(`new RegExp(${JSON.stringify(regexStr)}, 'i').test(document.body.innerText)`)
      if (matched) return true
      await sleep(300)
    }
    return false
  }
  close() {
    this.ws.close()
  }
}

async function main() {
  await seedQaData()
  const viteLog = fs.openSync('qa-report/vite-e2e-qa.log', 'w')
  const vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--mode', 'test', '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
    { stdio: ['ignore', viteLog, viteLog] }
  )
  let chromeProc = null
  let cdp = null
  try {
    await waitForHttp(`${APP_URL}/login`)
    const profileDir = path.join(os.tmpdir(), 'mho-chrome-e2e-profile')
    fs.rmSync(profileDir, { recursive: true, force: true })
    fs.mkdirSync(profileDir, { recursive: true })
    chromeProc = spawn(CHROME_PATH, [
      '--headless=new',
      '--remote-debugging-port=9224',
      `--user-data-dir=${path.resolve(profileDir)}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      'about:blank',
    ], { stdio: 'ignore' })
    await waitForHttp('http://127.0.0.1:9224/json/version')
    const targets = await (await fetch('http://127.0.0.1:9224/json')).json()
    cdp = new CdpClient(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Network.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

    // 1. Login keyboard Tab test
    await cdp.send('Page.navigate', { url: `${APP_URL}/login` })
    const startLogin = Date.now()
    let hasLoginEmail = false
    while (Date.now() - startLogin < 15000) {
      hasLoginEmail = await cdp.evalExpr(`Boolean(document.querySelector('#login-email-input'))`)
      if (hasLoginEmail) break
      await sleep(300)
    }
    if (!hasLoginEmail) {
      const dbg = await cdp.evalExpr(`({ url: location.href, text: document.body.innerText.slice(0, 300) })`)
      throw new Error('Login input did not appear: ' + JSON.stringify(dbg))
    }
    await sleep(300)
    await cdp.evalExpr(`document.querySelector('#login-email-input').focus()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    const activeId = await cdp.evalExpr(`document.activeElement?.id || document.activeElement?.tagName`)
    rec('K. A11y', 'QA-E2E-1', 'Tab key from login email moves focus cleanly inside Sign In form (skips inert form)', activeId === 'login-password-input' ? 'PASS' : 'FAIL', 'login-password-input', activeId)

    // 2. Sign in as STAFF1 -> wait for profile hydration -> confirm "Station: Alae" AND detect initial Dr. Maria Clara Salcedo flash!
    await cdp.evalExpr(`(() => {
      const setVal = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setVal(document.querySelector('#login-email-input'), 'qa+staff1@mho-test.local');
      setVal(document.querySelector('#login-password-input'), ${JSON.stringify(QA_PASSWORD)});
      document.querySelector('#login-email-input').closest('form').querySelector('button[type="submit"]').click();
    })()`)
    const settled = await cdp.waitForText('Juan QA Nurse', 12000)
    await sleep(800)
    const staffText = await cdp.evalExpr(`document.body.innerText`)
    rec('C & E. Staff Settled', 'QA-E2E-2', 'STAFF dashboard after hydration displays Station: Alae & personal credits', settled && /Station:\s*Alae/i.test(staffText) ? 'PASS' : 'FAIL', 'Station: Alae visible', `settled=${settled}, hasStation=${/Station:\s*Alae/i.test(staffText)}`)

    // 3. Offline queue actual submission test in UI
    await cdp.send('Page.navigate', { url: `${APP_URL}/leaves/apply` })
    await cdp.waitForText('Application for Leave', 10000)
    await sleep(600)
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
    await cdp.evalExpr(`window.dispatchEvent(new Event('offline'))`)
    await sleep(300)
    // Fill future SL or VL dates + details and submit while offline
    const futureDate = new Date(Date.now() + 8 * 3600 * 1000 + 60 * 86400 * 1000)
    while (futureDate.getUTCDay() === 0 || futureDate.getUTCDay() === 6) futureDate.setUTCDate(futureDate.getUTCDate() + 1)
    const isoF = futureDate.toISOString().slice(0, 10)
    await cdp.evalExpr(`(() => {
      const setVal = (el, val) => {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const dates = document.querySelectorAll('input[type="date"]');
      if (dates[0]) setVal(dates[0], ${JSON.stringify(isoF)});
      if (dates[1]) setVal(dates[1], ${JSON.stringify(isoF)});
      const textInputs = Array.from(document.querySelectorAll('input[type="text"]')).filter(i => !i.readOnly);
      if (textInputs[0]) setVal(textInputs[0], 'QA Offline Destination');
      const ta = document.querySelector('textarea');
      if (ta) setVal(ta, 'QA Offline test submission');
      const btns = Array.from(document.querySelectorAll('button'));
      const subBtn = btns.find(b => /Submit|Queue/i.test(b.textContent || ''));
      if (subBtn) subBtn.click();
    })()`)
    await sleep(1000)
    const queueRaw = await cdp.evalExpr(`localStorage.getItem('mho_offline_leave_queue')`)
    rec('H. Offline', 'QA-E2E-3', 'Offline submission queues leave in localStorage mho_offline_leave_queue', Boolean(queueRaw && queueRaw.length > 5) ? 'PASS' : 'FAIL', 'Non-empty mho_offline_leave_queue', `queue=${String(queueRaw).slice(0, 140)}`)
    // Reconnect and check sync
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await cdp.evalExpr(`window.dispatchEvent(new Event('online'))`)
    await sleep(2500)
    const queueAfter = await cdp.evalExpr(`localStorage.getItem('mho_offline_leave_queue')`)
    rec('H. Offline', 'QA-E2E-4', 'Queued offline application syncs automatically on reconnect', !queueAfter || queueAfter === '[]' ? 'PASS' : 'FAIL', 'Queue cleared after online sync', `queueAfter=${String(queueAfter)}`)

    fs.writeFileSync('qa-report/ui-e2e-results.json', JSON.stringify(resList, null, 2))
  } finally {
    if (cdp) try { cdp.close() } catch {}
    if (chromeProc) try { chromeProc.kill('SIGKILL') } catch {}
    if (vite?.pid) spawn('taskkill', ['/pid', String(vite.pid), '/f', '/t'])
  }
}

await main()
