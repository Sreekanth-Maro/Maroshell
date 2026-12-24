// Name lookups (getaddrinfo) run on libuv's thread pool, which has only 4 threads by default. Checking many saved hosts must not leave a real
// connection waiting for a free thread, so give the pool room before anything uses it.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = '32';
const crypto = require('crypto');
const { app, BrowserWindow, ipcMain, dialog, clipboard, safeStorage, Menu, screen, shell, net: enet } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { Client, utils: sshUtils } = require('ssh2');
const { WebSocketServer } = require('ws');
const P = require('./platform');
const SIO = require('./sessionsio');
const IMP = require('./importers');
const VAULT = require('./vault');
const X11 = require('./x11');
const FWD = require('./renderer/forwards.js'); // port-forward syntax, shared with the session dialog
const { socksServer } = require('./socks');
const { IS_WIN, IS_LINUX, IS_MAC } = P;

// AppImage: the chrome-sandbox helper cannot be setuid inside the image, so Chromium's sandbox is unavailable there (same as every Electron AppImage).
if (IS_LINUX && process.env.APPIMAGE) app.commandLine.appendSwitch('no-sandbox');
// Linux: the RDP window can only be embedded when we run on X11. A Wayland session keeps Electron's native Wayland mode (forcing XWayland
// left the window blank on machines without GPU acceleration); set MARO_FORCE_X11=1 to opt in to XWayland anyway.
if (IS_LINUX && process.env.DISPLAY && process.env.MARO_FORCE_X11) app.commandLine.appendSwitch('ozone-platform', 'x11');
const ON_X11 = () => !!process.env.DISPLAY && (!!process.env.MARO_FORCE_X11 || (!process.env.WAYLAND_DISPLAY && process.env.XDG_SESSION_TYPE !== 'wayland'));

let win;
// Errors nothing else caught. Without a handler Electron opens its "A JavaScript error occurred in the main process" box, which says little and
// stops what you were doing. They are written to maroshell-errors.log in the data folder instead (so they can be reported) and the app keeps running.
const errLogFile = () => path.join(app.getPath('userData'), 'maroshell-errors.log');
const errText = e => String((e && (e.stack || e.message)) || e).slice(0, 4000);
function logMainError(kind, e) {
  try {
    const f = errLogFile(); fs.mkdirSync(path.dirname(f), { recursive: true });
    try { if (fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + '.old'); } catch {} // keep the file small: one older copy
    fs.appendFileSync(f, `${new Date().toISOString()}  ${kind}  MaroShell ${app.getVersion()}  ${process.platform}\n${errText(e)}\n\n`);
  } catch {}
  try { if (win && !win.isDestroyed()) win.webContents.send('app:error', kind); } catch {}
}
process.on('uncaughtException', e => logMainError('uncaughtException', e));
process.on('unhandledRejection', e => logMainError('unhandledRejection', e));
app.on('render-process-gone', (_e, _wc, d) => logMainError('render-process-gone', `reason: ${d && d.reason}, exit code: ${d && d.exitCode}`));
app.on('child-process-gone', (_e, d) => logMainError('child-process-gone', `${d && d.type}: ${d && d.reason}, exit code: ${d && d.exitCode}`));
const conns = new Map(); // tabId -> { kind, write(buf), resize(c,r), close(), sftp?, client? }
const userFile = n => path.join(app.getPath('userData'), n);

// Carry saved sessions / macros over from the app's earlier names so nothing is lost on upgrade
function migrateOldData() {
  try {
    const dest = app.getPath('userData');
    if (fs.existsSync(path.join(dest, 'sessions.json'))) return;
    for (const old of ['sshterm', 'SSH Term']) {
      const src = path.join(app.getPath('appData'), old);
      if (!fs.existsSync(path.join(src, 'sessions.json'))) continue;
      fs.mkdirSync(dest, { recursive: true });
      for (const f of ['sessions.json', 'known_hosts.json']) if (fs.existsSync(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(dest, f));
      if (fs.existsSync(path.join(src, 'Local Storage')) && !fs.existsSync(path.join(dest, 'Local Storage'))) fs.cpSync(path.join(src, 'Local Storage'), path.join(dest, 'Local Storage'), { recursive: true });
      break;
    }
  } catch {}
}

function createWindow() {
  win = new BrowserWindow({
    width: 1380, height: 820, minWidth: 900, minHeight: 540,
    backgroundColor: '#000000', title: 'MaroShell',
    icon: path.join(__dirname, 'build', 'icon.png'),
    ...(IS_WIN ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#000000', symbolColor: '#9aa4b2', height: 36 } } : {}), // Linux keeps the desktop's own title bar
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  // macOS needs a menu bar: without an Edit menu Cmd+C / Cmd+V / Cmd+A do nothing (in the terminal and in every text box), and there is no Cmd+Q.
  // Cmd+W / Cmd+T / Cmd+N etc. are deliberately not in it: MaroShell handles those itself (close tab, new local terminal, new session).
  Menu.setApplicationMenu(IS_MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }] }]) : null);
  // Never let remote-controlled content (e.g. a link printed by a server) open a window that inherits the preload bridge.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  // closing the main window first gives MaroText a chance to ask about unsaved files
  win.on('close', e => { if (!quitting && edWin && !edWin.isDestroyed() && !mainClosing) { e.preventDefault(); mainClosing = true; closeEditor().then(ok => { mainClosing = false; if (ok && win && !win.isDestroyed()) win.close(); }); } });
  for (const e of ['move', 'resize', 'maximize', 'unmaximize', 'minimize', 'restore', 'show', 'hide']) win.on(e, () => rdpApplyAll());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}
const gotLock = app.requestSingleInstanceLock();
if (!gotLock && !process.argv.includes('--updated')) app.quit();
else if (!gotLock) { // started by the installer after an update while the old copy is still shutting down: wait for it, do not quit silently (that left no app open)
  const t0 = Date.now(), iv = setInterval(() => { if (app.requestSingleInstanceLock()) { clearInterval(iv); bootApp(); } else if (Date.now() - t0 > 30000) { clearInterval(iv); app.quit(); } }, 400);
} else bootApp();
function bootApp() {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    if (process.env.MARO_TEST_MAIN_ERROR === 'startup') throw new Error('test: error while starting');
    migrateOldData(); await autoUnlock(); createWindow(); cleanOldInstallers();
    if (process.env.MARO_TEST_MAIN_ERROR === '1') { setTimeout(() => { throw new Error('test: uncaught error'); }, 1500); setTimeout(() => { Promise.reject(new Error('test: unhandled rejection')); }, 2000); }
  }).catch(e => { // the app could not start at all: say so once, with where the details are, instead of leaving nothing on screen
    logMainError('startup', e);
    if (!process.env.MARO_TEST_MAIN_ERROR) dialog.showErrorBox('MaroShell could not start', `${String((e && e.message) || e).slice(0, 300)}\n\nDetails were written to:\n${errLogFile()}`);
    app.exit(1);
  });
}
app.on('window-all-closed', () => { for (const c of conns.values()) try { c.close(); } catch {} app.quit(); });

// ---------- saved sessions ----------
// Secrets are encrypted with the system keyring (Windows DPAPI / Linux keyring via safeStorage). With the optional master password
// (vault.json) they are sealed with a key made from that password instead (AES-256-GCM): the key only exists in memory while unlocked.
let vaultKey = null, vaultMetaCache;
const vaultMeta = () => { if (vaultMetaCache === undefined) { try { vaultMetaCache = readJson('vault.json', null, true); } catch { vaultMetaCache = null; } } return vaultMetaCache; };
const vaultOn = () => !!vaultMeta();
const isLocked = () => vaultOn() && !vaultKey;
const encSys = async s => {
  if (!s) return '';
  s = String(s);
  try { if (await safeStorage.isAsyncEncryptionAvailable()) return 'enc:' + (await safeStorage.encryptStringAsync(s)).toString('base64'); } catch {}
  return safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(s).toString('base64') : 'raw:' + s;
};
const enc = async s => {
  if (!s) return '';
  if (!vaultOn()) return encSys(s);
  if (!vaultKey) throw new Error('Enter the encryption password first.');
  return VAULT.seal(vaultKey, String(s));
};
const dec = async s => {
  if (!s) return '';
  if (VAULT.isSealed(s)) { if (!vaultKey) return ''; try { return VAULT.open(vaultKey, s); } catch { return ''; } }
  if (!s.startsWith('enc:')) return s.replace(/^raw:/, '');
  const buf = Buffer.from(s.slice(4), 'base64');
  try { if (await safeStorage.isAsyncEncryptionAvailable()) return (await safeStorage.decryptStringAsync(buf)).result; } catch {}
  try { return safeStorage.decryptString(buf); } catch { return ''; }
};
ipcMain.handle('secure:info', () => { let ok = false, backend = IS_WIN ? 'dpapi' : IS_MAC ? 'keychain' : ''; try { ok = safeStorage.isEncryptionAvailable(); if (IS_LINUX && safeStorage.getSelectedStorageBackend) backend = safeStorage.getSelectedStorageBackend(); } catch {} return { ok: ok && backend !== 'basic_text', backend }; });
const undecryptable = async s => !!s && (String(s).startsWith('enc:') || VAULT.isSealed(s)) && !(await dec(s));
const readJson = (f, d, strict) => {
  let txt;
  try { txt = fs.readFileSync(userFile(f), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return d; throw e; } // transient IO error: abort, never fall back to empty and overwrite
  try { return JSON.parse(txt.replace(/^\uFEFF/, '')); } catch (e) { // (Notepad on older Windows adds a byte-order mark when you save a file by hand)
    if (strict) throw new Error(f + ' is unreadable');
    try { fs.copyFileSync(userFile(f), userFile(f) + '.corrupt-' + Date.now()); } catch {} // keep the damaged file instead of silently replacing it
    return d;
  }
};
const writeJson = (f, v) => {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const tmp = userFile(f) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v, null, 2)); fs.renameSync(tmp, userFile(f)); // atomic: never corrupt saved sessions
};
// The saved sessions as a clean list. A file that is not a list is kept as a backup and treated as empty; single broken entries are skipped,
// so one bad entry can never hide every session or stop new ones from being saved.
const readSessions = () => {
  const v = readJson('sessions.json', []);
  if (!Array.isArray(v)) { try { fs.copyFileSync(userFile('sessions.json'), userFile('sessions.json') + '.corrupt-' + Date.now()); } catch {} return []; }
  return v.filter(x => x && typeof x === 'object' && !Array.isArray(x));
};
const open = async s => ({ ...s, password: await dec(s.password), passphrase: await dec(s.passphrase) });
const seal = async s => ({ ...s, password: await enc(s.password), passphrase: await enc(s.passphrase) });
const newId = () => crypto.randomUUID();

