// End-to-end QA of the whole app against real servers (see tools/qa/servers.js). Usage:
//   QA_ENV=win|linux  [QA_ONLY=sessions,ssh,...]  node tools/qa/e2e.js <app exe> [app args]
// Every run uses a scratch profile: your real MaroShell data is never touched.
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), http = require('http'), crypto = require('crypto');
const { App, Suite, sleep } = require('./lib'); const SV = require('./servers');
const exe = process.argv[2], extra = process.argv.slice(3), only = (process.env.QA_ONLY || '').split(',').filter(Boolean);
const S = new Suite('MaroShell E2E (' + process.platform + ')'); const A = new App(exe, extra); const want = n => !only.length || only.includes(n);
const J = JSON.stringify, ssh1 = SV.cfg.ssh1, ssh2 = SV.cfg.ssh2;
let M;                                    // the main window page
let ids = 0;

// ---------- helpers ----------
const baseSsh = (o = {}) => ({ type: 'ssh', name: 'qa-ssh-' + (++ids), host: ssh1.host, port: ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false, ...o });
// open a session through the app's own connect(); resolves with the leaf id
async function openSession(cfg, splitDir) {
  const id = await M.ev(`(async () => { const before = new Set(tabs.keys()); window.__pending = connect(${J(cfg)}${splitDir ? ', ' + J(splitDir) : ''}); await new Promise(r => setTimeout(r, 120)); return [...tabs.keys()].find(k => !before.has(k)) || null; })()`);
  return id;
}
const live = id => M.ev(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`);
const dead = id => M.ev(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).failed)`);
const waitLive = (id, ms = 20000) => M.waitFor(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`, ms);
const termText = id => M.ev(`(() => { const t = tabs.get(${J(id)}); if (!t || !t.term) return ''; const b = t.term.buffer.active, L = []; for (let i = 0; i < b.length; i++) { const x = b.getLine(i).translateToString(true); if (x) L.push(x); } return L.join('\\n'); })()`).then(x => x || '');
const waitText = async (id, re, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(await termText(id))) return true; await sleep(300); } return false; };
// type like a user: focus the terminal, insert text, press Enter (goes through xterm -> onData -> ssh:write)
async function typeLine(id, text) { await M.ev(`if (activeId !== ${J(id)}) activate(${J(id)}); tabs.get(${J(id)}).term.focus()`); await sleep(60); await M.type(text); await M.enter(); } // like a user: the tab has to be on screen to receive typing
const closeLeafs = async () => { await M.ev(`[...tabs.values()].forEach(t => closeLeaf(t)); 1`); await sleep(300); };
const sessionsNow = () => M.ev('JSON.stringify(sessions.map(s => ({ id: s.id, name: s.name, host: s.host, port: s.port, folder: s.folder })))').then(x => JSON.parse(x || '[]'));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const httpGet = (port, timeout = 5000) => new Promise(res => { const r = http.get({ host: '127.0.0.1', port, timeout }, x => { let d = ''; x.on('data', c => d += c); x.on('end', () => res(d)); }); r.on('error', e => res('ERR ' + e.code)); r.on('timeout', () => { r.destroy(); res('ERR timeout'); }); });
const saveSession = async s => M.ev(`(async () => { const id = await api.sessions.save(${J(s)}); await loadSessions(); return id; })()`);
const delAll = async () => { await M.ev(`(async () => { await api.sessions.del(sessions.map(s => s.id)); await loadSessions(); return 1; })()`); };
const fillDlg = async f => M.ev(`(() => { const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; }; const f = ${J(f)}; for (const k in f) set(k, f[k]); return 1; })()`);

// ---------- sections ----------
const SECTIONS = {};

SECTIONS.start = async () => {
  S.section('App start');
  S.ok('bridge present', await M.ev('typeof window.api === "object"'));
  S.ok('platform reported', (await M.ev('api.platform')) === process.platform);
  S.ok('version matches package.json', (await M.ev('api.version()')) === require('../../package.json').version);
  S.ok('toolbar present', await M.ev('["btnNew","btnLocal","btnSplit","btnMacros","btnSftp","btnEdit","btnSplitCopy","btnPaste","btnClear","btnLog","btnFind","btnMulti","btnIO","btnSettings","btnMon"].every(i => !!document.getElementById(i))'));
  S.ok('welcome screen is shown with no tabs', await M.ev('!document.getElementById("welcome").classList.contains("hidden") && document.querySelectorAll("#tabs .tab").length === 0'));
  S.ok('empty session list says so', /No saved sessions/.test(await M.ev('document.getElementById("sessList").textContent')));
  S.ok('status bar shows a version', /^v\d/.test(await M.ev('document.getElementById("sver").textContent')));
};

SECTIONS.sessions = async () => {
  S.section('Saved sessions (dialog, validation, folders, filter, quick connect, persistence)');
  await delAll();
  const open = () => M.ev('document.getElementById("btnNew").click(); !document.getElementById("modal").classList.contains("hidden")');
  const save = () => M.ev('document.getElementById("dlgSave").click(); 1');
  S.ok('New session opens the dialog', await open());
  await fillDlg({ f_name: 'Web 1', f_host: '10.1.1.1', f_port: '22', f_user: 'root', f_folder: 'Prod' }); await save(); await sleep(700);
  let list = await sessionsNow();
  S.ok('saving adds the session', list.length === 1 && list[0].name === 'Web 1' && list[0].folder === 'Prod', J(list));
  S.ok('dialog closed after save', await M.ev('document.getElementById("modal").classList.contains("hidden")'));
  S.ok('folder group header is drawn', /Prod/.test(await M.ev('[...document.querySelectorAll("#sessList .grp .gn")].map(e => e.textContent).join()')));

  // validation: nothing is saved and the user is told why
  for (const [label, f, re] of [['empty host', { f_name: 'x', f_host: '', f_port: '22' }, /host/i], ['port 99999', { f_name: 'x', f_host: 'h', f_port: '99999' }, /port/i], ['negative port', { f_name: 'x', f_host: 'h', f_port: '-5' }, /port/i], ['fractional port', { f_name: 'x', f_host: 'h', f_port: '22.5' }, /port/i], ['port 0', { f_name: 'x', f_host: 'h', f_port: '0' }, /port/i]]) {
    await open(); await fillDlg({ f_name: '', f_host: '', f_user: '', f_folder: '', f_tun: '', ...f }); await save(); await sleep(300);
    const shown = await M.ev('(() => { const e = document.getElementById("dlgErr"); return !e.classList.contains("hidden") ? e.textContent : ""; })()');
    S.ok(`${label}: refused with a message`, re.test(shown) && (await sessionsNow()).length === 1, shown);
    await M.ev('document.getElementById("dlgCancel").click()');
  }
  await open(); await fillDlg({ f_name: 'tun', f_host: 'h', f_port: '22', f_tun: '8080:db:5432\nbroken line' }); await save(); await sleep(300);
  S.ok('malformed port-forward line is refused with its line number', /line 2/i.test(await M.ev('document.getElementById("dlgErr").textContent')) && (await sessionsNow()).length === 1);
  await fillDlg({ f_tun: '99999:db:5432' }); await save(); await sleep(300);
  S.ok('port-forward port above 65535 is refused', /65535/.test(await M.ev('document.getElementById("dlgErr").textContent')));
  await fillDlg({ f_tun: '8080:[::1]:5432' }); await save(); await sleep(700);
  S.ok('port-forward to an IPv6 host is accepted', (await sessionsNow()).length === 2);
  list = await sessionsNow(); const tunSaved = await M.ev(`JSON.stringify(sessions.find(s => s.name === 'tun').tunnels)`);
  S.ok('port forwards are stored as numbers', tunSaved === J([{ type: 'L', lport: 8080, rhost: '::1', rport: 5432 }]), tunSaved); // brackets are only for typing: the server is asked for the plain address

  // edit keeps the id (no duplicate)
  await M.ev(`openDlg(sessions.find(s => s.name === 'Web 1')); 1`); await fillDlg({ f_name: 'Web 1 renamed' }); await save(); await sleep(600);
  list = await sessionsNow(); S.ok('editing updates in place (no duplicate)', list.length === 2 && list.some(s => s.name === 'Web 1 renamed') && !list.some(s => s.name === 'Web 1'));

  // filter
  await M.ev(`(() => { const q = document.getElementById('quick'); q.value = 'renamed'; q.dispatchEvent(new Event('input')); return 1; })()`);
  S.ok('filter narrows the list', (await M.ev('document.querySelectorAll("#sessList .sess").length')) === 1);
  await M.ev(`(() => { const q = document.getElementById('quick'); q.value = 'zzz-nothing'; q.dispatchEvent(new Event('input')); return 1; })()`);
  S.ok('filter with no match explains', /No match/.test(await M.ev('document.getElementById("sessList").textContent')));
  await M.ev(`(() => { const q = document.getElementById('quick'); q.value = ''; q.dispatchEvent(new Event('input')); return 1; })()`);

  // quick connect parsing
  const quick = async v => { await M.ev(`(() => { document.getElementById('modal').classList.add('hidden'); const q = document.getElementById('quick'); q.value = ${J(v)}; q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return 1; })()`); await sleep(200); return M.ev(`(() => ({ open: !document.getElementById('modal').classList.contains('hidden'), host: document.getElementById('f_host').value, port: document.getElementById('f_port').value, user: document.getElementById('f_user').value, status: document.getElementById('stext').textContent }))()`); };
  let q = await quick('alice@192.168.1.9:2200'); S.ok('quick connect user@host:port fills the dialog', q.open && q.host === '192.168.1.9' && q.port === '2200' && q.user === 'alice', J(q));
  q = await quick('[::1]:2022'); S.ok('quick connect understands [IPv6]:port', q.open && q.host === '::1' && q.port === '2022', J(q));
  q = await quick('example.org'); S.ok('quick connect plain host defaults to port 22', q.open && q.host === 'example.org' && q.port === '22', J(q));
  q = await quick('example.org:99999'); S.ok('quick connect rejects a port above 65535', !q.open && /65535/.test(q.status), J(q));
  await saveSession({ type: 'ssh', name: 'box', host: '10.0.0.50', port: 22, username: 'a' });
  q = await quick('10.0.0.5'); S.ok('quick connect: a partial match with a host-shaped input opens a new session, not the wrong one', q.open ? q.host === '10.0.0.5' : false, J(q));
  q = await quick('bob@10.0.0.50'); S.ok('quick connect user@host always means a new connection', q.open && q.user === 'bob', J(q));
  await M.ev('document.getElementById("dlgCancel").click()');

  // hostile text is shown as text
  await saveSession({ type: 'ssh', name: '<img src=x onerror="window.__xss=1">', host: '"><script>window.__xss=2</script>', port: 22, folder: '"><b id=pwn>x</b>' });
  await sleep(400);
  S.ok('HTML in names / hosts / folders is not executed', (await M.ev('window.__xss === undefined && !document.getElementById("pwn")')));
  S.ok('hostile name is shown literally', (await M.ev('document.getElementById("sessList").textContent')).includes('<img src=x'));
  await delAll(); S.ok('delete removes sessions', (await sessionsNow()).length === 0);

  // persistence + encryption at rest
  const id = await saveSession({ type: 'ssh', name: 'persist', host: 'h', port: 22, username: 'u', password: 'SuperSecret123', startup: 'echo hi' });
  const info = await M.ev('api.secure()');
  const file = fs.readFileSync(path.join(A.prof, 'sessions.json'), 'utf8');
  if (info && info.ok) S.ok('passwords are encrypted in sessions.json', !file.includes('SuperSecret123') && /enc:/.test(file));
  else S.ok('no system keyring here: password stored as raw (the dialog warns about this)', /raw:SuperSecret123|enc:/.test(file) && (await M.ev('api.secure().then(x => x.ok === false)')));
  await A.stop(); await A.start(A.prof); M = A.main; await sleep(800);
  const back = await M.ev(`JSON.stringify(sessions.find(s => s.name === 'persist') || null)`);
  S.ok('sessions survive a restart and the password decrypts', back && JSON.parse(back).password === 'SuperSecret123', back);
  await delAll();
};

SECTIONS.ssh = async () => {
  S.section('SSH: sign-in, terminal, resize, big output, errors');
  await closeLeafs();
  const id = await openSession(baseSsh({ name: 'ssh-main' }));
  S.ok('password login succeeds', await waitLive(id));
  S.ok('shell prompt arrives', await waitText(id, /tester@ssh1/));
  await typeLine(id, 'echo MARO_$((6*7))'); S.ok('typed command runs and output is shown', await waitText(id, /^MARO_42$/m));
  await typeLine(id, 'whoami'); S.ok('logged in as the right user', await waitText(id, /^tester$/m));
  await typeLine(id, 'echo "héllo wörld 日本語 😀"'); S.ok('unicode round trip', await waitText(id, /héllo wörld 日本語 😀/));
  await M.ev(`(() => { const t = tabs.get(${J(id)}); t.term.resize(101, 31); return 1; })()`); await sleep(600);
  await typeLine(id, 'stty size'); S.ok('terminal resize reaches the server pty', await waitText(id, /^31 101$/m), (await termText(id)).slice(-200));
  await typeLine(id, 'seq 1 200000 | wc -l'); S.ok('200 000 lines of output are handled', await waitText(id, /^200000$/m, 30000));
  S.ok('app is still responsive after the flood', (await M.ev('1+1', 5000)) === 2);
  await typeLine(id, 'head -c 300000 /dev/urandom | cat -v | tail -c 200 >/dev/null; echo BINARY_DONE'); S.ok('binary garbage does not break the terminal', await waitText(id, /BINARY_DONE/, 30000));
  await typeLine(id, 'printf "\\e[31mRED\\e[0m \\e[1mBOLD\\e[0m\\n"; echo COLORS_OK'); S.ok('ANSI colours are accepted', await waitText(id, /COLORS_OK/));
  S.ok('sftp panel gets its listing', await M.waitFor(`!!(tabs.get(${J(id)}).cwd && tabs.get(${J(id)}).cwd !== '.')`, 10000));
  await typeLine(id, 'exit'); S.ok('typing exit ends the session cleanly (no auto-reconnect when disabled)', await M.waitFor(`!tabs.get(${J(id)}).live`, 10000));
  await closeLeafs();

  S.section('SSH: failures are reported clearly');
  let r = await openSession(baseSsh({ password: 'wrong-password' }));
  S.ok('wrong password fails', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 20000));
  S.ok('wrong password says so', await waitText(r, /authentication|All configured/i, 5000), (await termText(r)).slice(-200));
  r = await openSession(baseSsh({ port: 1 })); S.ok('closed port fails fast', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 10000));
  S.ok('closed port message mentions the refusal', await waitText(r, /refused|ECONNREFUSED|timed out|failed/i, 3000), (await termText(r)).slice(-160));
  r = await openSession(baseSsh({ host: 'no-such-host.invalid' })); S.ok('unknown host fails', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 20000));
  r = await openSession(baseSsh({ authType: 'key', keyPath: path.join(os.tmpdir(), 'definitely-missing-key') })); S.ok('missing key file fails with a message', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 8000) && await waitText(r, /ENOENT|no such file/i, 3000), (await termText(r)).slice(-160));
  r = await openSession(baseSsh({ authType: 'key', keyPath: '' })); S.ok('key auth with no key file says so', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 8000) && await waitText(r, /No private key/i, 3000), (await termText(r)).slice(-160));
  r = await openSession(baseSsh({ authType: 'agent' })); S.ok('agent auth without an agent fails with a clear message', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 12000) && (process.platform === 'win32' ? true : await waitText(r, /SSH_AUTH_SOCK|agent/i, 3000)), (await termText(r)).slice(-200));
  await closeLeafs();

  S.section('SSH: key authentication');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const { utils } = (() => { try { return require('ssh2'); } catch { return require(path.join(process.cwd(), 'node_modules', 'ssh2')); } })();
  const pub = 'ssh-rsa ' + utils.parseKey(privateKey).getPublicSSH().toString('base64') + ' qa-test';
  await SV.sh(`mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${pub}' > ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`);
  const keyFile = path.join(os.tmpdir(), 'maro-qa-key-' + process.pid); fs.writeFileSync(keyFile, privateKey, { mode: 0o600 });
  r = await openSession(baseSsh({ authType: 'key', keyPath: keyFile, password: '' })); S.ok('private key login works', await waitLive(r)); await typeLine(r, 'echo KEY_LOGIN_$$'); S.ok('key session is usable', await waitText(r, /KEY_LOGIN_\d+/));
  await closeLeafs();
  // an encrypted key: passphrase needed
  const enc = crypto.createPrivateKey(privateKey).export({ type: 'pkcs1', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pp-123' });
  const encFile = keyFile + '-enc'; fs.writeFileSync(encFile, enc, { mode: 0o600 });
  r = await openSession(baseSsh({ authType: 'key', keyPath: encFile, passphrase: 'pp-123', password: '' })); S.ok('encrypted key with the right passphrase works', await waitLive(r)); await closeLeafs();
  r = await openSession(baseSsh({ authType: 'key', keyPath: encFile, passphrase: 'bad', password: '' })); S.ok('encrypted key with a wrong passphrase fails clearly', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 10000) && await waitText(r, /passphrase|decrypt|key/i, 3000), (await termText(r)).slice(-160));
  await closeLeafs(); try { fs.unlinkSync(keyFile); fs.unlinkSync(encFile); } catch {}
  await SV.sh('rm -f ~/.ssh/authorized_keys');
};

