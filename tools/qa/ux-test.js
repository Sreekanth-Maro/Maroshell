// Regression tests for: (1) "SFTP: Permission denied" staying in the status bar after docker cp (a folder you may enter but not list),
// (2) the Local terminal shell chooser and the Clear / Log buttons when a remote-desktop pane has the focus.
//   QA_ENV=win|linux node tools/qa/ux-test.js <app exe> [app args]      (needs the SSH test server, see servers.js)
const { App, Suite, sleep } = require('./lib'); const SV = require('./servers');
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('Folder follow errors, shells and Clear (' + process.platform + ')'); const A = new App(exe, extra); const J = JSON.stringify;
let M;
const status = () => M.ev("document.getElementById('stext').textContent");
const panel = id => M.ev(`JSON.stringify({ path: tabs.get(${J(id)}).sftpEl.querySelector('.path').value, note: (n => n.classList.contains('hidden') ? '' : n.textContent)(tabs.get(${J(id)}).sftpEl.querySelector('.note')) })`).then(JSON.parse);
const type = async (id, c) => { await M.ev(`activate(${J(id)}); tabs.get(${J(id)}).term.focus()`); await sleep(80); await M.type(c); await M.enter(); };
const lines = id => M.ev(`(() => { const b = tabs.get(${J(id)}).term.buffer.active, L = []; for (let i = 0; i < b.length; i++) { const x = b.getLine(i).translateToString(true); if (x.trim()) L.push(x); } return JSON.stringify(L); })()`).then(x => JSON.parse(x || '[]'));
const open = async cfg => M.ev(`(async () => { const before = new Set(tabs.keys()); window.__p = connect(${J(cfg)}); await new Promise(r => setTimeout(r, 300)); return [...tabs.keys()].find(k => !before.has(k)) || null; })()`);

