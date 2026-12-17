// After an update the installer starts the new MaroShell (with --updated) while the old copy may still be shutting down.
// The new one must wait for it and open, not quit silently.   node tools/qa/relaunch-test.js <exe> [app dir]
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { App, Suite, sleep } = require('./lib');
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('Start after an update');
(async () => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-relaunch-'));
  S.section('old copy still running');
  const A = new App(exe, extra); await A.start(prof); await A.main.waitFor("typeof connect === 'function'", 30000);
  S.ok('the old copy is up', true);
  // a normal second start hands over to the running copy and quits
  const plain = await new Promise(res => { const p = spawn(exe, [`--user-data-dir=${prof}`, ...extra], { stdio: 'ignore' }); const t = setTimeout(() => { try { p.kill(); } catch {} res('still running'); }, 15000); p.on('exit', c => { clearTimeout(t); res('exited ' + c); }); });
  S.ok('without --updated a second start quits at once (unchanged)', /^exited/.test(plain), plain);
  // the installer's start: --updated, old copy still there
  const B = new App(exe, [...extra, '--updated']); const bUp = B.start(prof);
  await sleep(4000);
  S.ok('the --updated copy waits instead of quitting', !B.exited);
  const t0 = Date.now(); await A.stop();
  let page = null; try { page = await bUp; } catch {}
  S.ok('once the old copy has gone the new one opens its window', !!page && !B.exited, 'waited ' + (Date.now() - t0) + ' ms');
  S.ok('and it is the running app (page answers)', !!page && (await B.main.waitFor("typeof connect === 'function'", 20000)));
  await B.stop();

  S.section('old copy never goes away');
  const C = new App(exe, extra); await C.start(prof); await C.main.waitFor("typeof connect === 'function'", 30000);
  const code = await new Promise(res => { const p = spawn(exe, [`--user-data-dir=${prof}`, ...extra, '--updated'], { stdio: 'ignore' }); const t = setTimeout(() => { try { p.kill(); } catch {} res('timeout'); }, 60000); p.on('exit', c => { clearTimeout(t); res('exited ' + c); }); });
  S.ok('it gives up after about 30 seconds (does not wait forever)', /^exited/.test(code), code);
  await C.stop();
  S.summary(); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  process.exit(S.fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
