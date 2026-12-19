// Downloads an update file and checks it against the published SHA-256 list before anyone runs it. No Electron in here, so tools/test-update.js can test it.
const fs = require('fs'), path = require('path');
// opts.publicKey (base64 SPKI of an Ed25519 key) + opts.sigUrl: the checksum list must carry a valid signature from the MaroShell release key, so a
// release that was tampered with after the fact (installer and checksum list swapped together) is refused. opts.onHash gets the verified SHA-256.
async function downloadVerified(fetchFn, exeUrl, sumsUrl, dest, onProgress, opts = {}) {
  const crypto2 = require('crypto'); const { Readable } = require('stream'); const { pipeline } = require('stream/promises');
  const sumsRes = await fetchFn(sumsUrl); if (!sumsRes.ok) throw new Error('could not download SHA256SUMS.txt (' + sumsRes.status + ')');
  const sumsBuf = Buffer.from(await sumsRes.arrayBuffer());
  if (opts.publicKey) {
    if (!opts.sigUrl) throw new Error('this release has no signature for its checksum list, so it was not installed');
    const sigRes = await fetchFn(opts.sigUrl); if (!sigRes.ok) throw new Error('could not download the checksum signature (' + sigRes.status + ')');
    let good = false;
    try { good = crypto2.verify(null, sumsBuf, crypto2.createPublicKey({ key: Buffer.from(opts.publicKey, 'base64'), format: 'der', type: 'spki' }), Buffer.from((await sigRes.text()).trim(), 'base64')); } catch {}
    if (!good) throw new Error('the checksum list is not signed by the MaroShell release key, so nothing was installed');
  }
  const sums = sumsBuf.toString('utf8'); const name = path.basename(new URL(exeUrl).pathname);
  const line = sums.split(/\r?\n/).map(l => l.trim().split(/\s+\*?/)).find(p => p[1] === name); const want = line && line[0].toLowerCase();
  if (!want || !/^[0-9a-f]{64}$/.test(want)) throw new Error('no checksum published for ' + name);
  const res = await fetchFn(exeUrl); if (!res.ok || !res.body) throw new Error('download failed (' + res.status + ')');
  const total = Number(res.headers.get('content-length')) || 0; let got = 0; const hash = crypto2.createHash('sha256');
  const counter = new (require('stream').Transform)({ transform(chunk, _enc, cb) { got += chunk.length; hash.update(chunk); if (total && onProgress) onProgress(Math.min(100, Math.floor(got * 100 / total))); cb(null, chunk); } });
  try { fs.unlinkSync(dest); } catch {} // a leftover from an earlier attempt; the new file is created exclusively, so a planted link is never followed
  try { await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(dest, { flags: 'wx', mode: 0o700 })); } catch (e) { try { fs.unlinkSync(dest); } catch {} throw e; }
  if (hash.digest('hex') !== want) { try { fs.unlinkSync(dest); } catch {} throw new Error('checksum mismatch: the downloaded file is not the published installer, so it was deleted'); }
  if (opts.onHash) opts.onHash(want);
  return dest;
}
// SHA-256 of a file on disk (to re-check a downloaded update right before it replaces the running program).
const sha256File = f => new Promise((res, rej) => { const h = require('crypto').createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });

module.exports = { downloadVerified, sha256File };
