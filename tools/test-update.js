// Unit tests for the update download + checksum check (updatecore.js), against a local HTTP server: node tools/test-update.js
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'); const assert = require('assert');
const { downloadVerified } = require('../updatecore.js');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
let n = 0; const t = async (name, fn) => { try { await fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };
const rejects = async fn => { try { await fn(); return null; } catch (e) { return e; } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-upd-'));
const GOOD = crypto.randomBytes(3 * 1024 * 1024), OTHER = crypto.randomBytes(1000);
let sums = '', sig = null;
const KP = crypto.generateKeyPairSync('ed25519'), PUB = KP.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), OTHERKP = crypto.generateKeyPairSync('ed25519');
const signWith = (kp, text) => crypto.sign(null, Buffer.from(text), kp.privateKey).toString('base64');
const server = http.createServer((req, res) => {
  if (req.url === '/SHA256SUMS.txt') { if (sums === null) { res.statusCode = 404; return res.end('no'); } return res.end(sums); }
  if (req.url === '/SHA256SUMS.txt.sig') { if (sig === null) { res.statusCode = 404; return res.end('no'); } return res.end(sig); }
  if (req.url === '/App-1.0.exe') { res.setHeader('content-length', GOOD.length); return res.end(GOOD); }
  if (req.url === '/Trunc-1.0.exe') { res.setHeader('content-length', GOOD.length); res.write(GOOD.subarray(0, 100000)); return setTimeout(() => res.destroy(), 50); }
  res.statusCode = 404; res.end('missing');
}).listen(0, '127.0.0.1', async () => {
  const base = 'http://127.0.0.1:' + server.address().port, f = fetch;
  const dl = (name, dest, prog) => downloadVerified(f, `${base}/${name}`, `${base}/SHA256SUMS.txt`, dest, prog);
  await t('a file that matches its published checksum is accepted and progress reaches 100', async () => { sums = `${sha(GOOD)}  App-1.0.exe\n`; const d = path.join(tmp, 'a.exe'); let last = 0; await dl('App-1.0.exe', d, p => { last = p; }); assert.ok(fs.readFileSync(d).equals(GOOD)); assert.strictEqual(last, 100); });
  await t('"hash *name" (binary mode) and upper-case hashes are accepted', async () => { sums = `${sha(GOOD).toUpperCase()} *App-1.0.exe\r\n`; const d = path.join(tmp, 'b.exe'); await dl('App-1.0.exe', d); assert.ok(fs.existsSync(d)); });
  await t('a wrong checksum is rejected and the file is deleted', async () => { sums = `${sha(OTHER)}  App-1.0.exe\n`; const d = path.join(tmp, 'c.exe'); const e = await rejects(() => dl('App-1.0.exe', d)); assert.ok(e && /checksum mismatch/.test(e.message), e && e.message); assert.ok(!fs.existsSync(d)); });
  await t('no checksum line for the file is rejected', async () => { sums = `${sha(GOOD)}  Different-1.0.exe\n`; const e = await rejects(() => dl('App-1.0.exe', path.join(tmp, 'd.exe'))); assert.ok(e && /no checksum/.test(e.message)); assert.ok(!fs.existsSync(path.join(tmp, 'd.exe'))); });
  await t('a malformed checksum (63 characters) is rejected', async () => { sums = `${sha(GOOD).slice(1)}  App-1.0.exe\n`; const e = await rejects(() => dl('App-1.0.exe', path.join(tmp, 'e.exe'))); assert.ok(e && /no checksum/.test(e.message)); });
  await t('a missing SHA256SUMS.txt is rejected before anything is downloaded', async () => { sums = null; const d = path.join(tmp, 'f.exe'); const e = await rejects(() => dl('App-1.0.exe', d)); assert.ok(e && /SHA256SUMS/.test(e.message)); assert.ok(!fs.existsSync(d)); });
  await t('a 404 for the file itself is reported', async () => { sums = `${sha(GOOD)}  Nope-1.0.exe\n`; const e = await rejects(() => dl('Nope-1.0.exe', path.join(tmp, 'g.exe'))); assert.ok(e && /download failed/.test(e.message), e && e.message); });
  await t('a download cut off half way is an error and leaves no file', async () => { sums = `${sha(GOOD)}  Trunc-1.0.exe\n`; const d = path.join(tmp, 'h.exe'); const e = await rejects(() => dl('Trunc-1.0.exe', d)); assert.ok(e, 'should fail'); assert.ok(!fs.existsSync(d)); });
  await t('a leftover file from an earlier attempt is replaced', async () => { sums = `${sha(GOOD)}  App-1.0.exe\n`; const d = path.join(tmp, 'i.exe'); fs.writeFileSync(d, 'old junk'); await dl('App-1.0.exe', d); assert.ok(fs.readFileSync(d).equals(GOOD)); });
  if (process.platform !== 'win32') await t('a symlink planted at the destination is replaced, never followed', async () => {
    sums = `${sha(GOOD)}  App-1.0.exe\n`; const victim = path.join(tmp, 'victim.txt'); fs.writeFileSync(victim, 'DO NOT TOUCH'); const d = path.join(tmp, 'j.exe'); fs.symlinkSync(victim, d);
    await dl('App-1.0.exe', d); assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'DO NOT TOUCH'); assert.ok(!fs.lstatSync(d).isSymbolicLink()); assert.ok(fs.readFileSync(d).equals(GOOD));
  });
  await t('the new file is created without being group/world accessible', async () => { if (process.platform === 'win32') return; sums = `${sha(GOOD)}  App-1.0.exe\n`; const d = path.join(tmp, 'k.exe'); await dl('App-1.0.exe', d); assert.strictEqual(fs.statSync(d).mode & 0o077, 0); });
  const dls = (name, dest, extra) => downloadVerified(f, `${base}/${name}`, `${base}/SHA256SUMS.txt`, dest, null, { publicKey: PUB, sigUrl: `${base}/SHA256SUMS.txt.sig`, ...extra });
  await t('a checksum list signed by the release key is accepted and the verified hash is reported', async () => { sums = `${sha(GOOD)}  App-1.0.exe\n`; sig = signWith(KP, sums); let h = ''; await dls('App-1.0.exe', path.join(tmp, 'l.exe'), { onHash: x => { h = x; } }); assert.strictEqual(h, sha(GOOD)); });
  await t('a checksum list signed by another key is rejected before the download', async () => { sums = `${sha(GOOD)}  App-1.0.exe\n`; sig = signWith(OTHERKP, sums); const d = path.join(tmp, 'm.exe'); const e = await rejects(() => dls('App-1.0.exe', d)); assert.ok(e && /not signed/.test(e.message) && !fs.existsSync(d), e && e.message); });
  await t('a checksum list changed after signing is rejected', async () => { const signed = `${sha(GOOD)}  App-1.0.exe\n`; sig = signWith(KP, signed); sums = `${sha(OTHER)}  App-1.0.exe\n`; const e = await rejects(() => dls('App-1.0.exe', path.join(tmp, 'n.exe'))); assert.ok(e && /not signed/.test(e.message)); });
  await t('a missing signature file is rejected', async () => { sums = `${sha(GOOD)}  App-1.0.exe\n`; sig = null; const e = await rejects(() => dls('App-1.0.exe', path.join(tmp, 'o.exe'))); assert.ok(e && /signature/.test(e.message)); });
  await t('a garbage signature is rejected', async () => { sums = `${sha(GOOD)}  App-1.0.exe\n`; sig = 'not-a-signature'; const e = await rejects(() => dls('App-1.0.exe', path.join(tmp, 'p.exe'))); assert.ok(e && /not signed/.test(e.message)); });
  await t('a release with no signature URL is refused when a key is required', async () => { sums = `${sha(GOOD)}  App-1.0.exe\n`; const e = await rejects(() => dls('App-1.0.exe', path.join(tmp, 'q.exe'), { sigUrl: '' })); assert.ok(e && /no signature/.test(e.message)); });
  console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : '')); server.close(); fs.rmSync(tmp, { recursive: true, force: true });
});
