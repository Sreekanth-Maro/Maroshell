#!/usr/bin/env node
// Gives the current release its macOS downloads, so every release has the same files for Windows, Linux and macOS.
//   npm run release:mac            (after the "Build & release" workflow has published v<version>)
// What it does, in order:
//   1. waits for the release v<version> (made by the workflow from Windows + Linux) to exist, with its SHA256SUMS.txt
//   2. builds MaroShell-<version>-mac-arm64.zip and -mac-x64.zip   (tools/build-mac-zip.py; the Apple Silicon one includes FreeRDP when
//      dist-local/freerdp-mac-arm64.tar.gz exists, made by tools/build-freerdp-mac.sh on a Mac)
//   3. uploads them, rewrites SHA256SUMS.txt (the Windows and Linux lines stay, the macOS lines are replaced), signs it with the release key
//   4. downloads everything again and checks the signature and the checksums, like a user's app does
// Options:  --no-build   use the zips already in dist-local/mac      --dry-run   build and check, upload nothing
//           --verify-only   change nothing, just check what is on GitHub for this version (signature, checksums, all five downloads)      --wait <minutes>  (default 25)
// The release key: $MARO_SIGNING_KEY, or ~/maroshell-update-signing.key (the same private key that is the CI secret UPDATE_SIGNING_KEY).
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), args = process.argv.slice(2), has = f => args.includes(f);
const pkg = require('../package.json'), VER = pkg.version, TAG = 'v' + VER;
const REPO = (/github\.com[/:]([^/]+\/[^/.]+)/.exec(pkg.repository && pkg.repository.url || '') || [])[1] || 'Sreekanth-Maro/Maroshell';
const OUT = path.join(ROOT, 'dist-local', 'mac'), NAMES = ['arm64', 'x64'].map(a => `MaroShell-${VER}-mac-${a}.zip`);
const say = m => console.log(m), die = m => { console.error('\nSTOPPED: ' + m); process.exit(1); };
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const pubKey = () => { const m = /const UPDATE_PUBKEY = '([A-Za-z0-9+/=]+)'/.exec(fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8')); if (!m) die('could not find the public key in main.js'); return crypto.createPublicKey({ key: Buffer.from(m[1], 'base64'), format: 'der', type: 'spki' }); };
const sumsLines = text => text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const p = l.split(/\s+\*?/); return { hash: p[0], name: p[1], raw: l }; });

