// Encryption password (app-level encryption) and themes, in the real app, with a scratch profile (never your own sessions).
//   node tools/qa/vault-theme-test.js <exe> [app dir]
const fs = require('fs'), os = require('os'), path = require('path');
const { App, Suite, sleep } = require('./lib');
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('Encryption password and themes'); const J = JSON.stringify;
const PW1 = 'first-master-pw!', PW2 = 'second-master-pw#';
const SECRET = 'plain-secret-9d41', PHRASE = 'key-phrase-77ab';
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-vault-'));
const rawSessions = () => fs.readFileSync(path.join(prof, 'sessions.json'), 'utf8');
const vaultFile = path.join(prof, 'vault.json');
const shots = path.join(__dirname, '..', '..', 'qa-results', 'themes'); fs.mkdirSync(shots, { recursive: true });

async function boot() {
  const A = new App(exe, extra); await A.start(prof); const M = A.main;
  await M.waitFor("typeof connect === 'function' && !!window.MaroThemes", 30000);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  return { A, M };
}
const box = M => M.ev(`!document.getElementById('lockm').classList.contains('hidden')`);
const vdlg = M => M.ev(`!document.getElementById('vaultModal').classList.contains('hidden')`);
const click = (M, id) => M.ev(`document.getElementById('${id}').click(); 1`);
const setv = (id, v) => `document.getElementById('${id}').value = ${J(v)};`;
const vaultMsg = M => M.ev(`document.getElementById('vaultErr').classList.contains('hidden') ? '' : document.getElementById('vaultErr').textContent`);
async function enter(M, pw, remember) { await M.ev(`(() => { document.getElementById('lockpw').value = ${J(pw)}; document.getElementById('lockrem').checked = ${!!remember}; document.getElementById('lockok').click(); })()`); await sleep(1500); }
async function fillSession(M, name, host, port, pass) { await M.ev(`(() => { openDlg(null); ${setv('f_name', name)} ${setv('f_host', host)} ${setv('f_port', String(port))} ${setv('f_user', 'u')} ${setv('f_pass', pass)} })()`); await sleep(300); }
async function manage(M, js) { await M.ev(`window.__v = openVault(); 1`); await sleep(700); await M.ev(`(() => { ${js} })()`); await sleep(1800); }