SECTIONS.sshAdv = async () => {
  S.section('SSH: host key checks, startup command, port forwarding, jump hosts, auto-reconnect');
  await closeLeafs();
  const khFile = path.join(A.prof, 'known_hosts.json');
  let r = await openSession(baseSsh({ name: 'hk1' })); await waitLive(r); await closeLeafs();
  const kh = fs.existsSync(khFile) ? JSON.parse(fs.readFileSync(khFile, 'utf8')) : {}; const key = `${ssh1.host}:${ssh1.port}`;
  S.ok('first connection records the host key (trust on first use)', typeof kh[key] === 'string' && kh[key].length > 10, J(kh));
  r = await openSession(baseSsh({ name: 'hk2' })); S.ok('second connection to the same server still works', await waitLive(r)); await closeLeafs();
  kh[key] = 'SHA256:AAAAbbbbCCCCddddEEEEffffGGGGhhhhIIIIjjjjKKK'; fs.writeFileSync(khFile, J(kh));
  r = await openSession(baseSsh({ name: 'hk3' }));
  S.ok('a changed host key is refused', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 15000));
  S.ok('the refusal explains the host key changed', await waitText(r, /HOST KEY CHANGED/i, 3000), (await termText(r)).slice(-200));
  await closeLeafs(); await M.ev(`api.forgetHost(${J(ssh1.host)}, ${ssh1.port}); 1`); await sleep(300);
  r = await openSession(baseSsh({ name: 'hk4' })); S.ok('after "forget host key" the server is accepted again', await waitLive(r)); await closeLeafs();
  fs.writeFileSync(khFile, '{ this is not json'); r = await openSession(baseSsh({ name: 'hk5' }));
  S.ok('a corrupt known_hosts.json fails closed (no silent trust)', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 15000) && await waitText(r, /known_hosts/i, 3000), (await termText(r)).slice(-200));
  await closeLeafs(); fs.writeFileSync(khFile, '{}');

  r = await openSession(baseSsh({ name: 'startup', startup: 'echo STARTUP_MARK_$((1+1))' })); await waitLive(r);
  S.ok('startup command is typed on connect', await waitText(r, /^STARTUP_MARK_2$/m)); await closeLeafs();

  // port forwarding
  const p1 = await freePort(), p2 = await freePort(), p3 = await freePort();
  r = await openSession(baseSsh({ name: 'tunnels', tunnels: [{ lport: p1, rhost: '127.0.0.1', rport: 8000 }] })); await waitLive(r); await sleep(1200);
  S.ok('local port forward carries traffic to the server', (await httpGet(p1)).includes('web ok'), await httpGet(p1));
  S.ok('forward announces itself in the terminal', await waitText(r, new RegExp(`localhost:${p1}`), 3000));
  await closeLeafs(); await sleep(600);
  S.ok('closing the session closes the forward', (await httpGet(p1, 2000)).startsWith('ERR'));
  // invalid forwards must never crash the app (a port of 99999 used to throw inside the main process)
  r = await openSession(baseSsh({ name: 'badtun', tunnels: [{ lport: 99999, rhost: 'x', rport: 80 }, { lport: -5, rhost: 'x', rport: 80 }, { lport: 80.5, rhost: 'x', rport: 80 }, { lport: p2, rhost: 'a b', rport: 80 }, { lport: p2, rhost: '127.0.0.1', rport: 8000 }] }));
  S.ok('session with invalid forwards still connects', await waitLive(r));
  S.ok('each invalid forward is reported', await waitText(r, /tunnel skipped/i, 4000));
  await sleep(800); S.ok('the valid forward after the invalid ones works', (await httpGet(p2)).includes('web ok'));
  await typeLine(r, 'echo STILL_ALIVE'); S.ok('app and session survive invalid forwards', await waitText(r, /^STILL_ALIVE$/m));
  await closeLeafs();
  const busy = net.createServer(); await new Promise(res => busy.listen(p3, '127.0.0.1', res));
  r = await openSession(baseSsh({ name: 'busytun', tunnels: [{ lport: p3, rhost: '127.0.0.1', rport: 8000 }] })); await waitLive(r);
  S.ok('a forward on a port that is already in use reports the failure', await waitText(r, /tunnel \d+ failed|EADDRINUSE/i, 5000)); await closeLeafs(); busy.close();
  r = await openSession(baseSsh({ name: 'deadtun', tunnels: [{ lport: p3, rhost: '127.0.0.1', rport: 9 }] })); await waitLive(r); await sleep(800);
  const dead = await httpGet(p3, 3000); S.ok('a forward to a closed remote port fails the request but not the app', /ERR|^$/.test(dead) || dead === '', dead);
  S.ok('app responsive after a refused forward', (await M.ev('1+1', 5000)) === 2); await closeLeafs();

  // jump hosts
  const jid = await saveSession({ type: 'ssh', name: 'jump-1', host: ssh1.host, port: ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password' });
  r = await openSession(baseSsh({ name: 'via-jump', host: ssh2.host, port: ssh2.port, jump: jid }));
  S.ok('connection through a jump host works', await waitLive(r, 30000));
  await typeLine(r, 'hostname'); S.ok('we really are on the second server', await waitText(r, /^ssh2$/m, 8000), (await termText(r)).slice(-160));
  await closeLeafs();
  const jbad = await saveSession({ type: 'ssh', name: 'jump-bad', host: ssh1.host, port: ssh1.port, username: SV.cfg.user, password: 'nope', authType: 'password' });
  r = await openSession(baseSsh({ name: 'via-bad-jump', host: ssh2.host, port: ssh2.port, jump: jbad }));
  S.ok('a wrong jump-host password fails and names the jump host', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 25000) && await waitText(r, /Jump host/i, 3000), (await termText(r)).slice(-200)); await closeLeafs();
  r = await openSession(baseSsh({ name: 'via-jump-bad-target', host: ssh2.host, port: 9, jump: jid }));
  S.ok('an unreachable target behind the jump host is reported', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 25000) && await waitText(r, /could not reach|refused|Jump/i, 3000), (await termText(r)).slice(-200)); await closeLeafs();
  const a = await saveSession({ type: 'ssh', name: 'loopA', host: 'h', port: 22 }), b = await saveSession({ type: 'ssh', name: 'loopB', host: 'h', port: 22, jump: a });
  await saveSession({ id: a, type: 'ssh', name: 'loopA', host: 'h', port: 22, jump: b });
  r = await openSession(baseSsh({ name: 'loop', jump: a })); S.ok('a jump-host loop is detected', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 8000) && await waitText(r, /loop|deep/i, 3000), (await termText(r)).slice(-200));
  r = await openSession(baseSsh({ name: 'gone', jump: 'does-not-exist' })); S.ok('a jump host that was deleted is reported', await M.waitFor(`!!(tabs.get(${J(r)}) && tabs.get(${J(r)}).failed)`, 8000) && await waitText(r, /no longer exists/i, 3000));
  await closeLeafs(); await delAll();

  // auto-reconnect
  r = await openSession(baseSsh({ name: 'autorc', autoReconnect: true })); await waitLive(r); await typeLine(r, 'echo BEFORE_DROP'); await waitText(r, /^BEFORE_DROP$/m);
  await SV.sh("pkill -u tester -f 'sshd: tester@' ; true");
  S.ok('a dropped connection is noticed', await M.waitFor(`!tabs.get(${J(r)}).live`, 15000));
  S.ok('auto-reconnect announces itself', await waitText(r, /reconnecting in/i, 8000));
  S.ok('auto-reconnect brings the session back', await M.waitFor(`!!tabs.get(${J(r)}).live`, 40000), (await termText(r)).slice(-300));
  await typeLine(r, 'echo AFTER_RECONNECT'); S.ok('the reconnected session works', await waitText(r, /^AFTER_RECONNECT$/m, 10000));
  await typeLine(r, 'exit'); await sleep(5000); S.ok('typing exit does NOT trigger an auto-reconnect', !(await M.ev(`!!tabs.get(${J(r)}).live`)) && !/reconnecting in/i.test((await termText(r)).split('AFTER_RECONNECT').pop()));
  await closeLeafs();
};

