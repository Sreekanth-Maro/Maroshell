// Importers for the session lists of other SSH clients: OpenSSH (~/.ssh/config), PuTTY and MobaXterm.
// Pure functions on text (no Electron, no file access), so tools/test-importers.js can test them on any computer; main.js reads the files and feeds them in.
// Each importer returns { sessions: [...], skipped: [{ name, why }] }; sessions are in MaroShell's own format and go through sessionsio.normalizeImport.
// Passwords are never imported (none of these formats keeps them in a form we can read).
const path = require('path');
const FWD = require('./renderer/forwards.js');

const PUTTY_REG = 'HKCU\\Software\\SimonTatham\\PuTTY\\Sessions'; // where PuTTY keeps its saved sessions on Windows
const isWild = p => /[*?]/.test(p);
const globToRe = g => new RegExp('^' + String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
const unquote = v => { v = String(v).trim(); const m = /^"(.*)"$/.exec(v); return m ? m[1] : v; };
const okPort = n => Number.isInteger(n) && n >= 1 && n <= 65535;
const cleanName = s => String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 120);
const cleanHost = s => { s = String(s == null ? '' : s).trim(); return /^[\w.\-:\[\]]+$/.test(s) ? s.replace(/^\[|\]$/g, '') : ''; };
const expandHome = (p, home) => { const e = String(p).replace(/^~(?=$|[\\/])/, home || '~'); return e !== String(p) ? path.normalize(e) : e; }; // ~/.ssh/id_rsa -> the real path, with this system's separators

// ===================================================================== OpenSSH config
// A line is "Keyword value", "Keyword=value" or "Keyword = value"; # starts a comment (outside quotes).
function configLines(text) {
  const out = [];
  for (let raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    raw = raw.trim(); if (!raw || raw[0] === '#') continue;
    const m = /^([A-Za-z0-9]+)(?:\s*=\s*|\s+)(.*)$/.exec(raw); if (!m) continue;
    let v = m[2].trim(), cut = -1, q = false;
    for (let i = 0; i < v.length; i++) { if (v[i] === '"') q = !q; else if (v[i] === '#' && !q && (i === 0 || /\s/.test(v[i - 1]))) { cut = i; break; } }
    if (cut >= 0) v = v.slice(0, cut).trim();
    out.push([m[1].toLowerCase(), v]);
  }
  return out;
}
const words = v => (String(v).match(/"[^"]*"|\S+/g) || []).map(unquote);

// opts: { home, readFile(path) -> text|null, listFiles(globPath) -> [paths], depth }. Include files are followed (max 5 deep).
function configBlocks(text, opts, depth = 0) {
  const blocks = [{ patterns: ['*'], opts: [] }]; // options before the first Host line apply to everything
  for (const [k, v] of configLines(text)) {
    if (k === 'host') blocks.push({ patterns: words(v), opts: [] });
    else if (k === 'match') blocks.push({ patterns: null, opts: [] }); // Match blocks depend on the connection: never applied
    else if (k === 'include') {
      if (depth >= 5 || !opts.readFile) continue;
      for (const w of words(v)) {
        const pth = path.isAbsolute(w) || /^~/.test(w) ? expandHome(w, opts.home) : path.join(opts.home || '', '.ssh', w);
        const files = isWild(pth) && opts.listFiles ? opts.listFiles(pth) : [pth];
        for (const f of files) { const t = opts.readFile(f); if (t != null) blocks.push(...configBlocks(t, opts, depth + 1)); }
      }
      blocks.push({ patterns: ['*'], opts: [] }); // what follows an Include belongs to the file that included it, not to the last Host of the included file
    } else blocks[blocks.length - 1].opts.push([k, v]);
  }
  return blocks;
}
const matches = (patterns, alias) => { let hit = false; for (const raw of patterns || []) { const neg = raw[0] === '!', re = globToRe(neg ? raw.slice(1) : raw); if (re.test(alias)) { if (neg) return false; hit = true; } } return hit; };

const MULTI = new Set(['identityfile', 'localforward', 'remoteforward', 'dynamicforward']);
function resolveHost(blocks, alias) {
  const r = { identityfile: [], localforward: [], remoteforward: [], dynamicforward: [] };
  for (const b of blocks) {
    if (!matches(b.patterns, alias)) continue;
    for (const [k, v] of b.opts) { if (MULTI.has(k)) r[k].push(v); else if (!(k in r)) r[k] = v; } // OpenSSH: the first value found wins
  }
  return r;
}
// "8080 host:80" / "[bind:]8080 host:80" / "9000 localhost:3000"
function forwardPair(v) {
  const w = words(v); if (w.length !== 2) return null;
  const a = /^(?:(?:\[[^\]]*\]|[^:\s]*):)?(\d+)$/.exec(w[0]), b = /^(\[[^\]]+\]|[^:\s]+):(\d+)$/.exec(w[1]); if (!a || !b) return null;
  return { port: Number(a[1]), host: b[1].replace(/^\[|\]$/g, ''), hport: Number(b[2]) };
}
const hopParts = h => { const m = /^(?:([^@\s]+)@)?(\[[^\]]+\]|[^:\s@]+)(?::(\d+))?$/.exec(String(h).trim()); return m ? { user: m[1] || '', host: m[2].replace(/^\[|\]$/g, ''), port: m[3] ? Number(m[3]) : 22 } : null; };

