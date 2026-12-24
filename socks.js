// A small SOCKS5 server (RFC 1928): no authentication, CONNECT only, IPv4 / IPv6 / host names. No Electron in here, so tools/test-socks.js can test it.
// MaroShell listens on 127.0.0.1 only and hands every CONNECT to `connect(host, port, cb)`, which opens the channel through the SSH server (forwardOut).
const net = require('net');
const REP = { ok: 0, fail: 1, notAllowed: 2, netUnreachable: 3, hostUnreachable: 4, refused: 5, ttl: 6, badCmd: 7, badAddr: 8 };
const reply = (code, ip = '0.0.0.0', port = 0) => { const a = ip.split('.').map(Number); return Buffer.from([5, code, 0, 1, a[0] || 0, a[1] || 0, a[2] || 0, a[3] || 0, port >> 8, port & 255]); };

// sock: an accepted connection; connect(host, port, cb(err, stream)): how to reach the target.
function handleSocks(sock, connect) {
  let buf = Buffer.alloc(0), stage = 0, closed = false;
  const end = () => { closed = true; try { sock.destroy(); } catch {} };
  sock.on('error', end); sock.setTimeout(30000, end); // a client that stalls during the handshake is dropped
  const onData = d => {
    if (closed) return; buf = Buffer.concat([buf, d]); if (buf.length > 1024) return end();
    if (stage === 0) {
      if (buf.length < 2) return; if (buf[0] !== 5) return end();
      const n = buf[1]; if (buf.length < 2 + n) return;
      if (![...buf.subarray(2, 2 + n)].includes(0)) { sock.end(Buffer.from([5, 0xff])); return end(); } // only "no authentication" is offered
      sock.write(Buffer.from([5, 0])); buf = buf.subarray(2 + n); stage = 1;
    }
    if (stage === 1) {
      if (buf.length < 4) return; if (buf[0] !== 5) return end();
      if (buf[1] !== 1) { sock.end(reply(REP.badCmd)); return end(); } // only CONNECT
      let host, off;
      if (buf[3] === 1) { if (buf.length < 10) return; host = [...buf.subarray(4, 8)].join('.'); off = 8; }
      else if (buf[3] === 3) { if (buf.length < 5) return; const l = buf[4]; if (buf.length < 5 + l + 2) return; host = buf.toString('latin1', 5, 5 + l); off = 5 + l; }
      else if (buf[3] === 4) { if (buf.length < 22) return; const g = []; for (let i = 0; i < 8; i++) g.push(buf.readUInt16BE(4 + i * 2).toString(16)); host = g.join(':'); off = 20; }
      else { sock.end(reply(REP.badAddr)); return end(); }
      const port = buf.readUInt16BE(off), rest = buf.subarray(off + 2); stage = 2; sock.removeListener('data', onData); sock.pause(); sock.setTimeout(0);
      if (!host || !port) { sock.end(reply(REP.fail)); return end(); }
      connect(host, port, (err, stream) => {
        if (closed) { if (stream) try { stream.close ? stream.close() : stream.destroy(); } catch {} return; }
        if (err || !stream) { const m = String((err && err.message) || ''); sock.end(reply(/refused|prohibited/i.test(m) ? REP.refused : /resolve|ENOTFOUND|unreachable/i.test(m) ? REP.hostUnreachable : REP.fail)); return end(); }
        sock.write(reply(REP.ok)); if (rest.length) stream.write(rest);
        stream.on('error', end); stream.on('close', end); sock.on('close', () => { try { stream.close ? stream.close() : stream.destroy(); } catch {} });
        sock.pipe(stream); stream.pipe(sock); sock.resume();
      });
    }
  };
  sock.on('data', onData);
}
// A listening SOCKS5 server on 127.0.0.1:port. Returns the net.Server.
function socksServer(port, connect) { const srv = net.createServer(s => handleSocks(s, connect)); srv.listen(port, '127.0.0.1'); return srv; }
module.exports = { handleSocks, socksServer, REP };
