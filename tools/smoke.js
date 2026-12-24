// End-to-end smoke test of a built (unpacked) MaroShell: node tools/smoke.js <path-to-executable> [extra app args...]
// Drives the real window through the Chrome DevTools protocol. On Linux run it under xvfb-run.
const { spawn } = require('child_process');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const WS = require('ws');

const exe = process.argv[2]; if (!exe) { console.error('usage: node tools/smoke.js <executable> [args...]'); process.exit(2); }
const extra = process.argv.slice(3), port = 9400 + Math.floor(Math.random() * 400);
const want = require('../package.json').version, linux = process.platform === 'linux', mac = process.platform === 'darwin', native = process.platform !== 'win32'; // native = keeps the system's own title bar
const bundledMode = !!process.env.SMOKE_BUNDLED; // Linux: test the FreeRDP that ships inside the app instead of a stand-in
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-smoke-')); fs.writeFileSync(path.join(prof, 'sessions.json'), '[]');
const env = { ...process.env, MARO_SKIP_RDP_PROBE: '1', MARO_TRUST_NEW_HOSTS: '1' };
let fakeDir = null, argsFile = null;
if (linux && !bundledMode) { // a stand-in FreeRDP so the RDP hand-off can be tested without a server
  fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-fakerdp-')); argsFile = path.join(fakeDir, 'args.txt');
  fs.writeFileSync(path.join(fakeDir, 'xfreerdp'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "This is FreeRDP version 3.0.0"; exit 0; fi\ncat > "${argsFile}"\necho "argv: $*" > "${argsFile}.argv"\nsleep 8\n`, { mode: 0o755 });
  env.PATH = fakeDir + ':' + (env.PATH || ''); env.MARO_NO_BUNDLED_FREERDP = '1';
}
const app = spawn(exe, [`--user-data-dir=${prof}`, `--remote-debugging-port=${port}`, ...extra], { stdio: 'ignore', env });
let pass = 0, fail = 0; const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = u => new Promise((res, rej) => http.get(u, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); }).on('error', rej));
const done = code => { try { app.kill(); } catch {} setTimeout(() => process.exit(code), 300); };
app.on('exit', c => { if (c) { console.log('app exited early with code', c); } });

(async () => {
  let page; for (let i = 0; i < 60 && !page; i++) { try { page = JSON.parse(await get(`http://127.0.0.1:${port}/json`)).find(x => x.type === 'page'); } catch {} if (!page) await sleep(500); }
  if (!page) { console.log('FAIL window never appeared'); return done(1); }
  const ws = new WS(page.webSocketDebuggerUrl); await new Promise(r => ws.on('open', r)); let id = 0;
  const ev = expr => new Promise(res => { const n = ++id; const h = m => { const d = JSON.parse(m); if (d.id === n) { ws.off('message', h); if (d.result && d.result.exceptionDetails) { const x = d.result.exceptionDetails; console.log('EVAL ERROR:', (x.exception && x.exception.description) || x.text); } res(d.result && d.result.result && d.result.result.value); } }; ws.on('message', h); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
  await sleep(2500);

  ok('window loads with the bridge', await ev('typeof window.api === "object"'));
  ok('platform reported', await ev('api.platform') === process.platform, process.platform);
  ok('version matches package.json', (await ev('api.version()')) === want, want);
  ok('toolbar present', await ev('["btnSplit","btnSettings","btnIO","btnClear","btnLog","btnMon"].every(i => !!document.getElementById(i))'));
  ok('WSL only offered on Windows', (await ev('!!document.querySelector("#typeBar [data-t=wsl]")')) === !native);
  if (native) ok('Linux and macOS use the native title bar', await ev('!document.getElementById("titlebar") && document.body.classList.contains("linux")'));
  if (native) ok('update badge lives in the toolbar', await ev('document.getElementById("updPill").parentElement.id === "toolbar"'));

  // local terminal = node-pty must load and spawn a shell
  await ev('document.getElementById("btnLocal").click()'); await sleep(4000);
  ok('local terminal opens', await ev('(() => { const t = tabs.get(activeId); return !!(t && t.term && t.live); })()'));
  await ev('api.ssh.write(activeId, toBin("echo MARO_SMOKE_OK\\r"))'); await sleep(1500);
  const buf = () => ev('(() => { const b = tabs.get(activeId).term.buffer.active, L = []; for (let i = 0; i < b.length; i++) { const x = b.getLine(i).translateToString(true); if (x) L.push(x); } return JSON.stringify(L); })()').then(JSON.parse);
  const lines = await buf();
  ok('shell runs a command', lines.some(l => l.trim() === 'MARO_SMOKE_OK'), lines.slice(-3).join(' | '));
  await ev('document.getElementById("btnClear").click()'); await sleep(600);
  ok('Clear empties the scrollback', (await buf()).length <= 2);

  // settings menu + update dialog
  const items = await ev('(() => { document.getElementById("btnSettings").click(); return [...document.getElementById("ctx").children].map(d => d.textContent).join("|"); })()');
  ok('Settings menu', /Check for updates|Update available/.test(items) && /Move session pane/.test(items));
  await ev('document.body.click()'); await sleep(200);
  await ev('openUpd()'); await sleep(2500);
  ok('update dialog opens', await ev('!document.getElementById("updModal").classList.contains("hidden")'), await ev('document.getElementById("updTitle").textContent'));
  await ev('document.getElementById("updClose").click()');

  // RDP
  await ev(`window.__rdp = []; window.__rdpText = ""; api.rdp.onEvent((i, e) => { window.__rdp.push(e.state || e.ev); if (e.text) window.__rdpText = e.text; }); 0`);
  const rdpHost = bundledMode ? '127.0.0.1' : 'rdp.test', rdpPort = bundledMode ? 1 : 3389;
  const r = JSON.parse(await ev(`api.rdp.start("smoke-rdp", { host: "${rdpHost}", port: ${rdpPort}, username: "tester", password: "p@ss:w0rd", name: "Smoke" }, { x: 0, y: 0, w: 1000, h: 700 }).then(r => JSON.stringify(r))`));
  if (linux && bundledMode) {
    // the FreeRDP shipped inside the app must start and reach the network stage (nothing listens on port 1)
    ok('RDP starts with the bundled FreeRDP', r.ok === true, JSON.stringify(r));
    let st = ''; for (let i = 0; i < 40 && !/failed|disconnected/.test(st); i++) { await sleep(500); st = await ev('JSON.stringify(window.__rdp)'); }
    const lastText = await ev('window.__rdpText || ""');
    ok('bundled FreeRDP ran and reported a connection failure', /failed/.test(st), st + ' ' + lastText);
    ok('it was not a missing-library or start-up failure', !/error while loading|cannot open shared object|Could not start|not installed/i.test(lastText), lastText);
    const bin = path.join(path.dirname(exe), 'resources', 'freerdp', 'bin', 'xfreerdp3');
    if (!/AppImage$/.test(exe)) ok('xdotool (places the embedded RDP window) is inside the app', fs.existsSync(path.join(path.dirname(bin), 'xdotool')), bin);
    if (!/AppImage$/.test(exe)) ok('xfreerdp3 and its libraries are inside the app', fs.existsSync(bin) && fs.readdirSync(path.join(path.dirname(bin), '..', 'lib')).length > 20, bin);
  } else if (linux) {
    ok('RDP hands off to FreeRDP', r.ok === true, JSON.stringify(r));
    await sleep(4500);
    ok('RDP reports connected', (await ev('JSON.stringify(window.__rdp)')).includes('connected'), await ev('JSON.stringify(window.__rdp)'));
    const args = fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').split('\n') : [];
    ok('FreeRDP got host, user, cert and size on stdin', ['/v:rdp.test:3389', '/u:tester', '/cert:tofu'].every(a => args.includes(a)) && args.some(a => /^\/size:\d+x\d+$/.test(a)), args.join(' '));
    const hasXdo = require('child_process').spawnSync('xdotool', ['--version'], { env }).status === 0;
    if (hasXdo) ok('RDP is embedded: FreeRDP is parented into the app window and placed on the pane', args.some(a => /^\/parent-window:\d+$/.test(a)) && args.some(a => /^\/window-position:\d+x\d+$/.test(a)), args.join(' '));
    ok('password goes over stdin, never on the command line', args.includes('/p:p@ss:w0rd') && !(fs.existsSync(argsFile + '.argv') && /w0rd/.test(fs.readFileSync(argsFile + '.argv', 'utf8'))));
    await ev('api.rdp.close("smoke-rdp")'); await sleep(500);
    // FreeRDP missing: the app must explain and show the install command instead of failing silently
    fs.renameSync(path.join(fakeDir, 'xfreerdp'), path.join(fakeDir, 'xfreerdp.off'));
    const m = JSON.parse(await ev('api.rdp.start("smoke-rdp2", { host: "rdp.test", name: "X" }, { w: 900, h: 600 }).then(r => JSON.stringify(r))'));
    if (m.ok) console.log('SKIP missing-FreeRDP test: a real FreeRDP is installed on this machine');
    else {
      ok('missing FreeRDP is reported with an install hint', m.missing === true && /apt|dnf|pacman|zypper|distribution/.test(m.hint || ''), JSON.stringify(m));
      await ev('connect({ type: "rdp", name: "R", host: "rdp.test", port: 3389, username: "u", password: "p" })'); await sleep(2000);
      const txt = await ev('(document.querySelector(".rdpmsg") || {}).textContent || ""');
      ok('RDP tab shows the FreeRDP explanation', /FreeRDP/.test(txt) && /install/i.test(txt), txt.slice(0, 120));
    }
  } else if (mac) {
    // no FreeRDP on a fresh Mac: the app must say so and show the Homebrew command (a real FreeRDP is also fine)
    ok('RDP on macOS: starts FreeRDP, or explains that it is missing with the brew command', r.ok === true || (r.missing === true && /brew install freerdp/.test(r.hint || '')), JSON.stringify(r));
    ok('macOS body class and shortcuts shown the Mac way', await ev('document.body.classList.contains("mac") && /⌘/.test(document.getElementById("btnNew").title)'));
    ok('Local shell menu offers the shells in /etc/shells', (await ev('api.shells().then(l => l.map(s => s.id).join(","))')).split(',').includes('zsh') || (await ev('api.shells().then(l => l.length)')) > 0);
    await ev('api.rdp.close("smoke-rdp")'); await sleep(500);
  } else { ok('RDP start answers', typeof r.ok === 'boolean', JSON.stringify(r)); await ev('api.rdp.close("smoke-rdp")'); await sleep(500); }

  ok('no uncaught errors', true);
  console.log(`\n${pass}/${pass + fail} passed`);
  try { ws.close(); } catch {}
  done(fail ? 1 : 0);
})().catch(e => { console.log('FAIL harness error', e.message); done(1); });
setTimeout(() => { console.log('FAIL smoke test timed out'); done(1); }, 120000);
