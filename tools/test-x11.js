// Tests for X11 forwarding (x11.js). Runs a real ssh2 server that forwards X11 to a real ssh2 client, with a fake X server on this computer:
// node tools/test-x11.js
const net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'); const assert = require('assert');
const { Client, Server } = require('ssh2');
const X = require('../x11.js');
let n = 0; const t = async (name, fn) => { try { await fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad = k => (4 - (k % 4)) % 4;
// what an X client sends first: byte order, version 11.0, authorisation name and data
const setup = (cookie, { le = true, name = 'MIT-MAGIC-COOKIE-1' } = {}) => {
  const nm = Buffer.from(name), w = (b, v, o) => le ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o);
  const b = Buffer.alloc(12 + nm.length + pad(nm.length) + cookie.length + pad(cookie.length)); b[0] = le ? 0x6c : 0x42; w(b, 11, 2); w(b, 0, 4); w(b, nm.length, 6); w(b, cookie.length, 8);
  nm.copy(b, 12); cookie.copy(b, 12 + nm.length + pad(nm.length)); return b;
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-x11-'));

(async () => {
  const FAKE = crypto.randomBytes(16), REAL = crypto.randomBytes(16);

  // ---- pure functions
  await t('display strings are understood', () => {
    assert.deepStrictEqual(X.parseDisplay(':0', false), { socket: '/tmp/.X11-unix/X0', num: 0, screen: 0 });
    assert.deepStrictEqual(X.parseDisplay(':12.1', false), { socket: '/tmp/.X11-unix/X12', num: 12, screen: 1 });
    assert.deepStrictEqual(X.parseDisplay('localhost:10.0', false), { host: 'localhost', port: 6010, num: 10, screen: 0 });
    assert.deepStrictEqual(X.parseDisplay('', true), { host: '127.0.0.1', port: 6000, num: 0, screen: 0 });
    assert.deepStrictEqual(X.parseDisplay(':1', true), { host: '127.0.0.1', port: 6001, num: 1, screen: 0 });
  });
  await t('XQuartz-style displays (a socket path) are understood on macOS and Linux, never on Windows', () => {
    assert.deepStrictEqual(X.parseDisplay('/private/tmp/com.apple.launchd.AbC123/org.xquartz:0', false), { socket: '/private/tmp/com.apple.launchd.AbC123/org.xquartz', num: 0, screen: 0 });
    assert.deepStrictEqual(X.parseDisplay('/tmp/x y/X1:1.2', false), { socket: '/tmp/x y/X1', num: 1, screen: 2 });
    assert.strictEqual(X.parseDisplay('/tmp/../etc/x:0', false), null); assert.strictEqual(X.parseDisplay('/tmp/x:0', true), null);
  });
  await t('garbage display strings are refused', () => { for (const d of ['x', 'host', ':', ':a', 'a b:0', ':0;rm', '../x:0', '::0', ':1000']) assert.strictEqual(X.parseDisplay(d, false), null, d); });

  const xa = (family, addr, num, name, data) => { const s = x => { const b = Buffer.from(x, 'latin1'), l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); }; const f = Buffer.alloc(2); f.writeUInt16BE(family); const dl = Buffer.alloc(2); dl.writeUInt16BE(data.length); return Buffer.concat([f, s(addr), s(num), s(name), dl, data]); };
  await t('the real cookie is read from the Xauthority file (right display, preferring this host)', () => {
    const other = crypto.randomBytes(16), mine = crypto.randomBytes(16), file = path.join(tmp, 'xa');
    fs.writeFileSync(file, Buffer.concat([xa(256, 'otherhost', '0', 'MIT-MAGIC-COOKIE-1', other), xa(256, 'myhost', '0', 'MIT-MAGIC-COOKIE-1', mine), xa(256, 'myhost', '1', 'MIT-MAGIC-COOKIE-1', other), xa(256, 'myhost', '0', 'XDM-AUTHORIZATION-1', other)]));
    assert.ok(X.readCookie({ num: 0 }, { XAUTHORITY: file }, 'myhost').equals(mine));
    assert.ok(X.readCookie({ num: 1 }, { XAUTHORITY: file }, 'myhost').equals(other));
    assert.strictEqual(X.readCookie({ num: 5 }, { XAUTHORITY: file }, 'myhost'), null);
  });
  await t('a missing or damaged Xauthority file gives no cookie instead of an error', () => {
    assert.strictEqual(X.readCookie({ num: 0 }, { XAUTHORITY: path.join(tmp, 'nope') }, 'h'), null);
    const bad = path.join(tmp, 'bad'); fs.writeFileSync(bad, Buffer.from([0, 0xff, 0xff, 1, 2])); assert.strictEqual(X.readCookie({ num: 0 }, { XAUTHORITY: bad }, 'h'), null);
  });
  await t('setup packet: the fake cookie is replaced by the real one, both byte orders, extra bytes kept', () => {
    for (const le of [true, false]) { const p = Buffer.concat([setup(FAKE, { le }), Buffer.from('EXTRA')]), o = X.fixSetup(p, FAKE, REAL); assert.ok(o.equals(Buffer.concat([setup(REAL, { le }), Buffer.from('EXTRA')]))); }
  });
  await t('setup packet: without a real cookie the authorisation is removed', () => { const o = X.fixSetup(setup(FAKE), FAKE, null); assert.strictEqual(o.length, 12); assert.strictEqual(o.readUInt16LE(6), 0); assert.strictEqual(o.readUInt16LE(8), 0); });
  await t('setup packet: an incomplete one asks for more, a wrong or missing cookie is refused', () => {
    const p = setup(FAKE); assert.strictEqual(X.fixSetup(p.subarray(0, 5), FAKE, REAL), null); assert.strictEqual(X.fixSetup(p.subarray(0, p.length - 1), FAKE, REAL), null);
    assert.strictEqual(X.fixSetup(setup(crypto.randomBytes(16)), FAKE, REAL), false);
    assert.strictEqual(X.fixSetup(setup(Buffer.alloc(0), { name: '' }), FAKE, REAL), false);
    assert.strictEqual(X.fixSetup(setup(FAKE, { name: 'XDM-AUTHORIZATION-1' }), FAKE, REAL), false);
    assert.strictEqual(X.fixSetup(Buffer.from('GET / HTTP/1.1\r\n\r\n'), FAKE, REAL), false);
    const huge = setup(FAKE); huge.writeUInt16LE(60000, 8); assert.strictEqual(X.fixSetup(huge, FAKE, REAL), false);
  });

  // ---- end to end: ssh2 server (the "remote host") -> ssh2 client -> forwarder -> fake local X server
  const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  let seen = null;                   // what the server told us in its x11 request
  let sendFromServer = null;         // started per test: open an X11 channel from the "remote" side with these bytes
  const srv = new Server({ hostKeys: [hostKey] }, c => {
    c.on('authentication', ctx => ctx.accept());
    c.on('ready', () => {
      c.on('session', accept => {
        const s = accept();
        s.on('pty', acc => acc()); s.on('env', acc => acc && acc());
        s.on("x11", (acc, _rej, info) => { seen = info; acc(); });
        s.on('shell', acc => { acc(); sendFromServer = (bytes) => new Promise(res => c.x11('127.0.0.1', 4321, (err, ch) => { if (err) return res({ err }); const got = []; ch.on('data', d => got.push(d)); const fin = () => res({ ch, got: Buffer.concat(got) }); ch.on('close', fin); ch.on('end', () => { try { ch.close(); } catch {} }); ch.write(bytes); setTimeout(fin, 600); })); });
      });
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));

  const fakeXServer = () => new Promise(res => { const got = []; const s = net.createServer(c => { c.on('data', d => { got.push(d); c.write(Buffer.from('REPLY-FROM-X')); }); c.on('error', () => {}); }); s.listen(0, '127.0.0.1', () => res({ s, got, port: s.address().port })); });
  const session = async ({ disp, real, cookieHex = FAKE.toString('hex'), warn = () => {} }) => {
    const c = new Client(); sendFromServer = null; seen = null;
    c.on('x11', X.forwarder({ disp, fakeCookie: FAKE, real, warn }));
    await new Promise((res, rej) => { c.on('ready', res); c.on('error', rej); c.connect({ host: '127.0.0.1', port: srv.address().port, username: 'u', password: 'p' }); });
    await new Promise((res, rej) => c.shell({ term: 'xterm' }, { x11: { single: false, screen: 0, protocol: 'MIT-MAGIC-COOKIE-1', cookie: cookieHex } }, (e, st) => e ? rej(e) : res(st)));
    for (let i = 0; i < 50 && !sendFromServer; i++) await sleep(20);
    return c;
  };

  await t('the server is asked to forward X11 with our throw-away cookie, never the real one', async () => {
    const x = await fakeXServer(); const c = await session({ disp: { host: '127.0.0.1', port: x.port, num: 0 }, real: REAL });
    assert.ok(seen && String(seen.cookie) === FAKE.toString("hex") && String(seen.cookie) !== REAL.toString("hex")); c.end(); x.s.close();
  });
  await t('a program on the server reaches the local X server, with the real cookie and a reply coming back', async () => {
    const x = await fakeXServer(); const c = await session({ disp: { host: '127.0.0.1', port: x.port, num: 0 }, real: REAL });
    const r = await sendFromServer(setup(FAKE)); assert.ok(!r.err, r.err && r.err.message);
    assert.ok(Buffer.concat(x.got).equals(setup(REAL)), 'the local X server must receive the real cookie');
    assert.strictEqual(r.got.toString(), 'REPLY-FROM-X'); c.end(); x.s.close();
  });
  await t('the setup split across several packets still works', async () => {
    const x = await fakeXServer(); const c = await session({ disp: { host: '127.0.0.1', port: x.port, num: 0 }, real: REAL });
    const p = setup(FAKE); const r = await new Promise(res => c._sock && sendFromServer(Buffer.alloc(0)).then(res)); // channel opened with nothing yet
    r.ch.write(p.subarray(0, 7)); await sleep(100); r.ch.write(p.subarray(7)); await sleep(300);
    assert.ok(Buffer.concat(x.got).equals(setup(REAL))); c.end(); x.s.close();
  });
  await t('a connection with the wrong cookie is refused and nothing reaches the local X server', async () => {
    const x = await fakeXServer(); const warns = []; const c = await session({ disp: { host: '127.0.0.1', port: x.port, num: 0 }, real: REAL, warn: w => warns.push(w) });
    const r = await sendFromServer(setup(crypto.randomBytes(16))); await sleep(200);
    assert.strictEqual(Buffer.concat(x.got).length, 0); assert.strictEqual(r.got.length, 0); assert.ok(warns.some(w => /cookie/.test(w)), warns.join('|')); c.end(); x.s.close();
  });
  await t('with no real cookie the local X server gets a setup without authorisation', async () => {
    const x = await fakeXServer(); const c = await session({ disp: { host: '127.0.0.1', port: x.port, num: 0 }, real: null });
    await sendFromServer(setup(FAKE)); assert.strictEqual(Buffer.concat(x.got).length, 12); c.end(); x.s.close();
  });
  await t('when the local X server is not running the server is told no, once, with a hint', async () => {
    const dead = await fakeXServer(); const port = dead.port; await new Promise(r => dead.s.close(r)); const warns = [];
    const c = await session({ disp: { host: '127.0.0.1', port, num: 0 }, real: REAL, warn: w => warns.push(w) });
    const a = await sendFromServer(setup(FAKE)); const b = await sendFromServer(setup(FAKE));
    assert.ok(a.err && b.err); assert.strictEqual(warns.length, 1); assert.ok(/X server/.test(warns[0])); c.end();
  });
  await t('a client that never sends its setup is dropped', async () => {
    const x = await fakeXServer(); const c = await session({ disp: { host: '127.0.0.1', port: x.port, num: 0 }, real: REAL });
    const r = await sendFromServer(Buffer.from('l')); assert.strictEqual(Buffer.concat(x.got).length, 0); c.end(); x.s.close(); void r;
  });

  console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : '')); srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(process.exitCode || 0), 200);
})();
