// File backends for the session file browsers and the MaroText editor: SFTP (ssh2), FTP (basic-ftp) and S3 (AWS SDK).
// No Electron in here, so tools/qa/files-test.js can run them against real servers.
const fs = require('fs'), path = require('path');
// MaroText: the largest file the editor opens, and the error raised when a file changed behind the editor's back
const MAX_EDIT = 100 * 1024 * 1024;
const changedErr = () => Object.assign(new Error('The file was changed by someone else after you opened it.'), { code: 'CHANGED' });
const tooBig = () => new Error('This file is larger than 100 MB, which is too big to edit here. Download it instead.');
const p = (o, m, ...a) => new Promise((res, rej) => o[m](...a, (e, r) => e ? rej(e) : res(r)));
const safeName = n => { n = String(n == null ? '' : n); if (!n || n === '.' || n === '..' || /[\\/:\0]/.test(n)) throw new Error('Refusing unsafe remote file name: ' + n); return n; };
const inside = (root, p) => { const rel = path.relative(path.resolve(root), path.resolve(p)); if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('Refusing to write outside the chosen folder'); return p; }; // path.relative also works when the chosen folder is a drive or filesystem root
// Downloads are written to a side file and renamed into place, so a failed transfer never destroys a file that was already there.
const partName = f => f + '.maro-part';
const finishPart = (part, dest) => { try { fs.renameSync(part, dest); } catch (e) { try { fs.unlinkSync(part); } catch {} throw e; } };
const sortItems = items => items.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
const posix = (a, b) => (a.endsWith('/') ? a : a + '/') + b;

function sftpFiles(sftp) {
  const fastGet = (r, l) => new Promise((res, rej) => { const part = partName(l); sftp.fastGet(r, part, e => { if (e) { try { fs.unlinkSync(part); } catch {} return rej(e); } try { finishPart(part, l); res(); } catch (x) { rej(x); } }); });
  const fastPut = (l, r) => new Promise((res, rej) => sftp.fastPut(l, r, e => e ? rej(e) : res()));
  const isDirEntry = async (dir, i) => { if (i.attrs.isDirectory()) return true; if (!String(i.longname || '').startsWith('l')) return false; try { return (await p(sftp, 'stat', dir + '/' + i.filename)).isDirectory(); } catch { return false; } };
  const down = async (remote, local, isDir, depth = 0) => {
    if (!isDir) return fastGet(remote, local);
    if (depth > 40) throw new Error('This folder tree is nested too deeply (a symbolic link loop?)');
    fs.mkdirSync(local, { recursive: true });
    for (const i of await p(sftp, 'readdir', remote)) {
      const dir = await isDirEntry(remote, i);
      if (dir && String(i.longname || '').startsWith('l')) continue; // never follow a link to a folder while copying a tree: it can loop or leave the folder you chose
      await down(remote + '/' + i.filename, inside(local, path.join(local, safeName(i.filename))), dir, depth + 1);
    }
  };
  const up = async (local, remote, depth = 0) => {
    if (fs.statSync(local).isDirectory()) {
      if (depth > 0 && fs.lstatSync(local).isSymbolicLink()) return; // same rule as downloads: no following folder links inside a tree
      if (depth > 40) throw new Error('This folder tree is nested too deeply (a symbolic link loop?)');
      try { await p(sftp, 'mkdir', remote); } catch {} for (const n of fs.readdirSync(local)) await up(path.join(local, n), remote + '/' + n, depth + 1);
    } else await fastPut(local, remote);
  };
  const rm = async (f, d) => {
    const st = await p(sftp, 'lstat', f).catch(() => null);
    if (st && st.isSymbolicLink()) return p(sftp, 'unlink', f); // deleting a link removes the link only, never what it points to
    if (d) { for (const i of await p(sftp, 'readdir', f)) await rm(f + '/' + i.filename, i.attrs.isDirectory()); await p(sftp, 'rmdir', f); }
    else await p(sftp, 'unlink', f);
  };
  return {
    async list(dir) {
      const real = await p(sftp, 'realpath', dir || '.');
      const list = await p(sftp, 'readdir', real);
      const dirs = await Promise.all(list.map(i => isDirEntry(real, i)));
      return { path: real, items: sortItems(list.map((i, n) => ({ name: i.filename, dir: dirs[n], size: i.attrs.size, mtime: i.attrs.mtime * 1000 }))) };
    },
    async read(f) {
      const st = await p(sftp, 'stat', f); if (st.size > MAX_EDIT) throw tooBig();
      return { data: await p(sftp, 'readFile', f), size: st.size, mtime: st.mtime * 1000 };
    },
    async write(f, buf, expect) { // written in place, so owner, permissions and links of the file stay as they were
      let cur = null; try { cur = await p(sftp, 'stat', f); } catch {}
      if (expect != null && cur && cur.mtime * 1000 !== expect) throw changedErr();
      await p(sftp, 'writeFile', f, Buffer.from(buf), cur ? {} : { mode: 0o644 });
      const st = await p(sftp, 'stat', f); if (st.size !== buf.length) throw new Error(`The server stored ${st.size} bytes instead of ${buf.length}. Save again before closing the file.`);
      return { mtime: st.mtime * 1000 };
    },
    mkdir: d => p(sftp, 'mkdir', d), rename: (a, b) => p(sftp, 'rename', a, b), del: rm,
    async download(items, localDir) { for (const it of items) await down(it.path, inside(localDir, path.join(localDir, safeName(it.name))), it.dir); },
    async upload(remoteDir, locals) { for (const l of locals) await up(l, posix(remoteDir, path.basename(l))); }
  };
}