SECTIONS.terminal = async () => {
  S.section('Terminal features: clear, find, copy/paste, zoom, split, MultiExec, macros, logging');
  await closeLeafs();
  const id = await openSession(baseSsh({ name: 'qa-log-test' })); await waitLive(id);
  await typeLine(id, 'echo FIND_ME_42; echo line2; echo line3'); await waitText(id, /^line3$/m);
  // find
  await M.ev('document.getElementById("btnFind").click(); 1');
  S.ok('Find bar opens', await M.ev('!document.getElementById("findbar").classList.contains("hidden")'));
  await M.ev(`(() => { const i = document.getElementById('findInput'); i.value = 'FIND_ME_42'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return 1; })()`); await sleep(500);
  S.ok('Find selects the match in the scrollback', (await M.ev(`tabs.get(${J(id)}).term.getSelection()`)) === 'FIND_ME_42', await M.ev(`tabs.get(${J(id)}).term.getSelection()`));
  await M.ev('document.getElementById("findClose").click(); 1'); S.ok('Find bar closes', await M.ev('document.getElementById("findbar").classList.contains("hidden")'));
  // copy / paste
  await M.ev(`api.clip.write('QA_CLIP_PROBE'); 1`); await sleep(300); const clipOK = (await M.ev('api.clip.read()')) === 'QA_CLIP_PROBE';
  if (clipOK) {
    await M.ev(`tabs.get(${J(id)}).term.select(0, 0, 3)`); await M.ev('copySel(); 1'); await sleep(200); const clip = await M.ev('api.clip.read()');
    S.ok('copy puts the selection on the clipboard', typeof clip === 'string' && clip.length > 0, clip);
    await M.ev(`api.clip.write('echo CLIP_PASTE_$((3+4))'); 1`); await sleep(200); await M.ev(`tabs.get(${J(id)}).term.focus(); pasteClip(); 1`); await sleep(600); await M.enter();
    S.ok('Paste button sends the clipboard text', await waitText(id, /^CLIP_PASTE_7$/m, 8000));
  } else S.skip('copy / paste through the OS clipboard', 'the clipboard cannot be used in this environment (even PowerShell Get-Clipboard fails)');
  // shells use bracketed paste: a pasted block is only run when the user presses Enter, so press it
  await M.ev(`tabs.get(${J(id)}).term.focus(); tabs.get(${J(id)}).term.paste('echo PASTED_$((3+4))\\necho PASTED_SECOND'); 1`); await sleep(500); await M.enter();
  S.ok('paste sends multi-line text (each line runs after Enter)', await waitText(id, /^PASTED_7$/m, 8000) && await waitText(id, /^PASTED_SECOND$/m, 5000), (await termText(id)).slice(-300));
  const big = 'x'.repeat(30000); await M.ev(`tabs.get(${J(id)}).term.focus(); tabs.get(${J(id)}).term.paste(${J('echo ' + big + ' | wc -c')}); 1`); await sleep(500); await M.enter();
  S.ok('a 30 000 character paste arrives intact', await waitText(id, /^30001$/m, 15000), (await termText(id)).slice(-200));
  // zoom
  const f0 = await M.ev(`tabs.get(${J(id)}).term.options.fontSize`); await M.ev('zoom(2); 1'); S.ok('font zoom in', (await M.ev(`tabs.get(${J(id)}).term.options.fontSize`)) === f0 + 2); await M.ev('zoom(-2); 1');
  S.ok('font zoom out restores the size', (await M.ev(`tabs.get(${J(id)}).term.options.fontSize`)) === f0);
  // logging
  const logDir = await M.ev(`api.log.start('zz-probe', 'zz-probe').then(r => { api.log.stop('zz-probe'); return r.file; })`);
  const dirOfLogs = path.dirname(logDir || os.tmpdir()); try { fs.unlinkSync(logDir); } catch {}
  await M.ev('document.getElementById("btnLog").click(); 1'); await sleep(500);
  S.ok('logging starts (button lights up)', await M.ev('document.getElementById("btnLog").classList.contains("rec")'));
  await typeLine(id, 'echo LOGGED_LINE_$((5*5))'); await waitText(id, /^LOGGED_LINE_25$/m); await sleep(2500);
  await M.ev('document.getElementById("btnLog").click(); 1'); await sleep(600);
  const logs = fs.existsSync(dirOfLogs) ? fs.readdirSync(dirOfLogs).filter(f => f.startsWith('qa-log-test_')).map(f => path.join(dirOfLogs, f)) : [];
  const logText = logs.length ? fs.readFileSync(logs[logs.length - 1], 'utf8') : '';
  S.ok('the log file contains a header and the session output', /MaroShell log/.test(logText) && /LOGGED_LINE_25/.test(logText), logText.slice(0, 300) + ' ## term: ' + (await termText(id)).slice(-200));
  S.ok('the log file does not contain terminal escape codes', !/\x1b\[/.test(logText));
  for (const f of logs) try { fs.unlinkSync(f); } catch {}
  // clear
  await M.ev('document.getElementById("btnClear").click(); 1'); await sleep(300);
  S.ok('Clear empties the screen and scrollback', (await termText(id)).split('\n').filter(Boolean).length <= 2, (await termText(id)).slice(0, 100));
  // term replies must stay in their own terminal
  S.ok('terminal auto-replies are recognised (not rebroadcast by MultiExec)', await M.ev(`['\\x1b[?1;2c','\\x1b[>0;276;0c','\\x1b[12;40R','\\x1b]11;rgb:0000/0000/0000\\x07','\\x1b[I','\\x1b[O'].every(isTermReply) && !['ls\\r','\\x1b[A','a','\\x1b[200~x\\x1b[201~','\\x03'].some(isTermReply)`));
  // split
  const nTabs0 = await M.ev('document.querySelectorAll("#tabs .tab").length');
  await M.ev('quickSplit("h"); 1'); await sleep(2500);
  S.ok('split right adds a pane in the same tab', (await M.ev('document.querySelectorAll("#tabs .tab").length')) === nTabs0 && (await M.ev(`tabs.get(${J(id)}).ws.leaves.size`)) === 2);
  S.ok('a divider exists between the panes', (await M.ev('document.querySelectorAll(".divider").length')) >= 1);
  await M.ev('quickSplit("v"); 1'); await sleep(2500); S.ok('split down makes three panes', (await M.ev(`tabs.get(${J(id)}).ws.leaves.size`)) === 3);
  S.ok('all panes get connected', await M.waitFor(`[...tabs.get(${J(id)}).ws.leaves].every(l => l.live)`, 20000));
  // multiexec
  await M.ev('window.confirm = () => true; document.getElementById("btnMulti").click(); 1'); S.ok('MultiExec switches on', await M.ev('multiExec === true'));
  const leaves = JSON.parse(await M.ev(`JSON.stringify([...tabs.get(${J(id)}).ws.leaves].map(l => l.id))`));
  await typeLine(leaves[0], 'echo MULTI_$((8*8))');
  S.ok('with MultiExec a typed command reaches every pane', (await Promise.all(leaves.map(l => waitText(l, /^MULTI_64$/m, 8000)))).every(Boolean));
  await M.ev(`api.ssh.write(${J(leaves[0])}, toBin("printf '\\\\033[c'; sleep 1; echo DA_SENT\\n")); 1`); await waitText(leaves[0], /DA_SENT/); await sleep(1500); // runs in pane 0 only; its xterm answers the query
  const other = await termText(leaves[1]); S.ok('a terminal-capabilities query in one pane does not leak its reply into the others', !/\[\?\d[\d;]*c/.test(other.replace(/DA_SENT/g, '')), other.slice(-200));
  await M.ev('document.getElementById("btnMulti").click(); 1'); S.ok('MultiExec switches off', await M.ev('multiExec === false'));
  for (const l of leaves) await M.ev(`api.ssh.write(${J(l)}, toBin('\\x03')); 1`); await sleep(500); // drop the stray reply text the shell received in pane 0
  await typeLine(leaves[0], 'echo ONLY_FIRST'); await sleep(1200);
  S.ok('with MultiExec off input stays in one pane', await waitText(leaves[0], /^ONLY_FIRST$/m) && !/^ONLY_FIRST$/m.test(await termText(leaves[1])), 'p0: ' + (await termText(leaves[0])).slice(-160) + ' ## p1: ' + (await termText(leaves[1])).slice(-160));
  await M.ev(`closeLeaf(tabs.get(${J(leaves[2])})); 1`); await sleep(500); S.ok('closing a pane keeps the others', (await M.ev(`tabs.get(${J(id)}).ws.leaves.size`)) === 2);
  await closeLeafs();
  // macros
  const id2 = await openSession(baseSsh({ name: 'macro-test' })); await waitLive(id2);
  await M.ev(`saveMacros([{ name: 'qa-macro', text: 'echo MACRO_ONE\\n{{sleep:300}}echo MACRO_TWO\\n' }]); playMacro(loadMacros()[0]); 1`);
  S.ok('a saved macro plays (with a pause)', await waitText(id2, /^MACRO_ONE$/m, 8000) && await waitText(id2, /^MACRO_TWO$/m, 8000));
  await M.ev('startRecording(); 1'); await typeLine(id2, 'echo RECORDED_$((9+1))'); await sleep(300); await M.ev('document.getElementById("btnMacros").click(); 1'); await sleep(400);
  S.ok('stopping a recording asks for a name', await M.ev('!document.getElementById("askm").classList.contains("hidden")'));
  await M.ev(`(() => { document.getElementById('aski').value = 'rec-macro'; document.getElementById('askok').click(); return 1; })()`); await sleep(400);
  const saved = JSON.parse(await M.ev('JSON.stringify(loadMacros())')); const rm = saved.find(m => m.name === 'rec-macro');
  S.ok('the recorded keystrokes are saved as a macro', rm && /echo RECORDED_\$\(\(9\+1\)\)/.test(rm.text), J(rm));
  // macros can hold a typed password, so they must be stored encrypted and never in the page's plain storage
  await sleep(500); const mf = path.join(A.prof, 'macros.json'), raw = fs.existsSync(mf) ? fs.readFileSync(mf, 'utf8') : '';
  S.ok('macros are written to macros.json encrypted (the recorded text is not readable in the file)', raw.includes('rec-macro') && !raw.includes('RECORDED_') && !raw.includes('MACRO_ONE'), raw.slice(0, 160));
  S.ok('macros are not kept in the page\'s plain localStorage', (await M.ev('localStorage.getItem("macros")')) === null);
  await M.ev('saveMacros([]); 1'); await closeLeafs();
};

// the rest of the sections live in sections2.js and share these helpers
require('./sections2')({ S, SV, J, ssh1, baseSsh, openSession, waitLive, termText, waitText, typeLine, closeLeafs, saveSession, delAll, sleep, fs, os, path, net, crypto, M: () => M }, SECTIONS);

SECTIONS.resilience = async () => {
  S.section('Damaged data files: the app starts, keeps a backup, and still saves');
  await closeLeafs(); await delAll(); const prof = A.prof; await A.stop();
  const sess = path.join(prof, 'sessions.json'), backups = () => fs.readdirSync(prof).filter(f => f.startsWith('sessions.json.corrupt-'));
  const restart = async () => { await A.start(prof); M = A.main; await sleep(600); await M.ev('loadSessions().then(() => 1)'); }; // wait until the list has really been loaded
  const bad1 = '[{"id":"a","type":"ssh","name":"keep me","host":"h"'; fs.writeFileSync(sess, bad1); await restart();
  S.ok('a truncated sessions file: the app starts with an empty list', (await sessionsNow()).length === 0 && (await M.ev('typeof api === "object"')));
  S.ok('the damaged file is kept as a backup, not thrown away', backups().length >= 1 && fs.readFileSync(path.join(prof, backups()[0]), 'utf8') === bad1);
  await saveSession({ type: 'ssh', name: 'fresh', host: 'h2', port: 22 }); S.ok('a new session can be saved afterwards', (await sessionsNow()).some(s => s.name === 'fresh'));
  await A.stop(); await restart(); S.ok('and it is still there after a restart', (await sessionsNow()).some(s => s.name === 'fresh'));
  await A.stop(); fs.writeFileSync(sess, '{"this":"is an object, not a list"}'); await restart();
  S.ok('a sessions file with the wrong shape: empty list, no crash', (await sessionsNow()).length === 0);
  await saveSession({ type: 'ssh', name: 'after-wrong-shape', host: 'h3', port: 22 }); S.ok('saving still works (it used to fail for good)', (await sessionsNow()).some(s => s.name === 'after-wrong-shape'));
  await A.stop(); fs.writeFileSync(sess, J([null, 5, 'text', [], { id: 'g1', type: 'ssh', name: 'good one', host: 'h', port: 22 }, { id: 'g2', type: 'ssh', name: 'odd password', host: 'h', password: 12345 }])); await restart();
  const names = (await sessionsNow()).map(s => s.name); S.ok('one bad entry does not hide the good ones', names.includes('good one'), J(names));
  await M.ev(`api.sessions.del('g1').then(() => loadSessions()).then(() => 1)`); S.ok('deleting works with junk entries around', !(await sessionsNow()).some(s => s.name === 'good one'));
  await A.stop(); fs.writeFileSync(sess, ''); await restart(); S.ok('an empty (0 byte) sessions file is handled', (await sessionsNow()).length === 0 && (await M.ev('typeof api === "object"')));
  await A.stop(); fs.writeFileSync(sess, '\ufeff' + J([{ id: 'b1', type: 'ssh', name: 'with bom', host: 'h', port: 22 }]).replace(/,/g, ',\r\n')); await restart();
  S.ok('a file saved with a byte-order mark and Windows line endings is read normally', (await sessionsNow()).some(s => s.name === 'with bom'));
  await A.stop(); fs.writeFileSync(path.join(prof, 'known_hosts.json'), '[1,2,3]'); await restart(); const kid = await openSession(baseSsh({ name: 'kh-array' }));
  S.ok('a known_hosts file of the wrong shape fails closed with a message', await M.waitFor(`!!(tabs.get(${J(kid)}) && tabs.get(${J(kid)}).failed)`, 20000) && await waitText(kid, /known_hosts/i, 3000), (await termText(kid)).slice(-200));
  await closeLeafs(); fs.writeFileSync(path.join(prof, 'known_hosts.json'), '{}'); await delAll();
};

SECTIONS.scale = async () => {
  S.section('Scale: 600 saved sessions with many unreachable hosts');
  await closeLeafs(); await delAll();
  const t0 = Date.now(); await M.ev(`(async () => { for (let i = 0; i < 600; i++) { const bad = i % 2; await api.sessions.save({ type: 'ssh', name: 'bulk-' + i, folder: 'Bulk ' + (i % 6), host: bad ? 'nohost' + i + '.invalid' : '10.255.' + (i % 250) + '.' + (1 + (i % 200)), port: 22, username: 'u' }); } await loadSessions(); return 1; })()`, 120000);
  S.ok('600 sessions save', (await sessionsNow()).length === 600, (Date.now() - t0) + ' ms');
  const r0 = Date.now(); await M.ev('renderTree(); 1'); const rt = Date.now() - r0; S.ok('the tree renders 600 sessions quickly', rt < 2500, rt + ' ms');
  await M.ev(`(() => { const q = document.getElementById('quick'); q.value = 'bulk-59'; q.dispatchEvent(new Event('input')); return 1; })()`); S.ok('filtering stays instant', (await M.ev('document.querySelectorAll("#sessList .sess").length')) === 11);
  await M.ev(`(() => { const q = document.getElementById('quick'); q.value = ''; q.dispatchEvent(new Event('input')); return 1; })()`);
  // the connectivity check runs against all of them; a real connection started meanwhile must not be slowed down
  await M.ev('window.__chk = checkAll(); 1'); const c0 = Date.now(); const id = await openSession(baseSsh({ name: 'during-check' })); const ok = await waitLive(id, 30000); const took = Date.now() - c0;
  S.ok('a real SSH connection made during the check still comes up quickly', ok && took < 8000, took + ' ms');
  S.ok('the UI stays responsive during the check', (await M.ev('1+1', 5000)) === 2);
  const done = await M.ev('Promise.race([window.__chk.then(() => true), new Promise(r => setTimeout(() => r(false), 60000))])', 70000); S.ok('the connectivity check of 600 hosts finishes within a minute', done);
  await closeLeafs(); await delAll();
};

(async () => {
  try {
    await A.start(); M = A.main; await sleep(1500);
    for (const [name, fn] of Object.entries(SECTIONS)) if (want(name)) await S.test('section ' + name, fn);
  } catch (e) { console.log('FATAL', e); S.fail++; }
  S.section('No uncaught errors in the app');
  const probs = [...new Set(A.problems)]; S.ok('no uncaught exceptions or console errors', probs.length === 0, probs.slice(0, 6).join(' | '));
  const ok = S.summary(); await A.stop(); process.exit(ok ? 0 : 1);
})();
setTimeout(() => { console.log('FAIL watchdog: QA run took too long'); try { A.proc.kill(); } catch {} process.exit(2); }, Number(process.env.QA_TIMEOUT || 1500) * 1000).unref();