// text: the config; opts as for configBlocks plus defaultKeys: [paths of ~/.ssh/id_* that exist] (used when a host names no IdentityFile)
function parseSshConfig(text, opts = {}) {
  const blocks = configBlocks(text, opts), aliases = [], skipped = [];
  for (const b of blocks) for (const p of b.patterns || []) if (p && p !== '*' && !isWild(p) && p[0] !== '!' && !aliases.includes(p)) aliases.push(p);
  if (!aliases.length) return { sessions: [], skipped };
  const sessions = [], byAlias = new Map(); let seq = 0;
  const make = (alias, extra) => { const id = 'sshcfg:' + (++seq); const s = { id, type: 'ssh', name: cleanName(alias), folder: 'SSH config', ...extra }; sessions.push(s); return s; };
  const entries = aliases.map(alias => ({ alias, r: resolveHost(blocks, alias) }));
  for (const { alias, r } of entries) {
    let host = cleanHost(String(r.hostname || alias).replace(/%h/g, alias)); if (!host) { skipped.push({ name: alias, why: 'no usable HostName' }); continue; }
    const port = r.port ? Number(r.port) : 22; if (r.port && !okPort(port)) { skipped.push({ name: alias, why: 'invalid Port' }); continue; }
    const s = make(alias, { host, port: okPort(port) ? port : 22, username: cleanName(String(r.user || '').replace(/%[a-z]/gi, '')) });
    const key = (r.identityfile || []).map(unquote).filter(k => k && !/^none$/i.test(k)).map(k => expandHome(k.replace(/%d/g, opts.home || '~').replace(/%h/g, host).replace(/%r/g, s.username).replace(/%u/g, s.username), opts.home))[0];
    if (key) { s.authType = 'key'; s.keyPath = key; } else if ((opts.defaultKeys || []).length) { s.authType = 'key'; s.keyPath = opts.defaultKeys[0]; } else s.authType = 'agent';
    const tun = [];
    for (const v of r.localforward) { const f = forwardPair(v); if (f) tun.push({ type: 'L', lport: f.port, rhost: f.host, rport: f.hport }); }
    for (const v of r.remoteforward) { const f = forwardPair(v); if (f) tun.push({ type: 'R', bport: f.port, lhost: f.host, lport: f.hport }); }
    for (const v of r.dynamicforward) { const m = /(\d+)\s*$/.exec(unquote(v)); if (m) tun.push({ type: 'D', lport: Number(m[1]) }); }
    const t = tun.map(FWD.normalize).filter(Boolean); if (t.length) s.tunnels = t;
    if (/^(yes|true)$/i.test(r.forwardagent || '')) s.agentForward = true;
    if (/^(yes|true)$/i.test(r.forwardx11 || '')) s.x11 = true;
    if (r.proxycommand && !r.proxyjump) skipped.push({ name: alias, why: 'uses ProxyCommand (imported without it: connect through a jump host session instead)' });
    s._proxyjump = r.proxyjump && !/^none$/i.test(r.proxyjump) ? String(r.proxyjump).split(',').map(x => x.trim()).filter(Boolean) : [];
    byAlias.set(alias, s);
  }
  // ProxyJump a,b,c  =>  the session connects through c, c through b, b through a  (our `jump` is the hop right in front of the session)
  for (const s of [...sessions]) {
    const hops = s._proxyjump; delete s._proxyjump; if (!hops || !hops.length) continue;
    let prev = null;
    for (const hop of hops) {
      let h = byAlias.get(hop);
      if (!h) { const p = hopParts(hop); if (!p || !cleanHost(p.host)) { skipped.push({ name: s.name, why: 'jump host "' + hop.slice(0, 40) + '" is not understood' }); prev = null; continue; } h = make(hop, { host: p.host, port: p.port, username: p.user, authType: s.authType, keyPath: s.keyPath }); byAlias.set(hop, h); }
      if (prev && !h.jump && h !== prev) h.jump = prev.id; prev = h;
    }
    if (prev && prev !== s) s.jump = prev.id;
  }
  return { sessions, skipped };
}