// A remote path is sent to the FTP server inside a command line, so a line break or NUL in it would let a name smuggle in extra commands.
const noCtl = x => { x = String(x == null ? '' : x); if (/[\r\n\0]/.test(x)) throw new Error('Refusing a file name with a line break in it'); return x; };

function ftpFiles(client) {
  let chain = Promise.resolve(); // basic-ftp is not concurrency-safe: serialise every operation
  const q = fn => { const r = chain.then(fn); chain = r.catch(() => {}); return r; };
  return {
    list: dir => q(async () => {
      const cwd = !dir || dir === '.' ? await client.pwd() : noCtl(dir);
      const list = await client.list(cwd);
      return { path: cwd, items: sortItems(list.filter(i => i.name !== '.' && i.name !== '..').map(i => ({ name: i.name, dir: i.isDirectory, size: i.size, mtime: i.modifiedAt ? +i.modifiedAt : 0 }))) };
    }),
    read: f => q(async () => {
      noCtl(f); let size = null; try { size = await client.size(f); } catch {} if (size > MAX_EDIT) throw tooBig();
      const chunks = []; await client.downloadTo(new (require('stream').Writable)({ write(c, _e, cb) { chunks.push(c); cb(); } }), f);
      let mtime = null; try { mtime = +(await client.lastMod(f)); } catch {}
      const data = Buffer.concat(chunks); return { data, size: data.length, mtime };
    }),
    write: (f, buf, expect) => q(async () => {
      noCtl(f); if (expect != null) { let m = null; try { m = +(await client.lastMod(f)); } catch {} if (m != null && m !== expect) throw changedErr(); }
      await client.uploadFrom(require('stream').Readable.from([Buffer.from(buf)]), f);
      let mtime = null; try { mtime = +(await client.lastMod(f)); } catch {}
      return { mtime };
    }),
    mkdir: d => q(() => client.send('MKD ' + noCtl(d))),
    rename: (a, b) => q(() => client.rename(noCtl(a), noCtl(b))),
    del: (f, isDir) => q(() => isDir ? client.removeDir(noCtl(f)) : client.remove(noCtl(f))),
    // Folders are walked here (not with basic-ftp's downloadToDir) so every name the server reports goes through safeName() and inside():
    // a hostile server cannot make a download write outside the folder you chose. Links are skipped, like on SFTP.
    download: (items, localDir) => q(async () => {
      const get = async (remote, local) => { const part = partName(local); try { await client.downloadTo(part, noCtl(remote)); } catch (e) { try { fs.unlinkSync(part); } catch {} throw e; } finishPart(part, local); };
      const walk = async (remote, local, depth) => {
        if (depth > 40) throw new Error('This folder tree is nested too deeply');
        fs.mkdirSync(local, { recursive: true });
        for (const e of await client.list(noCtl(remote))) {
          if (e.name === '.' || e.name === '..' || e.isSymbolicLink) continue;
          const l = inside(local, path.join(local, safeName(e.name))), r = posix(remote, e.name);
          if (e.isDirectory) await walk(r, l, depth + 1); else await get(r, l);
        }
      };
      for (const it of items) { const l = inside(localDir, path.join(localDir, safeName(it.name))); if (it.dir) await walk(it.path, l, 0); else await get(it.path, l); }
    }),
    upload: (remoteDir, locals) => q(async () => { noCtl(remoteDir); for (const l of locals) { const r = posix(remoteDir, noCtl(path.basename(l))); fs.statSync(l).isDirectory() ? await client.uploadFromDir(l, r) : await client.uploadFrom(l, r); } })
  };
}