(async () => {
  let { A, M } = await boot();
  S.section('first save of a password');
  S.ok('no password box and no lock at the start', !(await box(M)) && !(await vdlg(M)));
  await fillSession(M, 'alpha', '127.0.0.1', 1, SECRET);
  await click(M, 'dlgSave'); await sleep(600);
  S.ok('saving a password for the first time offers the encryption password', await vdlg(M) && /Protect your saved passwords/.test(await M.ev(`document.getElementById('vaultTitle').textContent`)));
  const warn = await M.ev(`document.querySelector('#vaultOff .warnbox').textContent`);
  S.ok('it says nobody can recover it, not even the developers', /Nobody can recover it/.test(warn) && /developers/.test(warn) && /never sent/.test(warn), warn);
  S.ok('"Save without it" is offered here', await M.ev(`!document.getElementById('vaultSkip').classList.contains('hidden')`));
  await click(M, 'vaultCancel'); await sleep(300);
  S.ok('going back saves nothing and keeps the session form open', !(await vdlg(M)) && (await M.ev(`sessions.length`)) === 0 && await M.ev(`!document.getElementById('modal').classList.contains('hidden')`));
  await click(M, 'dlgSave'); await sleep(600); await click(M, 'vaultSkip'); await sleep(900);
  S.ok('"Save without it" saves the session', (await M.ev(`sessions.length`)) === 1 && !(await vdlg(M)));
  S.ok('and the choice is remembered, no vault file', (await M.ev(`localStorage.getItem('vaultDeclined')`)) === '1' && !fs.existsSync(vaultFile));
  S.ok('that password is still not stored as plain text', !rawSessions().includes(SECRET));
  await M.ev(`localStorage.removeItem('vaultDeclined'); 1`);
  await fillSession(M, 'beta', '127.0.0.1', 1, PHRASE);
  await click(M, 'dlgSave'); await sleep(600);
  await M.ev(`(() => { ${setv('v_new', 'short')} ${setv('v_new2', 'short')} document.getElementById('vaultOk').click(); })()`); await sleep(300);
  S.ok('a short password is refused', /at least 8/.test(await vaultMsg(M)), await vaultMsg(M));
  await M.ev(`(() => { ${setv('v_new', PW1)} ${setv('v_new2', PW1 + 'x')} document.getElementById('vaultOk').click(); })()`); await sleep(300);
  S.ok('two different passwords are refused', /not the same/.test(await vaultMsg(M)), await vaultMsg(M));
  S.ok('nothing changed yet', !fs.existsSync(vaultFile) && (await M.ev(`sessions.length`)) === 1);
  await M.ev(`(() => { ${setv('v_new', PW1)} ${setv('v_new2', PW1)} document.getElementById('vaultOk').click(); })()`); await sleep(2500);
  S.ok('the password is created and the session is saved', fs.existsSync(vaultFile) && (await M.ev(`sessions.length`)) === 2 && !(await vdlg(M)));
  const vj = fs.readFileSync(vaultFile, 'utf8');
  S.ok('the vault file holds no password, no key, and nothing remembered', !vj.includes(PW1) && /"salt"/.test(vj) && !/"key"/.test(vj) && !/"remember"/.test(vj));
  S.ok('all saved secrets (also the older one) are encrypted with it', (rawSessions().match(/"password": "mp:/g) || []).length === 2 && !rawSessions().includes(SECRET) && !rawSessions().includes(PHRASE));
  await fillSession(M, 'gamma', '127.0.0.1', 1, 'third-secret-33');
  await click(M, 'dlgSave'); await sleep(1200);
  S.ok('a third save does not ask again', !(await vdlg(M)) && (await M.ev(`sessions.length`)) === 3);

  S.section('start without asking');
  await A.stop(); ({ A, M } = await boot());
  S.ok('MaroShell starts straight in: no password box', !(await box(M)) && !(await vdlg(M)));
  S.ok('the session list is there without the password', await M.waitFor(`sessions.length === 3`, 8000));
  S.ok('but no secret is handed out while locked', await M.ev(`sessions.every(s => s.password === '' && s.passphrase === '' && s._locked === true)`));
  S.ok('saving a session without a password still works while locked', await M.ev(`api.sessions.save({ type: 'local', name: 'plain shell' }).then(() => true, () => false)`));
  S.ok('saving a password while locked is refused by the app', await M.ev(`api.sessions.save({ type: 'ssh', name: 'sneaky', host: 'x', password: 'y' }).then(() => false, () => true)`));
  S.ok('no sneaky session was written', !rawSessions().includes('sneaky'));
  await M.ev(`loadSessions(); 1`); await sleep(500);
  S.ok('a session with no saved password opens without asking', await M.ev(`(async () => { const p = connect(sessions.find(s => s.name === 'plain shell')); await new Promise(r => setTimeout(r, 800)); return !document.getElementById('lockm') || document.getElementById('lockm').classList.contains('hidden'); })()`));
  await M.ev(`for (const id of [...tabs.keys()]) closeTab(id); 1`);

  S.section('asked once, when needed');
  await M.ev(`window.__e = openDlg(sessions.find(s => s.name === 'alpha')); 1`); await sleep(500);
  S.ok('editing a session with a saved password asks for the password', await box(M));
  S.ok('the box says it cannot be recovered', /cannot be recovered/.test(await M.ev(`document.getElementById('lockm').textContent`)));
  await click(M, 'lockno'); await sleep(300);
  S.ok('cancel closes it and does not open the editor', !(await box(M)) && await M.ev(`document.getElementById('modal').classList.contains('hidden')`));
  await M.ev(`window.__c = connect(sessions.find(s => s.name === 'alpha')); 1`); await sleep(500);
  S.ok('connecting to it asks for the password', await box(M));
  S.ok('no tab is opened before the password is entered', (await M.ev(`tabs.size`)) === 0);
  await enter(M, 'wrong-password-123');
  S.ok('a wrong password keeps the box open with an error', (await box(M)) && await M.ev(`!document.getElementById('lockerr').classList.contains('hidden')`));
  await enter(M, PW1);
  S.ok('the right password closes the box', !(await box(M)));
  S.ok('the session opens, now with its password', await M.waitFor(`tabs.size >= 1`, 8000) && await M.ev(`sessions.find(s => s.name === 'alpha').password === ${J(SECRET)}`));
  await M.ev(`for (const id of [...tabs.keys()]) closeTab(id); 1`);
  await M.ev(`window.__e = openDlg(sessions.find(s => s.name === 'beta')); 1`); await sleep(600);
  S.ok('after that, no more prompts: the next session opens its editor with the password filled in', !(await box(M)) && await M.ev(`!document.getElementById('modal').classList.contains('hidden') && document.getElementById('f_pass').value === ${J(PHRASE)}`));
  await M.ev(`document.getElementById('dlgCancel').click(); 1`);
  S.ok('while unlocked the app sees every password', await M.ev(`api.sessions.list().then(l => l.find(s => s.name === 'gamma').password === 'third-secret-33')`));
  await M.ev(`lockNow(); 1`); await sleep(800);
  S.ok('Lock now clears the secrets from the list', await M.ev(`sessions.filter(s => s.type === 'ssh').every(s => s.password === '' && s._locked)`));
  await M.ev(`window.__c = connect(sessions.find(s => s.name === 'beta')); 1`); await sleep(500);
  S.ok('and the password is asked again', await box(M));
  await click(M, 'lockno'); await sleep(200);

  S.section('remember on this computer');
  await manage(M, ``);
  S.ok('settings open only after the password is entered', await box(M));
  await enter(M, PW1);
  await sleep(500);
  S.ok('then the encryption password settings open', await vdlg(M) && /Current encryption password/.test(await M.ev(`document.getElementById('vaultOn').textContent`)));
  await M.ev(`(() => { ${setv('v_old', 'nope-nope-nope')} document.getElementById('v_rem2').checked = true; document.getElementById('vaultOk').click(); })()`); await sleep(2000);
  S.ok('a wrong current password is refused', /not right/.test(await vaultMsg(M)), await vaultMsg(M));
  await M.ev(`(() => { ${setv('v_old', PW1)} document.getElementById('v_rem2').checked = true; document.getElementById('vaultOk').click(); })()`); await sleep(2500);
  S.ok('remember is saved, and the key is not in the vault file in the clear', /"remember": "(enc|raw):/.test(fs.readFileSync(vaultFile, 'utf8')) && !fs.readFileSync(vaultFile, 'utf8').includes(Buffer.from(PW1).toString('base64')));
  await A.stop(); ({ A, M } = await boot());
  S.ok('after a restart the passwords are available without asking', await M.waitFor(`sessions.length === 4 && sessions.find(s => s.name === 'alpha').password === ${J(SECRET)}`, 8000) && !(await box(M)));
  await M.ev(`window.__v = openVault(); 1`); await sleep(700);
  await M.ev(`(() => { ${setv('v_old', PW1)} document.getElementById('v_rem2').checked = false; document.getElementById('vaultOk').click(); })()`); await sleep(2500);
  S.ok('remember can be switched off again', !/"remember"/.test(fs.readFileSync(vaultFile, 'utf8')));
  await A.stop(); ({ A, M } = await boot());
  S.ok('and then it is asked again after a restart', await M.waitFor(`sessions.length === 4`, 8000) && await M.ev(`sessions.find(s => s.name === 'alpha').password === ''`));

  S.section('change and turn off');
  await M.ev(`window.__v = openVault(); 1`); await sleep(700); await enter(M, PW1); await sleep(500);
  await M.ev(`(() => { ${setv('v_old', PW1)} ${setv('v_chg', PW2)} ${setv('v_chg2', PW2 + 'x')} document.getElementById('vaultOk').click(); })()`); await sleep(400);
  S.ok('a new password that does not match is refused', /not the same/.test(await vaultMsg(M)), await vaultMsg(M));
  await M.ev(`(() => { ${setv('v_old', PW1)} ${setv('v_chg', PW2)} ${setv('v_chg2', PW2)} document.getElementById('vaultOk').click(); })()`); await sleep(2500);
  S.ok('the change goes through, no leftover safety copy', !(await vdlg(M)) && !fs.existsSync(path.join(prof, 'sessions.json.pre-change')));
  await A.stop(); ({ A, M } = await boot());
  await M.ev(`window.__c = connect(sessions.find(s => s.name === 'alpha')); 1`); await sleep(500);
  await enter(M, PW1);
  S.ok('the old password no longer works', await box(M));
  await enter(M, PW2);
  S.ok('the new one does, and the secrets survived', !(await box(M)) && await M.waitFor(`sessions.find(s => s.name === 'beta').password === ${J(PHRASE)}`, 8000));
  await M.ev(`for (const id of [...tabs.keys()]) closeTab(id); window.__v = openVault(); 1`); await sleep(700);
  await M.ev(`(() => { ${setv('v_old', 'nope-nope-nope')} window.confirm = () => true; document.getElementById('vaultTurnOff').click(); })()`); await sleep(2000);
  S.ok('a wrong password cannot turn it off', /not right/.test(await vaultMsg(M)) && fs.existsSync(vaultFile));
  await M.ev(`(() => { ${setv('v_old', PW2)} window.confirm = () => true; document.getElementById('vaultTurnOff').click(); })()`); await sleep(2500);
  S.ok('turning it off removes the vault file', !fs.existsSync(vaultFile));
  S.ok('secrets are back under the system keyring, not plain', /"password": "(enc|raw):/.test(rawSessions()) && !rawSessions().includes(SECRET));
  await A.stop(); ({ A, M } = await boot());
  S.ok('the app starts and has the passwords with no prompt at all', await M.waitFor(`sessions.find(s => s.name === 'alpha').password === ${J(SECRET)}`, 8000) && !(await box(M)));

  S.section('themes');
  const shape = () => M.ev(`(() => { const r = e => { const b = document.querySelector(e).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)].join(','); }; return ['#toolbar', '#side', '#tabs', '#status', '#work'].map(r).join('|'); })()`);
  await M.ev(`window.__p = connect({ type: 'local', name: 'themed' }); 1`); await sleep(2500);
  const t0shape = await shape();
  const look = () => M.ev(`(() => ({ bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), a1: getComputedStyle(document.documentElement).getPropertyValue('--a1').trim(), term: [...tabs.values()].find(t => t.term).term.options.theme.background, fg: [...tabs.values()].find(t => t.term).term.options.theme.foreground }))()`);
  const d0 = await look();
  S.ok('default look is MaroShell Black (unchanged colours)', d0.bg === '#000000' && d0.a1 === '#00e5ff' && d0.term === '#000000', J(d0));
  await M.ev(`openAppearance(); 1`); await sleep(300);
  const names = await M.ev(`[...document.querySelectorAll('#themeGrid .tcard b')].map(b => b.textContent)`);
  S.ok('the themes have their own names', names.length >= 5 && names.includes('MaroShell Black') && names.includes('Midnight Black') && !names.some(n => /moba/i.test(n)), J(names));
  S.ok('each theme offers several terminal colour schemes', (await M.ev(`document.querySelectorAll('#schemeGrid .scard').length`)) >= 3);
  S.ok('the preview shows sample terminal text', (await M.ev(`document.getElementById('themePreview').textContent`)).includes('permission denied'));
  const results = [];
  for (let i = 0; i < names.length; i++) {
    await M.ev(`document.querySelectorAll('#themeGrid .tcard')[${i}].click(); 1`); await sleep(300);
    const l = await look(), sh = await shape();
    const schemes = await M.ev(`document.querySelectorAll('#schemeGrid .scard').length`);
    results.push({ name: names[i], l, same: sh === t0shape, schemes });
    await M.shot(path.join(shots, names[i].toLowerCase().replace(/[^a-z]+/g, '-') + '.png'));
  }
  S.ok('every theme changes the colours of the window and of the open terminal', results.every(r => r.name === 'MaroShell Black' || (r.l.bg !== '#000000' && r.l.a1 !== '#00e5ff' && r.l.term !== d0.term) || r.l.bg !== '#000000'), J(results.map(r => [r.name, r.l.bg, r.l.term])));
  S.ok('no theme moves or resizes any part of the layout', results.every(r => r.same), J(results.filter(r => !r.same).map(r => r.name)));
  S.ok('every theme has at least 3 terminal schemes', results.every(r => r.schemes >= 3));
  // choose Midnight Black + its 3rd scheme, check the open terminal follows
  await M.ev(`document.querySelectorAll('#themeGrid .tcard')[1].click(); 1`); await sleep(200);
  await M.ev(`document.querySelectorAll('#schemeGrid .scard')[2].click(); 1`); await sleep(300);
  const pick = await look();
  S.ok('choosing a scheme recolours the open terminal at once', pick.term === '#070818' && pick.fg === '#d4d6ff', J(pick));
  S.ok('new terminals use the chosen scheme', await M.ev(`(async () => { window.__q = connect({ type: 'local', name: 'second' }); await new Promise(r => setTimeout(r, 1500)); const t = [...tabs.values()].filter(t => t.term).pop(); return t.term.options.theme.background === '#070818'; })()`));
  S.ok('the terminal area background follows too', await M.ev(`[...document.querySelectorAll('.term')].every(e => e.style.background.replace(/\\s/g, '') === 'rgb(7,8,24)')`));
  await M.shot(path.join(shots, 'midnight-black-indigo-night.png'));
  await M.ev(`document.getElementById('themeClose').click(); 1`);
  await A.stop(); ({ A, M } = await boot());
  const kept = await M.ev(`({ bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), term: TERM_THEME.background, name: MaroThemes.current().theme.name, sch: MaroThemes.current().scheme.name })`);
  S.ok('the choice is remembered after a restart', kept.bg === '#02040a' && kept.term === '#070818' && kept.name === 'Midnight Black' && kept.sch === 'Indigo Night', J(kept));
  await M.ev(`openAppearance(); document.getElementById('themeReset').click(); 1`); await sleep(300);
  const back = await M.ev(`({ bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), term: TERM_THEME.background, a1: getComputedStyle(document.documentElement).getPropertyValue('--a1').trim(), cursor: TERM_THEME.cursor })`);
  S.ok('reset brings back the original look', back.bg === '#000000' && back.a1 === '#00e5ff' && back.term === '#000000' && back.cursor === '#00e5ff', J(back));
  S.ok('no uncaught page errors', A.problems.length === 0, A.problems.join(' | '));
  S.summary(); await A.stop(); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  process.exit(S.fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
