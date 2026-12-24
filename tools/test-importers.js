// Tests for the importers (importers.js): OpenSSH config, PuTTY, MobaXterm.  node tools/test-importers.js
const assert = require('assert'); const path = require('path');
const I = require('../importers.js'); const SIO = require('../sessionsio.js');
let n = 0; const t = (name, fn) => { try { fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };
const by = (r, name) => r.sessions.find(s => s.name === name);
const home = path.join(path.sep, 'home', 'me');

const CFG = `
Host web1 web2
    HostName %h.example.com
    User deploy
    Port 2222
    IdentityFile ~/.ssh/id_web
    LocalForward 8080 localhost:80
    LocalForward 127.0.0.1:5432 db.internal:5432
    RemoteForward 9000 localhost:3000
    DynamicForward 1080
    ForwardAgent yes

Host db
    HostName 10.0.0.5
    ProxyJump bastion
    User = admin   # trailing comment

Host bastion
    HostName bastion.example.com
    User jump
    ForwardX11 yes

Host *.corp !skipme.corp
    User corpuser

Host app.corp skipme.corp
    HostName 10.9.9.9

Host chain
    HostName chain.internal
    ProxyJump hopA, ops@hopB.example.com:2200

Host hopA
    HostName hopa.example.com

Host pc
    HostName old.example.com
    ProxyCommand ssh -W %h:%p gateway

Host "quoted alias"
    HostName 192.168.1.9

Match host foo
    User never

Host nohost-*
    User wild

# Host * goes last in real files: OpenSSH uses the first value it finds, so a block at the top would override every host below it
Host *
    User defaultuser
    ForwardAgent no
    IdentityFile ~/.ssh/id_common

`;
t('a typical ~/.ssh/config: hosts, defaults from Host *, first value wins', () => {
  const r = I.parseSshConfig(CFG, { home });
  const names = r.sessions.map(s => s.name); for (const x of ['web1', 'web2', 'db', 'bastion', 'app.corp', 'skipme.corp', 'chain', 'hopA', 'pc', 'quoted alias']) assert.ok(names.includes(x), x + ' missing: ' + names);
  assert.ok(!names.some(x => /[*?]/.test(x)), 'wildcard hosts are not sessions');
  const w = by(r, 'web1'); assert.strictEqual(w.host, 'web1.example.com'); assert.strictEqual(w.port, 2222); assert.strictEqual(w.username, 'deploy'); assert.strictEqual(w.authType, 'key'); assert.strictEqual(w.keyPath, path.join(home, '.ssh/id_web'));
  assert.strictEqual(by(r, 'web2').host, 'web2.example.com');
  assert.strictEqual(by(r, 'db').username, 'admin', 'a value after "=" and a trailing comment');
  assert.strictEqual(by(r, 'bastion').username, 'jump'); assert.strictEqual(by(r, 'hopA').username, 'defaultuser', 'falls back to Host *');
  assert.strictEqual(by(r, 'hopA').keyPath, path.join(home, '.ssh/id_common'));
  assert.strictEqual(by(r, 'quoted alias').host, '192.168.1.9');
});
t('wildcard blocks with a negation apply to the right hosts only', () => { const r = I.parseSshConfig(CFG, { home }); assert.strictEqual(by(r, 'app.corp').username, 'corpuser'); assert.strictEqual(by(r, 'skipme.corp').username, 'defaultuser'); });
t('forwards: local, remote and dynamic, with and without a bind address', () => {
  const w = by(I.parseSshConfig(CFG, { home }), 'web1');
  assert.deepStrictEqual(w.tunnels, [{ type: 'L', lport: 8080, rhost: 'localhost', rport: 80 }, { type: 'L', lport: 5432, rhost: 'db.internal', rport: 5432 }, { type: 'R', bport: 9000, lhost: 'localhost', lport: 3000 }, { type: 'D', lport: 1080 }]);
  assert.strictEqual(w.agentForward, true); assert.strictEqual(by(I.parseSshConfig(CFG, { home }), 'db').agentForward, undefined);
  assert.strictEqual(by(I.parseSshConfig(CFG, { home }), 'bastion').x11, true);
});
t('ProxyJump: a single alias, and a chain with a hop that is not in the file', () => {
  const r = I.parseSshConfig(CFG, { home }), id = s => s.id;
  assert.strictEqual(by(r, 'db').jump, id(by(r, 'bastion')));
  const chain = by(r, 'chain'), hopB = r.sessions.find(s => s.host === 'hopB.example.com');
  assert.ok(hopB, 'the hop written as user@host:port becomes a session'); assert.strictEqual(hopB.username, 'ops'); assert.strictEqual(hopB.port, 2200);
  assert.strictEqual(chain.jump, hopB.id, 'the last hop is directly in front of the host'); assert.strictEqual(hopB.jump, id(by(r, 'hopA')), 'and it goes through the first');
});
t('ProxyCommand cannot be imported: the session comes in, with a note', () => { const r = I.parseSshConfig(CFG, { home }); assert.ok(by(r, 'pc')); assert.ok(r.skipped.some(x => x.name === 'pc' && /ProxyCommand/.test(x.why))); });
t('a host with no IdentityFile uses an existing default key, otherwise the agent', () => {
  const cfg = 'Host a\n  HostName a.example.com\n'; assert.strictEqual(I.parseSshConfig(cfg, { home }).sessions[0].authType, 'agent');
  const r = I.parseSshConfig(cfg, { home, defaultKeys: ['/k/id_ed25519'] }).sessions[0]; assert.strictEqual(r.authType, 'key'); assert.strictEqual(r.keyPath, '/k/id_ed25519');
});
t('Include files are followed (relative to ~/.ssh, absolute, with a wildcard), and not forever', () => {
  const files = { [path.join(home, '.ssh', 'conf.d', 'a.conf')]: 'Host inc-a\n HostName a.example.com\n', [path.join(home, '.ssh', 'conf.d', 'b.conf')]: 'Host inc-b\n HostName b.example.com\n', [path.join(home, '.ssh', 'loop')]: 'Include loop\nHost loophost\n HostName l.example.com\n' };
  const readFile = f => (f in files ? files[f] : null), listFiles = g => Object.keys(files).filter(f => f.startsWith(path.dirname(g)) && f.includes('conf.d'));
  const r = I.parseSshConfig('Include conf.d/*\nInclude loop\nHost top\n HostName t.example.com\n', { home, readFile, listFiles });
  assert.deepStrictEqual(r.sessions.map(s => s.name).sort(), ['inc-a', 'inc-b', 'loophost', 'top'].sort());
});
t('rubbish is survived: empty file, binary-ish text, invalid ports and hosts', () => {
  assert.deepStrictEqual(I.parseSshConfig('', { home }).sessions, []); assert.deepStrictEqual(I.parseSshConfig('\u0000\u0001garbage\n===\nHost\nHost x y z', { home }).sessions.length, 3);
  const r = I.parseSshConfig('Host bad\n HostName ho st;rm\nHost badport\n HostName h\n Port 99999\n', { home }); assert.strictEqual(r.sessions.length, 0); assert.strictEqual(r.skipped.length, 2);
});

const REG = `
HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings
    HostName    REG_SZ

HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Prod%20Server
    HostName    REG_SZ    prod.example.com
    PortNumber    REG_DWORD    0x16e
    Protocol    REG_SZ    ssh
    UserName    REG_SZ    root
    PublicKeyFile    REG_SZ    C:\\Users\\me\\keys\\prod.ppk
    AgentFwd    REG_DWORD    0x1
    PortForwardings    REG_SZ    L8080=localhost:80,R9000=127.0.0.1:3000,D1080=

HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Old%20Router
    HostName    REG_SZ    192.168.0.1
    Protocol    REG_SZ    telnet
    PortNumber    REG_DWORD    0x17

HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Console
    Protocol    REG_SZ    serial
    SerialLine    REG_SZ    COM3
    SerialSpeed    REG_DWORD    0x2580

HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Raw%20thing
    HostName    REG_SZ    x.example.com
    Protocol    REG_SZ    raw

HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Empty
    Protocol    REG_SZ    ssh
`;
t('PuTTY (Windows registry output): ssh, telnet and serial sessions, names decoded, defaults skipped', () => {
  const r = I.parsePutty(I.parsePuttyReg(REG)), p = by(r, 'Prod Server');
  assert.deepStrictEqual(r.sessions.map(s => s.name), ['Prod Server', 'Old Router', 'Console']);
  assert.strictEqual(p.host, 'prod.example.com'); assert.strictEqual(p.port, 366); assert.strictEqual(p.username, 'root'); assert.strictEqual(p.authType, 'key'); assert.strictEqual(p.keyPath, 'C:\\Users\\me\\keys\\prod.ppk'); assert.strictEqual(p.agentForward, true);
  assert.deepStrictEqual(p.tunnels, [{ type: 'L', lport: 8080, rhost: 'localhost', rport: 80 }, { type: 'R', bport: 9000, lhost: '127.0.0.1', lport: 3000 }, { type: 'D', lport: 1080 }]);
  const o = by(r, 'Old Router'); assert.strictEqual(o.type, 'telnet'); assert.strictEqual(o.port, 23); assert.strictEqual(o.host, '192.168.0.1');
  const c = by(r, 'Console'); assert.strictEqual(c.type, 'serial'); assert.strictEqual(c.host, 'COM3'); assert.strictEqual(c.port, 9600);
  assert.ok(r.skipped.some(x => x.name === 'Raw thing' && /raw/.test(x.why))); assert.ok(r.skipped.some(x => x.name === 'Empty' && /host/.test(x.why)));
});
t('PuTTY (Linux and macOS ~/.putty/sessions files)', () => {
  const r = I.parsePutty([I.parsePuttyFile('My%20Box', 'HostName=box.example.com\nPortNumber=2022\nProtocol=ssh\nUserName=me\nPublicKeyFile=/home/me/.ssh/id_rsa\n')]);
  assert.strictEqual(r.sessions[0].name, 'My Box'); assert.strictEqual(r.sessions[0].port, 2022); assert.strictEqual(r.sessions[0].keyPath, '/home/me/.ssh/id_rsa');
});

const MOBA = `[Bookmarks]
SubRep=
ImgNum=42
Plain SSH=#109#0%srv1.example.com%22%alice%%-1%-1%%%%%0%0%0%%%-1%0%0%0%%1080%%0%0%1#MobaFont%10%0%0%-1%15%236,236,236%30,30,30%180,180,192%0%-1%0%%xterm%-1%-1%_Std_Colors_0_%80%24%0%1%-1%<none>%%0%1%-1#0# #-1
Empty port=#109#0%srv2.example.com%%bob%%-1%-1
[Bookmarks_1]
SubRep=Production\\Web
ImgNum=41
Web server=#109#0%web.example.com%2200%deploy%
Windows box=#91#4%rdp.example.com%3390%administrator%%-1%
Camera=#128#5%192.168.1.50%5901%%
Router=#98#1%192.168.1.1%23%%
Files=#130#6%ftp.example.com%21%ftpuser%
SFTP files=#140#7%sftp.example.com%22%sam%
Weird=#999#1%x.example.com%1%u%
No host=#109#0%%22%u%
[Misc]
Something=#109#0%ignored.example.com%22%u%
`;
t('MobaXterm: sessions by type, folders from SubRep, defaults for empty ports', () => {
  const r = I.parseMobaxterm(MOBA), g = n => by(r, n);
  assert.strictEqual(g('Plain SSH').host, 'srv1.example.com'); assert.strictEqual(g('Plain SSH').port, 22); assert.strictEqual(g('Plain SSH').username, 'alice'); assert.strictEqual(g('Plain SSH').type, 'ssh'); assert.strictEqual(g('Plain SSH').folder, 'MobaXterm');
  assert.strictEqual(g('Empty port').port, 22);
  assert.strictEqual(g('Web server').folder, 'MobaXterm / Production / Web'); assert.strictEqual(g('Web server').port, 2200);
  assert.deepStrictEqual([g('Windows box').type, g('Windows box').port], ['rdp', 3390]); assert.deepStrictEqual([g('Camera').type, g('Camera').port], ['vnc', 5901]); assert.deepStrictEqual([g('Router').type, g('Router').port], ['telnet', 23]);
  assert.deepStrictEqual([g('Files').type, g('Files').port], ['ftp', 21]); assert.deepStrictEqual([g('SFTP files').type, g('SFTP files').port], ['ssh', 22]);
  assert.ok(!g('Something'), 'only [Bookmarks...] sections are sessions');
  assert.ok(r.skipped.some(x => x.name === 'Weird' && /999/.test(x.why))); assert.ok(r.skipped.some(x => x.name === 'No host'));
});
t('MobaXterm files in UTF-16 are decoded', () => { const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('[Bookmarks]\r\nA=#109#0%h.example.com%22%u%\r\n', 'utf16le')]); assert.strictEqual(I.parseMobaxterm(I.decodeText(u16)).sessions[0].host, 'h.example.com'); assert.strictEqual(I.decodeText(Buffer.from('\uFEFFabc')), 'abc'); });

