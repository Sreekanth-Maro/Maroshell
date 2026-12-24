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
console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : ''));