// ===================================================================== PuTTY
const dword = v => /^0x[0-9a-f]+$/i.test(String(v).trim()) ? parseInt(v, 16) : Number(v);
const decodeName = n => { try { return decodeURIComponent(String(n)); } catch { return String(n); } };
// reg query "HKCU\Software\SimonTatham\PuTTY\Sessions" /s   ->   [{ name, props }]
function parsePuttyReg(text) {
  const out = []; let cur = null;
  for (const line of String(text).split(/\r?\n/)) {
    const h = /^HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\(.+?)\s*$/i.exec(line);
    if (h) { cur = { name: decodeName(h[1]), props: {} }; out.push(cur); continue; }
    if (/^HKEY_/i.test(line)) { cur = null; continue; }
    const m = /^\s+(\S+)\s+REG_(?:SZ|DWORD|EXPAND_SZ|MULTI_SZ)\s*(.*)$/.exec(line); if (m && cur) cur.props[m[1]] = m[2].trim();
  }
  return out;
}
// the ~/.putty/sessions/<name> files on Linux and macOS: Key=Value lines
function parsePuttyFile(name, text) { const props = {}; for (const l of String(text).split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0) props[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } return { name: decodeName(name), props }; }

function parsePutty(list) {
  const sessions = [], skipped = []; let seq = 0;
  for (const { name, props: p } of list || []) {
    if (!name || /^Default Settings$/i.test(name)) continue;
    const proto = String(p.Protocol || 'ssh').toLowerCase(), host = cleanHost(p.HostName), nm = cleanName(name);
    const base = { id: 'putty:' + (++seq), name: nm, folder: 'PuTTY' };
    if (proto === 'serial') { const line = String(p.SerialLine || '').trim(), baud = dword(p.SerialSpeed) || 9600; if (!line) { skipped.push({ name: nm, why: 'no serial port named' }); continue; } sessions.push({ ...base, type: 'serial', host: line, port: baud }); continue; }
    if (proto !== 'ssh' && proto !== 'telnet') { skipped.push({ name: nm, why: 'protocol "' + proto + '" is not supported' }); continue; }
    if (!host) { skipped.push({ name: nm, why: 'no host name' }); continue; }
    const port = dword(p.PortNumber) || (proto === 'telnet' ? 23 : 22);
    const s = { ...base, type: proto, host, port: okPort(port) ? port : (proto === 'telnet' ? 23 : 22), username: cleanName(p.UserName || '') };
    if (proto === 'ssh') {
      const key = String(p.PublicKeyFile || '').trim(); if (key) { s.authType = 'key'; s.keyPath = key; } else s.authType = 'agent';
      if (dword(p.AgentFwd) === 1) s.agentForward = true;
      if (dword(p.X11Forward) === 1) s.x11 = true;
      const tun = [];
      for (const part of String(p.PortForwardings || '').split(',').map(x => x.trim()).filter(Boolean)) { // L8080=localhost:80  R9000=host:3000  D1080=
        const m = /^([LRD])(?:(?:\[[^\]]*\]|[\w.\-]+):)?(\d+)=(.*)$/.exec(part); /* optional bind address (host:) before the port */ if (!m) continue; const pt = Number(m[2]);
        if (m[1] === 'D') tun.push({ type: 'D', lport: pt });
        else { const d = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(m[3]); if (!d) continue; if (m[1] === 'L') tun.push({ type: 'L', lport: pt, rhost: d[1].replace(/^\[|\]$/g, ''), rport: Number(d[2]) }); else tun.push({ type: 'R', bport: pt, lhost: d[1].replace(/^\[|\]$/g, ''), lport: Number(d[2]) }); }
      }
      const t = tun.map(FWD.normalize).filter(Boolean); if (t.length) s.tunnels = t;
      if (String(p.ProxyHost || '').trim() && String(p.ProxyMethod || '0') !== '0') skipped.push({ name: nm, why: 'uses a proxy (imported without it)' });
    }
    sessions.push(s);
  }
  return { sessions, skipped };
}

