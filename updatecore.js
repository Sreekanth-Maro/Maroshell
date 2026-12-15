// Downloads an update file and checks it against the published SHA-256 list before anyone runs it. No Electron in here, so tools/test-update.js can test it.
const fs = require('fs'), path = require('path');
async function downloadVerified(fetchFn, exeUrl, sumsUrl, dest, onProgress) {
  const crypto2 = require('crypto'); const { Readable } = require('stream'); const { pipeline } = require('stream/promises');
  const sumsRes = await fetchFn(sumsUrl); if (!sumsRes.ok) throw new Error('could not download SHA256SUMS.txt (' + sumsRes.status + ')');
  const sums = await sumsRes.text(); const name = path.basename(new URL(exeUrl).pathname);
  const line = sums.split(/\r?\n/).map(l => l.trim().split(/\s+\*?/)).find(p => p[1] === name); const want = line && line[0].toLowerCase();
  if (!want || !/^[0-9a-f]{64}$/.test(want)) throw new Error('no checksum published for ' + name);
  const res = await fetchFn(exeUrl); if (!res.ok || !res.body) throw new Error('download failed (' + res.status + ')');
  const total = Number(res.headers.get('content-length')) || 0; let got = 0; const hash = crypto2.createHash('sha256');
  const counter = new (require('stream').Transform)({ transform(chunk, _enc, cb) { got += chunk.length; hash.update(chunk); if (total && onProgress) onProgress(Math.min(100, Math.floor(got * 100 / total))); cb(null, chunk); } });
  try { fs.unlinkSync(dest); } catch {} // a leftover from an earlier attempt; the new file is created exclusively, so a planted link is never followed
  try { await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(dest, { flags: 'wx', mode: 0o700 })); } catch (e) { try { fs.unlinkSync(dest); } catch {} throw e; }
  if (hash.digest('hex') !== want) { try { fs.unlinkSync(dest); } catch {} throw new Error('checksum mismatch: the downloaded file is not the published installer, so it was deleted'); }
  return dest;
}

module.exports = { downloadVerified };
