// Port forwards of an SSH session, one per line (shared by the session dialog, the main process and the importers; no browser or Electron dependency).
//   8080:db.internal:5432      local forward   (also written "L 8080:db.internal:5432"): this computer listens on 8080, the connection goes through the server to db.internal:5432
//   R 9000:localhost:3000      remote forward: the SERVER listens on 9000 (its own loopback), connections come back to localhost:3000 on this computer
//   D 1080                     dynamic forward: a SOCKS5 proxy on this computer, port 1080, that connects through the server
// Stored as objects:  L { type:'L', lport, rhost, rport }   R { type:'R', bport, lhost, lport }   D { type:'D', lport }
(function (root) {
  const okPort = n => Number.isInteger(n) && n >= 1 && n <= 65535;
  const okHost = h => typeof h === 'string' && h.length > 0 && h.length <= 255 && !/[\s\x00-\x1f\x7f]/.test(h);
  const unbracket = h => String(h).replace(/^\[|\]$/g, '');
  const HELP = 'one per line:  8080:host:80  (local)   R 9000:localhost:3000  (remote)   D 1080  (SOCKS5 proxy)';
  // -> { t } or { error } (null for an empty line)
  function parse(line) {
    line = String(line == null ? '' : line).trim(); if (!line) return null;
    let m;
    if ((m = /^D\s+(?:(?:127\.0\.0\.1|localhost):)?(\d+)$/i.exec(line))) { const lport = Number(m[1]); return okPort(lport) ? { t: { type: 'D', lport } } : { error: 'the SOCKS port must be between 1 and 65535' }; }
    if (/^D\b/i.test(line)) return { error: 'a SOCKS proxy is written  D 1080  (the SOCKS5 proxy listens on this computer only)' };
    if ((m = /^R\s+(\d+):(\[[^\]]+\]|[^:\s]+):(\d+)$/i.exec(line))) {
      const bport = Number(m[1]), lhost = unbracket(m[2]), lport = Number(m[3]);
      if (!okPort(bport) || !okPort(lport)) return { error: 'ports must be between 1 and 65535' }; if (!okHost(lhost)) return { error: 'the local host is not valid' };
      return { t: { type: 'R', bport, lhost, lport } };
    }
    if (/^R\b/i.test(line)) return { error: 'a remote forward is written  R serverPort:localHost:localPort' };
    if ((m = /^(?:L\s+)?(\d+):(\[[^\]]+\]|[^:\s]+):(\d+)$/i.exec(line))) {
      const lport = Number(m[1]), rhost = unbracket(m[2]), rport = Number(m[3]);
      if (!okPort(lport) || !okPort(rport)) return { error: 'ports must be between 1 and 65535' }; if (!okHost(rhost)) return { error: 'the remote host is not valid' };
      return { t: { type: 'L', lport, rhost, rport } };
    }
    return { error: 'must look like  localPort:host:port,  R serverPort:localHost:localPort  or  D socksPort' };
  }
  const fmtHost = h => (String(h).includes(':') ? '[' + h + ']' : h);
  function format(t) {
    if (!t) return '';
    if (t.type === 'D') return 'D ' + t.lport;
    if (t.type === 'R') return `R ${t.bport}:${fmtHost(t.lhost)}:${t.lport}`;
    return `${t.lport}:${fmtHost(t.rhost)}:${t.rport}`; // local forwards keep the plain, original form
  }
  // A stored forward (from a session file or an importer) -> a clean object, or null when it is not usable. Old sessions have no `type`: they are local forwards.
  function normalize(t) {
    if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
    const type = String(t.type || 'L').toUpperCase();
    if (type === 'D') { const lport = Number(t.lport); return okPort(lport) ? { type: 'D', lport } : null; }
    if (type === 'R') { const bport = Number(t.bport), lport = Number(t.lport), lhost = String(t.lhost || '127.0.0.1'); return okPort(bport) && okPort(lport) && okHost(lhost) ? { type: 'R', bport, lhost, lport } : null; }
    const lport = Number(t.lport), rport = Number(t.rport), rhost = String(t.rhost || ''); return okPort(lport) && okPort(rport) && okHost(rhost) ? { type: 'L', lport, rhost, rport } : null;
  }
  const api = { parse, format, normalize, HELP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MaroForwards = api;
})(typeof window !== 'undefined' ? window : globalThis);