(async () => {
  try {
    await A.start(); M = A.main; await M.waitFor("typeof connect === 'function'", 20000); await M.ev("localStorage.setItem('vaultDeclined','1'); 1");

    S.section('Following the terminal into a folder the panel cannot list (what docker cp leaves behind)');
    await SV.sh('rm -rf ~/qa-perm && mkdir -p ~/qa-perm/open ~/qa-perm/noread ~/qa-perm/dropbox && echo hi > ~/qa-perm/open/a.txt && chmod 311 ~/qa-perm/noread && chmod 333 ~/qa-perm/dropbox');
    const id = await open({ type: 'ssh', name: 'qa-follow', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false });
    S.ok('connected', await M.waitFor(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`, 25000)); await sleep(2500);
    await type(id, 'cd ~/qa-perm && cd open'); await sleep(2500);
    S.ok('following works into a normal folder', (await panel(id)).path === '/home/tester/qa-perm/open', J(await panel(id)));
    await type(id, 'cd ../noread'); await sleep(2500); let p = await panel(id), st = await status();
    S.ok('a folder you may enter but not list: no error in the status bar', !/permission denied/i.test(st), st);
    S.ok('... the panel stays where it was and says why, inside the panel', p.path === '/home/tester/qa-perm/open' && /cannot open/.test(p.note) && /noread/.test(p.note), J(p));
    await type(id, 'cd ../dropbox'); await sleep(2500); p = await panel(id); st = await status();
    S.ok('a write-only folder behaves the same', !/permission denied/i.test(st) && /dropbox/.test(p.note), st + ' | ' + p.note);
    await type(id, 'cd ../open'); await sleep(2500); p = await panel(id);
    S.ok('going back to a readable folder removes the note', p.path === '/home/tester/qa-perm/open' && p.note === '', J(p));
    await type(id, 'cd ../noread'); await sleep(2500); await type(id, 'cd ../open'); await sleep(2500);
    S.ok('coming back to the folder the panel already shows also removes the note', (await panel(id)).note === '', J(await panel(id)));
    await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/qa-perm/noread'); 1`); await sleep(1500); st = await status();
    S.ok('typing an unreadable path yourself still reports the error', /permission denied/i.test(st), st);
    await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/qa-perm/open'); 1`); await sleep(1500); st = await status();
    S.ok('... and the error goes away once a folder opens fine (it used to stay forever)', !/permission denied/i.test(st) && /^Connected:/.test(st), st);
    await M.ev(`closeLeaf(tabs.get(${J(id)})); 1`); await SV.sh('chmod -R u+rwx ~/qa-perm; rm -rf ~/qa-perm').catch(() => {});

    S.section('Local terminal: choosing the shell');
    const shells = await M.ev('api.shells()'); const ids = shells.map(s => s.id);
    S.ok('the computer offers at least one shell', shells.length > 0, J(shells));
    if (process.platform === 'win32') S.ok('Windows offers PowerShell and Command Prompt', ids.includes('powershell') && ids.includes('cmd'), J(ids));
    await M.ev("document.getElementById('btnLocalMenu').click(); 1"); await sleep(400);
    S.ok('the arrow beside Local lists them', (await M.ev("[...document.querySelectorAll('#ctx div')].map(d => d.textContent)")).length === shells.length);
    await M.ev("document.body.click(); 1");
    const pick = process.platform === 'win32' ? 'cmd' : (ids.find(x => x === 'sh') || ids[0]);
    const lid = await open({ type: 'local', name: 'chosen', shellId: pick }); S.ok('a chosen shell opens', await M.waitFor(`!!(tabs.get(${J(lid)}) && tabs.get(${J(lid)}).live)`, 15000)); await sleep(2000);
    await type(lid, process.platform === 'win32' ? 'echo CHOSEN_%COMSPEC%' : 'echo CHOSEN_$0'); await sleep(1500);
    const txt = (await lines(lid)).join('\n'); S.ok('it is really that shell', process.platform === 'win32' ? /CHOSEN_.*cmd\.exe/i.test(txt) : /CHOSEN_/.test(txt), txt.slice(-200));
    await M.ev("document.getElementById('btnClear').click(); 1"); await sleep(700);
    S.ok('Clear empties the screen but keeps the prompt', (await lines(lid)).length <= 1, J(await lines(lid)));
    const bad = await open({ type: 'local', name: 'bad', shellId: 'no-such-shell' }); await sleep(1500);
    S.ok('an unknown shell name is refused, not run', await M.ev(`!!(tabs.get(${J(bad)}) && !tabs.get(${J(bad)}).live)`));
    const sid = await M.ev(`(async () => { openDlg(null); await new Promise(r => setTimeout(r, 300)); document.querySelector('#typeBar [data-t="local"]').click(); await new Promise(r => setTimeout(r, 400)); return JSON.stringify({ shown: !document.getElementById('g_shell').classList.contains('hidden'), opts: [...document.getElementById('f_shell').options].map(o => o.value) }); })()`);
    S.ok('the Local session form has a Shell box with the same choices', JSON.parse(sid).shown && J(JSON.parse(sid).opts) === J(['', ...ids]), sid); await M.ev("document.getElementById('dlgCancel').click(); 1");

    S.section('Clear and Log with a remote-desktop pane focused');
    await M.ev(`[...tabs.values()].forEach(t => closeLeaf(t)); 1`); await sleep(300);
    const t1 = await open({ type: 'local', name: 'term-next-to-rdp', ...(process.platform === 'win32' ? { shellId: 'cmd' } : {}) }); await sleep(2500);
    await type(t1, 'echo NEXT_TO_RDP'); await sleep(1200);
    const r1 = await M.ev(`(async () => { const before = new Set(tabs.keys()); window.__p = connect({ type: 'rdp', name: 'rdp', host: '127.0.0.1', port: 3390, username: 'u', password: 'p' }, 'h'); await new Promise(r => setTimeout(r, 3000)); return [...tabs.keys()].find(k => !before.has(k)) || null; })()`);
    S.ok('the remote-desktop pane has the focus, in the same tab as the terminal', (await M.ev('activeId')) === r1 && (await M.ev(`tabs.get(${J(r1)}).ws === tabs.get(${J(t1)}).ws`)));
    await M.ev("document.getElementById('btnClear').click(); 1"); await sleep(700);
    S.ok('Clear works on the terminal beside it instead of saying "open a terminal"', (await status()) === 'Screen cleared' && !(await lines(t1)).some(l => /NEXT_TO_RDP/.test(l)), await status());
    await M.ev(`closeLeaf(tabs.get(${J(t1)})); 1`); await sleep(300);
    await M.ev("document.getElementById('btnClear').click(); 1"); await sleep(300);
    S.ok('with only a remote-desktop pane it explains why Clear does nothing', /not a terminal/.test(await status()), await status());
  } catch (e) { console.log('FATAL', e); S.fail++; }
  S.section('No uncaught errors in the app'); const probs = [...new Set(A.problems)]; S.ok('no uncaught exceptions or console errors', probs.length === 0, probs.slice(0, 6).join(' | '));
  const ok = S.summary(); await A.stop(); process.exit(ok ? 0 : 1);
})();
setTimeout(() => { console.log('FAIL watchdog'); try { A.proc.kill(); } catch {} process.exit(2); }, 300000).unref();
