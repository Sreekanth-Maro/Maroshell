// QA harness: launches MaroShell in a scratch profile and drives it through the Chrome DevTools protocol.
// Nothing here touches your real MaroShell data: every run gets a fresh --user-data-dir.
const { spawn } = require('child_process'); const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
let WS; try { WS = require('ws'); } catch { WS = require(path.join(process.cwd(), 'node_modules', 'ws')); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = u => new Promise((res, rej) => http.get(u, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); }).on('error', rej));

class Page {
  constructor(info, problems) { this.info = info; this.problems = problems; this.id = 0; this.dead = false; }
  async open() {
    this.ws = new WS(this.info.webSocketDebuggerUrl); await new Promise((r, j) => { this.ws.on('open', r); this.ws.on('error', j); });
    this.ws.on('close', () => { this.dead = true; });
    this.ws.on('message', m => {
      const d = JSON.parse(m);
      if (d.method === 'Runtime.exceptionThrown') { const x = d.params.exceptionDetails, t = (x.exception && x.exception.description) || x.text; if (!/Canceled/.test(t)) this.problems.push(`[${this.name || 'page'}] uncaught: ${String(t).split('\n')[0]}`); }
      if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error' && !/favicon|Autofill|dbus/i.test(d.params.entry.text + (d.params.entry.url || ''))) this.problems.push(`[${this.name || 'page'}] console error: ${d.params.entry.text} ${d.params.entry.url || ''}`.slice(0, 300));
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error' && !/Failed when connecting: Connection closed/.test((d.params.args || []).map(a => a.value || a.description).join(' '))) this.problems.push(`[${this.name || 'page'}] console.error: ${(d.params.args || []).map(a => a.value || a.description).join(' ')}`.slice(0, 300));
    });
    await this.send('Runtime.enable'); await this.send('Log.enable'); await this.send('Emulation.setFocusEmulationEnabled', { enabled: true }); /* typing must work whichever window is in front on the test computer */ return this;
  }
  send(method, params, timeout = 15000) {
    return new Promise(res => {
      if (this.dead) return res({});
      const n = ++this.id; const to = setTimeout(() => { this.ws.off('message', h); res({ timeout: true }); }, timeout);
      const h = m => { const d = JSON.parse(m); if (d.id === n) { clearTimeout(to); this.ws.off('message', h); res(d.result || d.error || {}); } };
      this.ws.on('message', h); try { this.ws.send(JSON.stringify({ id: n, method, params })); } catch { clearTimeout(to); res({}); }
    });
  }
  // evaluate JS in the page; returns the value (or undefined on error, which is also recorded)
  async ev(expr, timeout) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, timeout || 20000);
    if (r.exceptionDetails) { const x = r.exceptionDetails; this.lastError = (x.exception && x.exception.description) || x.text; return undefined; }
    this.lastError = null; return r.result && r.result.value;
  }
  async waitFor(expr, ms = 15000, step = 250) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await this.ev(expr)) return true; await sleep(step); } return false; }
  async key(k, code, vk, mod = 0) { for (const type of ['rawKeyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers: mod }); }
  async type(text) { await this.send('Input.insertText', { text }); }
  async enter() { await this.key('Enter', 'Enter', 13); }
  async click(x, y, button = 'left') { for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 }); }
  async shot(file) { const r = await this.send('Page.captureScreenshot', { format: 'png' }); if (r.data) fs.writeFileSync(file, Buffer.from(r.data, 'base64')); }
}

class App {
  constructor(exe, args = [], opts = {}) { this.exe = exe; this.args = args; this.opts = opts; this.problems = []; this.pages = new Map(); }
  async start(profileDir) {
    // a debug port nothing else uses: another run (or a long soak test) on the same port would be driven, and closed, by this one
    for (let i = 0; i < 40; i++) { this.port = 9000 + ((process.pid + Math.floor(Math.random() * 900)) % 900); try { await get(`http://127.0.0.1:${this.port}/json/version`); } catch { break; } }
    this.prof = profileDir || fs.mkdtempSync(path.join(os.tmpdir(), 'maro-qa-'));
    if (!fs.existsSync(path.join(this.prof, 'sessions.json'))) fs.writeFileSync(path.join(this.prof, 'sessions.json'), '[]');
    this.exited = false; this.exitCode = null;
    this.proc = spawn(this.exe, [`--user-data-dir=${this.prof}`, `--remote-debugging-port=${this.port}`, ...this.args], { stdio: 'ignore', env: { ...process.env, MARO_TRUST_NEW_HOSTS: '1', ...(this.opts.env || {}) } });
    this.proc.on('exit', c => { this.exited = true; this.exitCode = c; });
    this.main = await this.waitPage(/index\.html/, 40000); this.main.name = 'main'; return this;
  }
  async targets() { try { return JSON.parse(await get(`http://127.0.0.1:${this.port}/json`)).filter(x => x.type === 'page'); } catch { return []; } }
  async waitPage(re, ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const p = (await this.targets()).find(x => re.test(x.url)); if (p) { const pg = new Page(p, this.problems); await pg.open(); return pg; } await sleep(300); } return null; }
  // close the way a user does (the app flushes its settings and key store), then force-kill only if it does not exit
  async stop(graceMs = 8000) {
    try { const v = JSON.parse(await get(`http://127.0.0.1:${this.port}/json/version`)); const ws = new WS(v.webSocketDebuggerUrl); await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); }); ws.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch {}
    const t0 = Date.now(); while (!this.exited && Date.now() - t0 < graceMs) await sleep(200);
    if (!this.exited) { try { this.proc.kill(); } catch {} await sleep(500); }
  }
  async kill() { try { this.proc.kill(); } catch {} await sleep(400); }
}

// ---- tiny test runner: a failing check never stops the run ----
class Suite {
  constructor(name) { this.name = name; this.pass = 0; this.fail = 0; this.results = []; this.section_ = ''; this.t0 = Date.now(); }
  section(s) { this.section_ = s; console.log(`\n=== ${s}`); }
  ok(name, cond, detail = '') { const c = !!cond; c ? this.pass++ : this.fail++; this.results.push({ section: this.section_, name, ok: c, detail }); console.log((c ? 'PASS ' : 'FAIL ') + name + (detail && !c ? '   -> ' + String(detail).slice(0, 300) : (detail ? '   ' + String(detail).slice(0, 120) : ''))); return c; }
  async test(name, fn) { try { await fn(); } catch (e) { this.fail++; this.results.push({ section: this.section_, name, ok: false, detail: 'EXCEPTION ' + e.message }); console.log(`FAIL ${name}   -> EXCEPTION ${e.message}`); } }
  skip(name, why) { this.skipped = (this.skipped || 0) + 1; this.results.push({ section: this.section_, name, ok: true, skipped: true, detail: why }); console.log(`SKIP ${name}   (${why})`); }
  summary() { console.log(`\n${this.name}: ${this.pass} passed, ${this.fail} failed${this.skipped ? ', ' + this.skipped + ' skipped' : ''} (${Math.round((Date.now() - this.t0) / 1000)} s)`); return this.fail === 0; }
}

module.exports = { App, Page, Suite, sleep, get };
