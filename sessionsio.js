// Pure helpers for importing a saved-sessions file (no Electron here, so tools/test-sessionsio.js can test them).
const FWD = require('./renderer/forwards.js');
const TYPES = ['ssh', 'telnet', 'mosh', 'rdp', 'vnc', 'ftp', 's3', 'serial', 'wsl', 'local'];
const FIELDS = ['type', 'name', 'folder', 'host', 'port', 'username', 'authType', 'password', 'keyPath', 'passphrase', 'startup', 'tunnels', 'distro', 'bucket', 'region', 'endpoint', 'ftps', 'jump', 'autoReconnect', 'log', 'x11', 'x11Display', 'shellId', 'agentForward'];
const STRING_FIELDS = ['name', 'folder', 'host', 'username', 'keyPath', 'distro', 'bucket', 'region', 'endpoint', 'startup', 'password', 'passphrase', 'x11Display', 'shellId'];
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);

// How many sessions in the file would type a command or open port forwards when connected.
const riskyCount = incoming => incoming.filter(x => isObj(x) && ((x.startup && String(x.startup).trim()) || (Array.isArray(x.tunnels) && x.tunnels.length) || x.x11 === true || x.agentForward === true)).length; // X11 forwarding lets the server see your screen, so an imported file must not switch it on unasked

// Turns the file's entries into clean new sessions. newId() makes the ids; jump hosts are re-pointed at the imported copies.
function normalizeImport(incoming, { keepRisky = true, newId }) {
  const out = [], idMap = new Map();
  for (const raw of incoming) {
    if (!isObj(raw) || (!raw.host && !['local', 'wsl'].includes(raw.type))) continue;
    const s = {};
    for (const k of FIELDS) if (raw[k] !== undefined) s[k] = raw[k]; // whitelist: an imported file can never carry anything else (e.g. a custom shell to run)
    if (s.type !== undefined && !TYPES.includes(s.type)) s.type = 'ssh';
    for (const k of STRING_FIELDS) { if (s[k] !== undefined && s[k] !== null && typeof s[k] !== 'object') s[k] = String(s[k]); else delete s[k]; }
    if (s.shellId !== undefined && !/^[\w.\-]{1,24}$/.test(s.shellId)) delete s.shellId; // only a short name; main maps it to an installed shell or refuses
    if (s.port !== undefined) { const n = Number(s.port); if (Number.isInteger(n) && n >= 1 && n <= 65535) s.port = n; else delete s.port; }
    if (!keepRisky) { delete s.startup; delete s.tunnels; delete s.x11; delete s.x11Display; delete s.agentForward; }
    for (const k of ['x11', 'agentForward']) { if (s[k] !== undefined) s[k] = s[k] === true; if (s[k] === false) delete s[k]; } // only a real true switches these on
    if (s.tunnels !== undefined) s.tunnels = Array.isArray(s.tunnels) ? s.tunnels.map(FWD.normalize).filter(Boolean).slice(0, 50) : undefined; // local, remote and SOCKS forwards; anything unusable is dropped
    if (s.tunnels === undefined) delete s.tunnels;
    s.id = newId(); if (raw.id !== undefined) idMap.set(String(raw.id), s.id);
    out.push(s);
  }
  for (const s of out) if (s.jump !== undefined) { const to = idMap.get(String(s.jump)); if (to && to !== s.id) s.jump = to; else delete s.jump; }
  return out;
}
module.exports = { TYPES, FIELDS, riskyCount, normalizeImport };
