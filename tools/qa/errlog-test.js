// Errors in the main process are logged to maroshell-errors.log and do not open Electron's error box.
//   node tools/qa/errlog-test.js <exe> [app dir]
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { App, Suite, sleep } = require('./lib');
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('Main-process error log');
const mkprof = () => fs.mkdtempSync(path.join(os.tmpdir(), 'maro-err-'));
(async () => {
  S.section('an uncaught error and an unhandled rejection while running');
  let prof = mkprof(), log = path.join(prof, 'maroshell-errors.log');
  let A = new App(exe, extra, { env: { MARO_TEST_MAIN_ERROR: '1' } }); await A.start(prof); let M = A.main;
  await M.waitFor("typeof connect === 'function'", 30000); await M.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const got = await (async () => { for (let i = 0; i < 40; i++) { try { const t = fs.readFileSync(log, 'utf8'); if (/unhandledRejection/.test(t)) return t; } catch {} await sleep(250); } return fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''; })();
  S.ok('the uncaught error is written to the log with its stack', /uncaughtException/.test(got) && /test: uncaught error/.test(got) && /at /.test(got), got.slice(0, 200));
  S.ok('the unhandled rejection is written too', /unhandledRejection/.test(got) && /test: unhandled rejection/.test(got));
  S.ok('each entry has a time, the version and the platform', /^\d{4}-\d\d-\d\dT[\d:.]+Z {2}uncaughtException {2}MaroShell \d+\.\d+\.\d+ {2}(win32|linux)/m.test(got));
  S.ok('the app is still running and answering (no error box, no exit)', !A.exited && (await M.ev('1 + 1')) === 2);
  S.ok('the window tells the user an error was logged', await M.waitFor(`/internal error was logged/.test(document.getElementById('stext').textContent)`, 5000));
  S.ok('the app keeps working after the errors (a local terminal opens)', await M.ev(`(async () => { connect({ type: 'local', name: 'after' }); await new Promise(r => setTimeout(r, 2500)); return [...tabs.values()].some(t => t.live); })()`));
  S.ok('"Show error log" is in the Settings menu', await M.ev(`(() => { document.getElementById('btnSettings').click(); const t = [...document.querySelectorAll('#ctx div')].map(d => d.textContent); document.getElementById('ctx').classList.add('hidden'); return t.some(x => /error log/i.test(x)); })()`));
  S.ok('no uncaught page errors', A.problems.length === 0, A.problems.join(' | '));
  await A.stop();

  S.section('a normal run writes no log');
  prof = mkprof(); log = path.join(prof, 'maroshell-errors.log');
  A = new App(exe, extra); await A.start(prof); M = A.main; await M.waitFor("typeof connect === 'function'", 30000); await sleep(3500);
  S.ok('no error log is created when nothing goes wrong', !fs.existsSync(log));
  await A.stop();

  S.section('the log stays small');
  prof = mkprof(); log = path.join(prof, 'maroshell-errors.log'); fs.writeFileSync(log, 'x'.repeat(600 * 1024));
  A = new App(exe, extra, { env: { MARO_TEST_MAIN_ERROR: '1' } }); await A.start(prof); M = A.main; await M.waitFor("typeof connect === 'function'", 30000); await sleep(4500);
  S.ok('a log over 512 KB is moved to .old and a fresh one is started', fs.existsSync(log + '.old') && fs.statSync(log).size < 20000 && /test: uncaught error/.test(fs.readFileSync(log, 'utf8')));
  await A.stop();

  S.section('an error while starting');
  prof = mkprof(); log = path.join(prof, 'maroshell-errors.log');
  const out = await new Promise(res => { const p = spawn(exe, [`--user-data-dir=${prof}`, ...extra], { stdio: 'ignore', env: { ...process.env, MARO_TEST_MAIN_ERROR: 'startup' } }); const t = setTimeout(() => { try { p.kill(); } catch {} res({ code: 'timeout' }); }, 30000); p.on('exit', c => { clearTimeout(t); res({ code: c }); }); });
  S.ok('the app ends instead of hanging invisibly', out.code === 1, JSON.stringify(out));
  S.ok('the start-up error is in the log', fs.existsSync(log) && /startup/.test(fs.readFileSync(log, 'utf8')) && /test: error while starting/.test(fs.readFileSync(log, 'utf8')));
  S.summary(); process.exit(S.fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
