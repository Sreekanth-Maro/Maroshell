// FTP folder download against a hostile server: node tools/test-ftp.js
// A server (or anyone who can change what it reports) must not be able to make a download write outside the folder you chose.
const fs = require('fs'), os = require('os'), path = require('path'); const assert = require('assert');
const { ftpFiles } = require('../filebackends.js');
let n = 0; const t = async (name, fn) => { try { await fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };
const rejects = async fn => { try { await fn(); return null; } catch (e) { return e; } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-ftp-'));
// a fake basic-ftp client: `tree` maps a folder to what the server says it contains
const fake = tree => ({ log: [], closed: false, ftp: {}, trackProgress() {}, async size() { return 5; }, async list(dir) { return tree[dir] || []; }, async downloadTo(dest, remote) { this.log.push(remote); fs.writeFileSync(dest, 'DATA:' + remote); }, async pwd() { return '/'; } });
const f = n => ({ name: n, isDirectory: false, isSymbolicLink: false }), d = n => ({ name: n, isDirectory: true, isSymbolicLink: false }), l = n => ({ name: n, isDirectory: false, isSymbolicLink: true });
const dest = name => { const p = path.join(tmp, name); fs.mkdirSync(p, { recursive: true }); return p; };
(async () => {
  await t('a normal folder tree comes down, links are skipped', async () => {
    const c = fake({ '/r': [f('a.txt'), d('sub'), l('lnk'), f('.'), f('..')], '/r/sub': [f('b.txt')] }), out = dest('ok');
    await ftpFiles(c).download([{ name: 'r', path: '/r', dir: true }], out);
    assert.strictEqual(fs.readFileSync(path.join(out, 'r', 'a.txt'), 'utf8'), 'DATA:/r/a.txt'); assert.strictEqual(fs.readFileSync(path.join(out, 'r', 'sub', 'b.txt'), 'utf8'), 'DATA:/r/sub/b.txt');
    assert.ok(!fs.existsSync(path.join(out, 'r', 'lnk')));
  });
  for (const bad of ['../evil.txt', 'a/b', 'a\\b', 'C:evil', '']) await t(`a server-reported name ${JSON.stringify(bad)} is refused and nothing is written outside the folder`, async () => {
    const out = dest('hostile-' + Math.random().toString(36).slice(2)), outside = path.join(path.dirname(out), 'evil.txt');
    const c = fake({ '/r': [f(bad)] }); const e = await rejects(() => ftpFiles(c).download([{ name: 'r', path: '/r', dir: true }], out));
    assert.ok(e && /unsafe/i.test(e.message), e && e.message); assert.ok(!fs.existsSync(outside)); assert.deepStrictEqual(c.log, []);
  });
  await t('"." and ".." entries are skipped, not followed', async () => {
    const c = fake({ '/r': [f('..'), d('..'), f('.')] }), out = dest('dots'); await ftpFiles(c).download([{ name: 'r', path: '/r', dir: true }], out); assert.deepStrictEqual(c.log, []); assert.deepStrictEqual(fs.readdirSync(path.join(out, 'r')), []);
  });
  await t('a folder tree that never ends is stopped', async () => {
    const tree = new Proxy({}, { get: (_t, k) => typeof k === 'string' ? [d('x')] : undefined });
    const e = await rejects(() => ftpFiles(fake(tree)).download([{ name: 'r', path: '/r', dir: true }], dest('deep'))); assert.ok(e && /too deeply/.test(e.message));
  });
  await t('line breaks in any path are refused before anything is sent', async () => {
    const c = fake({}), F = ftpFiles(c); c.send = async () => { throw new Error('SENT'); }; c.rename = c.remove = c.removeDir = async () => { throw new Error('SENT'); };
    for (const fn of [() => F.mkdir('/a\nDELE /b'), () => F.rename('/a\r\nX', '/b'), () => F.rename('/a', '/b\nX'), () => F.del('/a\nX', false), () => F.del('/a\nX', true), () => F.list('/a\nX'), () => F.read('/a\nX'), () => F.write('/a\nX', Buffer.from('x'), null), () => F.upload('/a\nX', [])]) {
      const e = await rejects(fn); assert.ok(e && /line break/.test(e.message), e && e.message);
    }
  });
  console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : '')); fs.rmSync(tmp, { recursive: true, force: true });
})();
