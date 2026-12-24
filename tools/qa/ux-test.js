// Regression tests for: (1) "SFTP: Permission denied" staying in the status bar after docker cp (a folder you may enter but not list),
// (2) the Local terminal shell chooser and the Clear / Log buttons when a remote-desktop pane has the focus.
//   QA_ENV=win|linux node tools/qa/ux-test.js <app exe> [app args]      (needs the SSH test server, see servers.js)
const { App, Suite, sleep } = require('./lib'); const SV = require('./servers'); const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), net = require('net'), http = require('http');
const PICK = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'maro-ux-')), 'pick.json'); fs.writeFileSync(PICK, '[]'); // the app reads the paths its file dialogs should return from here (tests cannot click a native dialog)
const KEYFILE = path.join(path.dirname(PICK), 'qa_key'); // the app is told to save the generated key here (tests cannot click the save dialog)
const setPick = l => fs.writeFileSync(PICK, JSON.stringify(l));
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('Folder follow errors, shells and Clear (' + process.platform + ')'); const A = new App(exe, extra, { env: { MARO_TEST_PICK_FILE: PICK, MARO_TEST_IMPORT_CHOICE: '1', MARO_TEST_KEY_PATH: KEYFILE } }); /* choice 1 = keep forwards etc. when the native "risky settings" box would appear */ const J = JSON.stringify;
let M;
const status = () => M.ev("document.getElementById('stext').textContent");
const panel = id => M.ev(`JSON.stringify({ path: tabs.get(${J(id)}).sftpEl.querySelector('.path').value, anyMessage: !!document.querySelector('.sftp .note') })`).then(JSON.parse);
const type = async (id, c) => { // CDP typing is occasionally dropped when the window has only just been created: check that the text arrived, and type again if not
  for (let k = 0; k < 3; k++) { await M.ev(`activate(${J(id)}); tabs.get(${J(id)}).term.focus()`); await sleep(150); await M.type(c); await sleep(200); const tail = (await lines(id)).slice(-4).join('\n'); if (tail.includes(c.slice(0, 10))) break; }
  await M.enter();
};
const lines = id => M.ev(`(() => { const b = tabs.get(${J(id)}).term.buffer.active, L = []; for (let i = 0; i < b.length; i++) { const x = b.getLine(i).translateToString(true); if (x.trim()) L.push(x); } return JSON.stringify(L); })()`).then(x => JSON.parse(x || '[]'));
const open = async cfg => M.ev(`(async () => { const before = new Set(tabs.keys()); window.__p = connect(${J(cfg)}); await new Promise(r => setTimeout(r, 300)); return [...tabs.keys()].find(k => !before.has(k)) || null; })()`);

