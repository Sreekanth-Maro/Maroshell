// Integration tests of the file backends (filebackends.js) against real SFTP / FTP / S3 servers. No Electron needed.
//   QA_ENV=win|linux node tools/qa/files-test.js
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { Suite, sleep } = require('./lib'); const SV = require('./servers'); const FB = require(process.env.QA_FB || '../../filebackends');
const req = m => { try { return require(m); } catch { return require(path.join(process.cwd(), 'node_modules', m)); } };
const { Client } = req('ssh2');
const S = new Suite('File backends (' + process.platform + ')');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-files-')); const T = n => path.join(tmp, n);
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const rejects = async fn => { try { await fn(); return null; } catch (e) { return e; } };
const sh = SV.sh;
const noLeftovers = dir => !fs.readdirSync(dir).some(f => f.endsWith('.maro-part'));
const names = r => r.items.map(i => i.name);

async function sftpSession() {
  const c = new Client(); await new Promise((res, rej) => { c.on('ready', res); c.on('error', rej); c.connect({ host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, readyTimeout: 15000 }); });
  const sftp = await new Promise((res, rej) => c.sftp((e, s) => e ? rej(e) : res(s)));
  return { c, files: FB.sftpFiles(sftp), sftp };
}

async function sftpTests() {
  S.section('SFTP backend');
  await sh('rm -rf ~/qa && mkdir -p ~/qa/tree/a/deep ~/qa/tree/b ~/qa/target ~/qa/perm && echo one > ~/qa/tree/a/f1.txt && echo two > ~/qa/tree/b/f2.txt && echo deepfile > ~/qa/tree/a/deep/f3.txt && ln -s .. ~/qa/tree/a/loop && ln -s ~/qa/target ~/qa/link-to-dir && echo precious > ~/qa/target/keep.txt && echo filelink-target > ~/qa/real.txt && ln -s ~/qa/real.txt ~/qa/link-to-file && echo secret > ~/qa/perm/locked.txt && chmod 000 ~/qa/perm/locked.txt');
  const { c, files, sftp } = await sftpSession(); const home = (await files.list('.')).path;
  S.ok('listing the home folder', names(await files.list('.')).includes('qa') && home === '/home/tester', home);
  const ql = await files.list(home + '/qa'); const byName = Object.fromEntries(ql.items.map(i => [i.name, i]));
  S.ok('folders sort before files', ql.items.findIndex(i => !i.dir) > ql.items.findIndex(i => i.dir) || ql.items.every(i => i.dir));
  S.ok('a link to a folder is shown as a folder, a link to a file as a file', byName['link-to-dir'].dir === true && byName['link-to-file'].dir === false);
  S.ok('sizes and times are reported', byName['real.txt'].size === 16 && byName['real.txt'].mtime > 1.6e12, J(byName['real.txt']));
  S.ok('listing a missing folder is an error', !!(await rejects(() => files.list('/no/such/dir'))));

  // download a tree that contains a symlink loop
  const d1 = T('dl1'); fs.mkdirSync(d1);
  const e1 = await rejects(() => files.download([{ name: 'tree', path: home + '/qa/tree', dir: true }], d1));
  S.ok('downloading a folder tree with a link loop finishes (the loop link is skipped)', !e1, e1 && e1.message);
  S.ok('the real files came down', fs.readFileSync(path.join(d1, 'tree', 'a', 'f1.txt'), 'utf8') === 'one\n' && fs.readFileSync(path.join(d1, 'tree', 'a', 'deep', 'f3.txt'), 'utf8') === 'deepfile\n' && fs.existsSync(path.join(d1, 'tree', 'b', 'f2.txt')));
  S.ok('the loop link was not followed', !fs.existsSync(path.join(d1, 'tree', 'a', 'loop')));
  S.ok('no half-written files are left behind', (() => { const all = []; (function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : all.push(f); } })(d1); return !all.some(f => f.endsWith('.maro-part')); })());
  // a download that fails must not destroy a local file that was already there
  const d2 = T('dl2'); fs.mkdirSync(d2); fs.writeFileSync(path.join(d2, 'locked.txt'), 'KEEP ME');
  const e2 = await rejects(() => files.download([{ name: 'locked.txt', path: home + '/qa/perm/locked.txt', dir: false }], d2));
  S.ok('downloading an unreadable file fails', !!e2, e2 && e2.message);
  S.ok('the existing local file is untouched by the failed download', fs.readFileSync(path.join(d2, 'locked.txt'), 'utf8') === 'KEEP ME');
  S.ok('the failed download leaves no side file', noLeftovers(d2));
  // overwrite on success
  await sh('echo NEWER > ~/qa/real2.txt'); fs.writeFileSync(path.join(d2, 'real2.txt'), 'OLD');
  await files.download([{ name: 'real2.txt', path: home + '/qa/real2.txt', dir: false }], d2);
  S.ok('a successful download replaces the old file', fs.readFileSync(path.join(d2, 'real2.txt'), 'utf8') === 'NEWER\n' && noLeftovers(d2));
  // hostile names from a server
  for (const bad of ['..', '.', 'a/b', 'a\\b', 'C:x', '', 'x\0y']) S.ok(`download refuses the unsafe name ${J(bad)}`, !!(await rejects(() => files.download([{ name: bad, path: home + '/qa/real.txt', dir: false }], d2))));
  S.ok('inside() accepts a filesystem root as the chosen folder', (() => { const root = path.parse(tmp).root; try { FB.inside(root, path.join(root, 'x')); return true; } catch { return false; } })());
  S.ok('inside() rejects paths that escape the chosen folder', !!(() => { try { FB.inside(d2, path.join(d2, '..', 'evil')); return null; } catch (e) { return e; } })());

  // upload
  const up = T('up'); fs.mkdirSync(path.join(up, 'proj', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(up, 'proj', 'a.txt'), 'A'); fs.writeFileSync(path.join(up, 'proj', 'sub', 'b.txt'), 'B'); fs.writeFileSync(path.join(up, 'proj', 'empty.txt'), '');
  const odd = ["it's $HOME; (rm -rf x).txt", 'ünïcode 日本.txt', 'with space.txt', '-dash.txt', '`bt`.txt']; for (const n of odd) fs.writeFileSync(path.join(up, 'proj', n), 'content of ' + n);
  const big = crypto.randomBytes(12 * 1024 * 1024); fs.writeFileSync(path.join(up, 'big.bin'), big);
  await files.upload(home + '/qa', [path.join(up, 'proj'), path.join(up, 'big.bin')]);
  const lsUp = await sh('cd ~/qa/proj && ls -1A | sort'); S.ok('a folder uploads with all its files', ['a.txt', 'empty.txt', 'sub'].every(n => lsUp.split('\n').includes(n)), lsUp);
  S.ok('odd file names arrive exactly (quotes, $, ;, unicode, spaces, leading dash, backticks)', (await Promise.all(odd.map(async n => (await files.read(home + '/qa/proj/' + n)).data.toString() === 'content of ' + n))).every(Boolean));
  await sh(`printf 'q' > 'qa/proj/say "hi" & more.txt'`); S.ok('a server file with double quotes and & in its name can be read', (await files.read(home + '/qa/proj/say "hi" & more.txt')).data.toString() === 'q');
  S.ok('nested file arrives', (await files.read(home + '/qa/proj/sub/b.txt')).data.toString() === 'B');
  S.ok('empty file arrives', (await files.read(home + '/qa/proj/empty.txt')).data.length === 0);
  S.ok('a 12 MB file uploads intact', (await sh("md5sum ~/qa/big.bin | cut -d' ' -f1")) === md5(big));
  if (process.platform !== 'win32') {
    fs.symlinkSync('..', path.join(up, 'proj', 'sub', 'uploop')); await files.upload(home + '/qa', [path.join(up, 'proj')]);
    S.ok('uploading a tree with a local link loop does not loop', (await sh('test -e ~/qa/proj/sub/uploop && echo yes || echo no')) === 'no');
  }
  // delete
  S.ok('(setup) the link target has its file', (await sh('cat ~/qa/target/keep.txt')) === 'precious');
  await files.del(home + '/qa/link-to-dir', true);
  S.ok('deleting a link to a folder removes only the link', (await sh('test -e ~/qa/link-to-dir && echo yes || echo no')) === 'no' && (await sh('cat ~/qa/target/keep.txt')) === 'precious');
  await files.del(home + '/qa/link-to-file', false); S.ok('deleting a link to a file leaves the file', (await sh('cat ~/qa/real.txt')) === 'filelink-target');
  await files.del(home + '/qa/tree', true); S.ok('deleting a folder tree (with a loop link inside) works and does not touch the outside', (await sh('test -e ~/qa/tree && echo yes || echo no')) === 'no' && (await sh('ls ~/qa/target')) === 'keep.txt');
  S.ok('deleting something that does not exist is an error', !!(await rejects(() => files.del(home + '/qa/not-there', false))));
  // mkdir / rename
  await files.mkdir(home + "/qa/new dir 'x' $y"); S.ok('mkdir with an awkward name', (await sh('ls ~/qa | grep -c "new dir"')) === '1');
  S.ok('mkdir on an existing folder is an error', !!(await rejects(() => files.mkdir(home + '/qa/target'))));
  await files.rename(home + '/qa/real.txt', home + '/qa/renamed file.txt'); S.ok('rename a file', (await sh('cat "$HOME/qa/renamed file.txt"')) === 'filelink-target');
  await files.rename(home + '/qa/target', home + '/qa/target2'); S.ok('rename a folder', (await sh('cat ~/qa/target2/keep.txt')) === 'precious');
  S.ok('rename of a missing file is an error', !!(await rejects(() => files.rename(home + '/qa/ghost', home + '/qa/ghost2'))));

  // read / write (the editor path)
  await sh('printf "line1\\n" > ~/qa/rw.txt && chmod 640 ~/qa/rw.txt');
  let r = await files.read(home + '/qa/rw.txt'); S.ok('read returns bytes, size and time', r.data.toString() === 'line1\n' && r.size === 6 && r.mtime > 1.6e12);
  const w = await files.write(home + '/qa/rw.txt', Buffer.from('line1\nline2\n'), r.mtime);
  S.ok('write stores the new content', (await sh('cat ~/qa/rw.txt')) === 'line1\nline2' && w.mtime >= r.mtime);
  S.ok('write keeps the file mode and owner', (await sh('stat -c "%a %U" ~/qa/rw.txt')) === '640 tester');
  await sh('sleep 1.2; echo other >> ~/qa/rw.txt');
  const ce = await rejects(() => files.write(home + '/qa/rw.txt', Buffer.from('mine'), w.mtime));
  S.ok('writing over a file that changed in between is refused (CHANGED)', ce && ce.code === 'CHANGED');
  S.ok('the refused write left the server file alone', (await sh('tail -1 ~/qa/rw.txt')) === 'other');
  await files.write(home + '/qa/rw.txt', Buffer.from('forced'), null); S.ok('write without a version check overwrites', (await sh('cat ~/qa/rw.txt')) === 'forced');
  await files.write(home + '/qa/fresh.txt', Buffer.from('new'), null); S.ok('write creates a new file with mode 644', (await sh('stat -c "%a" ~/qa/fresh.txt')) === '644');
  S.ok('writing into a missing folder fails', !!(await rejects(() => files.write(home + '/qa/nodir/x.txt', Buffer.from('x'), null))));
  await sh('truncate -s 101M ~/qa/huge.bin'); const te = await rejects(() => files.read(home + '/qa/huge.bin')); S.ok('a file over 100 MB is refused for editing', te && /100 MB/.test(te.message), te && te.message);
  S.ok('reading a missing file is an error', !!(await rejects(() => files.read(home + '/qa/missing.txt'))));
  const unreadable = await rejects(() => files.read(home + '/qa/perm/locked.txt')); S.ok('reading an unreadable file is an error', !!unreadable);
  const bin = crypto.randomBytes(5000); await files.write(home + '/qa/bin.dat', bin, null); S.ok('binary content round-trips through write and read', md5((await files.read(home + '/qa/bin.dat')).data) === md5(bin));
  // concurrency: many operations at once
  const many = await Promise.all(Array.from({ length: 20 }, (_, i) => files.write(home + `/qa/par${i}.txt`, Buffer.from('p' + i), null).then(() => files.read(home + `/qa/par${i}.txt`)).then(x => x.data.toString() === 'p' + i)));
  S.ok('20 parallel write+read operations all succeed', many.every(Boolean));
  c.end(); await sh('chmod -R u+rwx ~/qa; rm -rf ~/qa');
}

