// Small platform helpers shared by main.js (kept free of Electron so they can be unit-tested on any OS).
const path = require('path');
const fs = require('fs');

const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const IS_MAC = process.platform === 'darwin';
// A program started from the Dock / Finder gets only a bare PATH (/usr/bin:/bin:...), without Homebrew. Add its folders when looking for tools such as mosh and FreeRDP.
const withBrew = (env, mac = IS_MAC) => mac ? { ...env, PATH: [env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':') } : env;

// Environment for child processes (shells, FreeRDP, the relaunched app). Inside an AppImage the launcher points PATH / LD_LIBRARY_PATH
// at the bundled libraries; handing those to a user's shell or to system programs can break them, so strip them.
function cleanEnv(env = process.env) {
  const e = { ...env }, ad = e.APPDIR;
  if (ad) {
    for (const k of ['LD_LIBRARY_PATH', 'PATH', 'XDG_DATA_DIRS', 'PYTHONPATH', 'PERLLIB', 'GSETTINGS_SCHEMA_DIR', 'GDK_PIXBUF_MODULE_FILE', 'GIO_EXTRA_MODULES']) {
      if (!e[k]) continue;
      const kept = e[k].split(':').filter(p => p && !p.startsWith(ad));
      if (kept.length) e[k] = kept.join(':'); else delete e[k];
    }
  }
  for (const k of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']) delete e[k];
  return e;
}

function findExe(names, envPath = process.env.PATH || '') {
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    for (const n of names) { const f = path.join(dir, n); try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch {} }
  }
  return null;
}

// The FreeRDP shipped inside the app: Linux has xfreerdp3 (embedded in the tab), macOS has the SDL client (its own window). First match wins.
const BUNDLED_FREERDP = { linux: ['xfreerdp3'], darwin: ['sdl-freerdp3', 'sdl-freerdp', 'sdl3-freerdp', 'xfreerdp3', 'xfreerdp'] };
const bundledFreerdp = (dir, platform = process.platform, exists = fs.existsSync) => { for (const n of BUNDLED_FREERDP[platform] || []) { const b = path.join(dir, 'bin', n); if (exists(b)) return b; } return null; };

// Linux RDP is handled by FreeRDP in its own window (Microsoft's RDP control only exists on Windows).
const FREERDP_BINS = ['xfreerdp3', 'xfreerdp', 'freerdp', 'sdl-freerdp3', 'sdl-freerdp', 'wlfreerdp3', 'wlfreerdp'];
function freerdpMajor(bin, execFileSync, env) {
  const grab = s => { const m = /version\s+(\d+)/i.exec(String(s || '')); return m ? Number(m[1]) : 0; };
  try { return grab(execFileSync(bin, ['--version'], { timeout: 4000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env })) || (/3/.test(path.basename(bin)) ? 3 : 2); }
  catch (e) { return grab(e && e.stdout) || (/3/.test(path.basename(bin)) ? 3 : 2); }
}
// One argument per line, read from stdin (/args-from:stdin) so the password never shows up in `ps`.
function freerdpArgs({ host, port, user, password, title, w, h, major, parent, pos }) {
  const a = ['/v:' + host + ':' + (port || 3389)];
  if (user) a.push('/u:' + user);
  if (password) a.push('/p:' + password);
  a.push(major >= 3 ? '/cert:tofu' : '/cert-tofu', '+clipboard', '/dynamic-resolution', `/size:${w}x${h}`, '/t:' + title);
  if (parent) a.push('/parent-window:' + parent);
  if (parent && pos) a.push(`/window-position:${pos.x}x${pos.y}`);
  return a;
}

