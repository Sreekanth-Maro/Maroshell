// Tests for port-forward parsing (renderer/forwards.js) and the SOCKS5 server (socks.js): node tools/test-forwards.js
const net = require('net'); const assert = require('assert');
const F = require('../renderer/forwards.js'); const { socksServer, REP } = require('../socks.js');
let n = 0; const t = async (name, fn) => { try { await fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };
const ok = l => { const r = F.parse(l); assert.ok(r && r.t, l + ' -> ' + JSON.stringify(r)); return r.t; }, bad = l => { const r = F.parse(l); assert.ok(r && r.error, l + ' should be refused'); };

(async () => {
  await t('local forwards, with and without the L', () => { assert.deepStrictEqual(ok('8080:db.internal:5432'), { type: 'L', lport: 8080, rhost: 'db.internal', rport: 5432 }); assert.deepStrictEqual(ok('L 8080:127.0.0.1:80'), { type: 'L', lport: 8080, rhost: '127.0.0.1', rport: 80 }); assert.deepStrictEqual(ok('  8080:[::1]:80 '), { type: 'L', lport: 8080, rhost: '::1', rport: 80 }); });
  await t('remote forwards', () => { assert.deepStrictEqual(ok('R 9000:localhost:3000'), { type: 'R', bport: 9000, lhost: 'localhost', lport: 3000 }); assert.deepStrictEqual(ok('r 9000:192.168.1.5:22'), { type: 'R', bport: 9000, lhost: '192.168.1.5', lport: 22 }); });
  await t('SOCKS forwards', () => { assert.deepStrictEqual(ok('D 1080'), { type: 'D', lport: 1080 }); assert.deepStrictEqual(ok('D localhost:1080'), { type: 'D', lport: 1080 }); });
  await t('empty lines are skipped, wrong ones explained', () => { assert.strictEqual(F.parse('  '), null); for (const l of ['8080', '8080:host', 'x:host:80', '0:h:80', '70000:h:80', '8080:h:0', 'R 9000', 'R 9000:h', 'R 0:h:1', 'D', 'D x', 'D 0', 'D 0.0.0.0:1080', '8080:ho st:80', 'rm -rf /']) bad(l); });
  await t('format() gives the line back (round trip)', () => { for (const l of ['8080:db:5432', 'R 9000:localhost:3000', 'D 1080', '8080:[::1]:80']) assert.strictEqual(F.format(ok(l)), l); assert.strictEqual(F.format(ok('L 8080:h:80')), '8080:h:80'); });
  await t('normalize() cleans stored forwards, old ones without a type are local', () => {
    assert.deepStrictEqual(F.normalize({ lport: '8080', rhost: 'h', rport: 80 }), { type: 'L', lport: 8080, rhost: 'h', rport: 80 });
    assert.deepStrictEqual(F.normalize({ type: 'r', bport: 9000, lport: 3000 }), { type: 'R', bport: 9000, lhost: '127.0.0.1', lport: 3000 });
    assert.deepStrictEqual(F.normalize({ type: 'D', lport: 1080, extra: 'x' }), { type: 'D', lport: 1080 });
    for (const x of [null, 5, [], {}, { type: 'D' }, { type: 'R', bport: 1 }, { lport: 1, rhost: 'a b', rport: 2 }, { lport: 99999, rhost: 'h', rport: 1 }]) assert.strictEqual(F.normalize(x), null, JSON.stringify(x));
  });

  // ---- SOCKS5 server against a real echo server
  const echo = net.createServer(c => c.on('data', d => c.write(Buffer.concat([Buffer.from('ECHO:'), d])))); await new Promise(r => echo.listen(0, '127.0.0.1', r)); const eport = echo.address().port;
  const seen = []; const connect = (host, port, cb) => { seen.push(host + ':' + port); if (host === 'refused.test') return cb(new Error('Connection refused')); if (host === 'gone.test') return cb(new Error('getaddrinfo ENOTFOUND')); const s = net.connect({ host: host === 'echo.test' ? '127.0.0.1' : host, port: port === 9 ? eport : port }, () => cb(null, s)); s.on('error', e => cb(e)); };
  const srv = socksServer(0, connect); await new Promise(r => srv.on('listening', r)); const sp = srv.address().port;
  const talk = (steps) => new Promise((res, rej) => { const c = net.connect(sp, '127.0.0.1'); const got = []; let i = 0; c.on('data', d => { got.push(d); if (i < steps.length) { const s = steps[i++]; if (s) c.write(s); } }); c.on('error', rej); c.on('close', () => res(Buffer.concat(got))); c.write(steps[i++]); setTimeout(() => { c.destroy(); }, 1500); });
  const req = (atyp, addr, port) => Buffer.concat([Buffer.from([5, 1, 0, atyp]), addr, Buffer.from([port >> 8, port & 255])]);
  const dom = n => Buffer.concat([Buffer.from([n.length]), Buffer.from(n)]);
  await t('a SOCKS5 CONNECT by host name reaches the target and data flows both ways', async () => {
    const c = net.connect(sp, '127.0.0.1'); const chunks = []; c.on('data', d => chunks.push(d));
    c.write(Buffer.from([5, 1, 0])); await new Promise(r => setTimeout(r, 100)); c.write(req(3, dom('echo.test'), 9)); await new Promise(r => setTimeout(r, 300)); c.write('hello'); await new Promise(r => setTimeout(r, 300));
    const all = Buffer.concat(chunks); assert.deepStrictEqual([...all.subarray(0, 2)], [5, 0]); assert.deepStrictEqual([...all.subarray(2, 4)], [5, REP.ok]); assert.ok(all.toString().endsWith('ECHO:hello'), all.toString('latin1')); assert.ok(seen.includes('echo.test:9')); c.destroy();
  });
  await t('IPv4 address requests work, and bytes sent right behind the request are not lost', async () => {
    const c = net.connect(sp, '127.0.0.1'); const chunks = []; c.on('data', d => chunks.push(d));
    c.write(Buffer.concat([Buffer.from([5, 1, 0]), req(1, Buffer.from([127, 0, 0, 1]), eport), Buffer.from('early')])); await new Promise(r => setTimeout(r, 500));
    assert.ok(Buffer.concat(chunks).toString('latin1').endsWith('ECHO:early'), Buffer.concat(chunks).toString('latin1')); assert.ok(seen.includes('127.0.0.1:' + eport)); c.destroy();
  });
  await t('IPv6 requests are passed on as text', async () => { const before = seen.length; await talk([Buffer.from([5, 1, 0]), req(4, Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), 80)]); assert.ok(seen.slice(before).some(x => x.startsWith('0:0:0:0:0:0:0:1:'))); });
  await t('a refused target is answered "connection refused", an unknown name "host unreachable"', async () => {
    let r = await talk([Buffer.from([5, 1, 0]), req(3, dom('refused.test'), 80)]); assert.strictEqual(r[3], REP.refused);
    r = await talk([Buffer.from([5, 1, 0]), req(3, dom('gone.test'), 80)]); assert.strictEqual(r[3], REP.hostUnreachable);
  });
  await t('only CONNECT is supported (BIND / UDP are refused with "command not supported")', async () => { const r = await talk([Buffer.from([5, 1, 0]), Buffer.concat([Buffer.from([5, 2, 0, 3]), dom('x'), Buffer.from([0, 80])])]); assert.strictEqual(r[3], REP.badCmd); });
  await t('a client that does not offer "no authentication" is turned away', async () => { const r = await talk([Buffer.from([5, 1, 2])]); assert.deepStrictEqual([...r.subarray(0, 2)], [5, 0xff]); });
  await t('garbage, SOCKS4 and oversized handshakes are dropped without a reply or a crash', async () => { for (const junk of [Buffer.from('GET / HTTP/1.1\r\n\r\n'), Buffer.from([4, 1, 0, 80, 127, 0, 0, 1, 0]), Buffer.alloc(4000, 5)]) { const r = await talk([junk]); assert.ok(r.length === 0, r.toString('hex').slice(0, 20)); } });
  await t('the server keeps working after all of that', async () => { const r = await talk([Buffer.from([5, 1, 0]), req(1, Buffer.from([127, 0, 0, 1]), eport)]); assert.deepStrictEqual([...r.subarray(0, 4)], [5, 0, 5, 0]); });
  await t('it listens on the loopback only', () => { assert.strictEqual(srv.address().address, '127.0.0.1'); });
  console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : '')); srv.close(); echo.close(); setTimeout(() => process.exit(process.exitCode || 0), 100);
})();
