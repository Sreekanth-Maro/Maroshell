const $ = id => document.getElementById(id);
const PLAT = window.api.platform, ON_WIN = PLAT === 'win32', ON_LINUX = PLAT === 'linux', ON_MAC = PLAT === 'darwin';
const tabs = new Map();
let activeId = null, fontSize = 14, multiExec = false, editing = null, dlgType = 'ssh';
let vaultOn = false; // a master password is set (kept in step by startup / openVault / lockNow)
let sessions = [], status = {}; // status[id] = ms | null (offline) | undefined (unknown)
const collapsed = new Set(JSON.parse(localStorage.getItem('collapsed') || '[]'));
const DEFPORT = { ssh: 22, telnet: 23, mosh: 22, rdp: 3389, vnc: 5900, ftp: 21, serial: 115200 };
const NOHOST = ['local', 'wsl', 's3'];          // no host field
const CHECKABLE = ['ssh', 'telnet', 'mosh', 'rdp', 'vnc', 'ftp']; // plain TCP reachability test makes sense
const ALWAYS_ON = ['local', 'wsl'];
const FILEONLY = ['ftp', 's3'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const setStatus = t => $('stext').textContent = t;
const toBin = s => unescape(encodeURIComponent(s));
const fromBin = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' K' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' M' : (n / 1073741824).toFixed(1) + ' G';
const join = (a, b) => (a.endsWith('/') ? a : a + '/') + b;

function ask(label, def, raw) { // raw: do not trim (passwords)
  return new Promise(res => {
    const m = $('askm'), i = $('aski'); $('askl').textContent = label; i.value = def || ''; m.classList.remove('hidden'); i.focus(); i.select();
    const done = v => { m.classList.add('hidden'); $('askok').onclick = $('askno').onclick = i.onkeydown = null; res(v); };
    const val = () => (raw ? i.value : i.value.trim()) || null;
    $('askok').onclick = () => done(val()); $('askno').onclick = () => done(null);
    i.onkeydown = e => { if (e.key === 'Enter') done(val()); if (e.key === 'Escape') done(null); };
  });
}
function menu(e, items) {
  menuStamp = performance.now();
  const m = $('ctx'); m.innerHTML = '';
  for (const [label, fn] of items) { const d = document.createElement('div'); d.textContent = label; d.onclick = () => { m.classList.add('hidden'); fn(); }; m.appendChild(d); }
  m.classList.remove('hidden');
  m.style.left = Math.max(0, Math.min(e.clientX, innerWidth - m.offsetWidth - 4)) + 'px';
  m.style.top = Math.max(0, Math.min(e.clientY, innerHeight - m.offsetHeight - 4)) + 'px';
}
let menuStamp = 0; // the click that opened a toolbar menu must not also close it
document.addEventListener('click', e => { if (e.timeStamp > menuStamp) $('ctx').classList.add('hidden'); });

// ---------- clipboard ----------
function copySel() { const t = activeId && tabs.get(activeId); const s = t && t.term && t.term.getSelection(); if (s) { api.clip.write(s); setStatus('Copied ' + s.length + ' characters'); } }
async function pasteClip() {
  const t = activeId && tabs.get(activeId); if (!t) return;
  const text = await api.clip.read(); if (!text) return;
  if (t.rfb) { t.vncClip = text; t.rfb.clipboardPasteFrom(text); setStatus('Sent your clipboard to the remote'); return; }
  if (t.cfg.type === 'rdp') { setStatus('RDP shares your clipboard: copy here, then press Ctrl+V inside the remote desktop'); return; }
  if (t.term) { t.term.paste(text); t.term.focus(); }
}

// ---------- session tree ----------
async function loadSessions() { sessions = await api.sessions.list(); renderTree(); checkAll(); }
function renderTree() {
  const q = $('quick').value.trim().toLowerCase();
  const list = sessions.filter(s => !q || `${s.name} ${s.host} ${s.username} ${s.folder || ''}`.toLowerCase().includes(q));
  const groups = Object.create(null);
  for (const s of list) (groups[s.folder || 'User sessions'] ||= []).push(s);
  const root = $('sessList'); root.innerHTML = '';
  const names = Object.keys(groups).sort((a, b) => a === 'User sessions' ? -1 : b === 'User sessions' ? 1 : a.localeCompare(b));
  for (const g of names) {
    const items = groups[g].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const closed = collapsed.has(g) && !q;
    const h = document.createElement('div'); h.className = 'grp';
    h.innerHTML = `<span>${closed ? '▸' : '▾'}</span><span>📂</span><span class="gn"></span><span class="cnt">${items.length}</span>`;
    h.querySelector('.gn').textContent = g;
    h.onclick = () => { closed ? collapsed.delete(g) : collapsed.add(g); localStorage.setItem('collapsed', JSON.stringify([...collapsed])); renderTree(); };
    h.oncontextmenu = e => { e.preventDefault(); menu(e, [['Connect all in folder', () => items.forEach(s => connect(s))], ['Delete folder & sessions', async () => { const all = sessions.filter(s => (s.folder || 'User sessions') === g); if (confirm(`Delete "${g}" and its ${all.length} session(s)?`)) { await api.sessions.del(all.map(i => i.id)); loadSessions(); } }]]); };
    root.appendChild(h);
    if (closed) continue;
    for (const s of items) {
      const d = document.createElement('div'); d.className = 'sess';
      const ms = status[s.id], st = ALWAYS_ON.includes(s.type) ? 'on' : (!CHECKABLE.includes(s.type) || s.jump) ? '' : ms === undefined ? '' : ms === null ? 'off' : 'on';
      d.innerHTML = `<span class="d ${st}"></span><span class="ty"></span><span class="nm"></span>`;
      d.querySelector('.ty').textContent = (s.type || 'ssh').toUpperCase();
      d.querySelector('.nm').textContent = s.name || s.host;
      const sm = document.createElement('small'); sm.textContent = s.type === 'local' ? '' : s.type === 'wsl' ? (s.distro || 'default') : s.type === 's3' ? (s.bucket || '') : `${s.host}`; d.querySelector('.nm').appendChild(sm);
      d.title = s.jump ? 'via jump host: ' + ((sessions.find(x => x.id === s.jump) || {}).name || '?') : !CHECKABLE.includes(s.type) ? (s.type || '').toUpperCase() : `${s.username ? s.username + '@' : ''}${s.host}:${s.port}  ·  ${ms === undefined ? 'checking…' : ms === null ? 'unreachable' : 'online (' + ms + ' ms)'}`;
      d.ondblclick = () => connect(s);
      d.oncontextmenu = e => { e.preventDefault(); menu(e, [['Connect', () => connect(s)], ['Edit', () => openDlg(s)],
        ['Duplicate', async () => { if (vaultLocked && s._locked && !(await ensureUnlocked('Enter your encryption password to copy this session.'))) return; s = sessions.find(x => x.id === s.id) || s; await api.sessions.save({ ...s, id: undefined, name: (s.name || s.host) + ' (copy)' }); loadSessions(); }],
        ['Forget host key', () => { api.forgetHost(s.host, s.port); setStatus('Host key forgotten for ' + s.host); }],
        ['Delete', async () => { if (confirm(`Delete session "${s.name || s.host}"?`)) { await api.sessions.del(s.id); loadSessions(); } }]]); };
      root.appendChild(d);
    }
  }
  if (!list.length) root.innerHTML = `<div style="padding:16px;color:var(--dim)">${sessions.length ? 'No match. Press Enter to connect to "' + q.replace(/</g, '') + '".' : 'No saved sessions yet.<br>Click <b>Session</b> to add one.'}</div>`;
  $('folders').innerHTML = [...new Set(sessions.map(s => s.folder).filter(Boolean))].map(f => `<option value="${f.replace(/"/g, '&quot;')}">`).join('');
}
let checkP = null; // a slow pass (many unreachable hosts) is never started a second time while it is still running
const checkAll = () => checkP || (checkP = checkAllNow().finally(() => { checkP = null; }));
async function checkAllNow() {
  const targets = sessions.filter(s => CHECKABLE.includes(s.type || 'ssh') && s.host && !s.jump).map(s => ({ id: s.id, host: s.host, port: s.port || DEFPORT[s.type || 'ssh'] }));
  if (!targets.length) return;
  status = { ...status, ...(await api.check(targets)) };
  for (const t of targets) if (status[t.id] === undefined) status[t.id] = null;
  renderTree();
}
setInterval(checkAll, 30000);

// ---------- quick connect / filter ----------
$('quick').oninput = renderTree;
$('quick').onkeydown = e => {
  if (e.key !== 'Enter') return;
  const q = $('quick').value.trim(); if (!q) return;
  const ql = q.toLowerCase();
  const exact = sessions.filter(s => (s.name || '').toLowerCase() === ql || (s.host || '').toLowerCase() === ql); // a full match wins over a partial one
  const m = q.match(/^(?:([^@\s]+)@)?(\[[0-9a-fA-F:.]+\]|[^:\s@]+)(?::(\d+))?$/); // user@host:port, host may be [IPv6]
  const part = sessions.filter(s => `${s.name} ${s.host}`.toLowerCase().includes(ql));
  const isIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(q) || (q.includes(':') && /^\[?[0-9a-f:.]+\]?$/i.test(q)); // 10.0.0.5 must not open 10.0.0.50
  const pick = exact.length === 1 ? exact[0] : (!exact.length && part.length === 1 && !isIp && !(m && (m[1] || m[3]))) ? part[0] : null; // user@host or host:port always means a new connection
  if (pick) { connect(pick); $('quick').value = ''; renderTree(); return; }
  if (m) {
    const port = m[3] === undefined ? 22 : Number(m[3]);
    if (!(port >= 1 && port <= 65535)) return setStatus('Port must be between 1 and 65535');
    openDlg({ username: m[1] || '', host: m[2].replace(/^\[|\]$/g, ''), name: m[2], port, type: 'ssh', authType: 'password', _new: true }); $('quick').value = ''; renderTree();
  } else if (!part.length) setStatus('Not a host: use host, user@host or host:port');
};

// ---------- session dialog ----------
function setType(t) {
  dlgType = t;
  const p = Number($('f_port').value); if (!p || Object.values(DEFPORT).includes(p)) $('f_port').value = DEFPORT[t] || 22;
  if (t === 'serial') api.serialList().then(l => { const dl = $('comports'); dl.textContent = ''; for (const x of l) { const o = document.createElement('option'); o.value = x.path; o.textContent = x.name; dl.appendChild(o); } });
  refreshDlg();
}
let shellsLoaded = null;
async function fillShells() { // the shells this computer has, for the Local session type
  const sel = $('f_shell'), keep = sel.value;
  if (!shellsLoaded) shellsLoaded = api.shells().catch(() => []);
  const list = await shellsLoaded; sel.textContent = '';
  const d = document.createElement('option'); d.value = ''; d.textContent = 'Default'; sel.appendChild(d);
  for (const x of list) { const o = document.createElement('option'); o.value = x.id; o.textContent = x.name; sel.appendChild(o); }
  sel.value = keep || sel.dataset.want || '';
}
function refreshDlg() {
  const t = dlgType, a = $('f_auth').value, show = (id, on) => $(id).classList.toggle('hidden', !on);
  document.querySelectorAll('#typeBar button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  show('row_host', !['local', 'wsl', 's3'].includes(t));
  show('g_shell', t === 'local'); if (t === 'local') fillShells(); show('g_wsl', t === 'wsl'); show('g_s3', t === 's3'); show('l_ftps', t === 'ftp');
  show('g_ssh', t === 'ssh'); show('g_auth', t === 'ssh');
  show('l_user', ['ssh', 'rdp', 'ftp', 'mosh', 's3'].includes(t));
  show('l_pass', ['rdp', 'vnc', 'ftp', 's3'].includes(t) || (t === 'ssh' && a === 'password'));
  show('l_key', t === 'ssh' && a === 'key');
  $('secWarn').classList.toggle('hidden', !($('secWarn').dataset.weak && !$('l_pass').classList.contains('hidden')));
  $('lbl_host').textContent = t === 'serial' ? (ON_WIN ? 'COM port (e.g. COM3)' : 'Serial device (e.g. /dev/ttyUSB0)') : 'Host';
  $('lbl_port').textContent = t === 'serial' ? 'Baud' : 'Port';
  $('lbl_user').textContent = t === 's3' ? 'Access key ID (blank = AWS default credentials)' : 'Username';
  $('lbl_pass').textContent = t === 's3' ? 'Secret access key (saved encrypted)' : 'Password (saved encrypted)';
}
const authUi = refreshDlg;
function fillJump() {
  const sel = $('f_jump'); sel.innerHTML = '<option value="">None (direct)</option>';
  for (const s of sessions) if ((s.type || 'ssh') === 'ssh' && s.id !== editing?.id) { const o = document.createElement('option'); o.value = s.id; o.textContent = `${s.name || s.host}  (${s.username ? s.username + '@' : ''}${s.host})`; sel.appendChild(o); }
}
async function openDlg(s) {
  if (s && vaultLocked && s._locked) { if (!(await ensureUnlocked('Enter your encryption password to edit this session.'))) return; s = sessions.find(x => x.id === s.id) || s; }
  openDlgNow(s);
}
function openDlgNow(s) {
  editing = s && !s._new ? s : null;
  $('dlgTitle').textContent = editing ? 'Edit session' : 'New session';
  $('f_name').value = s?.name || ''; $('f_folder').value = s?.folder || ''; $('f_host').value = s?.host || '';
  $('f_user').value = s?.username || ''; $('f_auth').value = s?.authType || 'password';
  $('f_pass').value = s?.password || ''; $('f_key').value = s?.keyPath || ''; $('f_phrase').value = s?.passphrase || ''; $('f_cmd').value = s?.startup || '';
  $('f_tun').value = (s?.tunnels || []).map(MaroForwards.format).join('\n'); $('f_agentfwd').checked = !!s?.agentForward;
  $('f_shell').dataset.want = s?.shellId || ''; $('f_shell').value = s?.shellId || ''; $('f_log').checked = !!s?.log; $('f_x11').checked = !!s?.x11; $('f_x11d').value = s?.x11Display || ''; $('g_x11d').classList.toggle('hidden', !s?.x11); fillJump(); $('f_jump').value = s?.jump || ''; $('f_autorc').checked = s?.autoReconnect !== false; $('f_distro').value = s?.distro || ''; $('f_bucket').value = s?.bucket || ''; $('f_region').value = s?.region || ''; $('f_endpoint').value = s?.endpoint || ''; $('f_ftps').value = s?.ftps ? '1' : '';
  dlgType = s?.type || 'ssh'; $('f_port').value = s?.port || DEFPORT[dlgType] || 22; refreshDlg(); if (dlgType === 'serial') setType('serial');
  $('dlgErr').classList.add('hidden'); $('modal').classList.remove('hidden'); $('f_host').focus();
}
function readDlg() {
  const tunnels = [], tunnelErr = ((lines) => { for (const [n, l] of lines.entries()) { const r = MaroForwards.parse(l); if (r.error) return `Port forward line ${n + 1} ("${l.slice(0, 30)}"): ${r.error}.`; tunnels.push(r.t); } return ''; })($('f_tun').value.split('\n').map(l => l.trim()).filter(Boolean));
  const host = $('f_host').value.trim();
  return { id: editing?.id, type: dlgType, folder: $('f_folder').value.trim(), name: $('f_name').value.trim() || (dlgType === 'local' ? 'Local shell' : dlgType === 's3' ? 'S3 ' + ($('f_bucket').value.trim() || 'buckets') : dlgType === 'wsl' ? 'WSL ' + ($('f_distro').value.trim() || 'default') : host), distro: $('f_distro').value.trim(), bucket: $('f_bucket').value.trim(), region: $('f_region').value.trim(), endpoint: $('f_endpoint').value.trim(), ftps: !!$('f_ftps').value,
    host, port: $('f_port').value.trim() === '' ? (DEFPORT[dlgType] || 22) : Number($('f_port').value), username: $('f_user').value.trim(), authType: $('f_auth').value,
    shellId: dlgType === 'local' ? ($('f_shell').value || undefined) : undefined,
    log: dlgType === 'ssh' && $('f_log').checked ? true : undefined,
    agentForward: dlgType === 'ssh' && $('f_agentfwd').checked ? true : undefined,
    x11: dlgType === 'ssh' && $('f_x11').checked ? true : undefined, x11Display: dlgType === 'ssh' && $('f_x11').checked ? ($('f_x11d').value.trim() || undefined) : undefined,
    jump: dlgType === 'ssh' ? ($('f_jump').value || undefined) : undefined, autoReconnect: dlgType === 'ssh' ? $('f_autorc').checked : undefined,
    password: $('f_pass').value, keyPath: $('f_key').value, passphrase: $('f_phrase').value, startup: $('f_cmd').value, tunnels, tunnelErr };
}
const dlgProblem = s => {
  if (!NOHOST.includes(s.type) && !s.host) return 'Enter a host.';
  if (!NOHOST.includes(s.type) && s.type !== 'serial' && s.type !== 's3' && !(Number.isInteger(s.port) && s.port >= 1 && s.port <= 65535)) return 'The port must be a whole number from 1 to 65535.';
  if (s.type === 'serial' && !(Number.isInteger(s.port) && s.port >= 50)) return 'The baud rate must be a whole number (for example 115200).';
  if (s.type === 'ssh' && s.tunnelErr) return s.tunnelErr;
  return '';
};
const valid = s => { const p = dlgProblem(s); delete s.tunnelErr; const e = $('dlgErr'); e.textContent = p; e.classList.toggle('hidden', !p); if (p) setStatus(p); return !p; };
$('typeBar').onclick = e => { if (e.target.dataset.t) setType(e.target.dataset.t); };
$('f_auth').onchange = refreshDlg;
$('f_x11').onchange = () => $('g_x11d').classList.toggle('hidden', !$('f_x11').checked);
$('f_browse').onclick = async () => { const p = await api.pickKey(); if (p) $('f_key').value = p; };
$('f_keygen').onclick = () => openKeyGen(path => { $('f_key').value = path; $('f_auth').value = 'key'; refreshDlg(); });

// ---------- generate an SSH key ----------
let keyDone = null, keyPub = '';
function openKeyGen(onSaved) {
  keyDone = onSaved || null; keyPub = ''; for (const i of ['k_pass', 'k_pass2', 'k_pub']) $(i).value = '';
  $('k_comment').value = $('k_comment').value || ''; for (const i of ['k_out', 'k_err', 'k_copy', 'k_install']) $(i).classList.add('hidden'); $('k_gen').disabled = false;
  $('keyModal').classList.remove('hidden'); $('k_comment').focus();
}
const keyErr = m => { $('k_err').textContent = m; $('k_err').classList.toggle('hidden', !m); };
$('k_gen').onclick = async () => {
  keyErr('');
  if ($('k_pass').value !== $('k_pass2').value) return keyErr('The two passphrases are not the same.');
  if ($('k_pass').value && $('k_pass').value.length < 5) return keyErr('A passphrase needs at least 5 characters (or leave it empty).');
  $('k_gen').disabled = true; $('k_gen').textContent = 'Generating…';
  const r = await api.keys.generate({ type: $('k_type').value, comment: $('k_comment').value, passphrase: $('k_pass').value });
  $('k_gen').disabled = false; $('k_gen').textContent = 'Generate and save…';
  if (r.canceled) return; if (!r.ok) return keyErr(r.error || 'Could not make the key.');
  keyPub = r.publicKey; $('k_pub').value = r.publicKey; $('k_fp').textContent = 'Fingerprint ' + r.fingerprint + (r.encrypted ? ' · the key file is protected by your passphrase' : ' · the key file has no passphrase: anyone who gets the file can use it');
  $('k_saved').textContent = `Saved: ${r.path}  (and ${r.pubPath})`; $('k_out').classList.remove('hidden'); $('k_copy').classList.remove('hidden');
  const t = activeId && tabs.get(activeId); const ssh = t && t.live && (t.cfg.type || 'ssh') === 'ssh' && t.sftpEl;
  $('k_install').classList.toggle('hidden', !ssh); if (ssh) $('k_install').textContent = `Install on “${t.cfg.name || t.cfg.host}”`;
  $('k_pass').value = $('k_pass2').value = ''; if (keyDone) { keyDone(r.path); }
};
$('k_copy').onclick = () => { api.clip.write(keyPub); setStatus('Public key copied'); $('k_copy').textContent = 'Copied'; setTimeout(() => { $('k_copy').textContent = 'Copy public key'; }, 1500); };
$('k_install').onclick = async () => {
  const t = activeId && tabs.get(activeId); if (!t) return keyErr('Select the SSH tab first.'); keyErr(''); $('k_install').disabled = true;
  const r = await api.keys.install(t.id, keyPub); $('k_install').disabled = false;
  if (r.ok) { setStatus(`Public key installed on ${t.cfg.name || t.cfg.host}: you can now sign in with the key`); $('k_install').textContent = 'Installed ✓'; } else keyErr(r.error || 'Could not install the key.');
};
$('k_close').onclick = () => $('keyModal').classList.add('hidden');
$('dlgCancel').onclick = () => $('modal').classList.add('hidden');
async function saveDlg() {
  const s = readDlg(); if (!valid(s)) return null;
  if (s.password || s.passphrase) { // saving a secret: the first time, offer to protect it with an encryption password
    const st = await api.vault.status(); vaultOn = st.enabled; vaultLocked = st.enabled && !st.unlocked;
    if (st.enabled) { if (!(await ensureUnlocked('Enter your encryption password to save this password.'))) return null; }
    else if (localStorage.getItem('vaultDeclined') !== '1') {
      const r = await vaultDialog('create-save', st); if (r === 'cancel') return null;
      if (r === 'skip') localStorage.setItem('vaultDeclined', '1');
    }
  }
  try { s.id = await api.sessions.save(s); } catch (e) { setStatus('Could not save session: ' + e.message); return null; } $('modal').classList.add('hidden'); await loadSessions(); return s; }
$('dlgSave').onclick = saveDlg;
$('dlgOk').onclick = async () => { const s = await saveDlg(); if (s) connect(s); };
$('dlgTmp').onclick = () => { const s = readDlg(); if (!valid(s)) return; $('modal').classList.add('hidden'); connect(s); };
$('btnNew').onclick = () => openDlg(null);
$('btnLocal').onclick = () => connect({ type: 'local', name: 'Local shell' });
// choose the shell for a local terminal (PowerShell, Command Prompt, PowerShell 7, Git Bash; on Linux the shells listed in /etc/shells)
async function localMenu(e) {
  const list = await api.shells(); if (!list.length) return setStatus('No shells found');
  menu(e, list.map(s => [s.name, () => connect({ type: 'local', name: s.name, shellId: s.id })]));
}
$('btnLocal').oncontextmenu = e => { e.preventDefault(); localMenu(e); };
const recheck = () => { status = {}; renderTree(); setStatus('Checking connectivity…'); checkAll().then(() => setStatus('Connectivity checked')); };
const doExport = async () => { if (!(await ensureUnlocked('Enter your encryption password to export your sessions.'))) return; try { const r = await api.sessions.export(); if (r?.error) setStatus(r.error); else if (r && r.count != null) setStatus(`Exported ${r.count} sessions`); } catch (e) { setStatus('Export failed: ' + e.message); } };
const doImport = async () => { if (!(await ensureUnlocked('Enter your encryption password to import sessions.'))) return; try { const r = await api.sessions.import(); if (r?.error) setStatus(r.error); else if (r?.count != null) { setStatus(`Imported ${r.count} sessions`); loadSessions(); } } catch (e) { setStatus('Import failed: ' + e.message); } };

// ---------- workspaces (tabs) holding split leaves ----------
const wsps = new Map(); let activeWs = null, wsSeq = 0;
const NOTERM = ['rdp'];

function newWorkspace(cfg) {
  const id = 'w' + (++wsSeq);
  const pane = document.createElement('div'); pane.className = 'pane';
  const tab = document.createElement('div'); tab.className = 'tab';
  tab.innerHTML = '<span class="dot"></span><span class="t"></span><span class="x">✕</span>';
  tab.querySelector('.t').textContent = cfg.name || cfg.host || cfg.type;
  const ws = { id, pane, tab, leaves: new Set() };
  tab.onclick = () => activateWs(ws);
  tab.querySelector('.x').onclick = ev => { ev.stopPropagation(); closeWs(ws); };
  tab.onauxclick = e => { if (e.button === 1) closeWs(ws); };
  tab.oncontextmenu = e => { e.preventDefault(); const items = [];
    if (ws.leaves.size === 1) { const l = [...ws.leaves][0]; items.push(['Reconnect', () => reconnect(l)]); }
    if (ws.leaves.size === 1) items.push(...logMenuItems([...ws.leaves][0]));
    items.push(['Close tab', () => closeWs(ws)]); menu(e, items); };
  $('panes').appendChild(pane); $('tabs').appendChild(tab); $('welcome').classList.add('hidden');
  wsps.set(id, ws); return ws;
}
function activateWs(ws) {
  activeWs = ws; setTimeout(() => syncRdp(true), 0);
  for (const w of wsps.values()) { const on = w === ws; w.pane.classList.toggle('active', on); w.tab.classList.toggle('active', on); }
  const leaf = tabs.get(ws.focus) || [...ws.leaves][0];
  if (leaf) setFocus(leaf);
  setTimeout(() => ws.leaves.forEach(l => { try { l.fit?.fit(); } catch {} }), 30);
}
function setFocus(t) {
  activeId = t.id; setTimeout(refreshLogBtn, 0); activeWs = t.ws; t.ws.focus = t.id; if (t.term) t.ws.lastTerm = t.id;
  t.ws.leaves.forEach(l => l.el.classList.toggle('focus', l === t));
  for (const m of $('monSlot').children) m.classList.toggle('cur', m === t.monEl); // only the focused pane's stats are shown
  if (t.term) t.term.focus(); else if (t.rfb) t.rfb.focus(); else if (t.cfg.type === 'rdp' && t.rdpStarted) api.rdp.cmd(t.id, { cmd: 'focus' });
}
const activate = id => { const t = tabs.get(id); if (t) { activateWs(t.ws); setFocus(t); } };
function refreshTab(ws) {
  const ls = [...ws.leaves];
  ws.tab.classList.toggle('live', ls.some(l => l.live));
  ws.tab.classList.toggle('dead', ls.length > 0 && !ls.some(l => l.live) && ls.every(l => l.failed));
  ws.pane.classList.toggle('multi', ls.length > 1);
  ws.tab.querySelector('.t').textContent = (ls[0]?.cfg.name || ls[0]?.cfg.host || 'tab') + (ls.length > 1 ? ` (+${ls.length - 1})` : '');
  setTimeout(() => ls.forEach(l => { try { l.fit?.fit(); } catch {} }), 30);
}
function leafState(t, state) {
  t.live = state === 'live'; t.failed = state === 'dead';
  const d = t.el.querySelector('.lhead .dot'); d.className = 'dot ' + (state || '');
  refreshTab(t.ws);
}

function makeDivider() {
  const d = document.createElement('div'); d.className = 'divider';
  d.onmousedown = e => {
    e.preventDefault();
    const a = d.previousElementSibling, b = d.nextElementSibling, horiz = d.parentElement.dataset.dir === 'h';
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(), total = horiz ? ra.width + rb.width : ra.height + rb.height, start = horiz ? ra.left : ra.top;
    const shield = document.createElement('div'); shield.style.cssText = 'position:fixed;inset:0;z-index:50;cursor:' + (horiz ? 'col-resize' : 'row-resize'); document.body.appendChild(shield);
    const mv = ev => { const pos = (horiz ? ev.clientX : ev.clientY) - start; const A = Math.max(80, Math.min(total - 80, pos)); a.style.flex = `${A} 1 0`; b.style.flex = `${total - A} 1 0`; };
    const up = () => { shield.remove(); document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  };
  return d;
}
function placeSplit(existing, fresh, dir) {
  const parent = existing.parentElement;
  if (parent.classList.contains('split') && parent.dataset.dir === dir) { existing.after(makeDivider(), fresh); return; }
  const box = document.createElement('div'); box.className = 'split'; box.dataset.dir = dir; box.style.flex = existing.style.flex || '1 1 0';
  parent.replaceChild(box, existing); existing.style.flex = '1 1 0'; box.append(existing, makeDivider(), fresh);
}
function detachLeafEl(el) {
  const parent = el.parentElement, prev = el.previousElementSibling, next = el.nextElementSibling;
  if (prev && prev.classList.contains('divider')) prev.remove(); else if (next && next.classList.contains('divider')) next.remove();
  el.remove();
  if (parent && parent.classList.contains('split') && parent.children.length === 1) {
    const only = parent.firstElementChild; only.style.flex = parent.style.flex || '1 1 0'; parent.replaceWith(only);
  }
}

// splitDir: put the new pane next to the active one. replaceLeaf: reconnect, the new pane takes the old pane's exact place.
async function connect(cfg, splitDir, replaceLeaf) {
  if (vaultLocked && (cfg._locked || cfg.jump)) { // a saved password is needed: ask for the encryption password once
    if (!(await ensureUnlocked('Enter your encryption password to use the saved password for ' + (cfg.name || cfg.host || 'this session') + '.'))) return;
    if (cfg.id) cfg = sessions.find(x => x.id === cfg.id) || cfg;
  }
  const type = cfg.type || 'ssh';
  const id = 't' + Date.now() + Math.random().toString(36).slice(2, 5);
  const rep = replaceLeaf && tabs.has(replaceLeaf.id) ? replaceLeaf : null;
  const parent = !rep && splitDir && activeId && tabs.get(activeId);
  const ws = rep ? rep.ws : parent ? parent.ws : newWorkspace(cfg);

  const el = document.createElement('div'); el.className = 'leaf';
  const panel = cls => `<div class="sftp ${cls}"><div class="bar"><button data-a="up" title="Parent">⬆</button><button data-a="ref" title="Refresh">⟳</button><button data-a="up2" title="Upload">⇧ Up</button><button data-a="down" title="Download selected">⇩ Down</button><button data-a="mk" title="New folder">＋📁</button><button data-a="del" title="Delete">🗑</button></div><input class="path">${type === 'ssh' ? '<label class="follow" title="When on, this panel jumps to the folder you cd into in the terminal (Linux servers)"><input type="checkbox" class="fol"> Follow terminal folder</label>' : ''}<div class="files"></div></div>`;
  const body = type === 'vnc' ? '<div class="vnc"></div>'
    : type === 'rdp' ? '<div class="rdp"><div class="rdpmsg"></div></div>'
    : FILEONLY.includes(type) ? panel('full')
    : panel(type === 'ssh' && !parent && !(rep && rep.ws.leaves.size > 1) ? '' : 'collapsed') + '<div class="term"></div>';
  const monHtml = ''; // the monitoring bar lives in the tab row (#monSlot), not under the session: it saves a whole row of screen
  el.innerHTML = `<div class="lhead"><span class="dot"></span><span class="lt"></span><span class="lx" title="Close pane">✕</span></div><div class="lbody">${body}</div>${monHtml}`;
  el.querySelector('.lt').textContent = `${(type).toUpperCase()} · ${cfg.name || cfg.host}`;
  if (rep) rep.el.replaceWith(el); else if (parent) placeSplit(parent.el, el, splitDir); else ws.pane.appendChild(el);

  const t = { id, cfg, ws, el, live: false, cwd: '.', sel: [], sftpEl: el.querySelector('.sftp'), monEl: null, monHist: [] };
  if (['ssh', 'rdp'].includes(type)) { t.monEl = document.createElement('div'); t.monEl.className = 'mon hidden'; $('monSlot').appendChild(t.monEl); }
  tabs.set(id, t); ws.leaves.add(t);
  if (rep) closeLeaf(rep, true); // the old pane's connections end; its place in the layout is already taken by the new one
  el.addEventListener('mousedown', () => { if (activeId !== id) setFocus(t); }, true);
  el.querySelector('.lx').onclick = () => closeLeaf(t);
  el.querySelector('.lhead').oncontextmenu = e => { e.preventDefault(); menu(e, [['Reconnect', () => reconnect(t)], ...logMenuItems(t), ['Close pane', () => closeLeaf(t)]]); };
  activateWs(ws); setFocus(t); refreshTab(ws);

  if (type === 'rdp' && monitorOn) api.mon.start(id, cfg);
  if (type === 'vnc') return connectVnc(t);
  if (type === 'rdp') return connectRdp(t);
  if (FILEONLY.includes(type)) return connectFiles(t);

  const term = new Terminal({ fontFamily: 'Menlo, Monaco, Consolas, "Cascadia Mono", "DejaVu Sans Mono", "Liberation Mono", "Ubuntu Mono", monospace', fontSize, cursorBlink: true, scrollback: 10000, allowProposedApi: true, rightClickSelectsWord: false,
    theme: { ...TERM_THEME } });
  const fit = new FitAddon.FitAddon(), search = new SearchAddon.SearchAddon();
  term.loadAddon(fit); term.loadAddon(search); term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, uri) => api.openLink(uri)));
  Object.assign(t, { term, fit, search });
  const termEl = el.querySelector('.term'); termEl.style.background = TERM_THEME.background;
  term.open(termEl); setFocus(t);

  term.onTitleChange(title => followTitle(t, title));
  term.parser.registerOscHandler(7, data => { try { const u = new URL(data); if (u.protocol === 'file:') followTo(t, decodeURIComponent(u.pathname)); } catch {} return true; });
  term.onData(d => {
    if (t.arBusy && !t.live) { t.arCancel = true; return; } // any key cancels a pending auto-reconnect
    if (rec && d !== '\x1b[I' && d !== '\x1b[O') rec.text += recEscape(d);
    if (multiExec && !isTermReply(d)) { for (const o of tabs.values()) if (o.live && o.term) api.ssh.write(o.id, toBin(d)); } else if (t.live) api.ssh.write(id, toBin(d)); // xterm's own answers to a program's queries (cursor position, device attributes, colours) belong to this terminal only
  });
  term.onBinary(d => t.live && api.ssh.write(id, d));
  term.onResize(({ cols, rows }) => t.live && api.ssh.resize(id, cols, rows));
  term.onSelectionChange(() => { const s = term.getSelection(); if (s) api.clip.write(s); });
  termEl.addEventListener('contextmenu', e => { e.preventDefault(); if (term.hasSelection()) { copySel(); term.clearSelection(); } else pasteClip(); });
  term.attachCustomKeyEventHandler(e => {
    if (e.type !== 'keydown') return true;
    // macOS: Cmd is the app's key, so Ctrl+anything (Ctrl+C = interrupt, Ctrl+V, Ctrl+W ...) always goes to the remote program.
    // Cmd+C / Cmd+V / Cmd+A come from the Edit menu; the rest are handled by the window-level handler below (they bubble up).
    if (ON_MAC) { if (e.metaKey) { if (e.code === 'KeyK') clearTerm(t); return !['KeyN', 'KeyT', 'KeyW', 'KeyF', 'KeyD', 'KeyE', 'KeyK', 'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(e.code); } return !(e.ctrlKey && e.code === 'Tab'); }
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyC') { copySel(); return false; }
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyK') { clearTerm(t); return false; }
    if ((e.ctrlKey && e.shiftKey && e.code === 'KeyV') || (e.shiftKey && e.code === 'Insert')) { e.preventDefault(); pasteClip(); return false; }
    if (e.ctrlKey && !e.shiftKey && e.code === 'KeyC' && term.hasSelection()) { copySel(); term.clearSelection(); return false; }
    if (e.ctrlKey && !e.shiftKey && e.code === 'KeyV') { e.preventDefault(); pasteClip(); return false; }
    if (e.ctrlKey && e.code === 'Tab') return false;
    // plain Ctrl+N/T/W belong to the remote shell (readline, vim, tmux); the app uses Ctrl+Shift+N/T/W
    if (e.ctrlKey && e.shiftKey && ['KeyN', 'KeyT', 'KeyW'].includes(e.code)) return false;
    if (e.ctrlKey && e.shiftKey && ['KeyD', 'KeyE', 'KeyF'].includes(e.code)) return false;
    return true;
  });
  new ResizeObserver(() => { if (termEl.offsetParent) { try { fit.fit(); } catch {} } }).observe(termEl);

  if (type === 'ssh') setupSftp(t);
  const label = type === 'local' ? 'local shell' : type === 'wsl' ? 'WSL ' + (cfg.distro || '(default)') : `${cfg.username ? cfg.username + '@' : ''}${cfg.host}:${cfg.port} (${type})`;
  term.writeln(`\x1b[36mConnecting to ${label}${cfg.jump ? ' via jump host ' + ((sessions.find(s => s.id === cfg.jump) || {}).name || '?') : ''} ...\x1b[0m`);
  if (type === 'telnet') term.writeln('\x1b[33mTelnet is not encrypted: everything you type, including passwords, can be read on the network. Use SSH when the server allows it.\x1b[0m');
  await startSession(t);
}
// ---------- connecting, jump hosts, auto-reconnect ----------
async function jumpChain(cfg) {
  const hops = []; let cur = cfg; const seen = new Set([cfg.id].filter(Boolean));
  while (cur.jump) {
    const j = sessions.find(s => s.id === cur.jump);
    if (!j) throw new Error('the saved jump host session no longer exists. Edit this session and pick another.');
    if (seen.has(j.id) || hops.length >= 5) throw new Error('jump hosts form a loop or are more than 5 hops deep');
    seen.add(j.id); hops.unshift({ name: j.name, host: j.host, port: j.port, username: j.username, authType: j.authType, password: j.password, keyPath: j.keyPath, passphrase: j.passphrase }); cur = j;
  }
  return hops;
}
async function startSession(t) {
  const { term, cfg, id } = t, type = cfg.type || 'ssh';
  try { t.fit.fit(); } catch {}
  let jumps = [];
  if (type === 'ssh' && cfg.jump) { try { jumps = await jumpChain(cfg); } catch (e) { term.writeln(`\x1b[31mConnection failed: ${e.message}\x1b[0m`); leafState(t, 'dead'); setStatus('Failed: ' + e.message); return false; } }
  const r = await api.ssh.connect(id, { ...cfg, jumps, cols: term.cols, rows: term.rows, monitor: type === 'ssh' && monitorOn, follow: type === 'ssh' && followOn });
  if (!tabs.has(id)) { if (r.ok) api.ssh.close(id); return false; }
  if (!r.ok) { t.noRetry = /authentication|HOST KEY|not trusted|known_hosts|jump host/i.test(String(r.error)); term.writeln(`\x1b[31mConnection failed: ${String(r.error).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')}\x1b[0m`); leafState(t, 'dead'); setStatus('Failed: ' + r.error); return false; }
  t.noRetry = false;
  leafState(t, 'live'); setStatus(`Connected: ${cfg.name || cfg.host || type}`);
  t.hlAlt = false; t.hlColored = false; // a drop inside vim or coloured output must not leave highlighting switched off
  if (cfg.log && !t.logOn) await startLog(t);
  if (cfg.startup && type === 'ssh') api.ssh.write(id, toBin(cfg.startup + '\n'));
  term.focus(); return true;
}
const RETRY_SECS = [2, 3, 5, 8, 13, 20, 30, 30];
async function autoReconnect(t) {
  if (t.arBusy) return; t.arBusy = true; t.arCancel = false;
  const term = t.term;
  for (let i = 0; i < RETRY_SECS.length; i++) {
    for (let s = RETRY_SECS[i]; s > 0; s--) {
      if (!tabs.has(t.id)) return;
      if (t.arCancel) { t.arBusy = false; term.write('\r\x1b[K'); term.writeln('\x1b[33m[auto-reconnect cancelled — right-click the pane header to reconnect]\x1b[0m'); return; }
      term.write(`\r\x1b[33m[connection lost — reconnecting in ${s}s (attempt ${i + 1}/${RETRY_SECS.length}) — press any key to cancel]\x1b[0m\x1b[K`);
      await sleep(1000);
    }
    if (!tabs.has(t.id)) return;
    term.write('\r\x1b[K'); term.writeln('\x1b[36mReconnecting …\x1b[0m');
    if (await startSession(t)) { t.arBusy = false; term.writeln('\x1b[32m[reconnected]\x1b[0m'); return; }
    if (!tabs.has(t.id)) return;
    if (t.noRetry) { t.arBusy = false; term.writeln('\x1b[31m[not retrying: the server refused the login or its key is not trusted. Fix that, then right-click the pane header to reconnect]\x1b[0m'); return; } // repeated wrong passwords can lock the account
  }
  t.arBusy = false; term.writeln('\x1b[31m[gave up after ' + RETRY_SECS.length + ' attempts — right-click the pane header to reconnect]\x1b[0m');
}


// ---------- RDP (Microsoft RDP engine hosted by rdphost.exe, docked over this pane) ----------
let overlayOn = false, lastRdpSig = {};
function rdpRect(t) { const r = t.rdpBox.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; } // CSS px; main converts to screen pixels
function syncRdp(force) {
  for (const t of tabs.values()) {
    if (t.cfg.type !== 'rdp' || !t.rdpBox || !t.rdpStarted) continue;
    const vis = t.ws === activeWs && !overlayOn && !t.rdpHidden, r = rdpRect(t), sig = `${r.x.toFixed(1)},${r.y.toFixed(1)},${r.w.toFixed(1)},${r.h.toFixed(1)},${vis}`;
    if (!force && lastRdpSig[t.id] === sig) continue;
    lastRdpSig[t.id] = sig; api.rdp.cmd(t.id, { cmd: 'bounds', ...r, visible: vis });
  }
}
setInterval(() => syncRdp(false), 250);
window.addEventListener('resize', () => syncRdp(false));
// native RDP windows always paint above HTML, so hide them while any menu / dialog is open
const overlayEls = ['modal', 'askm', 'macroModal', 'updModal', 'keyModal', 'ctx', 'findbar'].map(i => $(i));
new MutationObserver(() => { const on = overlayEls.some(e => !e.classList.contains('hidden')); if (on !== overlayOn) { overlayOn = on; syncRdp(true); } })
  .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });

async function connectRdp(t) {
  const box = t.el.querySelector('.rdp'), msg = t.el.querySelector('.rdpmsg'); t.rdpBox = box;
  const say = (m, c) => { msg.textContent = m; msg.style.color = c || '#00e5ff'; };
  say(`Connecting to ${t.cfg.host}:${t.cfg.port || 3389} …`);
  const r = await api.rdp.start(t.id, t.cfg, rdpRect(t));
  if (!tabs.has(t.id)) return;
  if (!r.ok) { leafState(t, 'dead'); if (r.missing) return rdpMissing(t, msg, r); say('RDP failed: ' + r.error, '#ff4d6d'); return; }
  t.rdpStarted = true; syncRdp(true);
}
// Linux without FreeRDP: explain, show the command, and offer a one-click install (the system asks for the password)
function rdpMissing(t, msg, r) {
  msg.style.color = '#ffd166'; msg.textContent = '';
  const line = (txt, css) => { const d = document.createElement('div'); d.style.cssText = css || ''; d.textContent = txt; msg.appendChild(d); return d; };
  line(r.error); line('To install it yourself, run:  ' + r.hint, 'margin-top:8px;color:#9aa4b8;font-family:Consolas,monospace');
  const err = line('', 'margin-top:8px;color:#ff4d6d');
  if (r.canInstall) {
    const b = document.createElement('button'); b.textContent = 'Install FreeRDP now'; b.style.cssText = 'margin-top:12px;padding:7px 16px;border:0;border-radius:7px;cursor:pointer;font-weight:700;color:#000;background:linear-gradient(90deg,#00e5ff,#7a4dff)';
    b.onclick = async () => {
      b.disabled = true; b.textContent = 'Waiting for permission, then installing…'; err.textContent = '';
      const x = await api.rdp.installFreerdp();
      if (!tabs.has(t.id)) return;
      if (x && x.ok) { connectRdp(t); } else { b.disabled = false; b.textContent = 'Install FreeRDP now'; err.textContent = (x && x.error) || 'Install failed.'; }
    };
    msg.appendChild(b);
  }
  line('Then right-click the pane header → Reconnect (or click the button above).', 'margin-top:12px;color:#6b7488;font-size:12px');
}
api.rdp.onEvent((id, ev) => {
  const t = tabs.get(id); if (!t) return;
  const msg = t.el.querySelector('.rdpmsg');
  if (ev.ev === 'focus') { if (activeId !== id) setFocus(t); return; }
  if (ev.ev === 'state') {
    if (ev.state === 'connected') { t.rdpHidden = false; leafState(t, 'live'); msg.textContent = ev.text || ''; msg.style.color = '#00e5ff'; setStatus(`RDP connected: ${t.cfg.name || t.cfg.host}`); syncRdp(true); }
    else if (ev.state === 'connecting') { t.rdpHidden = false; syncRdp(true); }
    else { // disconnected / failed: reveal our message instead of a blank native window
      t.rdpHidden = true; leafState(t, 'dead'); syncRdp(true);
      msg.style.color = ev.state === 'failed' ? '#ff4d6d' : '#ffd166';
      msg.textContent = (ev.state === 'failed' ? 'RDP failed: ' : 'RDP disconnected. ') + (ev.text || (ev.reason ? 'reason code ' + ev.reason : '')) + '  —  right-click the pane header to reconnect.';
      setStatus('RDP ended: ' + (t.cfg.name || t.cfg.host));
    }
  }
});

async function connectFiles(t) {
  setupSftp(t);
  const box = t.sftpEl.querySelector('.files');
  const msg = (m, c) => { box.innerHTML = ''; const d = document.createElement('div'); d.style.cssText = 'padding:14px;color:' + c; d.textContent = m; box.appendChild(d); };
  msg(`Connecting to ${t.cfg.type.toUpperCase()} ${t.cfg.host || t.cfg.bucket || ''} …`, '#00e5ff');
  const r = await api.ssh.connect(t.id, t.cfg);
  if (!tabs.has(t.id)) { if (r.ok) api.ssh.close(t.id); return; }
  if (!r.ok) { msg('Connection failed: ' + r.error, '#ff4d6d'); leafState(t, 'dead'); setStatus('Failed: ' + r.error); return; }
  leafState(t, 'live'); setStatus(`Connected: ${t.cfg.name || t.cfg.host}` + (t.cfg.type === 'ftp' && !t.cfg.ftps ? '  (plain FTP is not encrypted: passwords and files can be read on the network. Use FTPS or SFTP if the server allows it)' : '')); sftpGo(t, t.cfg.type === 's3' ? '/' : '.');
}

async function connectVnc(t) {
  const cfg = t.cfg, box = t.el.querySelector('.vnc');
  const msg = (m, c = '#ff4d6d') => { box.textContent = ''; const d = document.createElement('div'); d.style.cssText = 'padding:20px;color:' + c; d.textContent = m; box.appendChild(d); }; // text only: the host name can come from an imported file
  msg(`Connecting to VNC ${cfg.host}:${cfg.port} …`, '#00e5ff');
  const o = await api.vncOpen(cfg.host, cfg.port);
  if (!tabs.has(t.id)) return;
  if (!o.ok) { msg('VNC failed: ' + o.error); leafState(t, 'dead'); return; }
  try {
    const { default: RFB } = await import('../node_modules/@novnc/novnc/core/rfb.js');
    box.innerHTML = '';
    const rfb = new RFB(box, `ws://127.0.0.1:${o.port}/${o.token}`, { credentials: { password: cfg.password || '' } });
    rfb.scaleViewport = true; rfb.resizeSession = false; rfb.background = '#000';
    t.rfb = rfb;
    // Clipboard, both ways and automatic (a VNC server only learns about your clipboard when the client sends it, so a plain Ctrl+V
    // in the remote desktop used to paste whatever the REMOTE had). t.vncClip = the text last exchanged, so nothing is echoed back.
    const pushClip = async () => {
      if (t.rfbDown || !tabs.has(t.id)) return clearInterval(t.clipTimer);
      let s; try { s = await api.clip.read(); } catch { return; }
      if (typeof s === 'string' && s && s !== t.vncClip) { t.vncClip = s; try { rfb.clipboardPasteFrom(s); } catch {} }
    };
    t.pushClip = pushClip;
    rfb.addEventListener('connect', () => { leafState(t, 'live'); setStatus(`VNC connected: ${cfg.name || cfg.host}`); rfb.focus(); pushClip(); clearInterval(t.clipTimer); t.clipTimer = setInterval(() => { if (document.hasFocus() && activeId === t.id) pushClip(); }, 600); });
    rfb.addEventListener('disconnect', e => { t.rfbDown = true; clearInterval(t.clipTimer); if (!tabs.has(t.id)) return; leafState(t, 'dead'); if (!t.rfb) return; msg(e.detail.clean ? 'VNC session closed. Right-click the pane header to reconnect.' : 'VNC connection lost / refused (wrong password or server unreachable).', e.detail.clean ? '#ffd166' : '#ff4d6d'); });
    rfb.addEventListener('credentialsrequired', async () => { const p = await ask('VNC password:', '', true); p ? rfb.sendCredentials({ password: p }) : rfb.disconnect(); });
    rfb.addEventListener('clipboard', e => { t.vncClip = e.detail.text; api.clip.write(e.detail.text); setStatus('Remote clipboard copied'); });
    t.el.querySelector('.lhead').addEventListener('contextmenu', e => { e.preventDefault(); menu(e, [['Send Ctrl+Alt+Del', () => rfb.sendCtrlAltDel()], ['Reconnect', () => reconnect(t)], ['Close pane', () => closeLeaf(t)]]); }, true);
  } catch (e) { msg('VNC client error: ' + e.message); leafState(t, 'dead'); }
}

// switching back to MaroShell after copying in another program: hand the new clipboard to the remote desktop straight away
window.addEventListener('focus', () => { const t = activeId && tabs.get(activeId); if (t && t.pushClip && !t.rfbDown) t.pushClip(); });
function reconnect(t) { connect(t.cfg, null, t); } // same place in the layout, same tab
function closeLeaf(t, keepWs) {
  if (!tabs.has(t.id)) return;
  if (t.logOn) stopLog(t);
  if (t.cfg.type === 'rdp') api.mon.stop(t.id);
  api.ssh.close(t.id); if (t.cfg.type === 'rdp') { api.rdp.close(t.id); delete lastRdpSig[t.id]; } try { t.term?.dispose(); } catch {} const r = t.rfb; t.rfb = null; try { if (r && !t.rfbDown) r.disconnect(); } // a session that already dropped must not be disconnected a second time (noVNC logs an error)
   catch {}
  tabs.delete(t.id); t.ws.leaves.delete(t); detachLeafEl(t.el); if (t.monEl) t.monEl.remove();
  const ws = t.ws;
  if (ws.leaves.size === 0) { if (!keepWs) removeWs(ws); return; }
  if (ws.focus === t.id) ws.focus = null;
  refreshTab(ws); if (activeWs === ws) { const n = tabs.get(ws.focus) || [...ws.leaves][0]; setFocus(n); }
}
function removeWs(ws) {
  ws.tab.remove(); ws.pane.remove(); wsps.delete(ws.id);
  if (activeWs === ws) { activeWs = null; activeId = null; const n = [...wsps.values()].pop(); if (n) activateWs(n); else $('welcome').classList.remove('hidden'); }
}
function closeWs(ws) { [...ws.leaves].forEach(l => closeLeaf(l, true)); removeWs(ws); }
const closeTab = id => { const t = tabs.get(id); if (t) closeLeaf(t); };

// ---------- remote monitoring bar ----------
let monitorOn = localStorage.getItem('monitor') !== '0';
const fmtB = n => n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : (n / 1048576).toFixed(0) + ' MB';
const fmtUp = s => s >= 86400 ? (d => d + (d === 1 ? ' day' : ' days'))(Math.floor(s / 86400)) : s >= 3600 ? Math.floor(s / 3600) + ' hours' : Math.max(1, Math.floor(s / 60)) + ' min';
const fmtRate = v => (v >= 100 ? v.toFixed(0) : v.toFixed(2)) + ' Mb/s';
function monItem(cls, label, title) { const d = document.createElement('span'); d.className = 'mi ' + cls; if (title) d.title = title; const l = document.createElement('span'); l.className = 'ml'; l.textContent = label; d.appendChild(l); return d; }
function renderMon(t, m) {
  const bar = t.monEl; if (!bar) return;
  if (m.error) { bar.textContent = '⚠ ' + m.error; bar.classList.remove('hidden'); bar.classList.add('na'); return; }
  if (m.unsupported) { bar.textContent = 'Monitoring supports Linux and Windows servers'; bar.classList.remove('hidden'); bar.classList.add('na'); return; }
  bar.classList.remove('na');
  if (m.cpu != null) { t.monHist.push(m.cpu); if (t.monHist.length > 40) t.monHist.shift(); }
  bar.textContent = '';
  if (m.host) bar.appendChild(monItem('host', '🖥 ' + m.host, 'Host name'));
  if (m.cpu != null) { const it = monItem('cpu', 'CPU ' + m.cpu + '%', 'CPU usage'); const cv = document.createElement('canvas'); cv.width = 60; cv.height = 14; it.appendChild(cv);
    const g = cv.getContext('2d'); const hs = t.monHist; g.fillStyle = '#2dff8a'; hs.forEach((v, i) => { const hgt = Math.max(1, Math.round(v / 100 * 14)); g.fillRect(60 - (hs.length - i) * 1.5, 14 - hgt, 1.2, hgt); });
    it.classList.add(m.cpu >= 90 ? 'hot' : m.cpu >= 70 ? 'warn' : 'ok'); bar.appendChild(it); }
  if (m.memTotal) { const pct = Math.round(m.memUsed / m.memTotal * 100); const it = monItem('mem', 'RAM ' + fmtB(m.memUsed) + ' / ' + fmtB(m.memTotal), 'Memory in use (excludes cache): ' + pct + '%');
    const b = document.createElement('span'); b.className = 'mbar'; const f = document.createElement('i'); f.style.width = pct + '%'; b.appendChild(f); it.appendChild(b); it.classList.add(pct >= 90 ? 'hot' : pct >= 75 ? 'warn' : 'ok'); bar.appendChild(it); }
  if (m.up != null) { bar.appendChild(monItem('net', '⬆ ' + fmtRate(m.up), 'Network upload (all interfaces)')); bar.appendChild(monItem('net', '⬇ ' + fmtRate(m.down), 'Network download (all interfaces)')); }
  if (m.uptime != null) bar.appendChild(monItem('up', '⏱ ' + fmtUp(m.uptime), 'Uptime'));
  if (m.user) bar.appendChild(monItem('usr', '👤 ' + m.user + (m.sessions > 1 ? ' (x' + m.sessions + ')' : ''), 'Logged-in user and number of sessions'));
  for (const d of m.disks.slice(0, 4)) { const it = monItem('dsk', d.mnt + ': ' + d.pct + '%', d.mnt + ' — ' + fmtB(d.used) + ' of ' + fmtB(d.total)); it.classList.add(d.pct >= 95 ? 'hot' : d.pct >= 85 ? 'warn' : 'ok'); bar.appendChild(it); }
  bar.classList.remove('hidden');
}
api.mon.onData((id, m) => { const t = tabs.get(id); if (t && monitorOn) renderMon(t, m); });
function setMonitor(on) {
  monitorOn = on; localStorage.setItem('monitor', on ? '1' : '0'); $('btnMon').classList.toggle('on', on);
  for (const t of tabs.values()) { if (!t.monEl) continue; if (!on) t.monEl.classList.add('hidden'); if (t.cfg.type === 'ssh') { if (t.live) api.mon.set(t.id, on); } else if (on) api.mon.start(t.id, t.cfg); else api.mon.stop(t.id); }
  setTimeout(() => { for (const t of tabs.values()) try { t.fit?.fit(); } catch {} }, 60);
  setStatus(on ? 'Remote monitoring on' : 'Remote monitoring off');
}
$('btnMon').onclick = () => setMonitor(!monitorOn); $('btnMon').classList.toggle('on', monitorOn);

// ---------- follow terminal folder ----------
let followOn = localStorage.getItem('followCwd') !== '0';
function setFollow(on) {
  followOn = on; localStorage.setItem('followCwd', on ? '1' : '0');
  for (const t of tabs.values()) { const f = t.sftpEl && t.sftpEl.querySelector('.fol'); if (f) f.checked = on; if (t.cfg.type === 'ssh' && t.live) api.cwd.set(t.id, on); }
  setStatus(on ? 'SFTP panel follows the terminal folder' : 'Follow terminal folder off');
}
const isTermReply = d => /^\x1b\[[?>]?[\d;]*c$|^\x1b\[\d+;\d+R$|^\x1b\](?:4|10|11|12|104);[^\x07\x1b]*(?:\x07|\x1b\\)$|^\x1b\[\??[\d;]+\$y$|^\x1b\[[IO]$|^\x1bP[^]*\x1b\\$/.test(d);
function followTo(t, p) { if (!followOn || !t || !t.sftpEl || !t.live || (t.cfg.type || 'ssh') !== 'ssh') return; if (p === t.cwd) return sftpOk(t); sftpGo(t, p, false, true); } // only SSH sessions have a file browser to follow
api.cwd.onData((id, p) => followTo(tabs.get(id), p));
// After "su -" / "sudo -i" the login user cannot read the root shell's folder on the server (another user's /proc), but that shell's prompt title
// says it ("root@host: /etc"). Used only for another user on the same machine; titles from other machines (ssh from inside the terminal) are ignored.
function followTitle(t, title) {
  const m = /^([\w.-]+)@([^:\s]+):\s*(\S.*)$/.exec(String(title).trim()); if (!m || !t || !followOn || (t.cfg.type || 'ssh') !== 'ssh') return;
  const host = m[2].split('.')[0];
  if (m[1] === t.cfg.username) { // back to the login user: the server-side check takes over again, and starts from scratch
    t.promptHost = host; if (t.asOther) { t.asOther = false; api.cwd.set(t.id, false); api.cwd.set(t.id, true); } return; }
  if (!t.promptHost || host !== t.promptHost) return;
  let p = m[3]; if (p === '~' || p.startsWith('~/')) { if (m[1] !== 'root') return; p = '/root' + p.slice(1); }
  if (p[0] !== '/') return;
  t.asOther = true; followTo(t, p);
}
// ---------- terminal colour palettes + syntax highlighting ----------
// ---------- built-in terminal palette + always-on syntax highlighting ----------
const TERM_THEME = { ...MaroThemes.current().scheme.term }; // the chosen terminal colour scheme (Settings > Appearance); the original is MaroShell Black / Neon
// Highlighting works on the decoded text of each chunk, outside escape sequences, and only where the server has not set its own colour.
const ESC_SPLIT = /(\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()#][0-9A-Za-z]|\x1b[=>78DEHMNOc])/;
const HL_RE = new RegExp([
  '(?<mac>\\b(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\\b)',
  '(?<ip6>\\b(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\\b|(?<![0-9a-fA-F:])(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6})?::(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6})?(?:\\/\\d{1,3})?(?![0-9a-fA-F:]))',
  '(?<ip4>\\b(?:\\d{1,3}\\.){3}\\d{1,3}(?:\\/\\d{1,2})?\\b)',
  '(?<url>https?:\\/\\/[^\\s\\x1b]+)',
  '(?<date>\\b\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}:\\d{2})?\\b|\\b\\d{2}:\\d{2}:\\d{2}\\b)',
  '(?<bad>\\b(?:ERROR|FATAL|CRITICAL|FAILED|FAILURE|Failed|failed|Error|error|denied|Denied|refused|unreachable|DOWN|NO-CARRIER|dead|inactive|timed out|Timeout|timeout|Permission denied|No such file or directory)\\b)',
  '(?<warn>\\b(?:WARN|WARNING|Warning|warning|UNKNOWN|deprecated|DEPRECATED)\\b)',
  '(?<good>\\b(?:OK|SUCCESS|Success|success|UP|active|running|enabled|started|PASSED|passed|Connected|connected|done)\\b)',
  '(?<info>\\[(?:INFO|NOTICE|DEBUG|TRACE)\\])'
].join('|'), 'g');
const HL_SGR = { mac: '\x1b[1;35m', ip6: '\x1b[35m', ip4: '\x1b[35m', url: '\x1b[4;34m', date: '\x1b[36m', bad: '\x1b[31m', warn: '\x1b[33m', good: '\x1b[32m', info: '\x1b[36m' };
const HL_END = '\x1b[0m';
function paintText(text) {
  return text.replace(HL_RE, (...a) => { const g = a[a.length - 1]; for (const k in g) if (g[k] !== undefined) return HL_SGR[k] + a[0] + (k === 'mac' || k === 'url' ? HL_END : '\x1b[39m'); return a[0]; });
}
// Track what the server is doing so we leave coloured text and full-screen programs (vim, htop, less) alone.
function sgrState(t, params) {
  const p = params === '' ? ['0'] : params.split(';');
  for (let i = 0; i < p.length; i++) { const n = Number(p[i]); if (n === 0 || n === 39) t.hlColored = false; else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97)) t.hlColored = true; else if (n === 38) { t.hlColored = true; break; } }
}
function highlight(t, text) {
  const parts = text.split(ESC_SPLIT); let out = '';
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i]; if (!s) continue;
    if (i % 2) {
      let m;
      if ((m = /^\x1b\[([0-9;]*)m$/.exec(s))) sgrState(t, m[1]);
      else if ((m = /^\x1b\[\?(?:1049|1047|47)([hl])$/.exec(s))) t.hlAlt = m[1] === 'h';
      out += s;
    } else out += (t.hlColored || t.hlAlt) ? s : paintText(s);
  }
  return out;
}
function flushHl(t) { if (t.hlTimer) { clearTimeout(t.hlTimer); t.hlTimer = null; } if (t.hlCarry) { const c = t.hlCarry; t.hlCarry = ''; try { t.term.write(highlight(t, c)); } catch {} } }
function writeOutput(t, binStr) {
  t.dec = t.dec || new TextDecoder('utf-8');
  let data = (t.hlCarry || '') + t.dec.decode(fromBin(binStr), { stream: true }); t.hlCarry = '';
  if (t.hlTimer) { clearTimeout(t.hlTimer); t.hlTimer = null; }
  // keep an unfinished trailing token / escape sequence for the next chunk so it is not split in the middle
  const tail = /(?:\x1b(?:\[[0-9;?]*[ -\/]*)?|(?<!\x1b\[[0-9;?]*)[A-Za-z0-9:.\/_\-]{1,48})$/.exec(data);
  if (tail) { t.hlCarry = tail[0]; data = data.slice(0, tail.index); t.hlTimer = setTimeout(() => flushHl(t), 25); }
  if (data) t.term.write(highlight(t, data));
}
// ---------- session logging ----------
const tsNow = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `[${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}] `; };
const ANSI_RE = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()#][0-9A-Za-z]|\x1b[=>78DEHMNOc]/g;
function logEmit(t, s) { if (!s) return; api.log.append(t.id, (t.logStart ? tsNow() : '') + s); t.logStart = s.endsWith('\n'); }
function logFlush(t) { if (t.logTimer) { clearTimeout(t.logTimer); t.logTimer = null; } if (t.logBuf) { logEmit(t, t.logBuf); t.logBuf = ''; } }
function logFeed(t, binStr) {
  t.logDec = t.logDec || new TextDecoder('utf-8');
  let text = (t.logCarry || '') + t.logDec.decode(fromBin(binStr), { stream: true }); t.logCarry = '';
  const esc = /\x1b(?:\[[0-9;?]*[ -\/]*|\][^\x07\x1b]*)?$/.exec(text); if (esc) { t.logCarry = esc[0]; text = text.slice(0, esc.index); } // incomplete escape: wait for the rest
  text = text.replace(ANSI_RE, '');
  for (const ch of text) {
    if (ch === '\n') { logEmit(t, t.logBuf + '\n'); t.logBuf = ''; }
    else if (ch === '\b' || ch === '\x7f') t.logBuf = t.logBuf.slice(0, -1);
    else if (ch === '\t' || ch >= ' ') t.logBuf += ch;
  }
  if (t.logTimer) clearTimeout(t.logTimer); if (t.logBuf) t.logTimer = setTimeout(() => logFlush(t), 1200); // show an idle prompt line too
}
async function startLog(t) {
  if (!t.term || t.logOn) return true;
  const r = await api.log.start(t.id, t.cfg.name || t.cfg.host || t.cfg.type);
  if (!r.ok) { setStatus('Could not start logging: ' + r.error); return false; }
  t.logOn = true; t.logStart = true; t.logBuf = ''; refreshLogBtn(); setStatus('Logging to ' + r.file); return true;
}
function stopLog(t) { if (!t.logOn) return; logFlush(t); t.logOn = false; api.log.stop(t.id); refreshLogBtn(); setStatus('Logging stopped'); }
function refreshLogBtn() { const t = termTarget(); $('btnLog').classList.toggle('rec', !!(t && t.logOn)); }
// The terminal a toolbar action (Clear, Log) should act on: the active pane when it is one; otherwise, when focus is on a remote desktop / VNC / file pane
// in a split tab, the terminal in the same tab that was used last (so Clear does not say "open a terminal" with a terminal right next to it).
function termTarget() {
  const a = activeId && tabs.get(activeId); if (a && a.term) return a;
  if (!a) return null;
  const same = [...a.ws.leaves].filter(l => l.term);
  return same.find(l => l.id === a.ws.lastTerm) || same[0] || null;
}
function clearTerm(t) { if (!t || !t.term) return setStatus(t ? 'This pane is not a terminal (' + (t.cfg.type || '').toUpperCase() + '). Clear works in terminal panes: SSH, Local, Telnet, Serial.' : 'Open a terminal first'); t.term.clear(); t.term.focus(); setStatus('Screen cleared'); }
$('btnClear').onclick = () => clearTerm(termTarget() || (activeId && tabs.get(activeId)));
const logMenuItems = t => t && t.term ? [['Clear screen', () => clearTerm(t)], [t.logOn ? '■ Stop logging' : '● Start logging to file', () => t.logOn ? stopLog(t) : startLog(t)], ['Open log folder', () => api.log.openFolder()]] : [];
$('btnLog').onclick = e => { const t = termTarget(); if (!t) return setStatus(activeId && tabs.get(activeId) ? 'Logging works in terminal panes (SSH, Local, Telnet, Serial), not in this pane' : 'Open a terminal first'); t.logOn ? stopLog(t) : startLog(t); };
api.ssh.onData((id, d) => { const t = tabs.get(id); if (t && t.term) { writeOutput(t, d); if (t.logOn) logFeed(t, d); } });
api.ssh.onClosed((id, unexpected) => { const t = tabs.get(id); if (t && !t.term) { leafState(t, 'dead'); setStatus('Connection closed: ' + (t.cfg.name || t.cfg.host)); } else if (t && unexpected && t.cfg.type === 'ssh' && t.cfg.autoReconnect !== false) { leafState(t, 'dead'); t.term.writeln('\r\n\x1b[31m[connection lost]\x1b[0m'); autoReconnect(t); } else if (t) { leafState(t, 'dead'); t.term.writeln('\r\n\x1b[33m[Session closed — right-click the tab/pane header to reconnect]\x1b[0m'); } });
api.ssh.onSftpReady(id => { const t = tabs.get(id); if (t) sftpGo(t, '.'); });

// ---------- split ----------
function splitMenu(dir, e) {
  const cur = activeId && tabs.get(activeId);
  const items = [];
  if (cur) items.push([`Duplicate: ${cur.cfg.name || cur.cfg.host || cur.cfg.type}`, () => connect(cur.cfg, dir)]);
  items.push(['Local shell', () => connect({ type: 'local', name: 'Local shell' }, dir)]); if (ON_WIN) items.push(['WSL (default distro)', () => connect({ type: 'wsl', name: 'WSL' }, dir)]);
  for (const s of sessions.slice(0, 25)) items.push([`${(s.type || 'ssh').toUpperCase()} · ${s.name || s.host}`, () => connect(s, dir)]);
  if (!cur) { setStatus('Open a session first, then split it'); return; }
  menu(e, items);
}
function quickSplit(dir) { const cur = activeId && tabs.get(activeId); if (cur) connect(cur.cfg, dir); else setStatus('Open a session first'); }
const btnPos = b => { const r = b.getBoundingClientRect(); return { clientX: r.left, clientY: r.bottom }; };
$('btnSplit').onclick = () => { const p = btnPos($('btnSplit')); menu(p, [['Split right ┃  (same session)', () => quickSplit('h')], ['Split down ━  (same session)', () => quickSplit('v')], ['Split right with…', () => splitMenu('h', p)], ['Split down with…', () => splitMenu('v', p)]]); };

// ---------- macros ----------
let rec = null, macroSel = -1;
// Recorded keystrokes can contain a password typed in a terminal, so macros live encrypted in the main process, not in localStorage.
let macroCache = [];
const loadMacros = () => macroCache;
const saveMacros = m => { macroCache = m; api.macros.save(m); };
(async () => { // load them, and move any from the old plain-text storage (then remove that copy)
  macroCache = await api.macros.load();
  let old = []; try { old = JSON.parse(localStorage.getItem('macros') || '[]'); } catch {}
  if (Array.isArray(old) && old.length) { const have = new Set(macroCache.map(m => m.name + '\0' + m.text)); for (const m of old) if (m && m.name && !have.has(m.name + '\0' + m.text)) macroCache.push({ name: String(m.name), text: String(m.text || '') }); await api.macros.save(macroCache); }
  localStorage.removeItem('macros');
})();
const recEscape = d => d.replace(/\\/g, '\\x5c').replace(/\r/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));
const compileMacro = s => s.replace(/\\x([0-9a-fA-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\r?\n/g, '\r');
async function playMacro(m) {
  const targets = multiExec ? [...tabs.values()].filter(l => l.live && l.term) : [tabs.get(activeId)].filter(l => l && l.live && l.term);
  if (!targets.length) return setStatus('No live terminal to play the macro in');
  setStatus('Playing macro: ' + m.name);
  for (const part of m.text.split(/(\{\{sleep:\d+\}\})/)) {
    const sl = part.match(/^\{\{sleep:(\d+)\}\}$/);
    if (sl) await new Promise(r => setTimeout(r, Math.min(60000, +sl[1])));
    else if (part) for (const l of targets) api.ssh.write(l.id, toBin(compileMacro(part)));
  }
  setStatus('Macro finished: ' + m.name);
}
async function stopRecording() {
  const r = rec; rec = null; document.body.classList.remove('rec'); $('btnMacros').lastChild.textContent = 'Macros'; $('m_rec').textContent = '● Record';
  if (!r || !r.text) return setStatus('Nothing recorded');
  const name = await ask('Name for the new macro:', 'Macro ' + (loadMacros().length + 1)); if (!name) return;
  const ms = loadMacros(); ms.push({ name, text: r.text }); saveMacros(ms); setStatus(`Macro "${name}" saved (${r.text.length} chars)`);
}
function startRecording() {
  if (!activeId) return setStatus('Open a terminal first, then record');
  rec = { text: '' }; document.body.classList.add('rec'); $('btnMacros').lastChild.textContent = '■ Stop'; $('m_rec').textContent = '■ Stop';
  setStatus('Recording EVERYTHING you type, including passwords. Do not type a password while recording. Click Stop when done'); tabs.get(activeId)?.term?.focus();
}
$('btnMacros').onclick = e => {
  if (rec) return stopRecording();
  const ms = loadMacros();
  menu(e.clientX ? e : btnPos($('btnMacros')), [...ms.map(m => ['▶ ' + m.name, () => playMacro(m)]), ['● Record new macro', startRecording], ['Manage macros…', openMacros]]);
};
function renderMacroList() {
  const ms = loadMacros(), L = $('macroList'); L.innerHTML = '';
  ms.forEach((m, i) => { const d = document.createElement('div'); d.textContent = m.name; d.className = i === macroSel ? 'on' : ''; d.onclick = () => { macroSel = i; $('m_name').value = m.name; $('m_text').value = m.text; renderMacroList(); }; L.appendChild(d); });
}
function openMacros() { macroSel = -1; $('m_name').value = ''; $('m_text').value = ''; renderMacroList(); $('macroModal').classList.remove('hidden'); }
$('m_new').onclick = () => { macroSel = -1; $('m_name').value = ''; $('m_text').value = ''; renderMacroList(); $('m_name').focus(); };
$('m_save').onclick = () => { const name = $('m_name').value.trim(); if (!name) return; const ms = loadMacros(); const m = { name, text: $('m_text').value }; macroSel >= 0 ? ms[macroSel] = m : (ms.push(m), macroSel = ms.length - 1); saveMacros(ms); renderMacroList(); };
$('m_del').onclick = () => { if (macroSel < 0) return; const ms = loadMacros(); ms.splice(macroSel, 1); saveMacros(ms); $('m_new').click(); };
$('m_play').onclick = () => { $('macroModal').classList.add('hidden'); playMacro({ name: $('m_name').value || 'macro', text: $('m_text').value }); };
$('m_rec').onclick = () => { if (rec) { stopRecording().then(() => { if (!$('macroModal').classList.contains('hidden')) renderMacroList(); }); } else { $('macroModal').classList.add('hidden'); startRecording(); } };
$('m_close').onclick = () => $('macroModal').classList.add('hidden');

// ---------- SFTP browser ----------
function setupSftp(t) {
  const el = t.sftpEl, files = el.querySelector('.files'), path = el.querySelector('.path');
  path.onkeydown = e => { if (e.key === 'Enter') sftpGo(t, path.value); };
  const fol = el.querySelector('.fol'); if (fol) { fol.checked = followOn; fol.onchange = () => setFollow(fol.checked); }
  el.querySelector('.bar').onclick = async e => {
    const a = e.target.dataset.a; if (!a) return;
    if (a === 'up') sftpGo(t, t.cwd.replace(/\/[^/]*\/?$/, '') || '/');
    if (a === 'ref') sftpGo(t, t.cwd);
    if (a === 'up2') report(await api.sftp.upload(t.id, t.cwd), 'Uploaded', t);
    if (a === 'down') { if (!t.sel.length) return setStatus('Select files first'); report(await api.sftp.download(t.id, t.sel), 'Downloaded'); }
    if (a === 'mk') { const n = await ask('New folder name:'); if (n) report(await api.sftp.mkdir(t.id, join(t.cwd, n)), 'Created', t); }
    if (a === 'del') {
      if (!t.sel.length || !confirm(`Delete ${t.sel.length} item(s)?`)) return;
      let bad = null; for (const s of t.sel) { const r = await api.sftp.del(t.id, s.path, s.dir); if (!r.ok) { bad = r.error; break; } }
      if (bad) setStatus('Delete failed: ' + bad); sftpGo(t, t.cwd); // refresh either way: some items may already be gone
    }
  };
  files.addEventListener('dragover', e => { e.preventDefault(); files.classList.add('drop'); });
  files.addEventListener('dragleave', () => files.classList.remove('drop'));
  files.addEventListener('drop', async e => {
    e.preventDefault(); files.classList.remove('drop');
    if (e.dataTransfer.files.length) report(await api.sftp.uploadFiles(t.id, t.cwd, [...e.dataTransfer.files]), 'Uploaded', t);
  });
}
// An SFTP error shown in the status bar is remembered, so the next folder that opens fine can take it away again (it used to stay there for good).
function sftpFail(t, msg) { if (t) t.sftpErr = msg; setStatus(msg); }
function sftpOk(t) {
  if (t.sftpErr) { if ($('stext').textContent === t.sftpErr) setStatus(`Connected: ${t.cfg.name || t.cfg.host}`); t.sftpErr = null; }
}
function report(r, verb, t) {
  if (!r.ok) return sftpFail(t, 'SFTP error: ' + r.error);
  if (r.data && r.data.canceled) return;
  if (r.data && r.data.queued) return setStatus(`Transfer started (${r.data.queued} item(s)): progress is in the Transfers bar below`); // the copy runs in the background; the panel refreshes when it is done
  setStatus(`${verb} ${r.data?.count ?? ''} item(s)`.trim()); if (t) sftpGo(t, t.cwd);
}
// auto = the quiet background refresh: it never shows errors, never starts a new navigation, redraws only when the folder really changed,
// and keeps the selection and the scroll position
async function sftpGo(t, dir, auto, follow) {
  const seq = auto ? t.goSeq || 0 : (t.goSeq = (t.goSeq || 0) + 1);
  if (!auto) t.listing = seq;
  const r = await api.sftp.list(t.id, dir);
  if (!auto && t.listing === seq) t.listing = 0;
  if (seq !== t.goSeq || !tabs.has(t.id)) return; // a newer listing was requested meanwhile
  if (!r.ok) {
    if (auto) return;
    // Following the terminal is not something you asked for: a folder the login user may enter but not list (typical for what docker cp creates,
    // or a root-only folder after su) must not raise an error or show any message.
    if (follow) return; // the terminal is somewhere this panel cannot list (docker cp, sudo -i ...): stay on the current folder, say nothing
    return sftpFail(t, 'SFTP: ' + r.error);
  }
  if (!auto) sftpOk(t);
  const sig = JSON.stringify(r.data.items.map(i => [i.name, i.dir ? 1 : 0, i.size, i.mtime || 0]));
  if (auto && (r.data.path !== t.cwd || sig === t.sig)) return;
  const keep = auto ? new Set(t.sel.map(s => s.path)) : null, top = auto ? t.sftpEl.querySelector('.files').scrollTop : 0;
  t.sig = sig; t.cwd = r.data.path; t.sel = [];
  t.sftpEl.querySelector('.path').value = t.cwd;
  const files = t.sftpEl.querySelector('.files'); files.innerHTML = '';
  for (const it of r.data.items) {
    if (it.name === '.') continue;
    const row = document.createElement('div'); row.className = 'f';
    row.innerHTML = '<span>' + (it.dir ? '📁' : '📄') + '</span><span class="n"></span><span class="s"></span>';
    row.querySelector('.n').textContent = it.name; row.querySelector('.s').textContent = it.dir ? '' : fmtSize(it.size);
    const rec = { name: it.name, dir: it.dir, path: join(t.cwd, it.name) }; row._rec = rec;
    row.onclick = e => {
      if (!e.ctrlKey) files.querySelectorAll('.sel').forEach(x => x.classList.remove('sel'));
      row.classList.toggle('sel'); t.sel = [...files.children].filter(c => c.classList.contains('sel')).map(c => c._rec);
    };
    row.ondblclick = async () => { if (it.dir) return sftpGo(t, rec.path); if (!TextCodec.looksBinaryName(it.name)) return editFile(t, rec, it.size); report(await api.sftp.download(t.id, [rec]), 'Downloaded'); }; // images, archives and the like download instead
    row.oncontextmenu = e => { e.preventDefault(); if (!row.classList.contains('sel')) row.click();
      menu(e, [...(t.sel.some(x => !x.dir) ? [['Edit in MaroText', () => { for (const s of t.sel.filter(x => !x.dir).slice(0, 10)) editFile(t, s, s === rec ? it.size : 0); }]] : []),
        ['Download…', async () => report(await api.sftp.download(t.id, t.sel), 'Downloaded')],
        ['Download to the Downloads folder', async () => report(await api.sftp.download(t.id, t.sel, true), 'Downloaded')],
        ['Rename', async () => { const n = await ask('New name:', rec.name); if (n) report(await api.sftp.rename(t.id, rec.path, join(t.cwd, n)), 'Renamed', t); }],
        ['Delete', async () => { if (confirm('Delete ' + rec.name + '?')) report(await api.sftp.del(t.id, rec.path, rec.dir), 'Deleted', t); }],
        ['Copy path', () => api.clip.write(rec.path)]]); };
    files.appendChild(row);
    if (keep && keep.has(rec.path)) { row.classList.add('sel'); t.sel.push(rec); }
  }
  if (auto) files.scrollTop = top;
}
// every 2 s, re-read the folder shown in each visible SSH file panel, so files created or deleted elsewhere (in the terminal, by a program) appear on their own
setInterval(() => {
  if (document.hidden) return;
  for (const t of tabs.values()) {
    if ((t.cfg.type || 'ssh') !== 'ssh' || !t.live || !t.sftpEl || t.cwd === '.' || t.listing || t.autoBusy) continue;
    if (t.sftpEl.classList.contains('collapsed') || !t.sftpEl.offsetParent) continue; // folded away or on a tab that is not shown
    if (t.sftpEl.querySelector('.files').classList.contains('drop')) continue; // a drag is in progress
    t.autoBusy = true; sftpGo(t, t.cwd, true).catch(() => {}).finally(() => { t.autoBusy = false; });
  }
}, 2000);

// ---------- transfers bar: queue, progress, speed, cancel ----------
const xRows = new Map(); // transfer id -> { row, bar, txt, btn, name, hideTimer }
const fmtSpeed = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB/s' : (n / 1024).toFixed(0) + ' KB/s');
const fmtLeft = s => !isFinite(s) || s < 0 ? '' : s >= 3600 ? Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min' : s >= 60 ? Math.floor(s / 60) + ' min ' + Math.floor(s % 60) + ' s' : Math.max(1, Math.round(s)) + ' s';
function xferRow(id) {
  let r = xRows.get(id); if (r) return r;
  const row = document.createElement('div'); row.className = 'xr q';
  row.innerHTML = '<span class="xi"></span><span class="xn"></span><span class="xb"><i></i></span><span class="xt"></span><button>Cancel</button>';
  r = { row, ic: row.children[0], name: row.children[1], bar: row.querySelector('.xb i'), txt: row.children[3], btn: row.querySelector('button') };
  r.btn.onclick = () => { const x = xState.get(id); if (x && (x.status === 'queued' || x.status === 'running')) api.xfer.cancel(id); else { clearTimeout(r.hideTimer); row.remove(); xRows.delete(id); xState.delete(id); renderXsum(); } };
  $('xlist').appendChild(row); xRows.set(id, r); return r;
}
const xState = new Map();
function renderXsum() {
  const all = [...xState.values()], act = all.filter(x => x.status === 'running' || x.status === 'queued');
  $('xfers').classList.toggle('hidden', !all.length);
  $('xsum').textContent = act.length ? `${act.length} active` + (act.some(x => x.status === 'running') ? ` · ${fmtSpeed(act.reduce((a, x) => a + (x.speed || 0), 0))}` : '') : '';
}
api.xfer.onUpdate(x => {
  const prev = xState.get(x.id); xState.set(x.id, x);
  const r = xferRow(x.id), pct = x.total ? Math.min(100, Math.floor(x.done * 100 / x.total)) : 0, up = x.kind === 'up';
  r.row.className = 'xr ' + ({ queued: 'q', running: 'r', done: 'd', error: 'e', cancelled: 'c' }[x.status]);
  r.ic.textContent = up ? '⇧' : '⇩';
  r.name.textContent = x.label; if (x.status === 'running' && x.file && x.file !== x.label) { const s = document.createElement('small'); s.textContent = x.file; r.name.appendChild(s); }
  r.name.title = (up ? 'Upload to ' : 'Download to ') + x.target;
  r.bar.style.width = (x.status === 'done' ? 100 : pct) + '%';
  const left = x.speed > 0 && x.total ? fmtLeft((x.total - x.done) / x.speed) : '';
  r.txt.textContent = x.status === 'queued' ? 'Waiting for the transfer before it…' : x.status === 'running' ? (x.total ? `${fmtSize(x.done)} / ${fmtSize(x.total)} · ${pct}%` : 'Preparing…') + (x.speed > 0 ? ` · ${fmtSpeed(x.speed)}` : '') + (left ? ` · ${left} left` : '')
    : x.status === 'done' ? `Done · ${fmtSize(x.total || x.done)}` : x.status === 'cancelled' ? 'Cancelled' : 'Failed: ' + x.error;
  r.btn.textContent = x.status === 'queued' || x.status === 'running' ? 'Cancel' : '✕'; r.btn.title = x.status === 'queued' || x.status === 'running' ? 'Stop this transfer (a half-copied file is removed)' : 'Remove from the list';
  if (!prev || prev.status !== x.status) {
    clearTimeout(r.hideTimer);
    if (x.status === 'done' || x.status === 'cancelled') r.hideTimer = setTimeout(() => { r.row.remove(); xRows.delete(x.id); xState.delete(x.id); renderXsum(); }, x.status === 'done' ? 8000 : 4000);
    if (x.status === 'done' || x.status === 'error' || x.status === 'cancelled') {
      const t = tabs.get(x.tabId);
      if (x.status === 'done') { setStatus(`${up ? 'Uploaded' : 'Downloaded'} ${x.label}` + (up ? '' : ' to ' + x.target)); if (up && t && t.sftpEl && t.cwd === x.target) sftpGo(t, t.cwd); }
      else if (x.status === 'error') setStatus(`${up ? 'Upload' : 'Download'} of ${x.label} failed: ${x.error}`);
      else setStatus(`${up ? 'Upload' : 'Download'} of ${x.label} cancelled`);
    }
  }
  renderXsum();
});
$('xClear').onclick = () => { for (const [id, x] of [...xState]) if (x.status !== 'queued' && x.status !== 'running') { const r = xRows.get(id); if (r) { clearTimeout(r.hideTimer); r.row.remove(); } xRows.delete(id); xState.delete(id); } api.xfer.clear(); renderXsum(); };

// ---------- toolbar / shortcuts ----------
$('btnEdit').onclick = () => api.edit.openWindow();
// MaroText is its own window: ask the main process to open this file in it
function editFile(t, rec, size) { api.edit.open({ sid: t.id, path: rec.path, name: rec.name, label: t.cfg.name || t.cfg.host || t.cfg.bucket || 'server', size }); }
$('btnSftp').onclick = () => { const t = tabs.get(activeId); if (t && t.cfg.type === 'ssh' && t.sftpEl) { t.sftpEl.classList.toggle('collapsed'); setTimeout(() => t.fit.fit(), 30); } };
$('btnSplitCopy').onclick = copySel; $('btnPaste').onclick = pasteClip;
$('btnMulti').onclick = () => {
  const n = [...tabs.values()].filter(l => l.live && l.term).length;
  if (!multiExec && n > 1 && !confirm(`MultiExec sends everything you type to all ${n} open terminals, including passwords and commands that change or delete things. Turn it on?`)) return;
  multiExec = !multiExec; $('btnMulti').classList.toggle('on', multiExec); setStatus(multiExec ? 'MultiExec ON: input goes to all open tabs' : 'MultiExec off'); };
const zoom = d => { fontSize = Math.max(8, Math.min(36, fontSize + d)); for (const t of tabs.values()) { if (!t.term) continue; t.term.options.fontSize = fontSize; try { t.fit.fit(); } catch {} } };
const toggleFind = () => { $('findbar').classList.toggle('hidden'); if (!$('findbar').classList.contains('hidden')) $('findInput').focus(); };
$('btnFind').onclick = toggleFind; $('findClose').onclick = toggleFind;
$('findInput').onkeydown = e => { const t = tabs.get(activeId); if (e.key === 'Enter' && t && t.search) e.shiftKey ? t.search.findPrevious(e.target.value) : t.search.findNext(e.target.value); };
$('findNext').onclick = () => tabs.get(activeId)?.search?.findNext($('findInput').value);
$('findPrev').onclick = () => tabs.get(activeId)?.search?.findPrevious($('findInput').value);

document.addEventListener('keydown', e => {
  if (!$('lockm').classList.contains('hidden')) return; // the password box is open: nothing behind it reacts
  const inTerm = !!(e.target.closest && e.target.closest('.xterm')); // inside a terminal, plain Ctrl+N/T/W go to the remote program
  if (ON_MAC) { // macOS: Cmd+key, no Shift needed (Cmd never reaches the remote program): N new session, T local terminal, W close, F find, D / Shift+D split, K clear, +/- zoom
    if (e.metaKey && !e.ctrlKey && !e.altKey) {
      const k = e.code;
      if (k === 'KeyN') { e.preventDefault(); openDlg(null); }
      else if (k === 'KeyT') { e.preventDefault(); $('btnLocal').click(); }
      else if (k === 'KeyW') { e.preventDefault(); activeId && closeTab(activeId); }
      else if (k === 'KeyF') { e.preventDefault(); toggleFind(); }
      else if (k === 'KeyD') { e.preventDefault(); quickSplit(e.shiftKey ? 'v' : 'h'); }
      else if (k === 'KeyK') { e.preventDefault(); clearTerm(termTarget() || (activeId && tabs.get(activeId))); }
      else if (e.key === '=' || e.key === '+') { e.preventDefault(); zoom(1); }
      else if (e.key === '-') { e.preventDefault(); zoom(-1); }
    }
  } else {
  if (e.ctrlKey && e.code === 'KeyN' && (e.shiftKey || !inTerm)) { e.preventDefault(); openDlg(null); }
  if (e.ctrlKey && e.code === 'KeyT' && (e.shiftKey || !inTerm)) { e.preventDefault(); $('btnLocal').click(); }
  if (e.ctrlKey && e.shiftKey && e.code === 'KeyF') { e.preventDefault(); toggleFind(); }
  if (e.ctrlKey && e.shiftKey && e.code === 'KeyD') { e.preventDefault(); quickSplit('h'); }
  if (e.ctrlKey && e.shiftKey && e.code === 'KeyE') { e.preventDefault(); quickSplit('v'); }
  if (e.ctrlKey && e.code === 'KeyW' && (e.shiftKey || !inTerm)) { e.preventDefault(); activeId && closeTab(activeId); }
  }
  if (e.ctrlKey && e.code === 'Tab') { e.preventDefault(); const k = [...wsps.values()]; if (k.length) activateWs(k[(k.indexOf(activeWs) + 1) % k.length]); }
  if (!ON_MAC && e.ctrlKey && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoom(1); }
  if (!ON_MAC && e.ctrlKey && e.key === '-') { e.preventDefault(); zoom(-1); }
  if (e.key === 'Escape') { $('modal').classList.add('hidden'); $('macroModal').classList.add('hidden'); if (!/^(downloading|installing)$/.test(upd.state)) $('updModal').classList.add('hidden'); $('findbar').classList.add('hidden'); $('themeModal').classList.add('hidden'); $('keyModal').classList.add('hidden'); if (!$('vaultModal').classList.contains('hidden')) $('vaultCancel').click(); }
});
window.addEventListener('resize', () => { for (const t of tabs.values()) try { t.fit?.fit(); } catch {} });
startup();
api.onAppError(() => setStatus('An internal error was logged. MaroShell keeps running; Settings > Show error log has the details.'));
window.api.version().then(v => { $('sver').textContent = 'v' + v; });
// ---------- updates: title-bar badge + "About & updates" dialog (no status-bar banner) ----------
const upd = { state: 'idle', info: null, checkedAt: null, error: '', pct: 0 };
const updPill = $('updPill'), updMain = $('updMain');
function renderUpd() {
  const s = upd.state, cur = $('sver').textContent || '';
  const set = (title, info, main, mainDis) => { $('updTitle').textContent = title; $('updInfo').textContent = info; updMain.textContent = main; updMain.disabled = !!mainDis; };
  $('updNotes').classList.toggle('hidden', !(s === 'available' && upd.info && upd.info.notes));
  $('updBar').classList.toggle('hidden', !(s === 'downloading' || s === 'installing'));
  $('updPage').classList.toggle('hidden', !(s === 'available' || s === 'install-error'));
  $('updClose').disabled = s === 'downloading' || s === 'installing';
  $('updClose').textContent = s === 'available' ? 'Later' : 'Close';
  if (s === 'checking') set('Updates', 'Checking for updates…', 'Checking…', true);
  else if (s === 'uptodate') set('MaroShell is up to date', `You have ${cur}, the latest version.` + (upd.checkedAt ? '  Last checked ' + upd.checkedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '.' : ''), 'Check again', false);
  else if (s === 'available') { const ci = upd.info.canInstall; set('Update available', `MaroShell ${upd.info.version} is available. You have ${cur}.` + (ci ? '' : '  ' + (upd.info.why || 'Download it from the release page.')), ci ? 'Update now' : 'Download', false); $('updNotes').textContent = upd.info.notes || ''; }
  else if (s === 'downloading') set('Updating MaroShell', upd.pct >= 100 ? `Verified. Installing MaroShell ${upd.info.version} — approve the password prompt if your system asks.` : `Downloading and verifying MaroShell ${upd.info.version}…  ${upd.pct}%`, 'Updating…', true);
  else if (s === 'installing') set('Updating MaroShell', 'Verified. Installing — MaroShell will restart in a moment.', 'Installing…', true);
  else if (s === 'check-error') set('Updates', 'Could not check for updates. Check your internet connection and try again.', 'Try again', false);
  else if (s === 'install-error') set('Update failed', upd.error + '  Your current version is unchanged.', 'Try again', false);
  else set('Updates', `MaroShell ${cur}`, 'Check for updates', false);
  $('updBar').firstElementChild.style.width = (s === 'installing' ? 100 : upd.pct) + '%';
  updPill.classList.toggle('hidden', !(upd.info && (s === 'available' || s === 'downloading' || s === 'installing' || s === 'install-error')));
  if (upd.info) updPill.textContent = '⬆ Update ' + upd.info.version;
  $('btnSettings').classList.toggle('rec', !updPill.classList.contains('hidden'));
}
async function checkUpdates() {
  upd.state = 'checking'; renderUpd();
  const r = await api.update.check();
  if (!r || !r.ok) { upd.state = 'check-error'; upd.info = null; }
  else if (r.available) { upd.state = 'available'; upd.info = r; upd.checkedAt = new Date(); }
  else { upd.state = 'uptodate'; upd.info = null; upd.checkedAt = new Date(); }
  renderUpd();
}
function openUpd() { $('updModal').classList.remove('hidden'); if (['idle', 'check-error'].includes(upd.state)) checkUpdates(); else renderUpd(); }
updMain.onclick = async () => {
  if (['available', 'install-error'].includes(upd.state) && upd.info && upd.info.canInstall) {
    const live = [...tabs.values()].filter(t => t.live).length;
    if (live && !confirm(`${live} open session(s) will be closed while MaroShell updates and restarts. Continue?`)) return;
    upd.state = 'downloading'; upd.pct = 0; renderUpd();
    const r = await api.update.install();
    if (r && r.ok) { upd.state = 'installing'; renderUpd(); } else { upd.state = 'install-error'; upd.error = (r && r.error) || 'Unknown error.'; renderUpd(); }
  } else if (upd.state === 'available') api.update.open(upd.info.url);
  else checkUpdates();
};
$('updPage').onclick = () => upd.info && api.update.open(upd.info.url);
$('updClose').onclick = () => $('updModal').classList.add('hidden');
updPill.onclick = openUpd; $('sver').onclick = openUpd; 
api.update.onProgress(p => { if (upd.state === 'downloading') { upd.pct = p; renderUpd(); } });
if (localStorage.getItem('noUpdateCheck') !== '1') setTimeout(async () => { const r = await api.update.check(); if (r && r.ok) { if (r.available) { upd.state = 'available'; upd.info = r; } else upd.state = 'uptodate'; upd.checkedAt = new Date(); renderUpd(); } }, 4000);

// ---------- toolbar groups: Import/Export + Settings menus ----------
// Sessions from other programs: OpenSSH's config file, PuTTY, MobaXterm (passwords are not imported: none of them keeps one in a form that can be read)
const doImportFrom = async kind => {
  if (!(await ensureUnlocked('Enter your encryption password to import sessions.'))) return;
  setStatus('Importing…');
  try {
    const r = await api.sessions.importFrom(kind);
    if (r?.canceled) return setStatus('Import cancelled');
    if (r?.error) return setStatus(r.error);
    const notes = (r.notes || []).map(x => `${x.name}: ${x.why}`);
    setStatus(`Imported ${r.count} session${r.count === 1 ? '' : 's'}` + (r.skipped ? ` (${r.skipped} already existed)` : '') + (notes.length ? `. Not imported or changed: ${notes.slice(0, 3).join('; ')}${notes.length > 3 ? ' …' : ''}` : '') + (r.count ? '. Open each one and set the password if it needs one.' : ''));
    if (r.count) loadSessions();
  } catch (e) { setStatus('Import failed: ' + e.message); }
};
$('btnIO').onclick = () => menu(btnPos($('btnIO')), [['⇩ Import sessions…', doImport], ['⇧ Export sessions…', doExport], ['⇩ Import from your SSH config (~/.ssh/config)…', () => doImportFrom('sshconfig')], ['⇩ Import from PuTTY', () => doImportFrom('putty')], ['⇩ Import from MobaXterm…', () => doImportFrom('moba')]]);
$('btnSettings').onclick = () => {
  const p = btnPos($('btnSettings')), right = localStorage.sideRight === '1';
  p.clientX = $('btnSettings').getBoundingClientRect().right - 220;
  menu(p, [
    [upd.info && ['available', 'downloading', 'installing', 'install-error'].includes(upd.state) ? '⬆ Update available: ' + upd.info.version : '⬆ Check for updates…', openUpd],
    ['⟳ Re-check session connectivity', recheck],
    ['A+  Larger terminal font', () => zoom(1)], ['A−  Smaller terminal font', () => zoom(-1)], ['A   Reset font size', () => zoom(14 - fontSize)],
    [right ? '⇤ Move session pane to the left' : '⇥ Move session pane to the right', () => { localStorage.sideRight = right ? '0' : '1'; applySide(); refitAll(); }],
    ['↔ Reset session pane width', () => { localStorage.removeItem('sideW'); applySide(); refitAll(); }],
    ['🎨 Appearance: themes and terminal colours…', openAppearance],
    ['🔑 Encryption password…', openVault],
    ['🗝 Generate an SSH key…', () => openKeyGen()],
    ...(vaultOn && !vaultLocked ? [['🔒 Lock saved passwords now', lockNow]] : []),
    ['Open log folder', () => api.log.openFolder()],
    ['Show error log (for bug reports)', () => api.showErrorLog().then(r => { if (r && r.ok && !r.exists) setStatus('No errors have been logged'); })],
    ['About MaroShell…', openUpd]
  ]);
};

// ---------- appearance: themes + terminal colour schemes ----------
function applyScheme() {
  Object.assign(TERM_THEME, MaroThemes.current().scheme.term);
  for (const t of tabs.values()) if (t.term) t.term.options.theme = { ...TERM_THEME };
  document.querySelectorAll('.term').forEach(e => { e.style.background = TERM_THEME.background; });
}
function renderAppearance() {
  const M = MaroThemes, cur = M.current(), tg = $('themeGrid'), sg = $('schemeGrid');
  tg.innerHTML = ''; sg.innerHTML = '';
  for (const th of M.THEMES) {
    const c = document.createElement('div'); c.className = 'tcard' + (th.id === cur.theme.id ? ' on' : '');
    const sw = document.createElement('div'); sw.className = 'sw';
    for (const k of ['bg', 'p2', 'p3', 'a1', 'a2']) { const i = document.createElement('i'); i.style.background = th.ui[k]; sw.appendChild(i); }
    const b = document.createElement('b'); b.textContent = th.name; const sm = document.createElement('small'); sm.textContent = th.note;
    c.append(sw, b, sm);
    c.onclick = () => { localStorage.setItem(M.KEY, th.id); M.applyUi(th); applyScheme(); renderAppearance(); };
    tg.appendChild(c);
  }
  $('schemeOf').textContent = cur.theme.name;
  for (const sc of cur.theme.schemes) {
    const c = document.createElement('div'); c.className = 'scard' + (sc.id === cur.scheme.id ? ' on' : '');
    const d = document.createElement('div'); d.className = 'dots'; d.style.background = sc.term.background;
    for (const k of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan']) { const i = document.createElement('i'); i.style.background = sc.term[k]; d.appendChild(i); }
    const n = document.createElement('span'); n.textContent = sc.name; c.append(d, n);
    c.onclick = () => { localStorage.setItem(M.SKEY(cur.theme.id), sc.id); applyScheme(); renderAppearance(); };
    sg.appendChild(c);
  }
  const T = cur.scheme.term, pv = $('themePreview'); pv.innerHTML = ''; pv.style.background = T.background; pv.style.color = T.foreground;
  const part = (txt, col) => { const s = document.createElement('span'); s.textContent = txt; if (col) s.style.color = T[col] || col; pv.appendChild(s); };
  part('admin@maroshell', 'brightGreen'); part(':'); part('~/projects', 'brightBlue'); part('$ ls -la\n');
  part('drwxr-xr-x ', 'blue'); part('deploy.sh  '); part('config.yml  ', 'yellow'); part('notes.txt\n');
  part('2026-12-16 10:42:07 ', 'brightBlack'); part('ok ', 'green'); part('service started on '); part('192.168.5.49', 'cyan'); part('\n');
  part('warning: ', 'yellow'); part('disk 91% full   '); part('error: ', 'red'); part('permission denied\n');
  part('admin@maroshell', 'brightGreen'); part(':'); part('~/projects', 'brightBlue'); part('$ '); part('█', T.cursor);
}
function openAppearance() { renderAppearance(); $('themeModal').classList.remove('hidden'); }
$('themeClose').onclick = () => $('themeModal').classList.add('hidden');
$('themeReset').onclick = () => { for (const th of MaroThemes.THEMES) localStorage.removeItem(MaroThemes.SKEY(th.id)); localStorage.removeItem(MaroThemes.KEY); MaroThemes.applyUi(MaroThemes.current().theme); applyScheme(); renderAppearance(); };

// ---------- encryption password (app-level encryption of saved secrets) ----------
// Asked for once, the first time you save a password (with a clear warning that it cannot be recovered). After that MaroShell starts without asking;
// the password is only asked, once per start, when a saved password is actually needed (connecting, editing). "Remember" keeps the key in the system keyring.
let vaultLocked = false; // a password is set and has not been entered since MaroShell started (or since Lock now)
const vaultClear = () => { for (const i of ['v_new', 'v_new2', 'v_old', 'v_chg', 'v_chg2']) $(i).value = ''; $('vaultErr').classList.add('hidden'); };
const vaultErr = m => { $('vaultErr').textContent = m; $('vaultErr').classList.remove('hidden'); };
// mode: 'create' (Settings), 'create-save' (first save of a password), 'manage' (already set). Resolves 'done' | 'skip' | 'cancel'.
function vaultDialog(mode, st) {
  return new Promise(res => {
    vaultClear(); const manage = mode === 'manage', fromSave = mode === 'create-save';
    $('vaultOff').classList.toggle('hidden', manage); $('vaultOn').classList.toggle('hidden', !manage);
    $('vaultTurnOff').classList.toggle('hidden', !manage); $('vaultSkip').classList.toggle('hidden', !fromSave);
    $('vaultTitle').textContent = fromSave ? 'Protect your saved passwords' : 'Encryption password';
    $('vaultOk').textContent = manage ? 'Save changes' : fromSave ? 'Encrypt and save' : 'Turn on';
    $('v_rem1').checked = false; $('v_rem2').checked = !!(st && st.remembered);
    $('vaultWhy').textContent = fromSave ? 'You are saving a password. Choose an encryption password to protect the passwords MaroShell stores. You will not be asked for it again when you save, only once after each start when a saved password is needed.' : 'Choose a password to encrypt the passwords you save in MaroShell. It is only asked once after each start, when a saved password is needed.';
    const close = r => { vaultClear(); $('vaultModal').classList.add('hidden'); res(r); };
    $('vaultCancel').onclick = () => close('cancel'); $('vaultSkip').onclick = () => close('skip');
    const busy = on => { $('vaultOk').disabled = on; };
    $('vaultOk').onclick = async () => {
      $('vaultErr').classList.add('hidden');
      if (!manage) {
        const a = $('v_new').value, b = $('v_new2').value;
        if (a.length < 8) return vaultErr('The encryption password needs at least 8 characters');
        if (a !== b) return vaultErr('The two passwords are not the same');
        busy(true); const r = await api.vault.enable(a, $('v_rem1').checked); busy(false);
        if (!r.ok) return vaultErr(r.error);
        vaultOn = true; vaultLocked = false; setStatus('Encryption password is on: saved passwords are now encrypted with it'); return close('done');
      }
      const o = $('v_old').value, a = $('v_chg').value, b = $('v_chg2').value, rem = $('v_rem2').checked;
      if (!o) return vaultErr('Type your current encryption password');
      if (a || b) {
        if (a.length < 8) return vaultErr('The new password needs at least 8 characters');
        if (a !== b) return vaultErr('The two new passwords are not the same');
      }
      busy(true); let r = { ok: true };
      if (a) r = await api.vault.change(o, a); else { const u = await api.vault.unlock(o); r = u; }
      if (r.ok && rem !== !!(st && st.remembered) || (r.ok && a && rem)) r = await api.vault.remember(rem);
      busy(false);
      if (!r.ok) return vaultErr(r.error);
      setStatus(a ? 'Encryption password changed' : 'Saved'); close('done');
    };
    $('vaultTurnOff').onclick = async () => {
      const o = $('v_old').value; $('vaultErr').classList.add('hidden');
      if (!o) return vaultErr('Type your current encryption password to turn it off');
      if (!confirm('Turn the encryption password off? Saved passwords go back to being protected only by your system account (Windows login / Linux keyring).')) return;
      const r = await api.vault.disable(o);
      if (!r.ok) return vaultErr(r.error);
      vaultOn = false; vaultLocked = false; setStatus('Encryption password is off'); close('done');
    };
    $('vaultModal').classList.remove('hidden'); $(manage ? 'v_old' : 'v_new').focus();
  });
}
async function openVault() {
  let st = await api.vault.status(); vaultOn = st.enabled; vaultLocked = st.enabled && !st.unlocked;
  if (vaultLocked && !(await ensureUnlocked('Enter your encryption password to change its settings.'))) return;
  st = await api.vault.status(); await vaultDialog(st.enabled ? 'manage' : 'create', st);
}
// The small "enter your password" box. Resolves true when unlocked, false when cancelled.
function askUnlock(why) {
  return new Promise(res => {
    const pw = $('lockpw'), ok = $('lockok'), er = $('lockerr'); $('lockwhy').textContent = why || 'Enter your encryption password to use your saved passwords.';
    $('lockm').classList.remove('hidden'); pw.value = ''; $('lockrem').checked = false; er.classList.add('hidden'); pw.focus();
    const end = v => { pw.value = ''; $('lockm').classList.add('hidden'); pw.onkeydown = ok.onclick = $('lockno').onclick = null; res(v); };
    const go = async () => {
      if (!pw.value) return; ok.disabled = true; const r = await api.vault.unlock(pw.value, $('lockrem').checked); ok.disabled = false;
      if (r.ok) end(true); else { er.textContent = r.error; er.classList.remove('hidden'); pw.select(); }
    };
    ok.onclick = go; $('lockno').onclick = () => end(false);
    pw.onkeydown = e => { if (e.key === 'Enter') go(); if (e.key === 'Escape') end(false); };
  });
}
let unlockP = null; // many sessions opened at once share one prompt
function ensureUnlocked(why) {
  if (!vaultLocked) return Promise.resolve(true);
  return unlockP ||= askUnlock(why).then(async ok => { if (ok) { vaultLocked = false; await loadSessions(); } return ok; }).finally(() => { unlockP = null; });
}
async function lockNow() {
  await api.vault.lock(); vaultLocked = true;
  for (const id of ['modal', 'vaultModal', 'askm']) $(id).classList.add('hidden');
  $('f_pass').value = ''; $('f_phrase').value = ''; vaultClear();
  await loadSessions(); setStatus('Locked: your encryption password is asked again when a saved password is needed');
}
async function startup() {
  const v = await api.vault.status(); vaultOn = v.enabled; vaultLocked = v.enabled && !v.unlocked; // no password prompt at start: it is asked only when needed
  loadSessions();
}

// ---------- session pane: drag to resize, dock left/right ----------
function applySide() {
  const w = Math.max(180, Math.min(600, +localStorage.sideW || 270));
  $('side').style.width = w + 'px'; $('main').classList.toggle('sideR', localStorage.sideRight === '1');
}
function refitAll() { setTimeout(() => { for (const t of tabs.values()) try { t.fit?.fit(); } catch {} }, 30); }
$('sideSplit').onpointerdown = e => {
  e.preventDefault();
  const right = localStorage.sideRight === '1', x0 = e.clientX, w0 = $('side').offsetWidth; document.body.classList.add('dragging');
  const mv = ev => { localStorage.sideW = Math.max(180, Math.min(600, w0 + (ev.clientX - x0) * (right ? -1 : 1))); applySide(); };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); document.body.classList.remove('dragging'); refitAll(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
};
$('sideSplit').ondblclick = () => { localStorage.removeItem('sideW'); applySide(); refitAll(); };
applySide();

// ---------- platform adaptation ----------
if (!ON_WIN) { // WSL only exists on Windows
  document.querySelector('#typeBar [data-t="wsl"]')?.remove();
}
if (ON_LINUX || ON_MAC) { // Linux and macOS keep the system's own title bar, so the update badge moves into the toolbar
  document.body.classList.add('linux'); if (ON_MAC) document.body.classList.add('mac');
  const sp = document.createElement('span'); sp.style.flex = '1';
  $('toolbar').insertBefore(sp, $('btnSettings')); $('toolbar').insertBefore($('updPill'), $('btnSettings')); $('titlebar').remove();
}
if (ON_MAC) { // shortcuts are shown the Mac way
  const tip = { btnNew: ['New session (', '⌘N)'], btnLocal: ['Local terminal (', '⌘T). Right-click to choose the shell'], btnSplit: ['Split the terminal: right (', '⌘D) or down (⌘⇧D)'], btnSplitCopy: ['Copy (', '⌘C)'], btnPaste: ['Paste (', '⌘V)'], btnClear: ['Clear the terminal screen and scrollback (', '⌘K)'], btnFind: ['Find (', '⌘F)'] };
  for (const [id, [a, b]] of Object.entries(tip)) { const el = $(id); if (el) el.title = a + b; }
  const w = $('welcome').querySelectorAll('p'); if (w[0]) w[0].innerHTML = 'Double-click a saved session · <b>⌘N</b> new session · <b>⌘T</b> local terminal · <b>⌘D</b> split'; if (w[1]) w[1].innerHTML = 'Copy: select text (auto) or ⌘C &nbsp;·&nbsp; Paste: right-click or ⌘V &nbsp;·&nbsp; Clear: ⌘K &nbsp;·&nbsp; Ctrl+C always goes to the remote program';
}
if (!ON_WIN) window.api.secure().then(r => { if (r && !r.ok) $('secWarn').dataset.weak = '1'; }).catch(() => {});