(async () => {
  try {
    await A.start(); M = A.main; await M.waitFor("typeof connect === 'function'", 20000); await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }); await M.send('Page.bringToFront'); // typing must work whichever window is in front on the test computer await M.ev("localStorage.setItem('vaultDeclined','1'); 1");

    S.section('Following the terminal into a folder the panel cannot list (what docker cp leaves behind)');
    await SV.sh('rm -rf ~/qa-perm && mkdir -p ~/qa-perm/open ~/qa-perm/noread ~/qa-perm/dropbox && echo hi > ~/qa-perm/open/a.txt && chmod 311 ~/qa-perm/noread && chmod 333 ~/qa-perm/dropbox');
    const id = await open({ type: 'ssh', name: 'qa-follow', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false });
    S.ok('connected', await M.waitFor(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`, 25000)); await sleep(2500);
    await type(id, 'cd ~/qa-perm && cd open'); await sleep(2500);
    S.ok('following works into a normal folder', (await panel(id)).path === '/home/tester/qa-perm/open', J(await panel(id)) + ' | terminal: ' + (await lines(id)).slice(-5).join(' // '));
    await type(id, 'cd ../noread'); await sleep(2500); let p = await panel(id), st = await status();
    S.ok('a folder you may enter but not list: no error in the status bar', !/permission denied/i.test(st), st);
    S.ok('... the panel stays on its folder and shows no message at all', p.path === '/home/tester/qa-perm/open' && !p.anyMessage, J(p));
    await type(id, 'cd ../dropbox'); await sleep(2500); p = await panel(id); st = await status();
    S.ok('a write-only folder behaves the same', !/permission denied/i.test(st) && p.path === '/home/tester/qa-perm/open' && !p.anyMessage, st + ' | ' + J(p));
    await type(id, 'cd ../open'); await sleep(2500); p = await panel(id);
    S.ok('going back to a readable folder works', p.path === '/home/tester/qa-perm/open', J(p));
    await type(id, 'cd ../noread'); await sleep(2500); await type(id, 'cd ../open'); await sleep(2500);
    S.ok('coming back to the folder the panel already shows is fine', (await panel(id)).path === '/home/tester/qa-perm/open', J(await panel(id)));
    await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/qa-perm/noread'); 1`); await sleep(1500); st = await status();
    S.ok('typing an unreadable path yourself still reports the error', /permission denied/i.test(st), st);
    await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/qa-perm/open'); 1`); await sleep(1500); st = await status();
    S.ok('... and the error goes away once a folder opens fine (it used to stay forever)', !/permission denied/i.test(st) && /^Connected:/.test(st), st);
    await M.ev(`closeLeaf(tabs.get(${J(id)})); 1`); await SV.sh('chmod -R u+rwx ~/qa-perm; rm -rf ~/qa-perm').catch(() => {});


    S.section('Transfers bar: progress, queue and cancel');
    await SV.sh('rm -rf ~/qa-xfer && mkdir -p ~/qa-xfer');
    const tx = await open({ type: 'ssh', name: 'qa-xfer', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false });
    S.ok('connected for transfers', await M.waitFor(`!!(tabs.get(${J(tx)}) && tabs.get(${J(tx)}).live)`, 25000)); await sleep(2000);
    await M.ev(`sftpGo(tabs.get(${J(tx)}), '/home/tester/qa-xfer'); 1`); await sleep(1500);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-ux-files-')), small = path.join(dir, 'small.bin'), big = path.join(dir, 'big.bin'), big2 = path.join(dir, 'big2.bin');
    fs.writeFileSync(small, crypto.randomBytes(2 * 1048576)); fs.writeFileSync(big, crypto.randomBytes(120 * 1048576)); fs.writeFileSync(big2, crypto.randomBytes(120 * 1048576));
    const rows = () => M.ev("JSON.stringify([...document.querySelectorAll('#xlist .xr')].map(r => ({ cls: r.className, name: r.querySelector('.xn').textContent, txt: r.querySelector('.xt').textContent, btn: r.querySelector('button').textContent, w: r.querySelector('.xb i').style.width })))").then(x => JSON.parse(x || '[]'));
    const barVisible = () => M.ev("!document.getElementById('xfers').classList.contains('hidden')");
    const remoteHas = n => M.ev(`[...tabs.get(${J(tx)}).sftpEl.querySelectorAll('.files .f .n')].some(x => x.textContent === ${J(n)})`);
    const waitRows = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const r = await rows(); if (fn(r)) return r; await sleep(150); } return await rows(); };
    S.ok('the Transfers bar is hidden when nothing is going on', !(await barVisible()));
    // upload a small file
    setPick([small]); let r0 = await M.ev(`api.sftp.upload(${J(tx)}, '/home/tester/qa-xfer').then(r => JSON.stringify(r))`);
    S.ok('starting an upload returns at once ("queued"), it does not wait for the copy', /"queued":1/.test(r0), r0);
    let rr = await waitRows(r => r.some(x => /\bd\b/.test(x.cls)));
    S.ok('the upload shows up in the bar and ends as Done', rr.length === 1 && /\bd\b/.test(rr[0].cls) && /Done/.test(rr[0].txt) && rr[0].w === '100%', JSON.stringify(rr));
    await sleep(1200); S.ok('the file panel shows the new file by itself', await remoteHas('small.bin'));
    S.ok('the status bar says it was uploaded', /Uploaded small\.bin/.test(await status()), await status());
    // download it again
    const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-ux-dl-')); setPick([dl]);
    r0 = await M.ev(`api.sftp.download(${J(tx)}, [{ name: 'small.bin', path: '/home/tester/qa-xfer/small.bin', dir: false }]).then(r => JSON.stringify(r))`);
    await waitRows(r => r.filter(x => /\bd\b/.test(x.cls)).length === 2);
    S.ok('a download works through the bar and the file is identical', fs.existsSync(path.join(dl, 'small.bin')) && fs.readFileSync(path.join(dl, 'small.bin')).equals(fs.readFileSync(small)), r0);
    await M.ev("document.getElementById('xClear').click(); 1"); await sleep(400);
    S.ok('"Clear finished" empties and hides the bar', !(await barVisible()) && (await rows()).length === 0);
    // two big uploads queued: the second waits, the first can be cancelled with its button
    setPick([big]); await M.ev(`api.sftp.upload(${J(tx)}, '/home/tester/qa-xfer')`); setPick([big2]); await M.ev(`api.sftp.upload(${J(tx)}, '/home/tester/qa-xfer')`);
    rr = await waitRows(r => r.length === 2 && /\br\b/.test(r[0].cls) && /\bq\b/.test(r[1].cls) && /B\/s/.test(r[0].txt));
    S.ok('two uploads queue up: the first runs with progress, the second waits', rr.length === 2 && /\br\b/.test(rr[0].cls) && /\bq\b/.test(rr[1].cls) && /\d [KMG] \/ 120\.0 M · \d+%/.test(rr[0].txt) && /Waiting/.test(rr[1].txt), JSON.stringify(rr));
    S.ok('a running transfer shows its speed', /MB\/s|KB\/s/.test(rr[0].txt), rr[0] && rr[0].txt);
    await M.ev("document.querySelector('#xlist .xr.r button').click(); 1");
    rr = await waitRows(r => r.length >= 1 && /\bc\b/.test(r[0].cls) && r.some(x => /\br\b/.test(x.cls)), 20000);
    S.ok('Cancel stops the first upload and the queued one starts', rr.length === 2 && /\bc\b/.test(rr[0].cls) && /Cancelled/.test(rr[0].txt) && /\br\b/.test(rr[1].cls), JSON.stringify(rr));
    await M.ev("[...document.querySelectorAll('#xlist .xr')].filter(r => /\\b(r|q)\\b/.test(r.className)).forEach(r => r.querySelector('button').click()); 1");
    rr = await waitRows(r => r.length >= 1 && r.every(x => !/\b(r|q)\b/.test(x.cls)), 20000); await sleep(1500);
    S.ok('both are cancelled and nothing is left running', rr.every(x => /\bc\b/.test(x.cls)), JSON.stringify(rr));
    const remoteList = (await SV.sh('ls -1 ~/qa-xfer')).trim().split('\n');
    S.ok('the cancelled uploads left no half-written file on the server', !remoteList.includes('big.bin') && !remoteList.includes('big2.bin') && remoteList.includes('small.bin'), remoteList.join(','));
    // a failing upload (the root folder is not writable) says why and stays until dismissed
    await M.ev("document.getElementById('xClear').click(); 1"); setPick([small]); await M.ev(`api.sftp.upload(${J(tx)}, '/proc/nope')`);
    rr = await waitRows(r => r.some(x => /\be\b/.test(x.cls)));
    S.ok('a failing transfer shows the reason and an ✕ button', rr.length === 1 && /\be\b/.test(rr[0].cls) && /Failed:/.test(rr[0].txt) && rr[0].btn === '✕', JSON.stringify(rr));
    S.ok('... and the status bar mentions the failure', /failed/.test(await status()), await status());
    await M.ev("document.querySelector('#xlist .xr.e button').click(); 1"); await sleep(300);
    S.ok('the ✕ button removes it', (await rows()).length === 0 && !(await barVisible()));
    // closing the tab stops its transfers
    setPick([big]); await M.ev(`api.sftp.upload(${J(tx)}, '/home/tester/qa-xfer')`); await waitRows(r => r.some(x => /\br\b/.test(x.cls)));
    await M.ev(`closeLeaf(tabs.get(${J(tx)})); 1`); rr = await waitRows(r => r.every(x => !/\b(r|q)\b/.test(x.cls)), 15000); await sleep(1000);
    S.ok('closing the tab cancels its transfer', rr.length >= 1 && rr.every(x => /\bc\b/.test(x.cls)), JSON.stringify(rr));
    await SV.sh('rm -rf ~/qa-xfer').catch(() => {});


    S.section('Port forwards: local, remote and SOCKS5, through the real server');
    const freePort = () => new Promise(res => { const sv = net.createServer(); sv.listen(0, '127.0.0.1', () => { const pt = sv.address().port; sv.close(() => res(pt)); }); });
    const Lp = await freePort(), Dp = await freePort(), Hp = await freePort(), Bp = 20000 + Math.floor(Math.random() * 20000);
    const here = http.createServer((q, r) => r.end('from-this-pc')); await new Promise(r => here.listen(Hp, '127.0.0.1', r));
    const getHttp = (port) => new Promise(res => { const rq = http.get({ host: '127.0.0.1', port, timeout: 4000 }, x => { let d = ''; x.on('data', c => d += c); x.on('end', () => res(d)); }); rq.on('error', e => res('ERR ' + e.code)); rq.on('timeout', () => { rq.destroy(); res('ERR timeout'); }); });
    const socksGet = (port, host, dport) => new Promise(res => { const c = net.connect(port, '127.0.0.1'); let st = 0, out = ''; c.setTimeout(6000, () => { c.destroy(); res('ERR timeout'); }); c.on('error', e => res('ERR ' + e.code));
      c.on('connect', () => c.write(Buffer.from([5, 1, 0])));
      c.on('data', d => { if (st === 0) { st = 1; const h = Buffer.from(host); c.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([dport >> 8, dport & 255])])); } else if (st === 1) { if (d[1] !== 0) { c.destroy(); return res('SOCKS reply ' + d[1]); } st = 2; c.write('GET / HTTP/1.0\r\n\r\n'); } else out += d; });
      c.on('close', () => res(out)); });
    const fw = await open({ type: 'ssh', name: 'qa-fwd', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false,
      tunnels: [{ type: 'L', lport: Lp, rhost: '127.0.0.1', rport: 8000 }, { type: 'D', lport: Dp }, { type: 'R', bport: Bp, lhost: '127.0.0.1', lport: Hp }, { type: 'R', bport: 1 }, { type: 'D', lport: 0 }] });
    S.ok('connected with three kinds of forward', await M.waitFor(`!!(tabs.get(${J(fw)}) && tabs.get(${J(fw)}).live)`, 25000)); await sleep(3000);
    const ft = (await lines(fw)).join('\n');
    S.ok('each forward announces itself in the terminal', ft.includes(`localhost:${Lp} -> 127.0.0.1:8000`) && ft.includes(`SOCKS5 proxy on localhost:${Dp}`) && ft.includes(`server:${Bp} -> 127.0.0.1:${Hp}`), ft.slice(-400));
    S.ok('unusable forwards are reported, the rest still work', (ft.match(/tunnel skipped/g) || []).length === 2, ft.slice(-300));
    S.ok('local forward: a connection to localhost reaches the web server that only exists on the server', (await getHttp(Lp)).includes('web ok'), await getHttp(Lp));
    S.ok('SOCKS5: a program using the proxy reaches the server\'s own loopback (127.0.0.1:8000 exists only there)', (await socksGet(Dp, '127.0.0.1', 8000)).includes('web ok'), await socksGet(Dp, '127.0.0.1', 8000));
    S.ok('SOCKS5: a name the server cannot resolve is refused, the proxy keeps working', /^SOCKS reply [1-9]/.test(await socksGet(Dp, 'no-such-host.invalid', 80)) && (await socksGet(Dp, '127.0.0.1', 8000)).includes('web ok'));
    const viaServer = (await SV.sh(`python3 -c "import urllib.request;print(urllib.request.urlopen('http://127.0.0.1:${Bp}', timeout=5).read().decode())"`)).trim();
    S.ok('remote forward: a program ON THE SERVER connecting to its own port reaches the web server on this computer', viaServer === 'from-this-pc', viaServer);
    await M.ev(`closeLeaf(tabs.get(${J(fw)})); 1`); await sleep(1500);
    S.ok('closing the session closes all the listeners', /^ERR/.test(await getHttp(Lp)) && /^ERR/.test(await socksGet(Dp, '127.0.0.1', 8000)));
    const rdead = (await SV.sh(`python3 -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:${Bp}', timeout=5)" 2>&1 | tail -1`)).trim();
    S.ok('... and the server stops listening on the remote port', /refused|Errno|URLError/i.test(rdead), rdead);
    here.close();
    // the dialog: syntax help and errors
    const dres = JSON.parse(await M.ev(`(async () => { openDlg(null); await new Promise(r => setTimeout(r, 300)); const t = document.getElementById('f_tun'); const out = {};
      for (const [k, v] of [['ok', '8080:h:80\\nR 9000:localhost:3000\\nD 1080'], ['badR', 'R 9000'], ['badD', 'D 99999'], ['junk', 'hello']]) { t.value = v; const r = readDlg(); out[k] = [r.tunnels.map(x => x.type).join(''), r.tunnelErr]; }
      t.value = ''; return JSON.stringify(out); })()`) || (() => { throw new Error('dialog check failed in the page: ' + M.lastError); })());
    S.ok('the dialog understands local, remote and SOCKS lines', dres.ok[0] === 'LRD' && dres.ok[1] === '', J(dres.ok));
    S.ok('the dialog explains a wrong line', /line 1/.test(dres.badR[1]) && /R serverPort/.test(dres.badR[1]) && /line 1/.test(dres.badD[1]) && /between 1 and 65535/.test(dres.badD[1]) && /line 1/.test(dres.junk[1]), J([dres.badR, dres.badD, dres.junk]));
    await M.ev("document.getElementById('dlgCancel').click(); 1");
    // agent forwarding: with no agent running the session still connects and says so
    const hasAgent = process.platform === 'win32' ? fs.existsSync('\\\\.\\pipe\\openssh-ssh-agent') : !!process.env.SSH_AUTH_SOCK;
    const ag = await open({ type: 'ssh', name: 'qa-agent', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false, agentForward: true });
    S.ok('a session with agent forwarding connects either way', await M.waitFor(`!!(tabs.get(${J(ag)}) && tabs.get(${J(ag)}).live)`, 25000)); await sleep(2500);
    if (!hasAgent) S.ok('without an SSH agent it says that forwarding is off, and why', /agent forwarding is off/.test((await lines(ag)).join('\n')), (await lines(ag)).join('\n').slice(-300)); else S.skip('no-agent message', 'an SSH agent is running on this computer');
    if (hasAgent) { // a real agent is running here (the Linux run in Docker starts one and loads a key into it)
      await M.ev(`activate(${J(ag)}); 1`); await type(ag, 'ssh-add -l; echo AGENT_DONE'); await sleep(2500); const withFwd = (await lines(ag)).join('\n');
      S.ok('with forwarding on, the server can see the key that is in the agent on this computer', /SHA256:\S+ .*\((ED25519|RSA|ECDSA)\)/.test(withFwd), withFwd.slice(-300));
      const ag2 = await open({ type: 'ssh', name: 'qa-noagent', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false });
      await M.waitFor(`!!(tabs.get(${J(ag2)}) && tabs.get(${J(ag2)}).live)`, 25000); await sleep(2000); await type(ag2, 'ssh-add -l; echo NOAGENT_DONE'); await sleep(2500);
      const without = (await lines(ag2)).join('\n'); S.ok('with forwarding off, the server has no agent', /Could not open a connection to your authentication agent|no identities/i.test(without) && !/\((ED25519|RSA|ECDSA)\)/.test(without), without.slice(-300));
      await M.ev(`closeLeaf(tabs.get(${J(ag2)})); 1`);
    }
    await M.ev(`closeLeaf(tabs.get(${J(ag)})); 1`);


    S.section('Import from other programs: SSH config, MobaXterm, PuTTY');
    const impDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-ux-imp-')), cfgFile = path.join(impDir, 'config'), mobaFile = path.join(impDir, 'MobaXterm.ini');
    fs.writeFileSync(cfgFile, ['Host web1', '  HostName web1.example.com', '  User deploy', '  Port 2222', '  LocalForward 8080 localhost:80', '  RemoteForward 9000 localhost:3000', '  DynamicForward 1080', '  ForwardAgent yes',
      'Host db', '  HostName 10.0.0.5', '  ProxyJump bastion', 'Host bastion', '  HostName bastion.example.com', '  User jump', 'Host *', '  User fallback', ''].join('\n'));
    fs.writeFileSync(mobaFile, '[Bookmarks_1]\nSubRep=Lab\nImgNum=41\nMoba SSH=#109#0%moba1.example.com%22%mo%\nMoba RDP=#91#4%moba2.example.com%3390%admin%\n');
    const listNow = () => M.ev('api.sessions.list().then(l => JSON.stringify(l.map(s => ({ id: s.id, name: s.name, type: s.type, host: s.host, port: s.port, username: s.username, folder: s.folder, jump: s.jump, auth: s.authType, agentForward: s.agentForward, tunnels: s.tunnels }))))').then(JSON.parse);
    const before = (await listNow()).length;
    setPick([cfgFile]); let ir = JSON.parse(await M.ev("api.sessions.importFrom('sshconfig').then(r => JSON.stringify(r))"));
    S.ok('the SSH config import reports 3 sessions', ir.count === 3 && !ir.error, J(ir));
    let all = await listNow(); const g = n => all.find(x => x.name === n);
    S.ok('hosts, users and ports come across (the User from Host * fills the gap)', g('web1') && g('web1').host === 'web1.example.com' && g('web1').username === 'deploy' && g('web1').port === 2222 && g('db').username === 'fallback' && g('bastion').username === 'jump', J(all.slice(before)));
    S.ok('ProxyJump becomes the jump host of the session', g('db').jump === g('bastion').id && !!g('bastion').id, J([g('db'), g('bastion')]));
    S.ok('forwards and agent forwarding are kept', J(g('web1').tunnels.map(t => t.type)) === '["L","R","D"]' && g('web1').agentForward === true);
    S.ok('they are filed in a folder named after their source', g('web1').folder === 'SSH config');
    ir = JSON.parse(await M.ev("api.sessions.importFrom('sshconfig').then(r => JSON.stringify(r))")); all = await listNow();
    S.ok('importing the same file again adds nothing (no duplicates)', ir.count === 0 && ir.skipped === 3 && all.length === before + 3, J(ir) + ' total ' + all.length);
    setPick([mobaFile]); ir = JSON.parse(await M.ev("api.sessions.importFrom('moba').then(r => JSON.stringify(r))")); all = await listNow();
    S.ok('the MobaXterm import adds its SSH and RDP sessions with the folder', ir.count === 2 && all.some(x => x.name === 'Moba RDP' && x.type === 'rdp' && x.port === 3390 && /Lab/.test(x.folder)) && all.some(x => x.name === 'Moba SSH' && x.type === 'ssh'), J(ir));
    const pu = JSON.parse(await M.ev("api.sessions.importFrom('putty').then(r => JSON.stringify(r))"));
    S.ok('the PuTTY import answers (sessions, or "none found") without an error box', typeof pu.count === 'number' || /PuTTY/.test(pu.error || ''), J(pu));
    setPick([path.join(impDir, 'does-not-exist')]); const ie = JSON.parse(await M.ev("api.sessions.importFrom('sshconfig').then(r => JSON.stringify(r))"));
    S.ok('a file that cannot be read gives a clear error', /Could not read/.test(ie.error || ''), J(ie));
    await M.ev('loadSessions(); 1'); await sleep(500);
    const shown = await M.ev(`(async () => { const s = sessions.find(x => x.name === 'web1'); openDlg(s); await new Promise(r => setTimeout(r, 400)); const v = document.getElementById('f_tun').value, a = document.getElementById('f_agentfwd').checked; document.getElementById('dlgCancel').click(); return JSON.stringify({ v, a }); })()`);
    S.ok('an imported session opens in the dialog with its forwards and the agent box ticked', JSON.parse(shown).v === '8080:localhost:80\nR 9000:localhost:3000\nD 1080' && JSON.parse(shown).a === true, shown);
    await M.ev(`api.sessions.del(sessions.map(x => x.id)).then(() => loadSessions())`);


    S.section('SSH keys: generate, install on a server, sign in with the key');
    await SV.sh("rm -f ~/.ssh/authorized_keys; true");
    const kt = await open({ type: 'ssh', name: 'qa-keys', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false });
    S.ok('connected with a password to install a key', await M.waitFor(`!!(tabs.get(${J(kt)}) && tabs.get(${J(kt)}).live)`, 25000)); await sleep(1500); await M.ev(`activate(${J(kt)}); 1`);
    // through the dialog, like a user
    await M.ev("openKeyGen(); 1"); await sleep(300);
    S.ok('the Generate dialog opens with Ed25519 first', await M.ev("!document.getElementById('keyModal').classList.contains('hidden') && document.getElementById('k_type').value === 'ed25519'"));
    await M.ev("document.getElementById('k_comment').value = 'qa@maroshell'; document.getElementById('k_pass').value = 'abc'; document.getElementById('k_pass2').value = 'abd'; document.getElementById('k_gen').click(); 1"); await sleep(400);
    S.ok('mismatching passphrases are refused with a message', /not the same/.test(await M.ev("document.getElementById('k_err').textContent")));
    await M.ev("document.getElementById('k_pass').value = ''; document.getElementById('k_pass2').value = ''; document.getElementById('k_gen').click(); 1");
    S.ok('generating shows where it was saved, the public key and its fingerprint', await M.waitFor("!document.getElementById('k_out').classList.contains('hidden') && /^ssh-ed25519 /.test(document.getElementById('k_pub').value)", 15000));
    const pubText = await M.ev("document.getElementById('k_pub').value"), fpText = await M.ev("document.getElementById('k_fp').textContent");
    S.ok('the fingerprint is in the SHA256: form and there is a hint that the file has no passphrase', /^Fingerprint SHA256:[A-Za-z0-9+\/]{43}/.test(fpText) && /no passphrase/.test(fpText), fpText);
    S.ok('the private key and the .pub file were written; the key is owner-only on Linux and macOS', fs.existsSync(KEYFILE) && fs.existsSync(KEYFILE + '.pub') && fs.readFileSync(KEYFILE, 'utf8').startsWith('-----BEGIN OPENSSH PRIVATE KEY-----') && (process.platform === 'win32' || (fs.statSync(KEYFILE).mode & 0o077) === 0));
    S.ok('the .pub file is the same public key, with the comment', fs.readFileSync(KEYFILE + '.pub', 'utf8').trim() === pubText && /qa@maroshell$/.test(pubText), pubText);
    S.ok('Copy and Install buttons appear (the open tab is an SSH session)', await M.ev("!document.getElementById('k_copy').classList.contains('hidden') && !document.getElementById('k_install').classList.contains('hidden') && /qa-keys/.test(document.getElementById('k_install').textContent)"));
    await M.ev("document.getElementById('k_install').click(); 1"); await sleep(2500);
    const ak = (await SV.sh('cat ~/.ssh/authorized_keys; stat -c %a ~/.ssh ~/.ssh/authorized_keys')).trim().split('\n');
    S.ok('Install put the key on the server, with the right permissions (700 / 600)', ak[0] === pubText && ak[1] === '700' && ak[2] === '600', ak.join(' | '));
    await M.ev("document.getElementById('k_install').click(); 1"); await sleep(2000);
    S.ok('installing twice does not add it twice', (await SV.sh('grep -c . ~/.ssh/authorized_keys')).trim() === '1');
    await M.ev("document.getElementById('k_close').click(); 1");
    await M.ev(`closeLeaf(tabs.get(${J(kt)})); 1`); await sleep(800);
    // sign in with only the key
    const kc = await open({ type: 'ssh', name: 'qa-keylogin', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, authType: 'key', keyPath: KEYFILE, autoReconnect: false });
    S.ok('a session with only the key (no password) signs in', await M.waitFor(`!!(tabs.get(${J(kc)}) && tabs.get(${J(kc)}).live)`, 25000)); await M.ev(`closeLeaf(tabs.get(${J(kc)})); 1`);
    // a key with a passphrase
    const g2 = await M.ev("api.keys.generate({ type: 'ed25519', comment: 'qa-pass', passphrase: 'correct horse' }).then(r => JSON.stringify(r))"); const k2 = JSON.parse(g2);
    S.ok('a passphrase-protected key is saved encrypted', k2.ok && k2.encrypted && /ENCRYPTED|aes256-ctr/.test(Buffer.from(fs.readFileSync(KEYFILE, 'utf8').split('\n').slice(1, -2).join(''), 'base64').toString('latin1')), g2.slice(0, 120));
    const cur = await M.ev(`(async () => { const s = await api.sessions.save({ type: 'ssh', name: 'tmp', host: 'x' }); return 1; })()`); void cur;
    await SV.sh("echo '" + k2.publicKey + "' >> ~/.ssh/authorized_keys");
    const kp = await open({ type: 'ssh', name: 'qa-keypass', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, authType: 'key', keyPath: KEYFILE, passphrase: 'correct horse', autoReconnect: false });
    S.ok('it signs in with the right passphrase', await M.waitFor(`!!(tabs.get(${J(kp)}) && tabs.get(${J(kp)}).live)`, 25000)); await M.ev(`closeLeaf(tabs.get(${J(kp)})); 1`);
    const kw = await open({ type: 'ssh', name: 'qa-keywrong', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, authType: 'key', keyPath: KEYFILE, passphrase: 'wrong one', autoReconnect: false }); await sleep(4000);
    S.ok('and not with a wrong one', !(await M.ev(`!!(tabs.get(${J(kw)}) && tabs.get(${J(kw)}).live)`)), (await lines(kw)).join(' | ').slice(-200)); await M.ev(`closeLeaf(tabs.get(${J(kw)})); 1`);
    const shortPass = JSON.parse(await M.ev("api.keys.generate({ type: 'ed25519', passphrase: 'abc' }).then(r => JSON.stringify(r))")); S.ok('a too short passphrase is refused', !shortPass.ok && /5 characters/.test(shortPass.error || ''), JSON.stringify(shortPass));
    const badInstall = JSON.parse(await M.ev(`api.keys.install(${J(kt)}, 'ssh-ed25519 AAAA; rm -rf /').then(r => JSON.stringify(r))`)); S.ok('installing something that is not a public key is refused', !badInstall.ok);
    await SV.sh("rm -f ~/.ssh/authorized_keys; true");

    S.section('Local terminal: choosing the shell');
    const shells = await M.ev('api.shells()'); const ids = shells.map(s => s.id);
    S.ok('the computer offers at least one shell', shells.length > 0, J(shells));
    if (process.platform === 'win32') S.ok('Windows offers PowerShell and Command Prompt', ids.includes('powershell') && ids.includes('cmd'), J(ids));
    await M.ev("document.getElementById('btnLocal').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 60 })); 1"); await sleep(400);
    S.ok('a right-click on Local lists them', (await M.ev("[...document.querySelectorAll('#ctx div')].map(d => d.textContent)")).length === shells.length);
    await M.ev("document.body.click(); 1");
    const pick = process.platform === 'win32' ? 'cmd' : (ids.find(x => x === 'sh') || ids[0]);
    const lid = await open({ type: 'local', name: 'chosen', shellId: pick }); const lidLive = await M.waitFor(`!!(tabs.get(${J(lid)}) && tabs.get(${J(lid)}).live)`, 15000);
    const noPty = !lidLive && /unavailable/i.test((await lines(lid)).join(' ')); // a test machine built without the native terminal module (no compiler) cannot open local terminals at all
    if (noPty) { S.skip('a chosen shell opens', 'node-pty is not built on this test machine'); } else S.ok('a chosen shell opens', lidLive); await sleep(2000);
    if (!noPty) { await type(lid, process.platform === 'win32' ? 'echo CHOSEN_%COMSPEC%' : 'echo CHOSEN_$0'); await sleep(1500);
    const txt = (await lines(lid)).join('\n'); S.ok('it is really that shell', process.platform === 'win32' ? /CHOSEN_.*cmd\.exe/i.test(txt) : /CHOSEN_/.test(txt), txt.slice(-200));
    await M.ev("document.getElementById('btnClear').click(); 1"); await sleep(700);
    S.ok('Clear empties the screen but keeps the prompt', (await lines(lid)).length <= 1, J(await lines(lid))); }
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