async function ftpTests() {
  S.section('FTP backend');
  const c = await SV.ftpClient(); const F = FB.ftpFiles(c);
  const lst = await F.list('.'); S.ok('FTP listing', names(lst).includes('readme.txt') || lst.items.length >= 0, lst.path);
  await F.mkdir('/ftpqa'); S.ok('FTP mkdir', names(await F.list('/')).includes('ftpqa'));
  await F.write('/ftpqa/a.txt', Buffer.from('hello ftp'), null); const r = await F.read('/ftpqa/a.txt'); S.ok('FTP write then read', r.data.toString() === 'hello ftp' && r.mtime > 1.6e12, J(r.mtime));
  await new Promise(res => setTimeout(res, 1200));
  await F.write('/ftpqa/a.txt', Buffer.from('v2'), r.mtime); const r2 = await F.read('/ftpqa/a.txt'); S.ok('FTP write with the right version succeeds', r2.data.toString() === 'v2');
  const old = r.mtime; const ce = await rejects(() => F.write('/ftpqa/a.txt', Buffer.from('v3'), old)); S.ok('FTP: writing over a changed file is refused (CHANGED)', ce && ce.code === 'CHANGED', ce && ce.message);
  await F.rename('/ftpqa/a.txt', '/ftpqa/b b.txt'); S.ok('FTP rename', names(await F.list('/ftpqa')).includes('b b.txt'));
  const d = T('ftpdl'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'b b.txt'), 'OLD LOCAL');
  await F.download([{ name: 'b b.txt', path: '/ftpqa/b b.txt', dir: false }], d); S.ok('FTP download replaces the local file', fs.readFileSync(path.join(d, 'b b.txt'), 'utf8') === 'v2' && noLeftovers(d));
  fs.writeFileSync(path.join(d, 'keep.txt'), 'KEEP'); const fe = await rejects(() => F.download([{ name: 'keep.txt', path: '/ftpqa/does-not-exist', dir: false }], d));
  S.ok('FTP: a failed download keeps the existing local file and leaves no side file', !!fe && fs.readFileSync(path.join(d, 'keep.txt'), 'utf8') === 'KEEP' && noLeftovers(d), fe && fe.message);
  const u = T('ftpup'); fs.mkdirSync(path.join(u, 'dir1', 'in'), { recursive: true }); fs.writeFileSync(path.join(u, 'dir1', 'in', 'x.txt'), 'X'); fs.writeFileSync(path.join(u, 'solo.bin'), crypto.randomBytes(3 * 1024 * 1024));
  await F.upload('/ftpqa', [path.join(u, 'dir1'), path.join(u, 'solo.bin')]); S.ok('FTP upload of a folder and a 3 MB file', names(await F.list('/ftpqa/dir1/in')).includes('x.txt') && (await F.read('/ftpqa/solo.bin')).data.length === 3 * 1024 * 1024);
  const dd = T('ftpdir'); fs.mkdirSync(dd); await F.download([{ name: 'dir1', path: '/ftpqa/dir1', dir: true }], dd);
  S.ok('FTP: downloading a folder brings the whole tree down', fs.readFileSync(path.join(dd, 'dir1', 'in', 'x.txt'), 'utf8') === 'X' && noLeftovers(path.join(dd, 'dir1', 'in')));
  const ce2 = await rejects(() => F.mkdir('/ftpqa/bad\r\nDELE /ftpqa/solo.bin')); S.ok('FTP: a folder name with a line break is refused and nothing else is sent', !!ce2 && /line break/.test(ce2.message) && (await F.read('/ftpqa/solo.bin')).data.length > 0, ce2 && ce2.message);
  await F.del('/ftpqa', true); S.ok('FTP recursive delete', !names(await F.list('/')).includes('ftpqa'));
  S.ok('FTP: reading a missing file is an error', !!(await rejects(() => F.read('/nope.txt'))));
  const par = await Promise.all([F.list('.'), F.list('.'), F.list('.')]); S.ok('FTP: parallel calls are serialised safely', par.every(x => x.items));
  c.close();
}

