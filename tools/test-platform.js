// Unit tests for platform.js helpers: node tools/test-platform.js
const P = require('../platform.js'); const assert = require('assert'); const path = require('path');
let n = 0; const t = (name, fn) => { try { fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };

t('cleanEnv drops AppImage variables and AppImage-injected paths, keeps the rest', () => {
  const e = P.cleanEnv({ APPDIR: '/tmp/.mount_x', APPIMAGE: '/a.AppImage', ARGV0: 'x', OWD: '/o', PATH: '/tmp/.mount_x/usr/bin:/usr/bin:/bin', LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib', HOME: '/home/u', LANG: 'en' });
  assert.strictEqual(e.APPDIR, undefined); assert.strictEqual(e.APPIMAGE, undefined); assert.strictEqual(e.PATH, '/usr/bin:/bin'); assert.strictEqual(e.LD_LIBRARY_PATH, undefined); assert.strictEqual(e.HOME, '/home/u'); assert.strictEqual(e.LANG, 'en');
});
t('cleanEnv leaves a normal environment alone', () => assert.deepStrictEqual(P.cleanEnv({ PATH: '/usr/bin', A: '1' }), { PATH: '/usr/bin', A: '1' }));
t('freerdpArgs puts the password only in the stdin argument list and never in the host / title', () => {
  const a = P.freerdpArgs({ host: 'h', port: 3390, user: 'u', password: 'p@ss', title: 'T', w: 1000, h: 700, major: 3 });
  assert.ok(a.includes('/v:h:3390') && a.includes('/u:u') && a.includes('/p:p@ss') && a.includes('/cert:tofu') && a.includes('/size:1000x700'));
  assert.ok(!a.some(x => /^\/(v|t):/.test(x) && x.includes('p@ss')));
});
t('freerdpArgs uses the FreeRDP 2 spelling for certificates', () => assert.ok(P.freerdpArgs({ host: 'h', w: 1, h: 1, major: 2 }).includes('/cert-tofu')));
t('freerdpArgs adds the embed arguments only when asked', () => {
  const a = P.freerdpArgs({ host: 'h', w: 1, h: 1, major: 3, parent: '12345', pos: { x: 10, y: 20 } }); assert.ok(a.includes('/parent-window:12345') && a.includes('/window-position:10x20'));
  const b = P.freerdpArgs({ host: 'h', w: 1, h: 1, major: 3 }); assert.ok(!b.some(x => x.startsWith('/parent-window')));
});
t('freerdpExplain names the usual causes and hides the password', () => {
  assert.ok(/user name or password/i.test(P.freerdpExplain('[ERROR][com.freerdp.core.nla] - ERRCONNECT_LOGON_FAILURE', '').hint));
  assert.ok(/reach the RDP port/i.test(P.freerdpExplain('[ERROR] CONNECT_TRANSPORT_FAILED', '').hint));
  assert.ok(!P.freerdpExplain('[ERROR] login with hunter2 failed', 'hunter2').text.includes('hunter2'));
  assert.strictEqual(P.freerdpExplain('', '').text, '');
});
t('freerdpInstallPlan picks the package manager that exists', () => {
  assert.strictEqual(P.freerdpInstallPlan(n => n === 'apt-get', true).args[2], 'freerdp3-x11'); assert.strictEqual(P.freerdpInstallPlan(n => n === 'apt-get', false).args[2], 'freerdp2-x11');
  assert.strictEqual(P.freerdpInstallPlan(n => n === 'dnf', false).pm, 'dnf'); assert.strictEqual(P.freerdpInstallPlan(() => false, false), null);
});
t('updateAssetRe matches only this platform\'s release files', () => {
  assert.ok(P.updateAssetRe('exe').test('MaroShell-Setup-2.6.0.exe')); assert.ok(!P.updateAssetRe('exe').test('MaroShell-2.6.0-linux-x64.deb'));
  assert.ok(P.updateAssetRe('appimage').test('MaroShell-2.6.0-linux-x64.AppImage')); assert.ok(P.updateAssetRe('deb').test('MaroShell-2.6.0-linux-x64.deb')); assert.ok(!P.updateAssetRe('deb').test('evil.deb'));
});
t('findExe finds an executable on PATH and returns null otherwise', () => {
  assert.ok(P.findExe([process.platform === 'win32' ? 'node.exe' : 'node'], path.dirname(process.execPath))); assert.strictEqual(P.findExe(['definitely-not-a-program'], path.dirname(process.execPath)), null);
});
t('withBrew adds the Homebrew folders on macOS only, and keeps the rest of the environment', () => {
  const e = { PATH: '/usr/bin:/bin', HOME: '/Users/u' };
  assert.strictEqual(P.withBrew(e, true).PATH, '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin'); assert.strictEqual(P.withBrew(e, true).HOME, '/Users/u');
  assert.strictEqual(P.withBrew({}, true).PATH, '/opt/homebrew/bin:/usr/local/bin'); assert.strictEqual(P.withBrew(e, false), e);
  assert.strictEqual(e.PATH, '/usr/bin:/bin', 'the original environment is not changed');
});
t('the platform flags are exclusive and match this computer', () => { assert.strictEqual([P.IS_WIN, P.IS_LINUX, P.IS_MAC].filter(Boolean).length, ['win32', 'linux', 'darwin'].includes(process.platform) ? 1 : 0); assert.strictEqual(P.IS_MAC, process.platform === 'darwin'); });
t('FreeRDP is also looked for under its SDL names (what Homebrew installs)', () => { assert.ok(P.FREERDP_BINS.includes('sdl-freerdp3') && P.FREERDP_BINS.includes('sdl-freerdp') && P.FREERDP_BINS.includes('xfreerdp')); });
t('bundledFreerdp picks the program that ships inside the app, per platform', () => {
  const have = list => f => list.includes(f.replace(/\\/g, '/'));
  assert.strictEqual(P.bundledFreerdp('/r/freerdp', 'linux', have(['/r/freerdp/bin/xfreerdp3'])), path.join('/r/freerdp', 'bin', 'xfreerdp3'));
  assert.strictEqual(P.bundledFreerdp('/r/freerdp', 'darwin', have(['/r/freerdp/bin/sdl-freerdp3', '/r/freerdp/bin/xfreerdp'])), path.join('/r/freerdp', 'bin', 'sdl-freerdp3'));
  assert.strictEqual(P.bundledFreerdp('/r/freerdp', 'darwin', have(['/r/freerdp/bin/sdl-freerdp'])), path.join('/r/freerdp', 'bin', 'sdl-freerdp'));
  assert.strictEqual(P.bundledFreerdp('/r/freerdp', 'darwin', have([])), null); assert.strictEqual(P.bundledFreerdp('/r/freerdp', 'win32', have(['/r/freerdp/bin/xfreerdp3'])), null);
});
t('macOS update: the zip for this CPU type is picked, never the other one', () => {
  const names = ['MaroShell-2.10.1-mac-arm64.zip', 'MaroShell-2.10.1-mac-x64.zip', 'MaroShell-Setup-2.10.1.exe', 'MaroShell-2.10.1-linux-x64.AppImage', 'SHA256SUMS.txt'];
  const pick = arch => names.filter(n => P.updateAssetRe('mac', arch).test(n));
  assert.deepStrictEqual(pick('arm64'), ['MaroShell-2.10.1-mac-arm64.zip']); assert.deepStrictEqual(pick('x64'), ['MaroShell-2.10.1-mac-x64.zip']); assert.deepStrictEqual(pick('ia32'), ['MaroShell-2.10.1-mac-x64.zip']);
  assert.ok(P.updateAssetRe('exe').test('MaroShell-Setup-2.10.1.exe') && !P.updateAssetRe('exe').test('MaroShell-2.10.1-mac-x64.zip'));
});
t('macAppBundle finds the .app that holds the running program, macTranslocated spots a locked copy', () => {
  assert.strictEqual(P.macAppBundle('/Applications/MaroShell.app/Contents/MacOS/Electron'), '/Applications/MaroShell.app');
  assert.strictEqual(P.macAppBundle('/Users/me/My Apps/MaroShell.app/Contents/MacOS/Electron'), '/Users/me/My Apps/MaroShell.app');
  assert.strictEqual(P.macAppBundle('/usr/local/bin/node'), null); assert.strictEqual(P.macAppBundle('C:\\x\\electron.exe'), null);
  assert.ok(P.macTranslocated('/private/var/folders/ab/xyz/T/AppTranslocation/1234-ABCD/d/MaroShell.app')); assert.ok(P.macTranslocated('/Volumes/MaroShell 2.10/MaroShell.app'));
  assert.ok(!P.macTranslocated('/Applications/MaroShell.app') && !P.macTranslocated('/Users/me/Downloads/MaroShell.app'));
});
// the swap script, run for real with sh (skipped where there is no sh): waits for the old program, swaps the folders, falls back, opens the app
const hasSh = require('child_process').spawnSync('sh', ['-c', 'exit 0']).status === 0;
if (hasSh) {
  const fs = require('fs'), os = require('os'), cp = require('child_process'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-swap-'));
  const mkApp = (name, ver) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'version'), ver); return d; };
  const opener = path.join(tmp, 'opener.sh'); fs.writeFileSync(opener, '#!/bin/sh\necho "$1" >> "' + path.join(tmp, 'opened.log').replace(/\\/g, '/') + '"\n', { mode: 0o755 });
  const swap = (pid, oldApp, newApp, work) => cp.spawnSync('sh', ['-c', P.MAC_SWAP_SCRIPT, 'sh', String(pid), oldApp.replace(/\\/g, '/'), newApp.replace(/\\/g, '/'), work.replace(/\\/g, '/'), opener.replace(/\\/g, '/')], { encoding: 'utf8', timeout: 20000 });
  t('the swap script replaces the old app with the new one, cleans up and opens it', () => {
    const o = mkApp('old1.app', 'v1'), nw = mkApp('work1/new/MaroShell.app', 'v2'), work = path.join(tmp, 'work1'), pid = process.pid + 999999; // a pid that does not exist: nothing to wait for
    const r = swap(pid, o, nw, work); assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.readFileSync(path.join(o, 'version'), 'utf8'), 'v2'); assert.ok(!fs.existsSync(work), 'temp folder removed'); assert.deepStrictEqual(fs.readdirSync(tmp).filter(n => /\.old\./.test(n)), [], 'no backup left');
    assert.ok(/old1\.app/.test(fs.readFileSync(path.join(tmp, 'opened.log'), 'utf8')), 'the app was opened');
  });
  if (process.platform === 'win32') console.log('SKIP it waits for the running app to quit (Git Bash cannot signal Windows process ids; runs on Linux and macOS)'); else t('it waits for the running app to quit before touching anything', () => {
    const o = mkApp('old2.app', 'v1'), nw = mkApp('work2/new/MaroShell.app', 'v2'), work = path.join(tmp, 'work2');
    // a stand-in for the running app that is NOT our child (a finished child stays a zombie until its parent reaps it, and this test blocks while the script runs): started in the background by a shell that exits at once
    const spid = Number(cp.spawnSync('sh', ['-c', 'sleep 2 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout.trim()); assert.ok(spid > 0); const t0 = Date.now(); const r = swap(spid, o, nw, work);
    assert.strictEqual(r.status, 0, r.stderr); assert.ok(Date.now() - t0 >= 1000, 'it waited ' + (Date.now() - t0) + ' ms (the old app was still running for 2 s)'); assert.strictEqual(fs.readFileSync(path.join(o, 'version'), 'utf8'), 'v2');
  });
  t('if the new app cannot be moved in, the old one is put back and still opened', () => {
    const o = mkApp('old3.app', 'v1'), work = path.join(tmp, 'work3'); fs.mkdirSync(work, { recursive: true });
    const r = swap(process.pid + 999999, o, path.join(tmp, 'does-not-exist.app'), work); assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.readFileSync(path.join(o, 'version'), 'utf8'), 'v1', 'the old app is back'); assert.deepStrictEqual(fs.readdirSync(tmp).filter(n => /\.old\./.test(n)), []); assert.ok(fs.existsSync(work), 'the temp folder is kept for inspection');
  });
  process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
}
console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : ''));
