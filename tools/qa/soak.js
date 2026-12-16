// Endurance ("soak") harness for ONE session type, driving the packaged app in a scratch profile.
//   node tools/qa/soak.js <app exe> <ssh|telnet|local|ftp|s3|vnc> <minutes> <out dir>
// Output (per protocol): metrics.csv (one row per minute), events.jsonl (every disconnect / recovery / failure),
// state.json (checkpoint, survives a runner restart), summary.json, app.log.
// A failed session is NEVER restarted silently: the loss is logged, then ONE recovery is attempted and logged separately.
// Only synthetic data, only the throw-away Docker servers from servers.js. Passwords are never written to the output.
const fs = require('fs'), os = require('os'), path = require('path'), { execFile, execSync } = require('child_process');
const { App, sleep } = require('./lib'); const SV = require('./servers');
const [exe, proto, minutesArg, outRoot] = process.argv.slice(2);
const MIN = Number(minutesArg), OUT = path.join(outRoot, proto); fs.mkdirSync(OUT, { recursive: true });
const J = JSON.stringify, now = () => new Date().toISOString();
const files = { csv: path.join(OUT, 'metrics.csv'), ev: path.join(OUT, 'events.jsonl'), st: path.join(OUT, 'state.json'), sum: path.join(OUT, 'summary.json') };
const ev = (type, data = {}) => { const e = { t: now(), proto, type, ...data }; fs.appendFileSync(files.ev, J(e) + '\n'); if (!/^(op_ok)$/.test(type)) console.log(`[${proto}] ${type} ${J(data).slice(0, 200)}`); return e; };

const BLOCKED = { // evidence-based, not assumed: what the pre-flight found on this machine
  rdp: 'No RDP target exists: 192.168.5.50 does not listen on 3389 and no Windows or Linux desktop host with RDP is available to this runner.',
  wsl: 'WSL has no usable Linux distribution (only docker-desktop, which is not a login distro). Installing one needs approval.',
  mosh: 'There is no mosh client here and no Linux distribution in WSL to run it (MaroShell runs mosh inside WSL on Windows).',
  serial: 'Only COM1 exists, there is no virtual COM-port pair (com0com or similar). Installing a kernel driver needs administrator approval.',
  ftps: 'The only FTP test server is plain FTP (no TLS). The app supports explicit FTPS, but no FTPS server is available here.'
};
const REAL = !!process.env.SOAK_HOST; // real-server mode: SOAK_HOST, SOAK_USER, SOAK_PASS (+ SOAK_S3_ENDPOINT/KEY/SECRET, SOAK_SSH_KEY, SOAK_*_PORT)
if (REAL && proto === 'ftps') delete BLOCKED.ftps;
if (BLOCKED[proto]) { const s = { proto, status: 'BLOCKED', reason: BLOCKED[proto], plannedMinutes: 600, ranMinutes: 0, finished: now() }; fs.writeFileSync(files.sum, J(s, null, 2)); console.log(J(s)); process.exit(0); }

// ---- state / checkpoint ----
let S = fs.existsSync(files.st) ? JSON.parse(fs.readFileSync(files.st, 'utf8')) : { started: now(), elapsedSec: 0, connectedSec: 0, disconnects: 0, recoveries: 0, recoveryOk: 0, opOk: 0, opFail: 0, crashes: 0, restarts: 0, cycles: 0, cycleFail: 0, faults: 0, faultSurvived: 0, bytesMoved: 0, integrityChecks: 0, integrityFail: 0 };
if (S.elapsedSec > 0) { S.restarts++; ev('runner_restarted', { elapsedSec: S.elapsedSec }); }
const save = () => fs.writeFileSync(files.st, J(S));
if (!fs.existsSync(files.csv)) fs.writeFileSync(files.csv, 'time,elapsedMin,procs,cpuPct,cpuSec,wsMB,privMB,threads,handles,live,ttyLatencyMs\n');

// ---- process-tree sampler (PowerShell, once a minute) ----
const sampleScript = path.join(__dirname, 'sample.ps1');
const sample = pid => new Promise(res => execFile('powershell', ['-NoProfile', '-File', sampleScript, '-RootPid', String(pid)], { timeout: 30000 }, (e, out) => { try { res(JSON.parse(out)); } catch { res(null); } }));
const CORES = os.cpus().length;