(async () => {
  try { gh('--version'); } catch { die('the GitHub CLI (gh) is not installed or not logged in: https://cli.github.com'); }
  say(`MaroShell ${VER}: adding the macOS downloads to ${TAG} on ${REPO}`);

  // 1. the release must exist (the workflow makes it)
  const waitMin = Number((args[args.indexOf('--wait') + 1]) || 25), t0 = Date.now(); let assets = null;
  for (;;) {
    try { assets = JSON.parse(gh('release', 'view', TAG, '--repo', REPO, '--json', 'assets')).assets.map(a => a.name); if (assets.includes('SHA256SUMS.txt') && assets.includes('SHA256SUMS.txt.sig')) break; } catch { assets = null; }
    if (Date.now() - t0 > waitMin * 60000) die(`release ${TAG} with its checksum list did not appear within ${waitMin} minutes. Has the "Build & release" workflow finished? (git push, then watch Actions)`);
    say('  waiting for the release to be published by the workflow...'); await sleep(30000);
  }
  say('  release found: ' + assets.join(', '));

  const verifyOnly = has('--verify-only');
  let work = null;
  if (!verifyOnly) {
  // 2. the zips
  if (!has('--no-build')) {
    say('building the macOS zips...');
    const py = ['python', 'python3', 'py'].find(c => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0); if (!py) die('Python is needed to build the zips (python tools/build-mac-zip.py)');
    const r = spawnSync(py, [path.join(ROOT, 'tools', 'build-mac-zip.py')], { cwd: ROOT, stdio: 'inherit' }); if (r.status !== 0) die('building the zips failed');
  }
  for (const n of NAMES) if (!fs.existsSync(path.join(OUT, n))) die(`${path.join(OUT, n)} is missing (run without --no-build)`);
  if (!fs.existsSync(path.join(ROOT, 'dist-local', 'freerdp-mac-arm64.tar.gz'))) say('  NOTE: no dist-local/freerdp-mac-arm64.tar.gz, so the Apple Silicon zip has no built-in RDP (build it on a Mac: bash tools/build-freerdp-mac.sh)');
  for (const n of NAMES) say(`  ${n}  ${(fs.statSync(path.join(OUT, n)).size / 1048576).toFixed(0)} MB  sha256 ${sha(path.join(OUT, n)).slice(0, 16)}...`);

  // the new checksum list, signed
  const keyFile = process.env.MARO_SIGNING_KEY || path.join(os.homedir(), 'maroshell-update-signing.key');
  if (!fs.existsSync(keyFile)) die(`the release key is not at ${keyFile} (set MARO_SIGNING_KEY to its path)`);
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-relmac-'));
  gh('release', 'download', TAG, '--repo', REPO, '-p', 'SHA256SUMS.txt', '-D', work, '--clobber');
  const keep = sumsLines(fs.readFileSync(path.join(work, 'SHA256SUMS.txt'), 'utf8')).filter(l => !/-mac-/.test(l.name)).map(l => l.raw);
  const lines = [...keep, ...NAMES.map(n => `${sha(path.join(OUT, n))}  ${n}`)];
  const sums = path.join(work, 'SHA256SUMS.txt'), sig = path.join(work, 'SHA256SUMS.txt.sig');
  fs.writeFileSync(sums, lines.join('\n') + '\n');
  fs.writeFileSync(sig, crypto.sign(null, fs.readFileSync(sums), crypto.createPrivateKey(fs.readFileSync(keyFile))).toString('base64'));
  if (!crypto.verify(null, fs.readFileSync(sums), pubKey(), Buffer.from(fs.readFileSync(sig, 'utf8'), 'base64'))) die('the signature made with this key does not match the public key built into the app: wrong key file?');
  say('checksum list for the release:\n' + lines.map(l => '  ' + l.replace(/^([0-9a-f]{16})[0-9a-f]+/, '$1...')).join('\n'));

  if (has('--dry-run')) { say('\n--dry-run: nothing was uploaded.'); fs.rmSync(work, { recursive: true, force: true }); return; }

  // 3. upload
  say('uploading (about 260 MB, a few minutes)...');
  gh('release', 'upload', TAG, ...NAMES.map(n => path.join(OUT, n)), '--clobber', '--repo', REPO);
  gh('release', 'upload', TAG, sums, sig, '--clobber', '--repo', REPO);
  }

  // 4. check it the way a user's app would
  say('checking what is on GitHub now...');
  const chk = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-relchk-'));
  gh('release', 'download', TAG, '--repo', REPO, '-D', chk, '-p', 'SHA256SUMS.txt*', ...NAMES.flatMap(n => ['-p', n]));
  const remote = sumsLines(fs.readFileSync(path.join(chk, 'SHA256SUMS.txt'), 'utf8')), okSig = crypto.verify(null, fs.readFileSync(path.join(chk, 'SHA256SUMS.txt')), pubKey(), Buffer.from(fs.readFileSync(path.join(chk, 'SHA256SUMS.txt.sig'), 'utf8'), 'base64'));
  let ok = okSig; say('  signature of SHA256SUMS.txt: ' + (okSig ? 'valid' : 'INVALID'));
  for (const n of NAMES) { const line = remote.find(l => l.name === n), dl = sha(path.join(chk, n)), mine = fs.existsSync(path.join(OUT, n)) ? sha(path.join(OUT, n)) : null, good = !!line && line.hash === dl && (mine === null || mine === dl); ok = ok && good; say(`  ${n}: ${good ? 'downloaded copy matches its checksum' + (mine ? ' and the file built here' : '') : 'MISMATCH'}`); }
  const names = JSON.parse(gh('release', 'view', TAG, '--repo', REPO, '--json', 'assets')).assets.map(a => a.name);
  for (const need of [`MaroShell-Setup-${VER}.exe`, `MaroShell-${VER}-linux-x64.AppImage`, `MaroShell-${VER}-linux-x64.deb`, ...NAMES]) if (!names.includes(need)) { ok = false; say('  MISSING from the release: ' + need); }
  for (const d of [work, chk]) if (d) fs.rmSync(d, { recursive: true, force: true });
  if (!ok) die('the check failed: see above');
  say(`\nDONE: ${TAG} now has Windows, Linux and macOS (Apple Silicon + Intel) downloads, with signed checksums.\nhttps://github.com/${REPO}/releases/tag/${TAG}`);
})().catch(e => die(String((e && e.stderr) || (e && e.message) || e)));