t('everything an importer produces goes through the normal import rules (whitelist, ids, jump re-pointing, risky flags)', () => {
  const r = I.parseSshConfig(CFG, { home }); let id = 0;
  const out = SIO.normalizeImport(r.sessions, { keepRisky: true, newId: () => 'n' + (++id) });
  const db = out.find(s => s.name === 'db'), bastion = out.find(s => s.name === 'bastion'); assert.strictEqual(db.jump, bastion.id); assert.ok(db.id.startsWith('n'));
  assert.ok(SIO.riskyCount(r.sessions) >= 2, 'forwards, agent forwarding and X11 make an imported file "risky"');
  const safe = SIO.normalizeImport(r.sessions, { keepRisky: false, newId: () => 'z' + (++id) }); assert.ok(safe.every(s => !s.tunnels && !s.agentForward && !s.x11));
});
t('the PuTTY registry key is spelled right and is the one main.js queries (a lost backslash once made the import find nothing)', () => {
  assert.strictEqual(I.PUTTY_REG, 'HKCU\\Software\\SimonTatham\\PuTTY\\Sessions');
  const main = require('fs').readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'); assert.ok(main.includes("execFile('reg', ['query', IMP.PUTTY_REG, '/s']"), 'main.js must use IMP.PUTTY_REG');
  assert.ok(!/HKCU[^\\'"]*Software/.test(main), 'no hand-written registry path may be left in main.js');
});
console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : ''));
