// Where the QA test servers are, and small helpers to look at their state from outside the app.
// QA_ENV=win  : servers are published on 127.0.0.1 (the app runs on the host)
// QA_ENV=linux: servers are reached by container name on the docker network (the app runs in a container)
const path = require('path');
const req = m => { try { return require(m); } catch { return require(path.join(process.cwd(), 'node_modules', m)); } };
const { Client } = req('ssh2');

const WIN = (process.env.QA_ENV || 'win') === 'win';
const cfg = WIN
  ? { ssh1: { host: '127.0.0.1', port: 2222 }, ssh2: { host: 'ssh2', port: 22 }, ftp: { host: '127.0.0.1', port: 2121 }, s3: 'http://127.0.0.1:5000', telnet: { host: '127.0.0.1', port: 2323 }, vnc: { host: '127.0.0.1', port: 5901 } }
  : { ssh1: { host: 'ssh1', port: 22 }, ssh2: { host: 'ssh2', port: 22 }, ftp: { host: 'ftp', port: 2121 }, s3: 'http://s3:5000', telnet: { host: 'telnet', port: 2323 }, vnc: { host: 'vnc', port: 5901 } };
// ssh2 (the jump target) is only reachable *through* ssh1 on both setups
cfg.user = 'tester'; cfg.pass = 'tpass';

// run a command on a server over SSH; resolves { out, code }
function run(host, cmd, user = cfg.user, pass = cfg.pass) {
  return new Promise((resolve, reject) => {
    const c = new Client(); let out = '';
    c.on('ready', () => c.exec(cmd, (e, st) => { if (e) { c.end(); return reject(e); } st.on('data', d => out += d); st.stderr.on('data', d => out += d); st.on('close', code => { c.end(); resolve({ out: out.trim(), code }); }); }));
    c.on('error', reject); c.connect({ host: host.host, port: host.port, username: user, password: pass, readyTimeout: 15000 });
  });
}
const sh = (cmd) => run(cfg.ssh1, cmd).then(r => r.out);

async function ftpClient() { const { Client: F } = req('basic-ftp'); const c = new F(15000); await c.access({ host: cfg.ftp.host, port: cfg.ftp.port, user: cfg.user, password: cfg.pass }); return c; }
function s3Client() { const S = req('@aws-sdk/client-s3'); return { S, c: new S.S3Client({ region: 'us-east-1', endpoint: cfg.s3, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } }) }; }

module.exports = { cfg, run, sh, ftpClient, s3Client, WIN };