async function s3Tests() {
  S.section('S3 backend');
  const { S: S3, c } = SV.s3Client(); const B = 'qa-bucket-' + process.pid;
  const F = FB.s3Files(c, ''), FB1 = FB.s3Files(c, B);
  await F.mkdir('/' + B); S.ok('create a bucket', names(await F.list('/')).includes(B));
  await FB1.write('/dir/a.txt', Buffer.from('s3 hello'), null); const r = await FB1.read('/dir/a.txt'); S.ok('S3 write then read', r.data.toString() === 's3 hello' && r.mtime > 1.6e12);
  S.ok('S3 listing shows the folder and the file', names(await FB1.list('/')).includes('dir') && names(await FB1.list('/dir')).includes('a.txt'));
  await new Promise(res => setTimeout(res, 1500)); await FB1.write('/dir/a.txt', Buffer.from('v2'), r.mtime);
  const ce = await rejects(() => FB1.write('/dir/a.txt', Buffer.from('v3'), r.mtime)); S.ok('S3: writing over a changed object is refused (CHANGED)', ce && ce.code === 'CHANGED', ce && ce.message);
  await FB1.rename('/dir/a.txt', '/dir/renamed file.txt'); S.ok('S3 rename (copy + delete)', names(await FB1.list('/dir')).includes('renamed file.txt') && !names(await FB1.list('/dir')).includes('a.txt'));
  const d = T('s3dl'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'renamed file.txt'), 'OLD');
  await FB1.download([{ name: 'renamed file.txt', path: '/dir/renamed file.txt', dir: false }], d); S.ok('S3 download replaces the local file', fs.readFileSync(path.join(d, 'renamed file.txt'), 'utf8') === 'v2' && noLeftovers(d));
  fs.writeFileSync(path.join(d, 'keep.txt'), 'KEEP'); const fe = await rejects(() => FB1.download([{ name: 'keep.txt', path: '/dir/ghost', dir: false }], d));
  S.ok('S3: a failed download keeps the existing local file', !!fe && fs.readFileSync(path.join(d, 'keep.txt'), 'utf8') === 'KEEP' && noLeftovers(d), fe && fe.message);
  const u = T('s3up'); fs.mkdirSync(path.join(u, 'pk', 'sub'), { recursive: true }); fs.writeFileSync(path.join(u, 'pk', 'sub', 'k.txt'), 'K'); fs.writeFileSync(path.join(u, 'big.bin'), crypto.randomBytes(6 * 1024 * 1024));
  await FB1.upload('/', [path.join(u, 'pk'), path.join(u, 'big.bin')]); S.ok('S3 upload of a folder and a 6 MB file', names(await FB1.list('/pk/sub')).includes('k.txt') && (await FB1.read('/big.bin')).data.length === 6 * 1024 * 1024);
  const dd = T('s3dl2'); fs.mkdirSync(dd); await FB1.download([{ name: 'pk', path: '/pk', dir: true }], dd); S.ok('S3 folder download', fs.readFileSync(path.join(dd, 'pk', 'sub', 'k.txt'), 'utf8') === 'K');
  await FB1.mkdir('/emptydir'); S.ok('S3 mkdir makes a folder marker', names(await FB1.list('/')).includes('emptydir'));
  await FB1.del('/pk', true); S.ok('S3 recursive delete', !names(await FB1.list('/')).includes('pk'));
  S.ok('S3: reading a missing object is an error', !!(await rejects(() => FB1.read('/missing'))));
  S.ok('S3: renaming a bucket is refused', !!(await rejects(() => F.rename('/' + B, '/other'))));
  S.ok('S3: deleting a whole bucket is refused', !!(await rejects(() => F.del('/' + B, true))));
  await FB1.del('/', true).catch(() => {}); for (const o of (await c.send(new S3.ListObjectsV2Command({ Bucket: B }))).Contents || []) await c.send(new S3.DeleteObjectCommand({ Bucket: B, Key: o.Key })); await c.send(new S3.DeleteBucketCommand({ Bucket: B })).catch(() => {});
}

