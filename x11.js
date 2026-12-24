// X11 forwarding (the client side, like `ssh -X`). No Electron in here, so tools/test-x11.js can run it against a real ssh2 server.
//
// How it works: when you turn on "X11 forwarding" for an SSH session, MaroShell asks the server to forward X11. A program you start on the
// server (xclock, a graphical editor ...) then opens an X11 channel back to MaroShell, which connects it to the X server on THIS computer:
// Linux: the desktop's own X server (XWayland on Wayland desktops); Windows: an X server you run yourself (VcXsrv, X410, Xming ...) on 127.0.0.1:6000+n.
//
// Security: the server is given a throw-away random cookie, not your real X authority. Only a connection that presents that cookie is let through,
// and MaroShell swaps in your real cookie itself, so other users on the server cannot use your display just by reaching the forwarded port, and your
// real cookie never leaves this computer. Anything that does get through can still read your screen and keystrokes: turn it on only for servers you trust.
const net = require('net'), fs = require('fs'), os = require('os'), path = require('path');

// ":0", ":0.0", "localhost:10.0", "127.0.0.1:0" -> where the local X server listens. null when it cannot be understood.
function parseDisplay(d, isWin) {
  d = String(d == null ? '' : d).trim();
  if (!d) d = isWin ? '127.0.0.1:0' : '';
  // macOS (XQuartz): the display is the path of a unix socket followed by :0, e.g. /private/tmp/com.apple.launchd.AbC/org.xquartz:0
  const u = /^(\/[A-Za-z0-9_.\-\/ ]+):(\d{1,3})(?:\.(\d{1,3}))?$/.exec(d);
  if (u && !isWin && !u[1].includes('..')) return { socket: u[1], num: Number(u[2]), screen: u[3] ? Number(u[3]) : 0 };
  const m = /^([A-Za-z0-9_.\-]*):(\d{1,3})(?:\.(\d{1,3}))?$/.exec(d); if (!m) return null;
  const host = m[1], num = Number(m[2]), screen = m[3] ? Number(m[3]) : 0;
  if (!host || host === 'unix') return isWin ? { host: '127.0.0.1', port: 6000 + num, num, screen } : { socket: '/tmp/.X11-unix/X' + num, num, screen };
  return { host, port: 6000 + num, num, screen };
}

// The Xauthority file: a list of { family, address, display number, auth name, auth data }
function parseXauth(buf) {
  const out = []; let o = 0;
  const u16 = () => { if (o + 2 > buf.length) throw new Error('short'); const v = buf.readUInt16BE(o); o += 2; return v; };
  const bytes = () => { const n = u16(); if (o + n > buf.length) throw new Error('short'); const b = buf.subarray(o, o + n); o += n; return b; };
  while (o < buf.length) {
    try { const family = u16(), addr = bytes().toString('latin1'), number = bytes().toString('latin1'), name = bytes().toString('latin1'), data = Buffer.from(bytes()); out.push({ family, addr, number, name, data }); }
    catch { break; }
  }
  return out;
}
// Your real MIT-MAGIC-COOKIE-1 for this display, or null (the X server then has to accept connections without one).
function readCookie(disp, env = process.env, host = os.hostname()) {
  try {
    const f = env.XAUTHORITY || path.join(os.homedir(), '.Xauthority');
    const list = parseXauth(fs.readFileSync(f)).filter(e => e.name === 'MIT-MAGIC-COOKIE-1' && e.data.length === 16 && e.number === String(disp.num));
    const pick = list.find(e => e.family === 256 && e.addr === host) || list.find(e => e.family === 65535) || list.find(e => e.family === 256) || list[0];
    return pick ? pick.data : null;
  } catch { return null; }
}

const pad4 = n => (4 - (n % 4)) % 4;
// The first bytes an X client sends are the connection setup, which carries the cookie. Returns:
//   null     not all of it has arrived yet
//   false    the cookie is not the one we gave the server: refuse
//   a Buffer the same bytes with the real cookie put in (or no authorisation at all when we have none)
function fixSetup(buf, fakeCookie, real) {
  if (buf.length < 12) return null;
  const le = buf[0] === 0x6c; if (!le && buf[0] !== 0x42) return false; // 'l' little-endian, 'B' big-endian
  const rd = o => le ? buf.readUInt16LE(o) : buf.readUInt16BE(o);
  const nl = rd(6), dl = rd(8), total = 12 + nl + pad4(nl) + dl + pad4(dl);
  if (total > 4096) return false;
  if (buf.length < total) return null;
  const name = buf.toString('latin1', 12, 12 + nl), dStart = 12 + nl + pad4(nl), data = buf.subarray(dStart, dStart + dl);
  if (name !== 'MIT-MAGIC-COOKIE-1' || data.length !== fakeCookie.length || !data.equals(fakeCookie)) return false;
  const rest = buf.subarray(total);
  if (real) { const head = Buffer.from(buf.subarray(0, total)); real.copy(head, dStart); return Buffer.concat([head, rest]); }
  const head = Buffer.alloc(12); buf.copy(head, 0, 0, 6); // same byte order and protocol version, authorisation length 0
  return Buffer.concat([head, rest]);
}

function openLocal(disp, cb) {
  const tries = disp.socket ? [{ path: disp.socket }, ...(process.platform === 'linux' ? [{ path: '\0' + disp.socket }] : [])] : [{ host: disp.host, port: disp.port }];
  let i = 0;
  const next = lastErr => {
    if (i >= tries.length) return cb(lastErr || new Error('cannot connect'));
    const s = net.connect(tries[i++]);
    const onErr = e => { s.destroy(); next(e); };
    s.once('error', onErr); s.once('connect', () => { s.removeListener('error', onErr); cb(null, s); });
  };
  next();
}

// The handler for ssh2's client.on('x11', ...). fakeCookie: Buffer given to the server; real: Buffer or null; warn(text): shown in the terminal.
function forwarder({ disp, fakeCookie, real, warn }) {
  let warned = false;
  return (_info, accept, reject) => {
    openLocal(disp, (err, sock) => {
      if (err) { reject(); if (!warned) { warned = true; if (warn) warn(`cannot reach your X server (${disp.socket || disp.host + ':' + disp.port}): ${err.message}. ${disp.socket ? 'Is a graphical session running?' : 'Start an X server (VcXsrv, X410 ...) and allow connections from this computer.'}`); } return; }
      const ch = accept(); let first = Buffer.alloc(0), done = false;
      const end = () => { try { sock.destroy(); } catch {} try { ch.close(); } catch {} };
      sock.on('error', end); ch.on('error', end); ch.on('close', end); sock.on('close', end);
      const onData = d => {
        first = Buffer.concat([first, d]);
        const out = fixSetup(first, fakeCookie, real);
        if (out === null) return;
        ch.removeListener('data', onData);
        if (out === false) { if (warn) warn('an X11 connection from the server was refused: it did not carry the expected cookie'); return end(); }
        done = true; sock.write(out); sock.pipe(ch); ch.pipe(sock);
      };
      ch.on('data', onData);
      setTimeout(() => { if (!done) end(); }, 10000); // a client that never sends its setup
    });
  };
}

module.exports = { parseDisplay, parseXauth, readCookie, fixSetup, forwarder };