(async () => {
  const A = new App(exe); fs.mkdirSync(path.join(OUT, 'profile'), { recursive: true }); await A.start(path.join(OUT, 'profile')); const M = A.main; if (!(await M.waitFor("typeof connect === 'function' && typeof tabs.keys === 'function'", 30000))) { ev('setup_fail', { msg: 'app UI did not finish loading' }); await A.stop(); process.exit(1); }
  // the test never records a secret: only the scratch profile holds the throw-away Docker passwords
  const open = async cfg => { const id = await M.ev(`(async () => { const before = new Set(tabs.keys()); window.__p = connect(${J(cfg)}); await new Promise(r => setTimeout(r, 150)); return [...tabs.keys()].find(k => !before.has(k)) || null; })()`); return id; };
  const live = id => M.ev(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`);
  const waitLive = async (id, ms = 25000) => M.waitFor(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`, ms);
  const termText = id => M.ev(`(() => { const t = tabs.get(${J(id)}); if (!t || !t.term) return ''; const b = t.term.buffer.active, L = []; for (let i = Math.max(0, b.length - 80); i < b.length; i++) { const x = b.getLine(i).translateToString(true); if (x) L.push(x); } return L.join('\\n'); })()`).then(x => x || '');
  const typeLine = async (id, text) => { await M.ev(`if (activeId !== ${J(id)}) activate(${J(id)}); tabs.get(${J(id)}).term.focus()`); await sleep(50); await M.type(text); await M.enter(); };
  const waitLine = async (id, re, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(await termText(id))) return Date.now() - t0; await sleep(120); } return -1; };

  // ---- per-protocol setup ----
  const E = process.env, tty = ['ssh', 'telnet', 'local'].includes(proto), U = REAL ? E.SOAK_USER : SV.cfg.user, P = REAL ? E.SOAK_PASS : SV.cfg.pass;
  const H = REAL ? E.SOAK_HOST : null, port = (n, d) => Number(E['SOAK_' + n + '_PORT']) || d, S3K = REAL ? E.SOAK_S3_KEY : 'test', S3S = REAL ? E.SOAK_S3_SECRET : 'test', S3E = REAL ? E.SOAK_S3_ENDPOINT : SV.cfg.s3;
  const bucket = 'soak-' + Date.now().toString(36);
  const cfgs = {
    ssh: () => REAL ? ({ type: 'ssh', name: 'soak-ssh', host: H, port: port('SSH', 22), username: U, ...(E.SOAK_SSH_KEY ? { authType: 'key', keyPath: E.SOAK_SSH_KEY, passphrase: E.SOAK_SSH_PASSPHRASE || '' } : { password: P, authType: 'password' }), autoReconnect: false }) : ({ type: 'ssh', name: 'soak-ssh', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: U, password: P, authType: 'password', autoReconnect: false }),
    telnet: () => ({ type: 'telnet', name: 'soak-telnet', host: REAL ? H : SV.cfg.telnet.host, port: REAL ? port('TELNET', 23) : SV.cfg.telnet.port }),
    local: () => ({ type: 'local', name: 'soak-local' }),
    ftp: () => ({ type: 'ftp', name: 'soak-ftp', host: REAL ? H : SV.cfg.ftp.host, port: REAL ? port('FTP', 21) : SV.cfg.ftp.port, username: U, password: P }),
    ftps: () => ({ type: 'ftp', name: 'soak-ftps', host: H, port: port('FTP', 21), username: U, password: P, ftps: true }),
    s3: () => ({ type: 's3', name: 'soak-s3', endpoint: S3E, region: 'us-east-1', bucket, username: S3K, password: S3S }),
    vnc: () => ({ type: 'vnc', name: 'soak-vnc', host: REAL ? H : SV.cfg.vnc.host, port: REAL ? port('VNC', 5900) : SV.cfg.vnc.port, ...(REAL && E.SOAK_VNC_PASS ? { password: E.SOAK_VNC_PASS } : {}) })
  };
  if (proto === 's3') { const S3 = require(path.join(__dirname, '..', '..', 'node_modules', '@aws-sdk/client-s3')); const c = new S3.S3Client({ region: 'us-east-1', endpoint: S3E, forcePathStyle: true, credentials: { accessKeyId: S3K, secretAccessKey: S3S } }); await c.send(new S3.CreateBucketCommand({ Bucket: bucket })).catch(e => ev('setup_error', { msg: e.message })); }
  const login = async id => { // busybox telnetd shows a login prompt
    if (!(await waitLine(id, /login:\s*$/m, 15000) >= 0)) return false; await typeLine(id, U);
    if (!(await waitLine(id, /assword:\s*$/m, 10000) >= 0)) return false; await typeLine(id, P);
    return (await waitLine(id, /[$#]\s*$/m, 15000)) >= 0;
  };
  const ids = []; // one entry per open session
  const openOne = async (n = 0) => {
    const cfg = cfgs[proto](); if (n) cfg.name += '-' + n;
    const id = await open(cfg); if (!id) throw new Error('connect() created no tab');
    const ok = await waitLive(id); if (!ok) throw new Error('session did not come up');
    if (proto === 'telnet' && !(await login(id))) throw new Error('telnet login failed');
    if (tty) { await sleep(1200); }
    return id;
  };
  const CONC = proto === 'ssh' ? 3 : 1; // ssh: several concurrent sessions, the rest: one
  for (let i = 0; i < CONC; i++) { try { ids.push(await openOne(i)); ev('session_open', { n: i, id: ids[i] }); } catch (e) { ev('setup_fail', { n: i, msg: e.message }); S.opFail++; } }
  if (!ids.length) { const s = { proto, status: 'FAIL', reason: 'could not open the session: ' + 'see events.jsonl', plannedMinutes: MIN }; fs.writeFileSync(files.sum, J(s, null, 2)); await A.stop(); try { fs.rmSync(path.join(OUT, 'profile'), { recursive: true, force: true }); } catch {} process.exit(1); }
  if (proto === 'ssh' || proto === 'telnet') { // a long-running background process: it must still be ticking at the end
    await typeLine(ids[0], `(while :; do date +%s > /tmp/soak_hb_${proto}; sleep 5; done) >/dev/null 2>&1 &`); await sleep(1500);
  }

  // ---- operations ----
  let seq = 0, lat = [], lastTty = 0;
  const jsRand = n => `(() => { const b = new Uint8Array(${n}); for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(i + 65536, b.length))); return b; })()`;
  const sha = `async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('')`;
  const fileCycle = async (id, bytes) => { // upload -> download -> compare checksums -> rename -> delete (disposable names only)
    const name = `soak_${proto}_${Date.now()}_${bytes}.bin`, dir = proto === 'ssh' ? '/tmp' : '', pth = (dir ? dir + '/' : '/') + name, pth2 = pth + '.r';
    const r = await M.ev(`(async () => { const sha = ${sha}; const b = ${jsRand(bytes)}; const h1 = await sha(b);
      const w = await api.edit.write(${J(id)}, ${J(pth)}, b, null); if (!w.ok) return { err: 'write: ' + w.error };
      const r = await api.edit.read(${J(id)}, ${J(pth)}); if (!r.ok) return { err: 'read: ' + r.error };
      const got = new Uint8Array(r.data.data); const h2 = await sha(got);
      const rn = await api.sftp.rename(${J(id)}, ${J(pth)}, ${J(pth2)}); if (!rn.ok) return { err: 'rename: ' + rn.error };
      const d = await api.sftp.del(${J(id)}, ${J(pth2)}, false); if (!d.ok) return { err: 'delete: ' + d.error };
      return { same: h1 === h2 && got.length === b.length, len: got.length }; })()`, 180000);
    if (!r) throw new Error('no result from page (' + (M.lastError || 'timeout') + ')');
    S.integrityChecks++; if (r.err) throw new Error(r.err); if (!r.same) { S.integrityFail++; throw new Error('checksum mismatch'); }
    S.bytesMoved += bytes * 2; return r.len;
  };
  const ops = {};
  if (tty) ops.tty = async (id) => {
    const tok = `SOAK${++seq}X${Math.random().toString(36).slice(2, 8)}`; await typeLine(id, proto === 'local' ? `echo ${tok}` : `echo ${tok}`);
    const ms = await waitLine(id, new RegExp(`^${tok}\\s*$`, 'm'), 8000); if (ms < 0) throw new Error('typed command never echoed back (frozen terminal?)'); lat.push(ms); lastTty = ms;
  };
  if (proto === 'ssh' || proto === 'telnet') ops.heartbeat = async (id) => {
    const tok = 'HB' + (++seq); await typeLine(id, `echo ${tok}:$(( $(date +%s) - $(cat /tmp/soak_hb_${proto}) ))`);
    const t0 = Date.now(); let m; while (Date.now() - t0 < 6000) { m = new RegExp(`^${tok}:(-?\\d+)\\s*$`, 'm').exec(await termText(id)); if (m) break; await sleep(150); }
    if (!m) throw new Error('heartbeat read produced no answer'); if (Number(m[1]) > 20) throw new Error('background process stalled: heartbeat is ' + m[1] + ' s old');
  };
  if (['ssh', 'ftp', 'ftps', 's3'].includes(proto)) ops.files = async (id) => { const size = [4096, 262144, 2 * 1024 * 1024, 8 * 1024 * 1024][seq++ % 4]; await fileCycle(id, size); };
  if (['ftp', 'ftps', 's3'].includes(proto)) ops.list = async (id) => { const r = await M.ev(`api.sftp.list(${J(id)}, '/')`, 20000); if (!r || !r.ok) throw new Error('listing failed: ' + (r && r.error || M.lastError || 'timeout')); };
  if (proto === 'vnc') ops.vnc = async (id) => {
    const r = await M.ev(`(() => { const t = tabs.get(${J(id)}); const c = t && t.el && t.el.querySelector('canvas'); return { live: !!(t && t.live), canvas: !!c && c.width > 0 && c.height > 0, rfb: !!(t && t.rfb) }; })()`);
    if (!r || !r.live || !r.canvas) throw new Error('vnc view not alive: ' + J(r));
    await M.ev(`(() => { const t = tabs.get(${J(id)}); try { t.rfb.sendKey(0xffe1, 'ShiftLeft', true); t.rfb.sendKey(0xffe1, 'ShiftLeft', false); } catch (e) { return String(e); } return 'ok'; })()`);
  };
  if (tty) ops.resize = async (id) => { // window resize must reach the pty: columns change, the shell still answers
    const w = S.cycles % 2 ? 1300 : 1000; await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: 760, deviceScaleFactor: 1, mobile: false }); await sleep(900);
    await M.ev(`activate(${J(id)}); 1`); await sleep(400);
    const cols = await M.ev(`tabs.get(${J(id)}).term.cols`); if (!cols || cols < 20) throw new Error('terminal has no columns after resize: ' + cols);
  };

  const fail = (op, id, e) => { S.opFail++; ev('op_fail', { op, session: id, msg: String(e && e.message || e).slice(0, 300) }); };
  const runOp = async (name, id) => { try { await ops[name](id); S.opOk++; return true; } catch (e) { fail(name, id, e); return false; } };

  // ---- main loop ----
  const t0 = Date.now() - S.elapsedSec * 1000; let lastMetric = 0, lastTickT = Date.now(), lastCycle = Date.now(), lastFault = Date.now(), prevCpu = null, prevCpuT = null, lastFile = 0, down = new Set();
  const faultAt = MIN * 60 * 1000 * 0.4; let faultDone = false, resizeDone = 0;
  const recover = async (i) => { // ONE recovery attempt, logged apart from the stability numbers
    S.recoveries++; const old = ids[i]; try { await M.ev(`closeTab(${J(old)}); 1`); await sleep(500); const id = await openOne(i); ids[i] = id; S.recoveryOk++; ev('recovered', { n: i, old, id }); return true; } catch (e) { ev('recovery_failed', { n: i, msg: e.message }); return false; }
  };
  while (true) {
    const elapsed = (Date.now() - t0) / 1000; S.elapsedSec = Math.round(elapsed); if (elapsed >= MIN * 60) break;
    if (A.exited || M.dead) { S.crashes++; ev('app_crash', { exitCode: A.exitCode }); break; } // never restarted: the run ends here
    const dt = (Date.now() - lastTickT) / 1000; lastTickT = Date.now();
    // liveness of each session
    let anyLive = false;
    for (let i = 0; i < ids.length; i++) {
      const l = await live(ids[i]); if (l) { anyLive = true; S.connectedSec += dt / ids.length; if (down.has(i)) { down.delete(i); } }
      else if (!down.has(i)) { down.add(i); S.disconnects++; ev('disconnect', { n: i, session: ids[i], atMin: +(elapsed / 60).toFixed(1) }); if (!(await recover(i))) { /* stays down; counted by connectedSec */ } else down.delete(i); }
    }
    // idle phase: minutes 10-14 of every 30 nothing is sent at all (the connection must survive and answer afterwards)
    const m30 = (elapsed / 60) % 30, idle = MIN >= 30 ? (m30 >= 10 && m30 < 14) : (elapsed / 60 >= MIN * 0.5 && elapsed / 60 < MIN * 0.5 + Math.min(3, MIN * 0.15));
    if (!idle && ids.length) {
      const i = seq % ids.length, id = ids[i];
      if (ops.tty) await runOp('tty', id); if (ops.vnc) await runOp('vnc', id); if (ops.list) await runOp('list', id);
      if (ops.heartbeat && Date.now() - lastMetric < 5000) await runOp('heartbeat', id);
      if (ops.files && Date.now() - lastFile > 45000) { lastFile = Date.now(); await runOp('files', id); }
      if (ops.resize && elapsed - resizeDone > 300) { resizeDone = elapsed; await runOp('resize', id); }
    }
    // reconnect cycles: close and reopen; the tab count must come back to the same number (no orphans)
    if (Date.now() - lastCycle > Math.min(600000, MIN * 60000 / 4)) {
      lastCycle = Date.now(); S.cycles++; const before = await M.ev('tabs.size'); const old = ids.slice(); let ok = true;
      for (let i = 0; i < ids.length; i++) { await M.ev(`closeTab(${J(ids[i])}); 1`); await sleep(400); try { ids[i] = await openOne(i); } catch (e) { ok = false; ev('cycle_fail', { msg: e.message }); } }
      await sleep(1500); const after = await M.ev('tabs.size'); if (after !== before) { ok = false; ev('orphan_tabs', { before, after }); }
      if (!ok) S.cycleFail++; ev('reconnect_cycle', { ok, tabsBefore: before, tabsAfter: after });
    }
    // controlled fault: pause ONLY the test container for 20 s (the Windows network is never touched)
    const target = REAL ? null : { ssh: 'ssh1', telnet: 'telnet', ftp: 'ftpw', s3: 's3', vnc: 'vnc' }[proto];
    if (!faultDone && target && elapsed * 1000 > faultAt) {
      faultDone = true; S.faults++; ev('fault_start', { what: `docker pause ${target} for 20 s` });
      try { execSync(`docker pause ${target}`); } catch (e) { ev('fault_error', { msg: e.message }); }
      await sleep(20000); try { execSync(`docker unpause ${target}`); } catch {} ev('fault_end', {}); await sleep(6000);
      const l = await live(ids[0]); let usable = false;
      if (l) usable = ops.tty ? await runOp('tty', ids[0]) : ops.list ? await runOp('list', ids[0]) : ops.vnc ? await runOp('vnc', ids[0]) : true;
      if (l && usable) { S.faultSurvived++; ev('fault_result', { survived: true }); } else ev('fault_result', { survived: false, live: l });
    }
    // metrics once a minute
    if (Date.now() - lastMetric >= 60000) {
      lastMetric = Date.now(); const m = await sample(A.proc.pid);
      if (m) { let cpuPct = ''; if (prevCpu !== null) cpuPct = Math.max(0, ((m.cpuSec - prevCpu) / ((Date.now() - prevCpuT) / 1000) / CORES) * 100).toFixed(2); prevCpu = m.cpuSec; prevCpuT = Date.now();
        fs.appendFileSync(files.csv, [now(), (elapsed / 60).toFixed(1), m.procs, cpuPct, m.cpuSec, m.wsMB, m.privMB, m.threads, m.handles, anyLive ? 1 : 0, lastTty].join(',') + '\n'); }
      else ev('sample_failed');
      save();
      const resp = await M.ev('1+1', 8000); if (resp !== 2) { ev('ui_unresponsive'); S.opFail++; }
    }
    await sleep(ops.tty ? 9000 : 12000);
  }
  save();
  // ---- end: orphan check, close like a user, summary ----
  const endSample = A.exited ? null : await sample(A.proc.pid); const pid = A.proc.pid;
  const fin = fs.readFileSync(files.csv, 'utf8').trim().split('\n').slice(1).map(r => r.split(','));
  if (!A.exited) { const hb = ops.heartbeat ? 'checked' : ''; await A.stop(12000); await sleep(2500); const left = await sample(pid); if (left && left.procs > 0) ev('orphans_after_close', { procs: left.procs, names: left.names }); S.orphans = left ? left.procs : 0; }
  const col = (i) => fin.map(r => Number(r[i])).filter(x => !isNaN(x));
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0, mx = a => a.length ? Math.max(...a) : 0;
  const cpu = fin.map(r => Number(r[3])).filter(x => !isNaN(x) && x >= 0), ws = col(5), th = col(7), hd = col(8), n5 = Math.max(1, Math.min(5, Math.floor(ws.length / 3)));
  const slope = a => { const n = a.length; if (n < 3) return 0; const mx_ = (n - 1) / 2, my = avg(a); let num = 0, den = 0; a.forEach((y, x) => { num += (x - mx_) * (y - my); den += (x - mx_) ** 2; }); return num / den * 60; }; // per hour
  const crash = S.crashes > 0, completed = S.elapsedSec >= MIN * 60 - 5;
  const verdict = crash ? 'FAIL' : !completed ? 'INCOMPLETE' : (S.opFail || S.disconnects || S.integrityFail || S.cycleFail || (S.orphans || 0)) ? 'PASS WITH ISSUES' : 'PASS';
  const sum = { proto, mode: REAL ? 'real server (host not recorded)' : 'local docker stand-in', status: verdict, plannedMinutes: MIN, ranMinutes: +(S.elapsedSec / 60).toFixed(1), started: S.started, finished: now(), connectedPct: +(S.connectedSec / Math.max(1, S.elapsedSec) * 100).toFixed(2), disconnects: S.disconnects, recoveries: S.recoveries, recoveryOk: S.recoveryOk, opOk: S.opOk, opFail: S.opFail, crashes: S.crashes, restartsOfRunner: S.restarts, reconnectCycles: S.cycles, cycleFail: S.cycleFail, faultsInjected: S.faults, faultSurvived: S.faultSurvived, integrityChecks: S.integrityChecks, integrityFail: S.integrityFail, MBmoved: +(S.bytesMoved / 1048576).toFixed(1), orphansAfterClose: S.orphans || 0,
    cpuAvgPct: +avg(cpu).toFixed(2), cpuPeakPct: +mx(cpu).toFixed(2), ramAvgMB: +avg(ws).toFixed(1), ramPeakMB: +mx(ws).toFixed(1), ramFirstMB: +avg(ws.slice(0, n5)).toFixed(1), ramLastMB: +avg(ws.slice(-n5)).toFixed(1), ramGrowthMBperHour: +slope(ws).toFixed(1), threadsFirst: th[0], threadsLast: th[th.length - 1], handlesFirst: hd[0], handlesLast: hd[hd.length - 1], handlesPeak: mx(hd), ttyLatencyAvgMs: lat.length ? Math.round(avg(lat)) : null, ttyLatencyMaxMs: lat.length ? mx(lat) : null, appProblems: A.problems.slice(0, 20), samples: fin.length, cores: CORES };
  fs.writeFileSync(files.sum, J(sum, null, 2)); fs.writeFileSync(path.join(OUT, 'app-problems.log'), A.problems.join('\n'));
  try { fs.rmSync(path.join(OUT, 'profile'), { recursive: true, force: true }); } catch {} // the scratch profile holds the saved test login (encrypted): never leave it in the results
  console.log(`[${proto}] DONE ${verdict}`); process.exit(0);
})().catch(e => { ev('runner_exception', { msg: e.stack || e.message }); process.exit(2); });