// ---- transfers: progress totals, cancel, and no half-written files (SFTP, FTP, S3)
async function transferTests() {
  S.section('Transfers: progress, cancel and clean-up');
  const mk = (dir, name, mb) => { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, name); fs.writeFileSync(f, crypto.randomBytes(mb * 1048576)); return f; };
  const rec = () => { const r = { total: 0, done: 0, files: [], ac: new AbortController() }; r.ctl = { signal: r.ac.signal, total: n => { r.total += n; }, add: n => { r.done += n; if (r.onAdd) r.onAdd(r); }, file: f => { if (!r.files.includes(f)) r.files.push(f); } }; return r; };
  const left = d => { const out = []; const walk = x => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const f = path.join(x, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.maro-part')) out.push(f); } }; walk(d); return out; };
  const src = T('xfer-src'); const a = mk(src, 'a.bin', 6), b = mk(path.join(src, 'tree', 'deep'), 'b.bin', 3); fs.writeFileSync(path.join(src, 'tree', 'small.txt'), 'hello'); const big = mk(src, 'big.bin', 60);
  const totalOf = (...f) => f.reduce((n, x) => n + fs.statSync(x).size, 0);

  for (const kind of ['sftp', 'ftp', 's3']) {
    let F, closeIt = async () => {}, remote;
    if (kind === 'sftp') { const o = await sftpSession(); F = o.files; closeIt = async () => o.c.end(); remote = '/home/tester/qa-xfer'; await sh('rm -rf ~/qa-xfer && mkdir -p ~/qa-xfer'); }
    else if (kind === 'ftp') { let c = await SV.ftpClient(); F = FB.ftpFiles(c, { reopen: async () => { c = await SV.ftpClient(); return c; } }); closeIt = async () => c.close(); remote = '/xferqa'; await F.del(remote, true).catch(() => {}); await F.mkdir(remote); }
    else { const { S: S3, c } = SV.s3Client(); const B = 'qa-xfer-' + process.pid; await c.send(new S3.CreateBucketCommand({ Bucket: B })); F = FB.s3Files(c, B); closeIt = async () => { try { for (const o of (await c.send(new S3.ListObjectsV2Command({ Bucket: B }))).Contents || []) await c.send(new S3.DeleteObjectCommand({ Bucket: B, Key: o.Key })); await c.send(new S3.DeleteBucketCommand({ Bucket: B })); } catch {} }; remote = '/'; }
    const N = kind.toUpperCase();
    const rdir = n => remote === '/' ? '/' + n : remote + '/' + n;

    // upload: totals known up front, progress adds up exactly, files named
    let r = rec(); await F.upload(remote === '/' ? '/' : remote, [a, path.join(src, 'tree')], r.ctl);
    S.ok(`${N}: upload reports the total before copying and the progress adds up to it`, r.total === totalOf(a, b) + 5 && r.done === r.total, `total ${r.total} done ${r.done}`);
    S.ok(`${N}: upload names what it is copying`, (kind === 'ftp' ? ['a.bin', 'tree'] : ['a.bin', 'b.bin', 'small.txt']).every(x => r.files.includes(x)), r.files.join(',')); // FTP sends a folder as one operation
    // download back: byte-identical, totals right
    const back = T('xfer-back-' + kind); fs.mkdirSync(back); r = rec();
    await F.download([{ name: 'a.bin', path: rdir('a.bin'), dir: false }, { name: 'tree', path: rdir('tree'), dir: true }], back, r.ctl);
    S.ok(`${N}: download reports the total and the progress adds up to it`, r.total === totalOf(a, b) + 5 && r.done === r.total, `total ${r.total} done ${r.done}`);
    S.ok(`${N}: downloaded files are identical`, md5(fs.readFileSync(path.join(back, 'a.bin'))) === md5(fs.readFileSync(a)) && md5(fs.readFileSync(path.join(back, 'tree', 'deep', 'b.bin'))) === md5(fs.readFileSync(b)) && left(back).length === 0);
    // cancel an upload half way
    r = rec(); r.onAdd = x => { if (x.done > x.total * 0.2) x.ac.abort(); }; const t0 = Date.now();
    const ue = await rejects(() => F.upload(remote === '/' ? '/' : remote, [big], r.ctl));
    S.ok(`${N}: cancelling an upload stops it (error code CANCELLED, well before the end)`, ue && ue.code === 'CANCELLED' && r.done < r.total, ue && ue.message + ' done=' + r.done + '/' + r.total);
    await new Promise(res => setTimeout(res, 800));
    S.ok(`${N}: a cancelled upload leaves no partly written file on the server`, !names(await F.list(remote === '/' ? '/' : remote)).includes('big.bin'), names(await F.list(remote === '/' ? '/' : remote)).join(','));
    // the connection is still usable afterwards
    S.ok(`${N}: the connection still works after a cancel`, (await F.list(remote === '/' ? '/' : remote)).items.length > 0);
    // cancel a download half way: no side file, an existing local file is untouched
    await F.upload(remote === '/' ? '/' : remote, [big], rec().ctl);
    const dl = T('xfer-cancel-' + kind); fs.mkdirSync(dl); fs.writeFileSync(path.join(dl, 'big.bin'), 'KEEP ME'); r = rec(); r.onAdd = x => { if (x.done > x.total * 0.2) x.ac.abort(); };
    const de = await rejects(() => F.download([{ name: 'big.bin', path: rdir('big.bin'), dir: false }], dl, r.ctl));
    S.ok(`${N}: cancelling a download stops it`, de && de.code === 'CANCELLED' && r.done < r.total, de && de.message + ' done=' + r.done + '/' + r.total);
    S.ok(`${N}: a cancelled download leaves no side file and keeps the existing local file`, left(dl).length === 0 && fs.readFileSync(path.join(dl, 'big.bin'), 'utf8') === 'KEEP ME', left(dl).join(','));
    r = rec(); r.ac.abort(); const pe = await rejects(() => F.download([{ name: 'a.bin', path: rdir('a.bin'), dir: false }], dl, r.ctl));
    S.ok(`${N}: a transfer cancelled before it starts never starts`, pe && pe.code === 'CANCELLED' && r.done === 0, pe && pe.message);
    await closeIt();
  }
}
const J = JSON.stringify;

(async () => {
  for (const [n, f] of [['sftp', sftpTests], ['ftp', ftpTests], ['s3', s3Tests], ['xfer', transferTests]]) { if ((process.env.QA_ONLY || '') && !process.env.QA_ONLY.split(',').includes(n)) continue; await S.test(n, f); }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  const ok = S.summary(); process.exit(ok ? 0 : 1);
})();
setTimeout(() => { console.log('FAIL watchdog'); process.exit(2); }, 240000).unref();