// Locked: the list is still shown (names, hosts) but without secrets; a session that has one is marked so the app can ask for the password when it is needed.
const lockedView = s => ({ ...s, password: '', passphrase: '', _locked: !!(s.password || s.passphrase) });
ipcMain.handle('sessions:list', async () => { if (isLocked()) return readSessions().map(lockedView); try { return await Promise.all(readSessions().map(x => open(x).catch(() => null))).then(l => l.filter(Boolean)); } catch { return []; } });
// Every change to sessions.json runs one after the other, so two quick saves (or a save during an import) can never overwrite each other.
let sessionsChain = Promise.resolve();
const serial = fn => (...a) => { const r = sessionsChain.then(() => fn(...a)); sessionsChain = r.catch(() => {}); return r; };
ipcMain.handle('sessions:save', serial(async (_e, s) => {
  delete s._locked;
  if (isLocked() && (s.password || s.passphrase)) throw new Error('Enter the encryption password first.');
  s.id = s.id || newId();
  const sealed = await seal(s);
  const list = readSessions();
  const i = list.findIndex(x => x.id === s.id);
  if (i >= 0) for (const f of ['password', 'passphrase']) if (!s[f] && await undecryptable(list[i][f])) sealed[f] = list[i][f]; // never overwrite a secret we merely failed to decrypt
  if (i >= 0) list[i] = sealed; else list.push(sealed);
  writeJson('sessions.json', list); return s.id;
}));
ipcMain.handle('sessions:delete', serial((_e, ids) => { const set = new Set([].concat(ids)); writeJson('sessions.json', readSessions().filter(s => !set.has(s.id))); }));
ipcMain.handle('sessions:export', async () => {
  if (isLocked()) return { error: 'Enter the encryption password first.' };
  const r = await dialog.showSaveDialog(win, { title: 'Export sessions', defaultPath: 'maroshell-sessions.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled) return { canceled: true };
  const inc = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Without passwords', 'Include passwords (plain text)'], defaultId: 0, message: 'Include saved passwords in the export file?', detail: 'Passwords would be readable by anyone who gets the file.' }) === 1;
  const list = (await Promise.all(readSessions().map(x => open(x).catch(() => null)))).filter(Boolean).map(s => inc ? s : { ...s, password: '', passphrase: '' });
  try { fs.writeFileSync(r.filePath, JSON.stringify(list, null, 2), { mode: inc ? 0o600 : 0o644 }); if (inc) try { fs.chmodSync(r.filePath, 0o600); } catch {} } catch (e) { return { error: 'Could not write the file: ' + e.message }; } // a file with passwords is private to you
  return { count: list.length };
});
ipcMain.handle('sessions:import', serial(async () => {
  if (isLocked()) return { error: 'Enter the encryption password first.' };
  const r = await dialog.showOpenDialog(win, { title: 'Import sessions', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled) return { canceled: true };
  let incoming; try { incoming = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch { return { error: 'Not a valid sessions file' }; }
  if (!Array.isArray(incoming)) return { error: 'Not a valid sessions file' };
  return importSessions(incoming, { dedupe: false });
}));
// The part of an import that is the same for a MaroShell file and for another program's list: ask about risky settings, clean the entries,
// give them new ids, optionally skip ones that already exist, seal the secrets and save.
async function importSessions(incoming, { dedupe }) {
  const risky = SIO.riskyCount(incoming);
  let keepRisky = true;
  if (risky) {
    const test = process.env.MARO_TEST_IMPORT_CHOICE; // 0 / 1 / 2: the automated tests cannot click this box
    const c = test !== undefined ? Number(test) : dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Import without startup commands, port forwards, agent and X11 forwarding', 'Import everything', 'Cancel'], defaultId: 0, cancelId: 2, title: 'Import sessions',
      message: `${risky} session(s) in this list run a startup command, open port forwards, or share your SSH agent or screen when you connect.`, detail: 'A command typed automatically on connect runs on the server as you, and a forwarded agent or screen can be used by the server. Only keep them if you trust whoever made this list.' });
    if (c === 2) return { canceled: true };
    keepRisky = c === 1;
  }
  const add = SIO.normalizeImport(incoming, { keepRisky, newId });
  const list = readSessions(); let fresh = add, skipped = 0;
  if (dedupe) { // importing the same list twice must not double everything: a session with the same name, host, port, user and type is skipped
    const key = s => [s.type || 'ssh', String(s.host || '').toLowerCase(), s.port || '', s.username || '', s.name || ''].join('|');
    const have = new Map(list.map(s => [key(s), s.id])); const redirect = new Map(); fresh = [];
    for (const s of add) { const e = have.get(key(s)); if (e) { redirect.set(s.id, e); skipped++; } else { have.set(key(s), s.id); fresh.push(s); } }
    for (const s of fresh) if (s.jump && redirect.has(s.jump)) s.jump = redirect.get(s.jump); // a jump host that was skipped as a duplicate: use the one that already exists
  }
  const sealedAll = []; for (const s of fresh) sealedAll.push(await seal(s));
  list.push(...sealedAll); writeJson('sessions.json', list);
  return { count: fresh.length, skipped };
}
// Import from other programs: OpenSSH's ~/.ssh/config, PuTTY, MobaXterm. kind: 'sshconfig' | 'putty' | 'moba'
ipcMain.handle('sessions:import-from', serial(async (_e, kind) => {
  if (isLocked()) return { error: 'Enter the encryption password first.' };
  let res;
  try {
    if (kind === 'sshconfig') {
      const sshDir = path.join(os.homedir(), '.ssh'), def = path.join(sshDir, 'config');
      let file = def;
      if (!fs.existsSync(def) || process.env.MARO_TEST_PICK_FILE) { const r = await pickPaths({ title: 'Choose your SSH config file', defaultPath: sshDir, properties: ['openFile'] }); if (r.canceled || !r.filePaths[0]) return { canceled: true }; file = r.filePaths[0]; }
      const readFile = f => { try { const st = fs.statSync(f); return st.isFile() && st.size < 2 * 1024 * 1024 ? fs.readFileSync(f, 'utf8') : null; } catch { return null; } };
      const listFiles = g => { try { const d = path.dirname(g), re = IMP.globToRe(path.basename(g)); return fs.readdirSync(d).filter(n => re.test(n)).sort().map(n => path.join(d, n)); } catch { return []; } };
      const text = readFile(file); if (text == null) return { error: 'Could not read ' + file };
      const defaultKeys = ['id_ed25519', 'id_ecdsa', 'id_rsa'].map(n => path.join(sshDir, n)).filter(f => fs.existsSync(f));
      res = IMP.parseSshConfig(text, { home: os.homedir(), readFile, listFiles, defaultKeys });
    } else if (kind === 'putty') {
      let list = [];
      if (IS_WIN) {
        const out = await new Promise(r => execFile('reg', ['query', IMP.PUTTY_REG, '/s'], { encoding: 'utf8', timeout: 15000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (_e2, so) => r(so || '')));
        list = IMP.parsePuttyReg(out);
      } else {
        const d = path.join(os.homedir(), '.putty', 'sessions');
        try { for (const n of fs.readdirSync(d).slice(0, 2000)) { try { list.push(IMP.parsePuttyFile(n, fs.readFileSync(path.join(d, n), 'utf8'))); } catch {} } } catch {}
      }
      if (!list.length) return { error: 'No PuTTY sessions were found on this computer.' };
      res = IMP.parsePutty(list);
    } else if (kind === 'moba') {
      const base = process.env.APPDATA ? path.join(process.env.APPDATA, 'MobaXterm') : os.homedir();
      const r = await pickPaths({ title: 'Choose a MobaXterm session file (MobaXterm.ini, or an exported .mxtsessions file)', defaultPath: base, properties: ['openFile'], filters: [{ name: 'MobaXterm sessions', extensions: ['mxtsessions', 'ini'] }, { name: 'All files', extensions: ['*'] }] });
      if (r.canceled || !r.filePaths[0]) return { canceled: true };
      const st = fs.statSync(r.filePaths[0]); if (st.size > 20 * 1024 * 1024) return { error: 'That file is too big to be a MobaXterm session list.' };
      res = IMP.parseMobaxterm(IMP.decodeText(fs.readFileSync(r.filePaths[0])));
    } else return { error: 'Unknown import source' };
  } catch (e) { return { error: 'Could not import: ' + e.message }; }
  if (!res.sessions.length) return { count: 0, skipped: 0, notes: res.skipped.slice(0, 8), error: res.skipped.length ? '' : 'No sessions were found in it.' };
  const r2 = await importSessions(res.sessions, { dedupe: true });
  if (r2.canceled) return r2;
  return { ...r2, notes: res.skipped.slice(0, 8) };
}));

// ---------- encryption password (optional) ----------
// Re-encrypts every saved secret: each one is read with the current method and written with the new one. A secret that cannot be read is left as it is.
const reseal = async (list, toFn) => { for (const s of list) for (const f of ['password', 'passphrase']) { if (!s[f]) continue; const plain = await dec(s[f]); if (plain) s[f] = await toFn(plain); } return list; };
const wipeKey = () => { if (vaultKey) { try { vaultKey.fill(0); } catch {} } vaultKey = null; }; // zero the key in memory, not just forget it
const wipeFile = f => { try { const n = fs.statSync(f).size; fs.writeFileSync(f, crypto.randomBytes(n)); } catch {} try { fs.unlinkSync(f); } catch {} }; // overwrite before deleting a copy that held sealed secrets
const vaultStatus = () => ({ enabled: vaultOn(), unlocked: !!vaultKey, remembered: !!(vaultMeta() && vaultMeta().remember) });
const vaultFail = { ok: false, error: 'That password is not right' };
const keyringOk = () => { try { if (!safeStorage.isEncryptionAvailable()) return false; if (IS_LINUX && safeStorage.getSelectedStorageBackend && safeStorage.getSelectedStorageBackend() === 'basic_text') return false; return true; } catch { return false; } };
// "Remember on this computer": the key is kept in the system keyring (Windows DPAPI / Linux keyring) so the password is not asked again here.
const rememberKey = async (meta, key) => { meta.remember = await encSys(key.toString('base64')); };
let vaultBusy = false; // one change at a time
const vaultOp = fn => serial(async (...a) => { if (vaultBusy) return { ok: false, error: 'Another change is still running' }; vaultBusy = true; try { return await fn(...a); } catch (e) { return { ok: false, error: String(e.message || e) }; } finally { vaultBusy = false; } });
const slow = async () => { await new Promise(r => setTimeout(r, 700)); return vaultFail; }; // a wrong guess costs time
ipcMain.handle('vault:status', () => vaultStatus());
ipcMain.handle('vault:enable', vaultOp(async (_e, pw, remember) => {
  if (vaultOn()) return { ok: false, error: 'An encryption password is already set' };
  if (remember && !keyringOk()) return { ok: false, error: 'This computer has no system keyring, so the password cannot be remembered here' };
  const v = await VAULT.create(pw), list = readSessions();
  const sealedList = await reseal(list, async plain => VAULT.seal(v.key, plain)); // read with the keyring first, seal with the new key
  if (remember) await rememberKey(v.meta, v.key);
  writeJson('vault.json', v.meta); vaultMetaCache = v.meta; vaultKey = v.key; // vault first: a half-finished run still opens, old entries are read with the keyring
  writeJson('sessions.json', sealedList);
  return { ok: true, ...vaultStatus() };
}));
ipcMain.handle('vault:unlock', async (_e, pw, remember) => {
  if (!vaultOn()) return { ok: true, ...vaultStatus() };
  const k = await VAULT.unlock(vaultMeta(), pw); if (!k) return slow();
  vaultKey = k;
  if (remember && keyringOk() && !vaultMeta().remember) { const m = { ...vaultMeta() }; await rememberKey(m, k); writeJson('vault.json', m); vaultMetaCache = m; }
  return { ok: true, ...vaultStatus() };
});
ipcMain.handle('vault:lock', () => { if (vaultOn()) wipeKey(); return vaultStatus(); });
ipcMain.handle('vault:remember', vaultOp(async (_e, on) => {
  if (!vaultOn() || !vaultKey) return { ok: false, error: 'Unlock first' };
  const m = { ...vaultMeta() };
  if (on) { if (!keyringOk()) return { ok: false, error: 'This computer has no system keyring, so the password cannot be remembered here' }; await rememberKey(m, vaultKey); } else delete m.remember;
  writeJson('vault.json', m); vaultMetaCache = m; return { ok: true, ...vaultStatus() };
}));
ipcMain.handle('vault:change', vaultOp(async (_e, oldPw, newPw) => {
  if (!vaultOn()) return { ok: false, error: 'No encryption password is set' };
  const oldKey = await VAULT.unlock(vaultMeta(), oldPw); if (!oldKey) return slow();
  const wasRemembered = !!vaultMeta().remember;
  vaultKey = oldKey; const nv = await VAULT.create(newPw), list = readSessions();
  await reseal(list, async plain => VAULT.seal(nv.key, plain));
  if (wasRemembered && keyringOk()) await rememberKey(nv.meta, nv.key);
  const bak = userFile('sessions.json') + '.pre-change'; try { fs.copyFileSync(userFile('sessions.json'), bak); } catch {} // safety copy until both files are written
  writeJson('sessions.json', list); writeJson('vault.json', nv.meta); vaultMetaCache = nv.meta; const prev = vaultKey; vaultKey = nv.key; try { prev.fill(0); } catch {}
  wipeFile(bak);
  return { ok: true, ...vaultStatus() };
}));
ipcMain.handle('vault:disable', vaultOp(async (_e, pw) => {
  if (!vaultOn()) return { ok: false, error: 'No encryption password is set' };
  const k = await VAULT.unlock(vaultMeta(), pw); if (!k) return slow();
  vaultKey = k; const list = readSessions();
  await reseal(list, plain => encSys(plain)); // back to the system keyring
  writeJson('sessions.json', list);
  try { fs.unlinkSync(userFile('vault.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  vaultMetaCache = null; wipeKey();
  return { ok: true, ...vaultStatus() };
}));
// At start: when the password was remembered on this computer, the key comes back from the system keyring.
const autoUnlock = async () => {
  try { const m = vaultMeta(); if (!m || !m.remember) return; const k = Buffer.from(await dec(m.remember), 'base64'); if (k.length === 32 && VAULT.verify(m, k)) vaultKey = k; } catch {}
};

// ---------- SSH keys: generate a key pair, and put its public half on a server ----------
// The private key is written where the user chooses (owner-only permissions) and never leaves this computer; a passphrase only encrypts that file.
const pubFingerprint = line => { try { return 'SHA256:' + crypto.createHash('sha256').update(Buffer.from(String(line).trim().split(/\s+/)[1], 'base64')).digest('base64').replace(/=+$/, ''); } catch { return ''; } };
const PUBKEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) [A-Za-z0-9+\/=]+(?: [\w@.+\- ]*)?$/;
ipcMain.handle('keys:generate', async (e, o) => {
  try {
    o = o || {}; const type = ['ed25519', 'rsa', 'ecdsa'].includes(o.type) ? o.type : 'ed25519';
    const comment = String(o.comment || '').replace(/[^\w@.+\- ]/g, '').trim().slice(0, 80) || 'maroshell', pass = String(o.passphrase || '');
    if (pass && pass.length < 5) return { ok: false, error: 'A passphrase needs at least 5 characters (or leave it empty).' };
    const sshDir = path.join(os.homedir(), '.ssh'), def = path.join(sshDir, 'id_' + type);
    const r = process.env.MARO_TEST_KEY_PATH ? { canceled: false, filePath: process.env.MARO_TEST_KEY_PATH } // the tests cannot click a save dialog
      : await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: 'Save the new private key as', defaultPath: fs.existsSync(def) ? path.join(sshDir, 'id_' + type + '_' + Date.now().toString(36)) : def, buttonLabel: 'Generate and save' }); // never proposes a name that would overwrite an existing key
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    const file = r.filePath; fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const kp = await new Promise((res, rej) => sshUtils.generateKeyPair(type, { comment, ...(type === 'rsa' ? { bits: 4096 } : type === 'ecdsa' ? { bits: 256 } : {}), ...(pass ? { passphrase: pass, cipher: 'aes256-ctr', rounds: 16 } : {}) }, (er, k) => er ? rej(er) : res(k)));
    fs.writeFileSync(file, kp.private, { mode: 0o600 }); try { fs.chmodSync(file, 0o600); } catch {}
    if (IS_WIN) await new Promise(res => execFile('icacls', [file, '/inheritance:r', '/grant:r', os.userInfo().username + ':F'], { windowsHide: true, timeout: 8000 }, () => res())); // only you may read the key file (best effort)
    fs.writeFileSync(file + '.pub', kp.public.trim() + '\n', { mode: 0o644 });
    return { ok: true, path: file, pubPath: file + '.pub', publicKey: kp.public.trim(), fingerprint: pubFingerprint(kp.public), type, encrypted: !!pass };
  } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
// Like ssh-copy-id: adds the public key to ~/.ssh/authorized_keys on the server of an open SSH tab (once, with the right permissions).
ipcMain.handle('keys:install', (_e, tabId, pub) => new Promise(resolve => {
  const c = conns.get(String(tabId)); pub = String(pub || '').trim();
  if (!c || c.kind !== 'ssh' || !c.client) return resolve({ ok: false, error: 'Open an SSH session first and select its tab.' });
  if (!PUBKEY_RE.test(pub)) return resolve({ ok: false, error: 'That does not look like a public key.' });
  const cmd = `umask 077; mkdir -p ~/.ssh; touch ~/.ssh/authorized_keys; grep -qxF '${pub}' ~/.ssh/authorized_keys || printf '%s\\n' '${pub}' >> ~/.ssh/authorized_keys; chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys; echo MARO_KEY_OK`;
  try {
    c.client.exec(cmd, (err, ch) => {
      if (err) return resolve({ ok: false, error: err.message });
      let out = ''; ch.on('data', d => { if (out.length < 2000) out += d; }); ch.stderr.on('data', d => { if (out.length < 2000) out += d; });
      ch.on('close', () => resolve(out.includes('MARO_KEY_OK') ? { ok: true } : { ok: false, error: out.trim().slice(0, 200) || 'The server did not accept the command (is it a Linux or macOS server?)' }));
    });
  } catch (e) { resolve({ ok: false, error: e.message }); }
}));

// ---------- macros: recorded keystrokes can include a typed password, so they are kept encrypted (system keyring), not in the page's plain storage ----------
ipcMain.handle('macros:load', async () => {
  try { const v = readJson('macros.json', []); return Array.isArray(v) ? (await Promise.all(v.filter(m => m && typeof m === 'object').map(async m => ({ name: String(m.name || ''), text: await dec(String(m.text || '')) })))) : []; } catch { return []; }
});
ipcMain.handle('macros:save', serial(async (_e, list) => {
  if (!Array.isArray(list)) return false;
  const out = []; for (const m of list.slice(0, 500)) if (m && typeof m.name === 'string') out.push({ name: m.name.slice(0, 200), text: await encSys(String(m.text || '').slice(0, 200000)) });
  writeJson('macros.json', out); return true;
}));
ipcMain.handle('clip:read', () => clipboard.readText());
ipcMain.on('clip:write', (_e, t) => clipboard.writeText(t));
ipcMain.handle('dlg:openKey', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Select private key', properties: ['openFile'], defaultPath: path.join(app.getPath('home'), '.ssh') });
  return r.canceled ? null : r.filePaths[0];
});

// ---------- connectivity check (TCP) ----------
function probe(host, port, timeout = 2500) {
  return new Promise(res => {
    const pn = Number(port); if (!host || !Number.isInteger(pn) || pn < 1 || pn > 65535) return res(null);
    const t0 = Date.now(); let s; try { s = net.connect({ host: String(host), port: pn }); } catch { return res(null); }
    const end = v => { s.destroy(); res(v); };
    s.setTimeout(timeout); s.on('connect', () => end(Date.now() - t0)); s.on('timeout', () => end(null)); s.on('error', () => end(null));
  });
}
ipcMain.handle('link:open', (_e, url) => { if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url); });
ipcMain.handle('app:version', () => app.getVersion());
// Update check: asks GitHub for the newest stable release. Nothing is sent but the request itself; no auto-download.
const REPO = 'Sreekanth-Maro/Maroshell';
const semver = v => String(v).replace(/^v/, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
const isNewer = (a, b) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
// How this copy of MaroShell can update itself: Windows installer, Linux AppImage (swap the file), Linux .deb (install through the system's password prompt).
function updateHow() {
  if (IS_WIN) return { kind: 'exe' };
  if (IS_MAC) {
    const b = P.macAppBundle(); if (!b) return { kind: null, why: 'This copy is not running from an app folder, so it cannot update itself. Download the new zip from the release page.' };
    if (P.macTranslocated(b)) return { kind: null, why: 'macOS is running MaroShell from a locked temporary place (a disk image, or the folder it was just downloaded to). Drag MaroShell into Applications, open it from there, and it can update itself.' };
    try { fs.accessSync(path.dirname(b), fs.constants.W_OK); fs.accessSync(b, fs.constants.W_OK); return { kind: 'mac' }; } catch { return { kind: null, why: 'The folder that holds MaroShell is not writable by you, so it cannot replace itself. Download the new zip from the release page.' }; }
  }
  if (!IS_LINUX) return { kind: null, why: 'Self-update is not available on this system.' };
  if (process.env.APPIMAGE) { try { fs.accessSync(path.dirname(process.env.APPIMAGE), fs.constants.W_OK); return { kind: 'appimage' }; } catch { return { kind: null, why: 'The folder holding the AppImage is not writable, so it cannot replace itself.' }; } }
  let pkg = false; try { require('child_process').execFileSync('dpkg-query', ['-S', process.execPath], { stdio: 'ignore', timeout: 5000 }); pkg = true; } catch {}
  if (pkg) return P.findExe(['pkexec'], P.cleanEnv().PATH) && P.findExe(['apt-get'], P.cleanEnv().PATH + ':/usr/sbin:/sbin') ? { kind: 'deb' } : { kind: null, why: 'Installing a .deb needs the system password prompt (pkexec), which is not available here.' };
  return { kind: null, why: 'This copy was not installed from the AppImage or the .deb, so it cannot update itself.' };
}
ipcMain.handle('update:check', async () => {
  const current = app.getVersion();
  try {
    const r = await enet.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { 'User-Agent': 'MaroShell', Accept: 'application/vnd.github+json' } });
    if (!r.ok) return { ok: false, error: 'HTTP ' + r.status };
    const j = await r.json();
    if (!(j.tag_name && isNewer(j.tag_name, current))) { pendingUpdate = null; return { ok: true, available: false, current }; }
    const asset = re => (j.assets || []).find(a => re.test(a.name));
    const how = updateHow(), exe = how.kind && asset(P.updateAssetRe(how.kind)), sums = asset(/^SHA256SUMS\.txt$/);
    const sig = asset(/^SHA256SUMS\.txt\.sig$/);
    pendingUpdate = exe && sums && sig ? { exe: exe.browser_download_url, sums: sums.browser_download_url, sig: sig.browser_download_url, kind: how.kind } : null;
    const notes = String(j.body || '').replace(/\r/g, '').replace(/\*\*/g, '').replace(/^#+\s*/gm, '').trim().slice(0, 1500);
    return { ok: true, available: true, current, version: j.tag_name.replace(/^v/, ''), url: j.html_url, notes, canInstall: !!pendingUpdate, why: pendingUpdate ? '' : (how.why || (exe && sums && !sig ? 'This release is not signed, so it cannot be installed from inside MaroShell. Download it from the release page.' : '')) };
  } catch (e) { return { ok: false, error: e.message }; }
});
// ---------- one-click update: download the installer from this repo's release, verify SHA-256, install silently, restart ----------
const UPDATE_PREFIX = `https://github.com/${REPO}/releases/download/`;
let pendingUpdate = null; // set by update:check; the renderer never supplies URLs
const { downloadVerified, sha256File } = require('./updatecore');
// Release key: every release's SHA256SUMS.txt is signed (Ed25519) by the maintainer's private key, which lives only in the repository's CI secrets.
// An update is installed only when that signature checks out against this public key.
const UPDATE_PUBKEY = 'MCowBQYDK2VwAyEAXc6PBLcoKN4CUjr83d474CZG86euPjom7L7deJSn+Aw=';
const verifyOpts = u => ({ publicKey: UPDATE_PUBKEY, sigUrl: u.sig });
const dl = (u, dest, prog, extra) => downloadVerified(enet.fetch.bind(enet), u.exe, u.sums, dest, prog, { ...verifyOpts(u), ...extra });
// Run the installer directly (no PowerShell helper, which security software often blocks). The NSIS installer closes the
// running app itself, installs silently and, with --force-run, starts the new version when it is done.
function launchInstaller(installer) {
  return new Promise((resolve, reject) => {
    const p = spawn(installer, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
    p.once('error', reject); p.once('spawn', () => { p.unref(); resolve(); });
  });
}
// Old downloaded installers are left in %TEMP% because the installer is still running when the app quits; tidy them up at start.
function cleanOldInstallers() {
  try { const t = app.getPath('temp'); for (const f of fs.readdirSync(t)) { if (IS_WIN && /^MaroShell-Setup-[\d.]+(-[\w.]+)?\.exe$/.test(f)) try { fs.unlinkSync(path.join(t, f)); } catch {} else if (/^maro-update-/.test(f)) try { fs.rmSync(path.join(t, f), { recursive: true, force: true }); } catch {} } } catch {}
}
let updating = false;
const privateTemp = () => fs.mkdtempSync(path.join(app.getPath('temp'), 'maro-update-')); // a folder only this user can use, so nobody can swap the installer between check and install
ipcMain.handle('update:install', async () => {
  if (updating) return { ok: false, error: 'An update is already in progress.' };
  updating = true;
  try { return await installUpdate(); } finally { updating = false; }
});
async function installUpdate() {
  if (!(await closeEditor())) return { ok: false, error: 'Save or close the files open in MaroText first, then update again.' };
  const u = pendingUpdate;
  if (!u || !u.exe || !u.sums || !u.sig || !u.exe.startsWith(UPDATE_PREFIX) || !u.sums.startsWith(UPDATE_PREFIX) || !u.sig.startsWith(UPDATE_PREFIX)) return { ok: false, error: 'no update is available' };
  if (!app.isPackaged && !(IS_MAC && P.macAppBundle())) return { ok: false, error: 'one-click update works in the installed app only' }; // the macOS zip runs under Electron's own program name, so isPackaged is false there
  try {
    if (IS_MAC && u.kind === 'mac') { // zip: download + verify, unpack, sign on this Mac, swap after we quit
      const bundle = P.macAppBundle(), tmpDir = privateTemp(), dest = path.join(tmpDir, path.basename(new URL(u.exe).pathname)), out = path.join(tmpDir, 'new');
      const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { timeout: 180000, maxBuffer: 8 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error(cmd + ' failed: ' + String(se || e.message).trim().slice(0, 200))) : res(so)));
      const walk = (d, f) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p0 = path.join(d, e.name); if (e.isDirectory()) walk(p0, f); else if (e.isFile()) f(p0, e.name); } };
      try {
        let want = ''; await dl(u, dest, p => send('update:progress', Math.min(95, p)), { onHash: h => { want = h; } });
        if ((await sha256File(dest)) !== want) throw new Error('the downloaded file changed after it was checked, so it was deleted');
        fs.mkdirSync(out); await run('ditto', ['-x', '-k', dest, out]);
        const fresh = path.join(out, 'MaroShell.app'); if (!fs.existsSync(path.join(fresh, 'Contents', 'MacOS'))) throw new Error('the downloaded zip does not contain MaroShell.app');
        await run('xattr', ['-cr', fresh]); // the same steps as open-maroshell.command, on this Mac: Apple Silicon only runs signed code
        const sign = []; for (const sub of ['app', 'freerdp']) { const d = path.join(fresh, 'Contents', 'Resources', sub); if (fs.existsSync(d)) walk(d, (p0, n) => { if (sub === 'freerdp' || /\.(node|dylib)$/.test(n) || n === 'spawn-helper') sign.push(p0); }); }
        for (const f of sign) await run('codesign', ['--force', '--sign', '-', f]);
        await run('codesign', ['--force', '--deep', '--sign', '-', fresh]); await run('codesign', ['--verify', '--deep', '--strict', fresh]);
        send('update:progress', 100);
        spawn('/bin/sh', ['-c', P.MAC_SWAP_SCRIPT, 'sh', String(process.pid), bundle, fresh, tmpDir], { detached: true, stdio: 'ignore' }).unref();
      } catch (e) { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} return { ok: false, error: e.message }; }
      setTimeout(() => app.quit(), 1000);
      return { ok: true };
    }
    if (IS_LINUX && u.kind === 'deb') { // .deb: download, verify, install through polkit (graphical password prompt), relaunch
      const tmpDir = privateTemp(), dest = path.join(tmpDir, path.basename(new URL(u.exe).pathname));
      await dl(u, dest, p => send('update:progress', p));
      send('update:progress', 100);
      const env = P.cleanEnv(), pk = P.findExe(['pkexec'], env.PATH); let out = '';
      const code = await new Promise(res => { const c = spawn(pk, ['apt-get', 'install', '-y', dest], { env, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', d => out = (out + d).slice(-1500)); c.stderr.on('data', d => out = (out + d).slice(-1500)); c.on('error', () => res(-1)); c.on('exit', res); });
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
      if (code !== 0) return { ok: false, error: code === 126 || code === 127 ? 'Permission was not granted.' : 'The package install failed (code ' + code + '). ' + out.trim().split('\n').slice(-2).join(' ') };
      spawn('/bin/sh', ['-c', 'sleep 3; exec "$0"', process.execPath], { detached: true, stdio: 'ignore', env }).unref();
      setTimeout(() => app.quit(), 1000);
      return { ok: true };
    }
    if (IS_LINUX) { // AppImage: download next to the current file, verify, swap it in, relaunch once this process has exited
      const target = process.env.APPIMAGE; if (!target) return { ok: false, error: 'this copy was not installed as an AppImage; download the update from the release page' };
      const dest = target + '.new';
      let want = ''; await dl(u, dest, p => send('update:progress', p), { onHash: h => { want = h; } });
      if ((await sha256File(dest)) !== want) { try { fs.unlinkSync(dest); } catch {} throw new Error('the downloaded file changed after it was checked, so it was deleted'); } // nobody can swap it between the check and the install
      fs.chmodSync(dest, 0o755); fs.renameSync(dest, target);
      spawn('/bin/sh', ['-c', 'sleep 3; exec "$0"', target], { detached: true, stdio: 'ignore', env: P.cleanEnv() }).unref();
      setTimeout(() => app.quit(), 1000);
      return { ok: true };
    }
    const dest = path.join(privateTemp(), path.basename(new URL(u.exe).pathname));
    let want = ''; await dl(u, dest, p => send('update:progress', p), { onHash: h => { want = h; } });
    if ((await sha256File(dest)) !== want) { try { fs.unlinkSync(dest); } catch {} throw new Error('the downloaded file changed after it was checked, so it was deleted'); }
    await launchInstaller(dest);
    setTimeout(() => app.quit(), 1500);
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
}
ipcMain.handle('update:open', (_e, url) => { if (typeof url === 'string' && url.startsWith(`https://github.com/${REPO}/`)) shell.openExternal(url); });
// At most 16 probes at a time (600 saved hosts used to open 600 sockets and 600 name lookups at once).
ipcMain.handle('net:check', async (_e, targets) => {
  const out = {}, list = (Array.isArray(targets) ? targets : []).filter(t => t && typeof t.id === 'string'); let next = 0;
  const worker = async () => { while (next < list.length) { const t = list[next++]; out[t.id] = await probe(t.host, t.port); } };
  await Promise.all(Array.from({ length: Math.min(16, list.length) }, worker));
  return out;
});

// ---------- connections ----------
const send = (ch, ...a) => { if (ch === 'ssh:closed') cancelTabTransfers(a[0]); if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); }; // a closed connection stops its transfers
const outText = (id, t) => send('ssh:data', id, Buffer.from(t, 'utf8').toString('binary'));

const khRead = () => {
  const kh = readJson('known_hosts.json', {}, true);
  if (!kh || typeof kh !== 'object' || Array.isArray(kh)) throw new Error('known_hosts.json is not a valid host list'); // fail closed: never trust on a damaged list
  return kh;
};
// The fingerprint the way OpenSSH shows it (SHA256:base64), so it can be compared with `ssh-keygen -lf` on the server.
const fingerprint = hex => 'SHA256:' + Buffer.from(String(hex), 'hex').toString('base64').replace(/=+$/, '');
const pendingTrust = new Map(); // host:port:hash -> the question already on screen, so several tabs to one new server ask once
// 'ok' (known and matching), 'mismatch' (known but different: refused) or 'declined' (new host, the user said no).
// A host seen for the first time is no longer trusted silently: the user is shown the fingerprint and must confirm it.
async function verifyHost(host, port, hash) {
  const k = `${host}:${port}`, kh = khRead();
  if (kh[k]) return kh[k] === hash ? 'ok' : 'mismatch';
  const id = `${k}:${hash}`;
  if (!pendingTrust.has(id)) {
    pendingTrust.set(id, (async () => {
      let yes = !!process.env.MARO_TRUST_NEW_HOSTS; // test harness only: the automated suites have nobody to click
      if (!yes) {
        const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, { type: 'question', buttons: ['Trust and connect', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, title: 'New SSH server',
          message: `MaroShell has not connected to ${host}:${port} before.`, detail: `Its key fingerprint is:\n\n${fingerprint(hash)}\n\nOnly continue if this matches the fingerprint of the server (ask its administrator, or run "ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub" on it). If it does not match, someone may be intercepting the connection.` });
        yes = r.response === 0;
      }
      if (!yes) return 'declined';
      const cur = khRead(); if (!cur[k]) { cur[k] = hash; writeJson('known_hosts.json', cur); }
      return cur[k] === hash ? 'ok' : 'mismatch';
    })().finally(() => pendingTrust.delete(id)));
  }
  return pendingTrust.get(id);
}
ipcMain.handle('hosts:forget', (_e, host, port) => { try { const kh = readJson('known_hosts.json', {}); delete kh[`${host}:${port}`]; writeJson('known_hosts.json', kh); } catch {} });

// true on an Apple Silicon Mac, even for a program running under Rosetta (then process.arch says x64)
let macArmCache; const macArm = () => { if (macArmCache === undefined) { try { macArmCache = require('child_process').execFileSync('sysctl', ['-n', 'hw.optional.arm64'], { encoding: 'utf8', timeout: 2000 }).trim() === '1'; } catch { macArmCache = false; } } return macArmCache; };
// macOS: a program started from the Dock does not inherit DISPLAY; XQuartz keeps it in launchd (a socket path such as /private/tmp/com.apple.launchd.x/org.xquartz:0)
const macDisplay = () => { try { return require('child_process').execFileSync('launchctl', ['getenv', 'DISPLAY'], { encoding: 'utf8', timeout: 3000 }).trim(); } catch { return ''; } };
// ---------- remote monitoring (like MobaXterm's bottom bar): one small read-only command over a second SSH channel ----------
const MON_CMD = [
  '[ -r /proc/stat ] || { echo UNSUPPORTED; exit 0; }',
  'echo "H:$(hostname 2>/dev/null)"',
  'echo "U:$(cut -d. -f1 /proc/uptime)"',
  "sed -n 's/^cpu  */C:/p' /proc/stat",
  `awk '/^(MemTotal|MemAvailable|MemFree|Buffers|Cached):/{print "M:"$1" "$2}' /proc/meminfo`,
  `awk 'NR>2{sub(":"," ");if($1!="lo"){r+=$2;t+=$10}}END{print "N:"r+0" "t+0}' /proc/net/dev`,
  'echo "S:$(id -un 2>/dev/null) $(who 2>/dev/null | grep -c "^$(id -un 2>/dev/null) ")"',
  `df -P -k 2>/dev/null | awk 'NR>1 && $1 ~ /^\\/dev\\// && $1 !~ /loop/ {print "D:"$6" "$5" "$3" "$2" "$1}'`
].join('\n');
// Windows servers (OpenSSH for Windows): same line protocol, produced by PowerShell. Sent as -EncodedCommand so it works from cmd.exe or PowerShell alike.
const WIN_PS = [
  "$ErrorActionPreference='SilentlyContinue';$ProgressPreference='SilentlyContinue'",
  "$os=Get-CimInstance Win32_OperatingSystem",
  "'H:'+$env:COMPUTERNAME",
  "'U:'+[int]((Get-Date)-$os.LastBootUpTime).TotalSeconds",
  "'P:'+[int](Get-CimInstance Win32_Processor|Measure-Object -Property LoadPercentage -Average).Average",
  "'M:MemTotal: '+$os.TotalVisibleMemorySize",
  "'M:MemAvailable: '+$os.FreePhysicalMemory",
  "$r=0;$t=0;foreach($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()){if($n.OperationalStatus -eq 'Up' -and $n.NetworkInterfaceType -ne 'Loopback' -and $n.NetworkInterfaceType -ne 'Tunnel'){$s=$n.GetIPv4Statistics();$r+=$s.BytesReceived;$t+=$s.BytesSent}}",
  "'N:'+$r+' '+$t",
  "$u=$env:USERNAME;$c=0;foreach($l in (quser 2>$null)){$f=($l -replace '^[> ]+','') -split '\\s+';if($f[0] -ieq $u){$c++}}",
  "'S:'+$u+' '+$c",
  "foreach($d in Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3'){if($d.Size){$id=$d.DeviceID.TrimEnd(':');'D:'+$id+' '+[int](100*($d.Size-$d.FreeSpace)/$d.Size)+'% '+[long](($d.Size-$d.FreeSpace)/1KB)+' '+[long]($d.Size/1KB)+' '+$id}}"
].join('\n');
const WIN_CMD = 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + Buffer.from(WIN_PS, 'utf16le').toString('base64');
function parseMon(out, st) {
  if (/UNSUPPORTED/.test(out)) return { unsupported: true };
  const r = { disks: [] }; const mem = {}; const now = Date.now(); let seen = 0, err = null;
  for (const line of out.split('\n')) {
    const k = line[0], v = line.slice(2).trim(); if (line[1] !== ':') continue; seen++;
    if (k === 'E') err = v;
    else if (k === 'H') r.host = v;
    else if (k === 'U') r.uptime = Number(v) || 0;
    else if (k === 'P') r.cpu = Math.max(0, Math.min(100, Number(v) || 0)); // Windows reports CPU % directly
    else if (k === 'C') { const n = v.split(/\s+/).map(Number); const idle = (n[3] || 0) + (n[4] || 0), total = n.reduce((x, y) => x + (y || 0), 0);
      if (st.cpu) { const dt = total - st.cpu.total, di = idle - st.cpu.idle; if (dt > 0) r.cpu = Math.max(0, Math.min(100, Math.round(100 * (1 - di / dt)))); }
      st.cpu = { total, idle }; }
    else if (k === 'M') { const [name, kb] = v.split(/\s+/); mem[name.replace(':', '')] = Number(kb) * 1024; }
    else if (k === 'N') { const [rx, tx] = v.split(/\s+/).map(Number);
      if (st.net && now > st.net.t) { const s = (now - st.net.t) / 1000; r.down = Math.max(0, (rx - st.net.rx) * 8 / 1e6 / s); r.up = Math.max(0, (tx - st.net.tx) * 8 / 1e6 / s); }
      st.net = { rx, tx, t: now }; }
    else if (k === 'S') { const [user, n] = v.split(/\s+/); r.user = user; r.sessions = Number(n) || 0; }
    else if (k === 'D') { const [mnt, pct, used, total, dev] = v.split(/\s+/); if (dev && r.disks.some(x => x.dev === dev)) continue; r.disks.push({ dev, mnt, pct: parseInt(pct, 10) || 0, used: Number(used) * 1024, total: Number(total) * 1024 }); }
  }
  if (err) return { error: err };
  if (!seen) return null; // nothing recognisable (error output, restricted shell): show nothing rather than an empty bar
  if (mem.MemTotal) { const avail = mem.MemAvailable != null ? mem.MemAvailable : (mem.MemFree || 0) + (mem.Buffers || 0) + (mem.Cached || 0); r.memTotal = mem.MemTotal; r.memUsed = Math.max(0, mem.MemTotal - avail); }
  return r;
}
function startMonitor(entry, tabId) {
  if (entry.mon) return;
  const st = { cpu: null, net: null, busy: false, fails: 0, mode: null, idx: 0 };
  const CANDS = ['linux', 'win']; // detect the server type on the first ticks
  const tick = () => {
    if (st.busy || !entry.mon) return;
    const cur = st.mode || CANDS[st.idx];
    if (cur === 'win' && st.mode && Date.now() - st.last < 4500) return; // PowerShell is heavier: sample Windows hosts every ~5 s
    st.busy = true; st.last = Date.now();
    let out = '', finished = false; const fin = () => { if (!finished) { finished = true; st.busy = false; } };
    try {
      entry.client.exec(cur === 'win' ? WIN_CMD : MON_CMD, (err, ch) => {
        if (err) { fin(); if (++st.fails >= 3) stopMonitor(entry); return; }
        ch.on('data', d => { if (out.length < 20000) out += d; }); ch.stderr.on('data', () => {});
        ch.on('close', () => {
          fin(); const r = parseMon(out, st);
          if (r && !r.unsupported) { st.mode = cur; st.fails = 0; send('mon:data', tabId, r); return; }
          st.cpu = st.net = null;
          if (!st.mode) { if (++st.idx < CANDS.length) return tick(); send('mon:data', tabId, { unsupported: true }); stopMonitor(entry); return; } // neither Linux nor Windows
          if (++st.fails >= 5) stopMonitor(entry);
        });
      });
    } catch { fin(); }
    setTimeout(fin, 12000); // never let one stuck command block monitoring forever
  };
  entry.mon = setInterval(tick, 3000); tick();
}
function stopMonitor(entry) { if (entry.mon) { clearInterval(entry.mon); entry.mon = null; } }
ipcMain.on('mon:set', (_e, id, on) => { const c = conns.get(id); if (c && c.kind === 'ssh') on ? startMonitor(c, id) : stopMonitor(c); });

// ---------- monitoring for RDP leaves: no SSH shell to piggy-back on, so read the Windows host via WMI/WinRM with the saved RDP account ----------
const WINMON_PS = [
  "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'",
  "$h=[Console]::In.ReadLine();$u=[Console]::In.ReadLine();$p=[Console]::In.ReadLine()",
  "function Msg($e){$m=($e.Exception.Message -replace '\\s+',' ').Trim();if($m -match 'TrustedHosts'){'host is not in the local WinRM TrustedHosts list'}elseif($m -match 'RPC server'){'RPC/DCOM unreachable (firewall or host offline)'}elseif($m -match 'denied|logon failure|user name or password'){'access denied (wrong password or not an administrator)'}else{$m.Substring(0,[Math]::Min(160,$m.Length))}}",
  "$cred=$null;if($u){$cred=New-Object System.Management.Automation.PSCredential($u,(ConvertTo-SecureString $p -AsPlainText -Force))}",
  "$errs=@();$s=$null",
  "foreach($proto in 'Wsman','Dcom'){try{$o=New-CimSessionOption -Protocol $proto;$a=@{ComputerName=$h;SessionOption=$o;OperationTimeoutSec=20};if($cred){$a.Credential=$cred};$s=New-CimSession @a;$null=Get-CimInstance -CimSession $s Win32_OperatingSystem;break}catch{$errs+=($proto+': '+(Msg $_));$s=$null}}",
  "if(-not $s){'E:'+(($errs -join ' | ')+' (the remote host must allow WMI/WinRM and the account needs admin rights)');'END';exit}",
  "while($true){try{",
  "$os=Get-CimInstance -CimSession $s Win32_OperatingSystem",
  "'H:'+$os.CSName",
  "'U:'+[int]($os.LocalDateTime-$os.LastBootUpTime).TotalSeconds",
  "'P:'+[int](Get-CimInstance -CimSession $s Win32_Processor|Measure-Object -Property LoadPercentage -Average).Average",
  "'M:MemTotal: '+$os.TotalVisibleMemorySize",
  "'M:MemAvailable: '+$os.FreePhysicalMemory",
  "$r=0;$t=0;foreach($n in (Get-CimInstance -CimSession $s Win32_PerfRawData_Tcpip_NetworkInterface|Where-Object{$_.Name -notmatch 'isatap|Loopback|Teredo|Pseudo|6to4'})){$r+=[double]$n.BytesReceivedPersec;$t+=[double]$n.BytesSentPersec}",
  "'N:'+$r+' '+$t",
  "$c=@(Get-CimInstance -CimSession $s Win32_LogonSession -Filter 'LogonType=2 OR LogonType=10').Count",
  "'S:'+$(if($u){$u}else{$env:USERNAME})+' '+$c",
  "foreach($d in Get-CimInstance -CimSession $s Win32_LogicalDisk -Filter 'DriveType=3'){if($d.Size){$id=$d.DeviceID.TrimEnd(':');'D:'+$id+' '+[int](100*($d.Size-$d.FreeSpace)/$d.Size)+'% '+[long](($d.Size-$d.FreeSpace)/1KB)+' '+[long]($d.Size/1KB)+' '+$id}}",
  "}catch{'E:'+(Msg $_)};'END';Start-Sleep -Seconds 5}"
].join('\n');
const WINMON_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(WINMON_PS, 'utf16le').toString('base64')];
const extMons = new Map(); // leaf id -> { child | client+entry }
function stopExt(id) {
  const m = extMons.get(id); if (!m) return; extMons.delete(id);
  try { m.child && m.child.kill(); } catch {} try { m.entry && stopMonitor(m.entry); } catch {} try { m.client && m.client.end(); } catch {}
}
function startWinMon(id, host, user, pass) {
  const child = spawn('powershell.exe', WINMON_ARGS, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  extMons.set(id, { child }); const st = { cpu: null, net: null }; let buf = '', block = [];
  child.on('error', e => send('mon:data', id, { error: 'Could not start PowerShell: ' + e.message }));
  child.stdin.on('error', () => {});
  child.stdin.write([host, user || '', pass || ''].join('\n') + '\n'); // credentials go over stdin, never on the command line
  child.stdout.on('data', d => {
    buf += d.toString('utf8'); let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
      if (line === 'END') { const r = parseMon(block.join('\n'), st); block = []; if (r) send('mon:data', id, r); } else if (block.length < 200) block.push(line);
    }
  });
  child.on('exit', () => { if (extMons.get(id) && extMons.get(id).child === child) extMons.delete(id); });
}
ipcMain.on('mon:stop', (_e, id) => stopExt(id));
ipcMain.on('mon:start', (_e, id, cfg) => {
  stopExt(id); cfg = cfg || {}; const host = String(cfg.host || '');
  if (!/^[\w.\-:]+$/.test(host)) return;
  if (cfg.type === 'rdp') { if (IS_WIN) startWinMon(id, host, cfg.username, cfg.password); else send('mon:data', id, { error: 'Monitoring an RDP host needs MaroShell on Windows (it uses PowerShell). SSH hosts are monitored on every platform.' }); }
});
app.on('before-quit', () => { for (const id of [...extMons.keys()]) stopExt(id); });

// ---------- "Follow terminal folder": find the working directory of this tab's login shell on the server ----------
// The shell is started with the marker env var LC_MARO=<tabId> (sent through the SSH env request; OpenSSH servers accept LC_* by default).
// A short read-only command then finds the session-leader process carrying that marker in /proc and reads its cwd; if the server did not accept
// the variable it finds the shell through its parent sshd process instead. Linux servers only.
function cwdCmd(tabId, pid) {
  // Once the shell's pid is known, each check is one readlink (a few milliseconds, whatever the number of processes on the server).
  if (pid) return 'readlink /proc/' + pid + '/cwd 2>/dev/null';
  // Finding the shell, printing "<pid> <folder>": 1) by the marker variable (servers that accept LC_*); 2) with no server setting: every tab
  // is its own SSH connection, so its login shell is the session leader with a terminal among the children of the same sshd process as this
  // command ($PPID); 3) the same without ps, by reading /proc one process at a time (slow on a busy server).
  return 'for p in $(grep -l -a -e "LC_MARO=' + tabId + '" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3); do ' +
    's=$(sed "s/.*) //" /proc/$p/stat 2>/dev/null | awk \'{print $4}\'); [ "$s" = "$p" ] && { echo "$p $(readlink /proc/$p/cwd)"; exit; }; done; ' +
    'q=$PPID; for p in $(ps -o pid= -o sid= -o tty= --ppid $q 2>/dev/null | awk \'$1==$2 && $3!="?" {print $1}\'); do [ "$p" = "$$" ] && continue; echo "$p $(readlink /proc/$p/cwd)"; exit; done; ' +
    'for d in /proc/[0-9]*; do p=${d#/proc/}; [ "$p" = "$$" ] && continue; set -- $(sed "s/.*) //" $d/stat 2>/dev/null); ' +
    '[ "$2" = "$q" ] && [ "$4" = "$p" ] && [ "${5:-0}" != 0 ] && { echo "$p $(readlink $d/cwd)"; exit; }; done';
}
function startCwd(entry, tabId) {
  if (entry.cwdTimer || !/^\w+$/.test(tabId)) return;
  let busy = false, last = null, pid = null;
  const tick = () => {
    if (busy || !entry.cwdTimer) return; busy = true; let out = '', done = false; const fin = () => { if (!done) { done = true; busy = false; } };
    try {
      entry.client.exec(cwdCmd(tabId, pid), (err, ch) => {
        if (err) return fin();
        ch.on('data', d => { if (out.length < 4096) out += d; }); ch.stderr.on('data', () => {});
        ch.on('close', () => {
          fin(); let p = out.trim().split('\n')[0];
          if (!pid) { const m = /^(\d+) (.*)$/.exec(p); if (m) { pid = m[1]; p = m[2]; } else p = ''; } // learn the shell's pid once
          else if (!p) pid = null; // the shell is gone or the pid was reused: look it up again
          if (p && p[0] === '/' && p !== last) { last = p; send('cwd:data', tabId, p); }
        });
      });
    } catch { fin(); }
    setTimeout(fin, 6000);
  };
  entry.cwdTimer = setInterval(tick, 700); tick();
}
function stopCwd(entry) { if (entry.cwdTimer) { clearInterval(entry.cwdTimer); entry.cwdTimer = null; } }
ipcMain.on('cwd:set', (_e, id, on) => { const c = conns.get(id); if (c && c.kind === 'ssh') on ? startCwd(c, id) : stopCwd(c); });

// ---------- jump hosts (ProxyJump): connect through one or more saved SSH sessions ----------
const expandHome = p => String(p || '').replace(/^~(?=$|[\\/])/, os.homedir());
function authOpts(c) { // throws a readable error when the sign-in method cannot work on this machine
  const o = {};
  if (c.authType === 'key') {
    if (!c.keyPath) throw new Error('No private key file is set for this session.');
    o.privateKey = fs.readFileSync(expandHome(c.keyPath)); if (c.passphrase) o.passphrase = c.passphrase;
  } else if (c.authType === 'agent') {
    const sock = IS_WIN ? '\\\\.\\pipe\\openssh-ssh-agent' : process.env.SSH_AUTH_SOCK; // Windows OpenSSH agent pipe, or the Unix agent socket
    if (!sock) throw new Error('No SSH agent found (SSH_AUTH_SOCK is not set). Start ssh-agent and add your key with ssh-add, or choose another sign-in method.');
    o.agent = sock;
  } else o.password = c.password;
  return o;
}
function dialHop(h, sock, label) {
  return new Promise((resolve, reject) => {
    const c = new Client(); let mismatch = false, broken = false, declined = false, settled = false;
    const bad = m => { if (!settled) { settled = true; try { c.end(); } catch {} reject(new Error(`Jump host ${label}: ${m}`)); } };
    c.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => finish(prompts.map(() => h.password || '')));
    c.on('ready', () => { settled = true; resolve(c); });
    c.on('error', e => bad(broken ? 'known_hosts.json could not be read' : declined ? 'the server key was not trusted' : mismatch ? 'HOST KEY CHANGED (possible man-in-the-middle). Right-click that session > Forget host key if it was reinstalled.' : e.message));
    c.on('close', () => bad('connection closed'));
    const port = Number(h.port) || 22;
    try {
      c.connect({ host: h.host, port, username: h.username, readyTimeout: 90000, keepaliveInterval: 15000, tryKeyboard: true, hostHash: 'sha256', sock: sock || undefined, // long enough to read a first-use fingerprint prompt
        hostVerifier: (x, done) => { verifyHost(h.host, port, x).then(r => { if (r === 'mismatch') mismatch = true; if (r === 'declined') declined = true; done(r === 'ok'); }, () => { broken = true; done(false); }); }, ...authOpts(h) });
    } catch (e) { bad(e.message); }
  });
}
const forwardTo = (c, host, port) => new Promise((res, rej) => c.forwardOut('127.0.0.1', 0, host, port, (e, s) => e ? rej(new Error(`could not reach ${host}:${port} through the jump host (${e.message})`)) : res(s)));
async function throughJumps(cfg, entry) {
  const hops = cfg.jumps || []; let sock = null;
  for (let i = 0; i < hops.length; i++) {
    if (entry.userClosed) throw new Error('Cancelled'); // the tab was closed while an earlier hop was still being dialled
    const h = hops[i]; const label = h.name || h.host;
    const c = await dialHop(h, sock, label); entry.jumps.push(c);
    const next = i + 1 < hops.length ? hops[i + 1] : cfg;
    try { sock = await forwardTo(c, next.host, Number(next.port) || 22); } catch (e) { throw new Error(`Jump host ${label}: ${e.message}`); }
  }
  return sock;
}

// ---------- session logging: plain-text, timestamped, written to Documents\MaroShell Logs ----------
const logs = new Map(); // leaf id -> { stream, file }
const logDir = () => path.join(app.getPath('documents'), 'MaroShell Logs');
const safeFile = n => (String(n || 'session').replace(/[^\w.\- ]+/g, '_').replace(/^\.+/, '').slice(0, 60).trim() || 'session');
ipcMain.handle('log:start', (_e, id, name) => {
  if (typeof id !== 'string') return { ok: false, error: 'bad id' };
  if (logs.has(id)) return { ok: true, file: logs.get(id).file };
  try {
    fs.mkdirSync(logDir(), { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const file = path.join(logDir(), `${safeFile(name)}_${stamp}.log`); // the file name never comes from the renderer unsanitised
    const stream = fs.createWriteStream(file, { flags: 'a', mode: 0o600 }); stream.on('error', () => {});
    stream.write(`# MaroShell log - ${String(name || '').replace(/[\r\n]/g, ' ')} - started ${new Date().toISOString()}\n`);
    logs.set(id, { stream, file }); return { ok: true, file };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.on('log:append', (_e, id, text) => { const l = logs.get(id); if (l && typeof text === 'string') l.stream.write(text); });
ipcMain.on('log:stop', (_e, id) => { const l = logs.get(id); if (l) { logs.delete(id); try { l.stream.end(); } catch {} } });
ipcMain.handle('errlog:show', () => { try { const f = errLogFile(); if (fs.existsSync(f)) shell.showItemInFolder(f); else shell.openPath(app.getPath('userData')); return { ok: true, exists: fs.existsSync(f) }; } catch (e) { return { ok: false, error: e.message }; } });
ipcMain.handle('log:openFolder', async () => { try { fs.mkdirSync(logDir(), { recursive: true }); await shell.openPath(logDir()); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; } });
app.on('before-quit', () => { for (const [id] of [...logs]) { const l = logs.get(id); logs.delete(id); try { l.stream.end(); } catch {} } });

function connectSsh(tabId, cfg, resolve) {
  const client = new Client();
  const entry = { kind: 'ssh', client, stream: null, sftp: null, servers: [], jumps: [], live: false, exited: false, userClosed: false,
    write: b => entry.stream && entry.stream.write(b), resize: (c, r) => entry.stream && entry.stream.setWindow(r, c, 0, 0),
    close: () => { entry.userClosed = true; if (entry.signalClosed) entry.signalClosed(); stopMonitor(entry); stopCwd(entry); entry.servers.forEach(s => s.close()); try { client.end(); } catch {} setTimeout(() => { try { client.destroy(); } catch {} entry.jumps.forEach(j => { try { j.end(); } catch {} }); }, 1500); } };
  entry.label = cfg.name || cfg.host;
  entry.closedP = new Promise((_, rej) => { entry.signalClosed = () => rej(new Error('The connection was closed')); }); entry.closedP.catch(() => {}); // settles pending file-browser requests when the connection ends
  conns.set(tabId, entry);
  let done = false, hostMismatch = false, khBroken = false, hostDeclined = false;
  const fail = msg => { if (!done) { done = true; if (conns.get(tabId) === entry) conns.delete(tabId); try { client.end(); } catch {} entry.jumps.forEach(j => { try { j.end(); } catch {} }); resolve({ ok: false, error: msg }); } };

  client.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => finish(prompts.map(() => cfg.password || '')));
  // X11 forwarding (optional per session): the server gets a throw-away cookie; connections it opens back are joined to the X server on this computer
  let x11 = null, agentFwd = false; // agentFwd: the server may ask the SSH agent on this computer to sign (ssh -A); set below once an agent is found
  if (cfg.x11) {
    const disp = X11.parseDisplay(cfg.x11Display || (IS_WIN ? '' : process.env.DISPLAY || (IS_MAC ? macDisplay() : '')), IS_WIN);
    if (!disp) setTimeout(() => outText(tabId, `\r\n\x1b[33m[x11 forwarding is off: the display "${String(cfg.x11Display || process.env.DISPLAY || '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 40)}" is not valid. Use a form like :0 or 127.0.0.1:0]\x1b[0m\r\n`), 800);
    else {
      const fake = crypto.randomBytes(16);
      x11 = { cfg: { single: false, screen: disp.screen || 0, protocol: 'MIT-MAGIC-COOKIE-1', cookie: fake.toString('hex') }, disp };
      client.on('x11', X11.forwarder({ disp, fakeCookie: fake, real: X11.readCookie(disp, process.env), warn: t => outText(tabId, `\r\n\x1b[33m[x11: ${t}]\x1b[0m\r\n`) }));
    }
  }
  // remote forwards: the server announces a connection that arrived on a port we asked it to listen on
  client.on('tcp connection', (info, accept, reject) => {
    const t = entry.remote && entry.remote.get(info.destPort); if (!t) return reject();
    const sock = net.connect({ host: t.lhost, port: t.lport }); let accepted = false;
    sock.on('connect', () => { accepted = true; const ch = accept(); sock.pipe(ch); ch.pipe(sock); ch.on('close', () => sock.destroy()); ch.on('error', () => sock.destroy()); sock.on('close', () => { try { ch.close(); } catch {} }); });
    sock.on('error', () => { if (!accepted) { accepted = true; reject(); } else sock.destroy(); });
  });
  client.on('ready', () => {
    const startShell = withX11 => client.shell({ term: 'xterm-256color', cols: cfg.cols || 120, rows: cfg.rows || 30 }, { env: { LC_MARO: tabId }, ...(withX11 ? { x11: x11.cfg } : {}), ...(agentFwd ? { agentForward: true } : {}) }, (err, stream) => {
      if (err && withX11) { setTimeout(() => outText(tabId, `\r\n\x1b[33m[x11 forwarding was refused by the server (${err.message}). Check "X11Forwarding yes" in its sshd_config. Continuing without it.]\x1b[0m\r\n`), 800); return startShell(false); }
      if (err) return fail(err.message);
      entry.stream = stream; done = true; entry.live = true;
      stream.on('data', d => send('ssh:data', tabId, d.toString('binary')));
      stream.stderr.on('data', d => send('ssh:data', tabId, d.toString('binary')));
      stream.on('exit', () => { entry.exited = true; }); // a clean 'exit' from the shell is not a dropped connection
      stream.on('close', () => client.end());
      resolve({ ok: true });
      if (cfg.monitor) startMonitor(entry, tabId);
      if (cfg.follow) startCwd(entry, tabId);
      for (const t of cfg.tunnels || []) startTunnel(entry, tabId, t);
    });
    startShell(!!x11);
    client.sftp((err, sftp) => { if (!err) { entry.files = sftpFiles(sftp); send('sftp:ready', tabId); } });
  });
  client.on('error', e => { if (!done) fail(khBroken ? 'known_hosts.json could not be read, so the server identity cannot be verified. Delete that file in the MaroShell data folder to reset trust, then reconnect.' : hostDeclined ? 'Connection cancelled: the server key was not trusted.' : hostMismatch ? 'HOST KEY CHANGED for this server (possible man-in-the-middle). If the server was reinstalled, right-click the session > Forget host key.' : e.message); else outText(tabId, `\r\n\x1b[31m[connection error: ${e.message}]\x1b[0m\r\n`); });
  client.on('close', () => { if (entry.signalClosed) entry.signalClosed(); stopMonitor(entry); stopCwd(entry); entry.servers.forEach(s => s.close()); fail('Connection closed before it was established'); entry.jumps.forEach(j => { try { j.end(); } catch {} }); if (conns.get(tabId) === entry) conns.delete(tabId); send('ssh:closed', tabId, entry.live && !entry.exited && !entry.userClosed); });

  const opts = {
    host: cfg.host, port: Number(cfg.port) || 22, username: cfg.username, readyTimeout: 90000, keepaliveInterval: 15000, tryKeyboard: true, // long enough to read a first-use fingerprint prompt
    hostHash: 'sha256', hostVerifier: (h, done) => { verifyHost(cfg.host, opts.port, h).then(r => { if (r === 'mismatch') hostMismatch = true; if (r === 'declined') hostDeclined = true; done(r === 'ok'); }, () => { khBroken = true; done(false); }); }
  };
  try {
    Object.assign(opts, authOpts(cfg));
    if (cfg.agentForward) { // ssh -A: needs a running agent (Windows: the OpenSSH Authentication Agent service; Linux and macOS: ssh-agent)
      const sock = IS_WIN ? '\\\\.\\pipe\\openssh-ssh-agent' : process.env.SSH_AUTH_SOCK;
      if (sock && (!IS_WIN || fs.existsSync(sock))) { if (!opts.agent) opts.agent = sock; agentFwd = true; }
      else setTimeout(() => outText(tabId, '\r\n\x1b[33m[agent forwarding is off: no SSH agent is running on this computer' + (IS_WIN ? ' (start the "OpenSSH Authentication Agent" service and add your key with ssh-add)' : ' (SSH_AUTH_SOCK is not set; start ssh-agent and run ssh-add)') + ']\x1b[0m\r\n'), 800);
    }
    if (cfg.jumps && cfg.jumps.length) throughJumps(cfg, entry).then(sock => { if (conns.get(tabId) !== entry) { entry.jumps.forEach(j => { try { j.end(); } catch {} }); return fail('Cancelled'); } opts.sock = sock; client.connect(opts); }).catch(e => fail(e.message));
    else client.connect(opts);
  } catch (e) { fail(e.message); }
}

const okPort = n => Number.isInteger(n) && n >= 1 && n <= 65535;
// A SOCKS5 proxy on this computer (127.0.0.1 only) whose connections leave through the SSH server (like ssh -D).
function startSocks(entry, tabId, t) {
  const srv = socksServer(t.lport, (host, port, cb) => entry.client.forwardOut('127.0.0.1', 0, host, port, (err, ch) => cb(err, ch)));
  srv.on('error', e => outText(tabId, `\r\n\x1b[31m[SOCKS proxy ${t.lport} failed: ${e.message}]\x1b[0m\r\n`));
  srv.on('listening', () => outText(tabId, `\x1b[32m[tunnel] SOCKS5 proxy on localhost:${t.lport}, going out through this server\x1b[0m\r\n`));
  entry.servers.push(srv);
}
// The server listens on its own loopback and sends each connection back here, to lhost:lport (like ssh -R). Answered by the 'tcp connection' handler in connectSsh.
function startRemoteForward(entry, tabId, t) {
  entry.remote = entry.remote || new Map(); entry.remote.set(t.bport, t);
  entry.client.forwardIn('127.0.0.1', t.bport, err => outText(tabId, err ? `\r\n\x1b[31m[remote forward ${t.bport} failed: ${String(err.message).replace(/[\x00-\x1f\x7f]/g, '')}. The server may forbid it (AllowTcpForwarding) or the port may be in use.]\x1b[0m\r\n` : `\x1b[32m[tunnel] server:${t.bport} -> ${t.lhost}:${t.lport} (on this computer)\x1b[0m\r\n`));
}
function startTunnel(entry, tabId, t0) {
  const t = FWD.normalize(t0), c = x => String(x == null ? '' : x).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 60);
  if (!t) { outText(tabId, `\r\n\x1b[31m[tunnel skipped: "${c(t0 && t0.lport)}:${c(t0 && t0.rhost)}:${c(t0 && t0.rport)}" needs ports between 1 and 65535 and a host]\x1b[0m\r\n`); return; }
  if (t.type === 'D') return startSocks(entry, tabId, t);
  if (t.type === 'R') return startRemoteForward(entry, tabId, t);
  const lport = t.lport, rport = t.rport;
  const srv = net.createServer(sock => {
    sock.on('error', () => {}); // a client reset before forwardOut returns must not crash the app
    entry.client.forwardOut('127.0.0.1', sock.remotePort || 0, t.rhost, rport, (err, ch) => {
      if (err) return sock.destroy();
      sock.pipe(ch).pipe(sock); ch.on('close', () => sock.destroy()); sock.on('close', () => ch.close());
      sock.on('error', () => ch.close());
    });
  });
  srv.on('error', e => outText(tabId, `\r\n\x1b[31m[tunnel ${lport} failed: ${e.message}]\x1b[0m\r\n`));
  try { srv.listen(lport, '127.0.0.1', () => outText(tabId, `\x1b[32m[tunnel] localhost:${lport} -> ${t.rhost}:${rport}\x1b[0m\r\n`)); } catch (e) { outText(tabId, `\r\n\x1b[31m[tunnel ${lport} failed: ${e.message}]\x1b[0m\r\n`); return; }
  entry.servers.push(srv);
}

function connectTelnet(tabId, cfg, resolve) {
  const sock = net.connect({ host: cfg.host, port: Number(cfg.port) || 23 });
  const entry = { kind: 'telnet', write: b => sock.write(b), resize: () => {}, close: () => sock.destroy() };
  conns.set(tabId, entry);
  let done = false;
  sock.setTimeout(15000);
  sock.on('connect', () => { done = true; sock.setTimeout(0); resolve({ ok: true }); });
  sock.on('timeout', () => { if (!done) { sock.destroy(); resolve({ ok: false, error: 'Connection timed out' }); } });
  sock.on('error', e => { if (!done) { done = true; conns.delete(tabId); resolve({ ok: false, error: e.message }); } });
  sock.on('close', () => { conns.delete(tabId); send('ssh:closed', tabId); });
  let carry = Buffer.alloc(0);
  sock.on('data', chunk => { // strip telnet IAC negotiation, refuse every option
    let buf = Buffer.concat([carry, chunk]); carry = Buffer.alloc(0);
    const out = [];
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 255) {
        if (i + 1 >= buf.length) { carry = buf.subarray(i); break; }
        const c = buf[i + 1];
        if (c >= 250 && c <= 254 && c !== 250 && i + 2 >= buf.length) { carry = buf.subarray(i); break; }
        if (c === 255) { out.push(255); i++; }
        else if (c >= 251 && c <= 254) { sock.write(Buffer.from([255, c === 251 || c === 252 ? 254 : 252, buf[i + 2]])); i += 2; }
        else if (c === 250) { let j = i + 2; while (j < buf.length - 1 && !(buf[j] === 255 && buf[j + 1] === 240)) j++; if (j >= buf.length - 1) { carry = buf.subarray(i); break; } i = j + 1; }
        else i++;
      } else out.push(buf[i]);
    }
    if (out.length) send('ssh:data', tabId, Buffer.from(out).toString('binary'));
  });
}

// The shells MaroShell offers for a local terminal. The page only ever sends an id from this list, never a program path.
function localShells() {
  const out = [], seen = new Set(), add = (id, name, exe, args) => { if (exe && !seen.has(id) && fs.existsSync(exe)) { seen.add(id); out.push({ id, name, exe, args: args || [] }); } };
  if (IS_WIN) {
    const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
    add('powershell', 'Windows PowerShell', path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
    add('cmd', 'Command Prompt (cmd)', path.join(sys, 'cmd.exe'));
    add('pwsh', 'PowerShell 7 (pwsh)', P.findExe(['pwsh.exe'], process.env.PATH || ''));
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) if (base) add('gitbash', 'Git Bash', path.join(base, 'Git', 'bin', 'bash.exe'), ['--login', '-i']);
  } else {
    let list = []; try { list = fs.readFileSync('/etc/shells', 'utf8').split('\n'); } catch {}
    for (const l of list) { const f = l.trim(); if (f.startsWith('/') && !/nologin|false/.test(f)) add(path.basename(f).replace(/[^\w.\-]/g, '_'), path.basename(f), f, IS_MAC ? ['-l'] : []); }
  }
  return out;
}
ipcMain.handle('local:shells', () => localShells().map(({ id, name }) => ({ id, name })));
function connectLocal(tabId, cfg, resolve) {
  let pty; try { pty = require('node-pty'); } catch (e) { return resolve({ ok: false, error: 'Local terminal unavailable: ' + e.message }); }
  let args = [], shell; // the shell is chosen here, never taken from the page
  if (cfg.type === 'mosh') {
    if (!/^[\w.\-:]+$/.test(String(cfg.host || '')) || (cfg.username && !/^[\w.\-]+$/.test(cfg.username))) return resolve({ ok: false, error: 'Invalid host or username' });
    const m = []; if (Number(cfg.port) && Number(cfg.port) !== 22) m.push(`--ssh=ssh -p ${Number(cfg.port)}`);
    m.push((cfg.username ? cfg.username + '@' : '') + cfg.host);
    if (IS_WIN) { shell = 'wsl.exe'; args = ['--', 'mosh', ...m]; } else { shell = P.findExe(['mosh'], P.withBrew(P.cleanEnv()).PATH); args = m; if (!shell) return resolve({ ok: false, error: 'mosh is not installed (Debian/Ubuntu: sudo apt install mosh)' }); }
  }
  if (cfg.type === 'wsl') {
    if (!IS_WIN) return resolve({ ok: false, error: 'WSL only exists on Windows. Use a Local shell on Linux.' });
    shell = 'wsl.exe';
    if (cfg.distro) { if (!/^[\w.\-]+$/.test(cfg.distro)) return resolve({ ok: false, error: 'Invalid distribution name' }); args = ['-d', cfg.distro]; }
  }
  if (!shell && cfg.type === 'local' && cfg.shellId) { const s = localShells().find(x => x.id === String(cfg.shellId)); if (!s) return resolve({ ok: false, error: 'That shell is not installed on this computer.' }); shell = s.exe; args = s.args; }
  if (!shell) shell = IS_WIN ? (fs.existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')) ? 'powershell.exe' : 'cmd.exe')
    : (process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : (IS_MAC && fs.existsSync('/bin/zsh') ? '/bin/zsh' : fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh'));
  if (IS_MAC && cfg.type === 'local' && !args.length) args = ['-l']; // like Terminal.app: a login shell, so Homebrew and the rest of the user's PATH are set
  try {
    const p = pty.spawn(shell, args, { name: 'xterm-256color', cols: cfg.cols || 120, rows: cfg.rows || 30, cwd: os.homedir(), env: IS_WIN ? process.env : P.cleanEnv() });
    conns.set(tabId, { kind: 'local', write: b => p.write(b.toString('utf8')), resize: (c, r) => { try { p.resize(c, r); } catch {} }, close: () => { try { p.kill(); } catch {} } });
    p.onData(d => send('ssh:data', tabId, Buffer.from(d, 'utf8').toString('binary')));
    p.onExit(() => { conns.delete(tabId); send('ssh:closed', tabId); });
    resolve({ ok: true });
  } catch (e) { resolve({ ok: false, error: e.message }); }
}

// ---------- RDP: Microsoft's RDP engine hosted by rdphost.exe and docked into the tab ----------
const rdps = new Map(); // leaf id -> child process
const rdpState = new Map(); // leaf id -> { rect: CSS px relative to the page, visible }
const rdpExe = () => app.isPackaged ? path.join(process.resourcesPath, 'rdphost.exe') : path.join(__dirname, 'build', 'rdphost.exe');
// The RDP window is a separate top-level window, so convert page (CSS/DIP) coordinates to physical screen pixels.
function rdpApply(id) {
  const st = rdpState.get(id); if (!st || !win || win.isDestroyed()) return;
  const cb = win.getContentBounds();
  const r = screen.dipToScreenRect(win, { x: Math.round(cb.x + st.rect.x), y: Math.round(cb.y + st.rect.y), width: Math.max(50, Math.round(st.rect.w)), height: Math.max(50, Math.round(st.rect.h)) });
  rdpSend(id, { cmd: 'bounds', x: r.x, y: r.y, w: r.width, h: r.height, visible: st.visible && win.isVisible() && !win.isMinimized() });
}
const rdpApplyAll = () => { if (!IS_WIN) { for (const id of frWin.keys()) frApply(id); return; } for (const id of rdpState.keys()) rdpApply(id); };
const rdpSend = (id, obj) => { const r = rdps.get(id); if (r && r.stdin.writable) try { r.stdin.write(JSON.stringify(obj) + '\n'); } catch {} };
// Linux: Microsoft's RDP control does not exist, so hand the session to FreeRDP, which opens its own window.
const frdp = new Map(); // leaf id -> FreeRDP child process
function freerdpPlan() {
  const env = P.cleanEnv(), has = n => !!P.findExe([n], env.PATH + ':/usr/sbin:/sbin');
  let v3 = false;
  if (has('apt-cache')) { try { v3 = /Candidate:\s*(?!\(none\))\S/.test(require('child_process').execFileSync('apt-cache', ['policy', 'freerdp3-x11'], { encoding: 'utf8', timeout: 8000, env })); } catch {} }
  return P.freerdpInstallPlan(has, v3);
}
// One-click install: the system's own graphical password prompt (polkit) asks for permission, then the package manager installs FreeRDP.
ipcMain.handle('rdp:install-freerdp', () => new Promise(resolve => {
  if (IS_MAC) return resolve({ ok: false, error: 'Install FreeRDP with Homebrew: run "brew install freerdp" in a terminal, then reconnect.' });
  if (!IS_LINUX) return resolve({ ok: false, error: 'only needed on Linux' });
  const env = P.cleanEnv(), plan = freerdpPlan(), pk = P.findExe(['pkexec'], env.PATH);
  if (!plan || !pk) return resolve({ ok: false, error: 'Automatic install is not available here. Run in a terminal: ' + (plan ? plan.shown : 'install the FreeRDP package for your distribution') });
  let out = ''; const c = spawn(pk, [plan.pm, ...plan.args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  c.stdout.on('data', d => out = (out + d).slice(-1500)); c.stderr.on('data', d => out = (out + d).slice(-1500));
  c.on('error', e => resolve({ ok: false, error: e.message }));
  c.on('exit', code => resolve(code === 0 && freerdpBin(env) ? { ok: true } : { ok: false, error: code === 126 || code === 127 ? 'Permission was not granted.' : 'Install did not finish (code ' + code + '). ' + out.trim().split('\n').slice(-2).join(' ') }));
}));
// The AppImage and .deb carry their own FreeRDP (resources/freerdp: the client plus its libraries); a system FreeRDP is the fallback.
// The macOS zip runs under Electron's own executable name, so app.isPackaged is false there: look in the app's Resources folder first in every case.
const freerdpDir = () => { const r = process.resourcesPath && path.join(process.resourcesPath, 'freerdp'); return (app.isPackaged || (r && fs.existsSync(r))) ? r : path.join(__dirname, 'build', IS_MAC ? 'freerdp-mac' : 'freerdp'); };
function freerdpBin(base) {
  if (!process.env.MARO_NO_BUNDLED_FREERDP) {
    const dir = freerdpDir(), b = P.bundledFreerdp(dir);
    if (b) return { bin: b, bundled: true, env: IS_MAC ? base : { ...base, LD_LIBRARY_PATH: path.join(dir, 'lib') + (base.LD_LIBRARY_PATH ? ':' + base.LD_LIBRARY_PATH : '') } }; // macOS: the libraries are found next to the program (@executable_path/../lib)
  }
  base = P.withBrew(base); const bin = P.findExe(P.FREERDP_BINS, base.PATH); return bin ? { bin, bundled: false, env: base } : null;
}
// ---- Embedded FreeRDP (X11): FreeRDP is parented into our window with /parent-window, and xdotool moves, sizes and hides its window
function xdotoolBin(base) {
  if (!process.env.MARO_NO_BUNDLED_FREERDP) {
    const dir = freerdpDir(), b = path.join(dir, 'bin', 'xdotool');
    if (fs.existsSync(b)) return { bin: b, env: { ...base, LD_LIBRARY_PATH: path.join(dir, 'lib') + (base.LD_LIBRARY_PATH ? ':' + base.LD_LIBRARY_PATH : '') } };
  }
  const bin = P.findExe(['xdotool'], base.PATH); return bin ? { bin, env: base } : null;
}
const xdo = args => new Promise(res => {
  const x = xdotoolBin(P.cleanEnv()); if (!x) return res('');
  require('child_process').execFile(x.bin, args.map(String), { env: x.env, timeout: 4000 }, (err, out) => res(err ? '' : String(out).trim()));
});
const frWin = new Map(); // leaf id -> { xid, sig, q, focused }
const topXid = () => { try { const b = win.getNativeWindowHandle(); return String(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0)); } catch { return ''; } };
const canEmbed = () => IS_LINUX && ON_X11() && process.env.MARO_RDP_WINDOW !== 'separate' && !!xdotoolBin(P.cleanEnv()) && !!win && !win.isDestroyed() && !!topXid();
// page (CSS) pixels -> X pixels inside our window
function frPhys(r) {
  const k = ((win && screen.getDisplayMatching(win.getBounds()).scaleFactor) || 1) * (win ? win.webContents.getZoomFactor() : 1);
  return { x: Math.max(0, Math.round(r.x * k)), y: Math.max(0, Math.round(r.y * k)), w: Math.max(200, Math.round(r.w * k)), h: Math.max(150, Math.round(r.h * k)) };
}
function frApply(id) {
  const fw = frWin.get(id), st = rdpState.get(id); if (!fw || !fw.xid || !st || !win || win.isDestroyed()) return;
  const vis = st.visible && st.rect.w >= 20 && st.rect.h >= 20 && win.isVisible() && !win.isMinimized(), p = frPhys(st.rect), sig = vis ? `${p.x},${p.y},${p.w},${p.h}` : 'hidden';
  if (sig === fw.sig) return; fw.sig = sig;
  const a = vis ? ['windowmove', fw.xid, p.x, p.y, 'windowsize', fw.xid, p.w, p.h, 'windowmap', fw.xid] : ['windowunmap', fw.xid];
  fw.q = fw.q.then(() => xdo(a));
}
// X11 sends keystrokes to the child window under the pointer, so the RDP window has the keyboard exactly while the pointer is over it.
// Tell the page when the pointer enters an RDP pane so that pane becomes the active one (clicks inside it never reach the page).
setInterval(() => {
  if (!frWin.size || !win || win.isDestroyed()) return;
  const c = screen.getCursorScreenPoint(), cb = win.getContentBounds(), z = win.webContents.getZoomFactor() || 1, px = (c.x - cb.x) / z, py = (c.y - cb.y) / z;
  for (const [id, f] of frWin) {
    const st = rdpState.get(id), has = !!(f.xid && f.sig && f.sig !== 'hidden' && st && px >= st.rect.x && px < st.rect.x + st.rect.w && py >= st.rect.y && py < st.rect.y + st.rect.h);
    if (has && !f.focused) send('rdp:event', id, { ev: 'focus' }); f.focused = has;
  }
}, 300);
function startFreerdp(id, cfg, rect) {
  const fr = freerdpBin(P.cleanEnv()), env = fr && fr.env, bin = fr && fr.bin;
  if (!bin && IS_MAC) { // say which copy of MaroShell this is: the usual cause is the Intel download on an Apple Silicon Mac (it has no FreeRDP inside)
    const dir = freerdpDir(), has = fs.existsSync(dir), appleSilicon = macArm();
    const why = process.arch === 'x64' && appleSilicon ? ' This is the Intel (x64) download of MaroShell running on an Apple Silicon Mac. Download the "mac-arm64" file instead: it has RDP built in and also runs much faster.'
      : process.arch === 'x64' ? ' This is the Intel (x64) download, which does not include FreeRDP yet.' : !has ? ' The FreeRDP folder is missing from this copy of MaroShell (' + dir + '): download the "mac-arm64" file again.' : ' The FreeRDP program is not inside the FreeRDP folder (' + dir + '): download the "mac-arm64" file again.';
    return { ok: false, missing: true, canInstall: false, hint: 'brew install freerdp', error: 'RDP on macOS needs FreeRDP (the remote desktop opens in its own window), which is not available in this copy of MaroShell.' + why };
  }
  if (!bin) { const plan = freerdpPlan(); return { ok: false, missing: true, canInstall: !!plan && !!P.findExe(['pkexec'], P.cleanEnv().PATH), hint: plan ? plan.shown : 'install the FreeRDP package for your distribution', error: 'RDP on Linux needs FreeRDP, which is not installed on this computer.' }; }
  const user = String(cfg.username || ''), pw = String(cfg.password || '');
  if (/[\r\n\0]/.test(user + pw)) return { ok: false, error: 'The user name or password contains a character RDP cannot use' };
  const sf = (win && screen.getDisplayMatching(win.getBounds()).scaleFactor) || 1;
  const embed = canEmbed(), ph = embed && rect ? frPhys(rect) : null;
  const args = P.freerdpArgs({ host: String(cfg.host), port: Number(cfg.port) || 3389, user, password: pw, title: 'MaroShell - ' + String(cfg.name || cfg.host).replace(/[\r\n]/g, ' '),
    w: ph ? ph.w : Math.max(800, Math.round((rect && rect.w || 1280) * sf)), h: ph ? ph.h : Math.max(600, Math.round((rect && rect.h || 720) * sf)), major: P.freerdpMajor(bin, require('child_process').execFileSync, env),
    parent: embed ? topXid() : '', pos: ph ? { x: ph.x, y: ph.y } : null });
  const child = spawn(bin, ['/args-from:stdin'], { stdio: ['pipe', 'ignore', 'pipe'], env });
  child.stdin.on('error', () => {}); child.stdin.end(args.join('\n') + '\n');
  frdp.set(id, child); send('rdp:event', id, { ev: 'state', state: 'connecting' });
  if (embed) { // find FreeRDP's window once it exists, then keep it on the tab's pane
    const fw = { xid: null, sig: '', q: Promise.resolve(), focused: false }; frWin.set(id, fw);
    // FreeRDP can recreate its window (reconnects, resolution changes), so keep checking that we still hold the right one
    let stop = false, timer = null;
    const look = async () => {
      if (stop || frdp.get(id) !== child) return;
      const x = (await xdo(['search', '--pid', child.pid])).split('\n').filter(Boolean)[0];
      if (x && x !== fw.xid) { fw.xid = x; fw.sig = ''; frApply(id); }
      timer = setTimeout(look, fw.xid ? 1500 : 250);
    };
    look();
    child.on('exit', () => { stop = true; clearTimeout(timer); if (frWin.get(id) === fw) frWin.delete(id); });
  }
  let err = ''; child.stderr.on('data', d => { err = (err + d.toString('utf8')).slice(-2000); });
  const alive = setTimeout(() => { if (frdp.get(id) === child) send('rdp:event', id, { ev: 'state', state: 'connected', text: embed ? '' : 'The remote desktop is open in its own window (FreeRDP). Close that window to disconnect.' }); }, 3000);
  child.on('error', e => { clearTimeout(alive); if (frdp.get(id) === child) { frdp.delete(id); send('rdp:event', id, { ev: 'state', state: 'failed', text: 'Could not start FreeRDP: ' + e.message }); } });
  child.on('exit', code => {
    clearTimeout(alive); if (frdp.get(id) !== child) return; frdp.delete(id);
    const ex = P.freerdpExplain(err, pw), last = ex.text || (err.replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').filter(Boolean).pop() || '');
    send('rdp:event', id, code === 0 || !last ? { ev: 'state', state: 'disconnected', text: '' } : { ev: 'state', state: 'failed', text: last.slice(0, 600) });
  });
  return { ok: true };
}
// Quick TCP check before starting RDP: a refused connection or an unknown host is reported at once, instead of after the RDP engine's own 15-20 s timeout.
const probeTcp = (host, port, ms = 3000) => new Promise(res => {
  let s; const done = v => { try { s && s.destroy(); } catch {} res(v); };
  try { s = net.connect({ host, port }); } catch { return res('error'); }
  s.setTimeout(ms, () => done('timeout')); s.on('connect', () => done('ok'));
  s.on('error', e => done(e.code === 'ECONNREFUSED' ? 'refused' : (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') ? 'nodns' : 'error'));
});
ipcMain.handle('rdp:start', async (_e, id, cfg, rect) => {
  const host = String(cfg.host || '');
  if (!/^[\w.\-:]+$/.test(host)) return { ok: false, error: 'Invalid host' };
  if (cfg.port !== undefined && cfg.port !== '' && !okPort(Number(cfg.port))) return { ok: false, error: 'Invalid port (use 1 to 65535)' };
  if (typeof id !== 'string') return { ok: false, error: 'bad id' };
  const probe = process.env.MARO_SKIP_RDP_PROBE ? 'open' : await probeTcp(host, Number(cfg.port) || 3389); // the env switch is for the smoke test, which uses a made-up host
  if (probe === 'refused') return { ok: false, error: `Nothing is listening on ${host}:${Number(cfg.port) || 3389} (connection refused). Check the address and that Remote Desktop is turned on.` };
  if (probe === 'nodns') return { ok: false, error: `Could not find the host "${host}". Check the name or address.` };
  if (!IS_WIN) return startFreerdp(id, cfg, rect);
  if (!fs.existsSync(rdpExe())) return { ok: false, error: 'rdphost.exe is missing (run: npm run build:rdp)' };
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
  const child = spawn(rdpExe(), ['--parent', hwnd], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  child.stdin.on('error', () => {}); // rdphost.exe can die while we are still writing to it (EPIPE): that must not take the app down
  rdps.set(id, child); rdpState.set(id, { rect, visible: true });
  let buf = '';
  child.stdout.on('data', d => {
    buf += d.toString('utf8'); let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.ev === 'ready') { const st = rdpState.get(id); rdpApply(id); rdpSend(id, { cmd: 'connect', host, port: Number(cfg.port) || 3389, user: cfg.username || '', password: cfg.password || '', w: Math.round((st?.rect.w || 1024) * (screen.getDisplayMatching(win.getBounds()).scaleFactor || 1)), h: Math.round((st?.rect.h || 768) * (screen.getDisplayMatching(win.getBounds()).scaleFactor || 1)) }); }
      else send('rdp:event', id, ev);
    }
  });
  child.on('error', e => { rdps.delete(id); rdpState.delete(id); send('rdp:event', id, { ev: 'state', state: 'failed', text: 'Could not start rdphost.exe: ' + e.message }); });
  child.on('exit', () => { if (rdps.get(id) === child) { rdps.delete(id); rdpState.delete(id); send('rdp:event', id, { ev: 'exited' }); } });
  rdpApply(id);
  return { ok: true };
});
ipcMain.on('rdp:cmd', (_e, id, obj) => {
  if (!IS_WIN) { // Linux: FreeRDP's window is embedded in ours; xdotool places it
    if (!obj) return;
    if (obj.cmd === 'bounds') { rdpState.set(id, { rect: { x: obj.x, y: obj.y, w: obj.w, h: obj.h }, visible: !!obj.visible }); frApply(id); }
    return;
  }
  if (obj && obj.cmd === 'bounds') { rdpState.set(id, { rect: { x: obj.x, y: obj.y, w: obj.w, h: obj.h }, visible: !!obj.visible }); rdpApply(id); }
  else rdpSend(id, obj);
});
ipcMain.on('rdp:close', (_e, id) => { frWin.delete(id); const f = frdp.get(id); if (f) { frdp.delete(id); try { f.kill(); } catch {} } rdpState.delete(id); const r = rdps.get(id); if (r) { rdpSend(id, { cmd: 'close' }); rdps.delete(id); setTimeout(() => { try { r.kill(); } catch {} }, 1500); } });
app.on('before-quit', () => { for (const r of rdps.values()) try { r.kill(); } catch {} for (const f of frdp.values()) try { f.kill(); } catch {} });

ipcMain.handle('ssh:connect', (_e, tabId, cfg) => new Promise(resolve => {
  const type = cfg.type || 'ssh';
  if (type === 'telnet') return connectTelnet(tabId, cfg, resolve);
  if (type === 'local' || type === 'wsl' || type === 'mosh') return connectLocal(tabId, cfg, resolve);
  if (type === 'ftp') return connectFtp(tabId, cfg, resolve);
  if (type === 's3') return connectS3(tabId, cfg, resolve);
  if (type === 'serial') return connectSerial(tabId, cfg, resolve);
  connectSsh(tabId, cfg, resolve);
}));
ipcMain.on('ssh:write', (_e, id, data) => { const c = conns.get(id); if (c) c.write(Buffer.from(data, 'binary')); });
ipcMain.on('ssh:resize', (_e, id, cols, rows) => { const c = conns.get(id); if (c) c.resize(cols, rows); });
ipcMain.on('ssh:close', (_e, id) => { cancelTabTransfers(id); const c = conns.get(id); if (c) { c.close(); conns.delete(id); } });

// ---------- file browsers: one interface for SFTP / FTP / S3 ----------
// File-browser calls on an SSH session end with an error when the connection closes, instead of waiting forever for an answer that never comes.
const filesOf = id => {
  const c = conns.get(id); if (!c || !c.files) throw new Error('File browser not ready');
  if (!c.closedP) return c.files;
  return new Proxy(c.files, { get: (t, k) => typeof t[k] === 'function' ? (...a) => Promise.race([t[k](...a), c.closedP]) : t[k] });
};
const wrap = fn => async (_e, ...a) => { try { return { ok: true, data: await fn(...a) }; } catch (e) { return { ok: false, error: e.message, code: e.code }; } };
const { MAX_EDIT, changedErr, tooBig, p, safeName, inside, partName, finishPart, sortItems, posix, sftpFiles, ftpFiles, s3Files } = require('./filebackends');

// ---------- transfers: a queue per connection, progress, speed, cancel ----------
// Uploads and downloads no longer block the file panel: they are queued (one at a time per connection), run in the background, report progress to the
// Transfers bar ('xfer:update') and can be cancelled; a cancelled or failed one leaves no half-written file behind.
const transfers = new Map(), xferChains = new Map(); let xferSeq = 0;
const xferActive = t => t.status === 'queued' || t.status === 'running';
const xferPublic = t => ({ id: t.id, tabId: t.tabId, kind: t.kind, label: t.label, count: t.count, target: t.target, status: t.status, total: t.total, done: t.done, file: t.file, error: t.error, speed: t.speed });
const xferSend = (t, force) => { const now = Date.now(); if (!force && now - (t.lastSent || 0) < 200) return; t.lastSent = now; send('xfer:update', xferPublic(t)); };
function enqueueTransfer({ tabId, kind, label, count, target, run }) {
  for (const [k, o] of transfers) if (!xferActive(o) && Date.now() - (o.ended || 0) > 3600e3) transfers.delete(k); // finished long ago: forget
  const t = { id: 'x' + (++xferSeq), tabId, kind, label, count, target, status: 'queued', total: 0, done: 0, file: '', error: '', speed: 0, ac: new AbortController(), samples: [] };
  transfers.set(t.id, t); xferSend(t, true);
  const ctl = { signal: t.ac.signal, total: n => { t.total += n; xferSend(t, true); }, file: f => { t.file = f; xferSend(t); },
    add: n => { t.done += n; const now = Date.now(); t.samples.push([now, t.done]); while (t.samples.length > 1 && now - t.samples[0][0] > 4000) t.samples.shift(); const a = t.samples[0]; t.speed = now > a[0] ? (t.done - a[1]) * 1000 / (now - a[0]) : 0; xferSend(t); } };
  const job = (xferChains.get(tabId) || Promise.resolve()).then(async () => {
    if (t.status === 'cancelled') return;
    t.status = 'running'; xferSend(t, true);
    try { await run(ctl); t.status = 'done'; }
    catch (e) { if (t.ac.signal.aborted || (e && e.code === 'CANCELLED')) t.status = 'cancelled'; else { t.status = 'error'; t.error = String((e && e.message) || e).slice(0, 300); } }
    t.speed = 0; t.ended = Date.now(); xferSend(t, true);
  });
  xferChains.set(tabId, job.catch(() => {}));
  return t.id;
}
const cancelTransfer = t => { if (!t || !xferActive(t)) return false; t.ac.abort(); if (t.status === 'queued') { t.status = 'cancelled'; t.ended = Date.now(); xferSend(t, true); } return true; };
const cancelTabTransfers = tabId => { for (const t of transfers.values()) if (t.tabId === tabId) cancelTransfer(t); };
ipcMain.handle('xfer:cancel', (_e, id) => cancelTransfer(transfers.get(String(id))));
ipcMain.handle('xfer:list', () => [...transfers.values()].map(xferPublic));
ipcMain.handle('xfer:clear', () => { for (const [k, t] of transfers) if (!xferActive(t)) transfers.delete(k); return true; });
// The automated tests cannot click a native file dialog: MARO_TEST_PICK_FILE names a JSON file holding the paths the dialog should return.
const pickPaths = async (opts) => { if (process.env.MARO_TEST_PICK_FILE) { try { return { canceled: false, filePaths: JSON.parse(fs.readFileSync(process.env.MARO_TEST_PICK_FILE, 'utf8')) }; } catch { return { canceled: true, filePaths: [] }; } } return dialog.showOpenDialog(win, opts); };

// ---------- MaroText: its own window (one window, one tab per file) ----------
let edWin = null, edReady = false, edQueue = [], edForce = false, edPending = null, quitting = false, mainClosing = false;
app.on('before-quit', () => { quitting = true; });
function openEditor(item) {
  if (edWin && !edWin.isDestroyed()) {
    if (edWin.isMinimized()) edWin.restore(); edWin.show(); edWin.focus();
    if (item) { if (edReady) edWin.webContents.send('editor:open', item); else edQueue.push(item); }
    return;
  }
  edReady = false; edQueue = item ? [item] : [];
  const w = edWin = new BrowserWindow({
    width: 1100, height: 760, minWidth: 640, minHeight: 420, backgroundColor: '#05060a', title: 'MaroText',
    icon: path.join(__dirname, 'build', 'icon.png'),
    ...(IS_WIN ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#000000', symbolColor: '#9aa4b2', height: 36 } } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  w.setMenuBarVisibility(false);
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', e => e.preventDefault());
  w.on('page-title-updated', e => e.preventDefault()); // the page sets its own title; keep MaroText's
  w.webContents.on('render-process-gone', () => { edForce = true; try { w.destroy(); } catch {} }); // a crashed editor must not block closing the app
  w.on('close', e => { if (edForce || quitting) return; e.preventDefault(); w.webContents.send('editor:close-request'); }); // the page asks about unsaved files, then answers
  w.on('closed', () => { if (edWin === w) { edWin = null; edReady = false; edQueue = []; edForce = false; } if (edPending) { const r = edPending; edPending = null; r(true); } });
  w.loadFile(path.join(__dirname, 'renderer', 'editor.html'));
}
// Resolves true when MaroText is gone (or was never open); false when the user chose to keep editing.
function closeEditor() {
  return new Promise(res => {
    if (!edWin || edWin.isDestroyed()) return res(true);
    if (edPending) return res(false);
    edPending = res; if (edWin.isMinimized()) edWin.restore(); edWin.focus(); edWin.webContents.send('editor:close-request');
  });
}
ipcMain.on('editor:ready', e => { if (!edWin || e.sender !== edWin.webContents) return; edReady = true; const q = edQueue; edQueue = []; for (const it of q) edWin.webContents.send('editor:open', it); });
ipcMain.on('editor:close-reply', (e, ok) => {
  if (!edWin || edWin.isDestroyed() || e.sender !== edWin.webContents) return;
  if (ok) { edForce = true; edWin.close(); } else if (edPending) { const r = edPending; edPending = null; r(false); }
});
ipcMain.handle('edit:open', (_e, it) => { // from the main window: { sid, path, name, label, size }
  if (!it || typeof it.sid !== 'string' || typeof it.path !== 'string') return { ok: false, error: 'bad request' };
  openEditor({ sid: it.sid, path: it.path, name: String(it.name || path.posix.basename(it.path)), label: String(it.label || ''), size: Number(it.size) || 0 }); return { ok: true };
});
ipcMain.handle('edit:window', () => { openEditor(null); return { ok: true }; });
ipcMain.handle('edit:targets', wrap(async () => { // connected file browsers the editor can save into
  const out = [];
  for (const [id, c] of conns) if (c.files) { let dir = '/'; try { dir = (await c.files.list('.')).path || '/'; } catch {} out.push({ id, label: c.label || id, dir }); }
  return out;
}));

// ---------- MaroText editor: remote files through the session's file browser, local files through dialogs ----------
ipcMain.handle('edit:read', wrap((id, f) => filesOf(id).read(String(f))));
ipcMain.handle('edit:write', wrap((id, f, buf, expect) => filesOf(id).write(String(f), buf, expect)));
const approvedLocal = new Set(); // local files the user picked in a dialog or dropped on the editor: the only ones the renderer may read or write
const approve = f => { approvedLocal.add(path.resolve(String(f))); return f; };
const needApproved = f => { const r = path.resolve(String(f)); if (!approvedLocal.has(r)) throw new Error('That file was not chosen by you in this session.'); return r; };
const readLocal = f => {
  const st = fs.statSync(f); if (!st.isFile()) throw new Error(path.basename(f) + ' is not a regular file'); if (st.size > MAX_EDIT) throw tooBig();
  return { path: f, name: path.basename(f), data: fs.readFileSync(f), size: st.size, mtime: Math.floor(st.mtimeMs) };
};
function writeLocal(file, buf) { // temp file + rename, so a crash or full disk never leaves a half-written file; falls back to writing in place
  let target = file; try { target = fs.realpathSync(file); } catch {}
  let mode; try { mode = fs.statSync(target).mode & 0o7777; } catch {}
  const tmp = path.join(path.dirname(target), '.' + path.basename(target) + '.maro-' + process.pid + '.tmp');
  try { fs.writeFileSync(tmp, Buffer.from(buf), mode != null ? { mode } : undefined); fs.renameSync(tmp, target); }
  catch { try { fs.unlinkSync(tmp); } catch {} fs.writeFileSync(target, Buffer.from(buf)); }
  return Math.floor(fs.statSync(target).mtimeMs);
}
const wrapW = fn => async (e, ...a) => { try { return { ok: true, data: await fn(BrowserWindow.fromWebContents(e.sender) || win, ...a) }; } catch (err) { return { ok: false, error: err.message, code: err.code }; } };
ipcMain.handle('edit:local-open', wrapW(async w => {
  const r = await dialog.showOpenDialog(w, { title: 'Open file in MaroText', properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths.map(f => readLocal(approve(f)));
}));
ipcMain.handle('edit:local-drop', wrap(paths => (Array.isArray(paths) ? paths : []).filter(f => f && fs.existsSync(f) && fs.statSync(f).isFile()).slice(0, 20).map(f => readLocal(approve(f)))));
ipcMain.handle('edit:local-read', wrap(f => readLocal(needApproved(f))));
ipcMain.handle('edit:local-save', wrap((f, buf, expect) => {
  f = needApproved(f);
  if (expect != null && fs.existsSync(f) && Math.floor(fs.statSync(f).mtimeMs) !== expect) throw changedErr();
  return { mtime: writeLocal(f, buf) };
}));
ipcMain.handle('edit:local-saveas', wrapW(async (w, name, buf) => {
  const r = await dialog.showSaveDialog(w, { title: 'Save file as', defaultPath: path.join(app.getPath('documents'), safeLocalName(name)) });
  if (r.canceled || !r.filePath) return { canceled: true };
  approve(r.filePath); return { path: r.filePath, name: path.basename(r.filePath), mtime: writeLocal(r.filePath, buf) };
}));
const safeLocalName = n => String(n || 'untitled.txt').replace(/[\\/:*?"<>|\0]/g, '_').slice(0, 120) || 'untitled.txt';

ipcMain.handle('sftp:list', wrap((id, dir) => filesOf(id).list(dir)));
ipcMain.handle('sftp:mkdir', wrap((id, d) => filesOf(id).mkdir(d)));
ipcMain.handle('sftp:rename', wrap((id, a, b) => filesOf(id).rename(a, b)));
ipcMain.handle('sftp:delete', wrap((id, rp, isDir) => filesOf(id).del(rp, isDir)));
ipcMain.handle('sftp:download', wrap(async (id, items, quick) => {
  const f = filesOf(id);
  items = (Array.isArray(items) ? items : []).filter(i => i && typeof i.name === 'string' && typeof i.path === 'string').map(i => ({ name: i.name, path: i.path, dir: !!i.dir }));
  if (!items.length) throw new Error('Nothing to download');
  let dir;
  if (quick) dir = app.getPath('downloads'); // the "Download to Downloads folder" shortcut: no dialog
  else { const r = await pickPaths({ title: 'Download to folder', properties: ['openDirectory', 'createDirectory'] }); if (r.canceled || !r.filePaths[0]) return { canceled: true }; dir = r.filePaths[0]; }
  enqueueTransfer({ tabId: id, kind: 'down', label: items.length === 1 ? items[0].name : items.length + ' items', count: items.length, target: dir, run: ctl => f.download(items, dir, ctl) });
  return { queued: items.length };
}));
ipcMain.handle('sftp:upload', wrap(async (id, remoteDir, localPaths) => {
  const f = filesOf(id);
  if (!localPaths) {
    const r = await pickPaths({ title: 'Upload files', properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return { canceled: true };
    localPaths = r.filePaths;
  }
  localPaths = (Array.isArray(localPaths) ? localPaths : []).filter(x => typeof x === 'string' && x && fs.existsSync(x));
  if (!localPaths.length) throw new Error('Nothing to upload');
  const to = String(remoteDir);
  enqueueTransfer({ tabId: id, kind: 'up', label: localPaths.length === 1 ? path.basename(localPaths[0]) : localPaths.length + ' items', count: localPaths.length, target: to, run: ctl => f.upload(to, localPaths, ctl) });
  return { queued: localPaths.length };
}));

// ---------- FTP / FTPS ----------
async function connectFtp(tabId, cfg, resolve) {
  const { Client: FtpClient } = require('basic-ftp');
  const open = async () => { const c = new FtpClient(30000); try { await c.access({ host: cfg.host, port: Number(cfg.port) || 21, user: cfg.username || 'anonymous', password: cfg.password || 'anonymous@', secure: cfg.ftps ? true : false }); } catch (e) { c.close(); throw e; } return c; };
  let client; try { client = await open(); } catch (e) { return resolve({ ok: false, error: e.message }); }
  const entry = { kind: 'ftp', label: cfg.name || cfg.host, write() {}, resize() {}, close: () => { entry.closing = true; client.close(); }, files: null };
  // a dropped connection ends the tab, except one we closed ourselves to stop a transfer (client.__intentional): the next operation reconnects
  const watch = c => c.ftp.socket.on('close', () => { if (c === client && !c.__intentional && !entry.closing && conns.get(tabId) === entry) { conns.delete(tabId); send('ssh:closed', tabId); } });
  entry.files = ftpFiles(client, { reopen: async () => { const c = await open(); client = c; watch(c); return c; } });
  conns.set(tabId, entry); watch(client);
  resolve({ ok: true });
}

// ---------- Amazon S3 (and S3-compatible: MinIO, Wasabi, R2 ...) ----------
async function connectS3(tabId, cfg, resolve) {
  try {
    const S = require('@aws-sdk/client-s3');
    const s3 = new S.S3Client({ region: cfg.region || 'us-east-1', endpoint: cfg.endpoint || undefined, forcePathStyle: !!cfg.endpoint,
      credentials: cfg.username ? { accessKeyId: cfg.username, secretAccessKey: cfg.password || '' } : undefined });
    const files = s3Files(s3, (cfg.bucket || '').trim());
    await files.list('/'); // verifies credentials / bucket access
    conns.set(tabId, { kind: 's3', label: cfg.name || cfg.bucket || 'S3', write() {}, resize() {}, close: () => { conns.delete(tabId); s3.destroy(); }, files });
    resolve({ ok: true });
  } catch (e) { resolve({ ok: false, error: e.message }); }
}

// ---------- Serial ----------
ipcMain.handle('serial:list', async () => { try { const { SerialPort } = require('serialport'); return (await SerialPort.list()).map(p0 => ({ path: p0.path, name: p0.friendlyName || p0.manufacturer || '' })); } catch { return []; } });
function connectSerial(tabId, cfg, resolve) {
  let SerialPort; try { ({ SerialPort } = require('serialport')); } catch (e) { return resolve({ ok: false, error: 'Serial support unavailable: ' + e.message }); }
  const baud = Number(cfg.port) || 115200;
  if (!Number.isInteger(baud) || baud < 50 || baud > 4000000) return resolve({ ok: false, error: 'Baud rate must be a whole number between 50 and 4000000.' });
  let port; try { port = new SerialPort({ path: String(cfg.host || ''), baudRate: baud, dataBits: 8, parity: 'none', stopBits: 1, autoOpen: false }); } catch (e) { return resolve({ ok: false, error: e.message }); }
  let cancelled = false;
  const entry = { kind: 'serial', write: b => port.write(b), resize() {}, close: () => { cancelled = true; try { port.close(); } catch {} conns.delete(tabId); } };
  conns.set(tabId, entry); // registered before open(), so closing the tab while the port is still opening cannot leak it
  port.open(err => {
    if (err) { if (conns.get(tabId) === entry) conns.delete(tabId); return resolve({ ok: false, error: err.message }); }
    if (cancelled) { try { port.close(); } catch {} return resolve({ ok: false, error: 'Cancelled' }); }
    port.on('data', d => send('ssh:data', tabId, d.toString('binary')));
    port.on('close', () => { if (conns.delete(tabId)) send('ssh:closed', tabId); });
    port.on('error', e => outText(tabId, `\r\n\x1b[31m[serial error: ${e.message}]\x1b[0m\r\n`));
    resolve({ ok: true });
  });
}

// ---------- VNC: one-shot local WebSocket <-> TCP bridge for noVNC ----------
ipcMain.handle('vnc:open', (_e, host, port) => new Promise(resolve => {
  if (!/^[\w.\-:]+$/.test(String(host))) return resolve({ ok: false, error: 'Invalid host' });
  const vport = port === undefined || port === null || port === '' ? 5900 : Number(port);
  if (!Number.isInteger(vport) || vport < 1 || vport > 65535) return resolve({ ok: false, error: 'Invalid port (use 1 to 65535)' });
  const token = crypto.randomBytes(16).toString('hex');
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/' + token });
  let used = false;
  const timer = setTimeout(() => { if (!used) wss.close(); }, 30000);
  wss.on('listening', () => resolve({ ok: true, port: wss.address().port, token }));
  wss.on('connection', ws => {
    used = true; clearTimeout(timer);
    let sock; try { sock = net.connect({ host, port: vport }); } catch { return ws.close(); }
    sock.on('data', d => { if (ws.readyState === 1) ws.send(d); });
    sock.on('close', () => ws.close()); sock.on('error', () => ws.close());
    ws.on('message', d => sock.write(d)); ws.on('close', () => { sock.destroy(); wss.close(); }); ws.on('error', () => sock.destroy());
  });
}));