function s3Files(s3, fixedBucket) {
  const S = require('@aws-sdk/client-s3'); const { Upload } = require('@aws-sdk/lib-storage'); const { pipeline } = require('stream/promises');
  const split = p0 => {
    const parts = String(p0 || '/').split('/').filter(Boolean);
    return fixedBucket ? { bucket: fixedBucket, key: parts.join('/') } : { bucket: parts[0] || '', key: parts.slice(1).join('/') };
  };
  const norm = p0 => '/' + String(p0 === '.' || !p0 ? '' : p0).split('/').filter(Boolean).join('/');
  const listAll = async (bucket, prefix, delimiter) => {
    const out = { dirs: [], files: [] }; let token;
    do {
      const r = await s3.send(new S.ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, Delimiter: delimiter, ContinuationToken: token }));
      for (const c of r.CommonPrefixes || []) out.dirs.push(c.Prefix);
      for (const o of r.Contents || []) out.files.push(o);
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  };
  const pre = key => key ? key.replace(/\/+$/, '') + '/' : '';
  return {
    async list(dir) {
      const pth = norm(dir), { bucket, key } = split(pth);
      if (!bucket) { const r = await s3.send(new S.ListBucketsCommand({})); return { path: '/', items: sortItems((r.Buckets || []).map(b => ({ name: b.Name, dir: true, size: 0, mtime: +b.CreationDate || 0 }))) }; }
      const prefix = pre(key), { dirs, files } = await listAll(bucket, prefix, '/');
      return { path: pth, items: sortItems([...dirs.map(d => ({ name: d.slice(prefix.length).replace(/\/$/, ''), dir: true, size: 0, mtime: 0 })),
        ...files.filter(o => o.Key !== prefix).map(o => ({ name: o.Key.slice(prefix.length), dir: false, size: o.Size, mtime: +o.LastModified || 0 }))]) };
    },
    async read(f) {
      const { bucket, key } = split(f); if (!key) throw new Error('Choose a file, not a bucket');
      const r = await s3.send(new S.GetObjectCommand({ Bucket: bucket, Key: key })); if (r.ContentLength > MAX_EDIT) throw tooBig();
      const data = Buffer.from(await r.Body.transformToByteArray()); return { data, size: data.length, mtime: +r.LastModified || null };
    },
    async write(f, buf, expect) {
      const { bucket, key } = split(f); if (!key) throw new Error('Choose a file name inside the bucket');
      if (expect != null) { const h = await s3.send(new S.HeadObjectCommand({ Bucket: bucket, Key: key })).catch(() => null); if (h && +h.LastModified !== expect) throw changedErr(); }
      await s3.send(new S.PutObjectCommand({ Bucket: bucket, Key: key, Body: Buffer.from(buf) }));
      const h = await s3.send(new S.HeadObjectCommand({ Bucket: bucket, Key: key })).catch(() => null); return { mtime: h ? +h.LastModified : null };
    },
    async mkdir(d) { const { bucket, key } = split(d); if (!bucket) throw new Error('Invalid path'); if (!key) await s3.send(new S.CreateBucketCommand({ Bucket: bucket })); else await s3.send(new S.PutObjectCommand({ Bucket: bucket, Key: pre(key), Body: '' })); },
    async rename(a, b) {
      const A = split(a), B = split(b); if (!A.key || !B.key) throw new Error('Buckets cannot be renamed');
      const head = await s3.send(new S.HeadObjectCommand({ Bucket: A.bucket, Key: A.key })).catch(() => null);
      if (!head) throw new Error('Renaming folders is not supported on S3; rename files only');
      await s3.send(new S.CopyObjectCommand({ Bucket: B.bucket, Key: B.key, CopySource: A.bucket + '/' + A.key.split('/').map(encodeURIComponent).join('/') }));
      await s3.send(new S.DeleteObjectCommand({ Bucket: A.bucket, Key: A.key }));
    },
    async del(p0, isDir) {
      const { bucket, key } = split(p0); if (!key) throw new Error('Deleting a whole bucket is not supported');
      const keys = isDir ? (await listAll(bucket, pre(key))).files.map(o => o.Key) : [key];
      for (let i = 0; i < keys.length; i += 1000) { const r = await s3.send(new S.DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.slice(i, i + 1000).map(Key => ({ Key })), Quiet: true } })); if (r && r.Errors && r.Errors.length) throw new Error(r.Errors.length + ' object(s) could not be deleted: ' + (r.Errors[0].Message || r.Errors[0].Code)); }
      if (isDir && !keys.includes(pre(key))) await s3.send(new S.DeleteObjectCommand({ Bucket: bucket, Key: pre(key) })).catch(() => {});
    },
    async download(items, localDir) {
      const get = async (bucket, k, dest) => { fs.mkdirSync(path.dirname(dest), { recursive: true }); const r = await s3.send(new S.GetObjectCommand({ Bucket: bucket, Key: k })); const part = partName(dest); try { await pipeline(r.Body, fs.createWriteStream(part)); } catch (e) { try { fs.unlinkSync(part); } catch {} throw e; } finishPart(part, dest); };
      for (const it of items) {
        const { bucket, key } = split(it.path);
        if (!it.dir) { await get(bucket, key, inside(localDir, path.join(localDir, safeName(it.name)))); continue; }
        const prefix = pre(key);
        for (const o of (await listAll(bucket, prefix)).files) if (!o.Key.endsWith('/')) { const segs = o.Key.slice(prefix.length).split('/'); segs.forEach(safeName); await get(bucket, o.Key, inside(localDir, path.join(localDir, safeName(it.name), ...segs))); }
      }
    },
    async upload(remoteDir, locals) {
      const { bucket, key } = split(remoteDir); if (!bucket) throw new Error('Open a bucket first');
      const put = async (l, k) => {
        if (fs.statSync(l).isDirectory()) { for (const n of fs.readdirSync(l)) await put(path.join(l, n), k + '/' + n); return; }
        await new Upload({ client: s3, params: { Bucket: bucket, Key: k, Body: fs.createReadStream(l) } }).done();
      };
      for (const l of locals) await put(l, key ? pre(key) + path.basename(l) : path.basename(l));
    }
  };
}

module.exports = { MAX_EDIT, changedErr, tooBig, p, safeName, inside, partName, finishPart, sortItems, posix, sftpFiles, ftpFiles, s3Files };