// ===================================================================== MobaXterm
// MobaXterm.ini / *.mxtsessions:  [Bookmarks_1]  SubRep=Folder\Sub  ImgNum=42  name=#109#0%host%22%user%%-1%...
// The number between the first two # says what kind of session it is. These codes are from MobaXterm's own files; a code not listed is skipped, not guessed.
const MOBA_TYPES = { 109: ['ssh', 22], 98: ['telnet', 23], 91: ['rdp', 3389], 128: ['vnc', 5900], 130: ['ftp', 21], 140: ['ssh', 22] }; // 140 = SFTP: a normal SSH session has the file panel
function parseMobaxterm(text) {
  const sessions = [], skipped = []; let folder = '', inBookmarks = false, seq = 0;
  for (let raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    raw = raw.trim(); if (!raw) continue;
    const sec = /^\[(.+)\]$/.exec(raw); if (sec) { inBookmarks = /^Bookmarks/i.test(sec[1]); folder = ''; continue; }
    if (!inBookmarks) continue;
    const kv = /^([^=]+)=(.*)$/.exec(raw); if (!kv) continue;
    const key = kv[1].trim(), val = kv[2].trim();
    if (/^SubRep$/i.test(key)) { folder = val.replace(/\\/g, ' / ').trim(); continue; }
    if (/^ImgNum$/i.test(key)) continue;
    const m = /^#(\d+)#\d+%(.*)$/.exec(val); if (!m) continue;
    const name = cleanName(key), def = MOBA_TYPES[m[1]];
    if (!def) { skipped.push({ name, why: 'MobaXterm session type ' + m[1] + ' is not supported' }); continue; }
    const f = m[2].split('%'), host = cleanHost(f[0]); if (!host) { skipped.push({ name, why: 'no host name' }); continue; }
    const port = Number(f[1]) || def[1];
    sessions.push({ id: 'moba:' + (++seq), type: def[0], name, folder: folder ? 'MobaXterm / ' + folder : 'MobaXterm', host, port: okPort(port) ? port : def[1], username: cleanName(f[2] || ''), ...(def[0] === 'ssh' ? { authType: 'agent' } : {}) });
  }
  return { sessions, skipped };
}
// the bytes of a MobaXterm file as text (it may be UTF-8 or UTF-16)
function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le').replace(/^\uFEFF/, '');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) { const b = Buffer.from(buf.subarray(2)); b.swap16(); return b.toString('utf16le'); }
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

module.exports = { PUTTY_REG, parseSshConfig, parsePutty, parsePuttyReg, parsePuttyFile, parseMobaxterm, decodeText, configLines, globToRe };