// Turns FreeRDP's stderr into something readable: the error lines without timestamps/pids, plus a plain hint for the usual causes.
function freerdpExplain(err, secret) {
  let t = String(err || '').replace(/\x1b\[[0-9;]*m/g, ''); if (secret) t = t.split(secret).join('***');
  const lines = t.split('\n').map(l => l.trim()).filter(l => /\[(ERROR|WARN|FATAL)\]/.test(l))
    .map(l => l.replace(/^\[[^\]]*\]\s*\[\d+:[0-9a-f]+\]\s*/, '').replace(/^\[(ERROR|WARN|FATAL)\]\[[^\]]*\]\s*-?\s*/, ''));
  const uniq = [...new Set(lines)].slice(-4);
  let hint = '';
  if (/LOGON_FAILURE|ACCESS_DENIED|WRONG_PASSWORD|AUTHENTICATION|logon/i.test(t)) hint = 'Windows rejected the user name or password. Check them, and try DOMAIN\\user if the PC is on a domain.';
  else if (/CONNECT_CANCELLED|CERT|certificate/i.test(t)) hint = 'The server certificate was not accepted.';
  else if (/TRANSPORT_FAILED|DNS|unreachable|refused|timed out|CONNECT_FAILED/i.test(t)) hint = 'Could not reach the RDP port. Check the address, that Remote Desktop is enabled on the PC, and that port 3389 is not blocked.';
  else if (/transport_check_fds|STATE_RUN_FAILED|SECURITY|NLA|CredSSP/i.test(t)) hint = 'The PC closed the connection while signing in. Usually this means the user name or password was wrong, the account is not allowed to use Remote Desktop, or the PC requires a different security mode.';
  return { text: (hint ? hint + ' ' : '') + (uniq.length ? 'Details: ' + uniq.join(' | ') : ''), hint };
}

// How to install FreeRDP on this machine: the package manager that exists, and the package it should ask for.
// has(name) tells whether a program is on PATH; aptHasV3 whether apt offers freerdp3-x11 (otherwise freerdp2-x11).
function freerdpInstallPlan(has, aptHasV3) {
  if (has('apt-get')) { const pkg = aptHasV3 ? 'freerdp3-x11' : 'freerdp2-x11'; return { pm: 'apt-get', args: ['install', '-y', pkg], shown: 'sudo apt install ' + pkg }; }
  if (has('dnf')) return { pm: 'dnf', args: ['install', '-y', 'freerdp'], shown: 'sudo dnf install freerdp' };
  if (has('pacman')) return { pm: 'pacman', args: ['-S', '--noconfirm', 'freerdp'], shown: 'sudo pacman -S freerdp' };
  if (has('zypper')) return { pm: 'zypper', args: ['--non-interactive', 'install', 'freerdp'], shown: 'sudo zypper install freerdp' };
  return null;
}

// Which release asset the one-click update downloads on this platform.
const UPDATE_ASSET = { exe: /^MaroShell-Setup-.*\.exe$/, appimage: /^MaroShell-.*-linux-x64\.AppImage$/, deb: /^MaroShell-.*-linux-x64\.deb$/ };
// macOS: one zip per CPU type; the running program's own type picks the file (an Intel build under Rosetta keeps updating itself with the Intel zip)
const updateAssetRe = (kind, arch = process.arch) => kind === 'mac' ? new RegExp('^MaroShell-.*-mac-' + (arch === 'arm64' ? 'arm64' : 'x64') + '\\.zip$') : UPDATE_ASSET[kind];

// ---- macOS self-update. The app is not notarized, but it is signed on the user's own Mac (ad hoc) like the setup script does, and a file written by the
// app itself carries no "downloaded from the internet" flag, so Gatekeeper never sees it. The running copy cannot be replaced while it runs: a small
// shell script waits for it to quit, swaps the folders (putting the old one back if that fails) and opens the new one.
const macAppBundle = (execPath = process.execPath) => { const m = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(String(execPath).replace(/\\/g, '/')); return m ? m[1] : null; };
// A freshly downloaded app that was never moved runs from a read-only, randomised "translocation" folder (and one opened from a disk image from /Volumes): it cannot be replaced there.
const macTranslocated = p => /\/AppTranslocation\//.test(String(p)) || String(p).startsWith('/Volumes/');
// run as:  sh -c MAC_SWAP_SCRIPT sh <pid of the app> <old .app> <new .app> <temp folder> [opener]
const MAC_SWAP_SCRIPT = [
  'i=0; while kill -0 "$1" 2>/dev/null && [ "$i" -lt 120 ]; do sleep 0.5; i=$((i+1)); done',
  'bak="$2.old.$$"',
  'if mv "$2" "$bak"; then if mv "$3" "$2"; then rm -rf "$bak" "$4"; else mv "$bak" "$2"; fi; fi',
  '"${5:-open}" "$2"'
].join('\n');

module.exports = { IS_WIN, IS_LINUX, IS_MAC, withBrew, bundledFreerdp, macAppBundle, macTranslocated, MAC_SWAP_SCRIPT, cleanEnv, findExe, FREERDP_BINS, freerdpMajor, freerdpArgs, freerdpExplain, freerdpInstallPlan, updateAssetRe };
