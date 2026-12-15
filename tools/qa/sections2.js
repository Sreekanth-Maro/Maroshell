// More end-to-end sections (file-browser panel, monitoring, other protocols, misc UI, robustness). Loaded by e2e.js.
module.exports = function register(ctx, SECTIONS) {
  const { S, SV, J, ssh1, baseSsh, openSession, waitLive, termText, waitText, typeLine, closeLeafs, saveSession, delAll, sleep, fs, os, path, net, crypto } = ctx;

  // File objects the way a user supplies them (a hidden file input), for drag-and-drop upload tests
  async function filesFromDisk(M, paths) {
    await M.ev(`(() => { const o = document.getElementById('__qa'); if (o) o.remove(); const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.id = '__qa'; i.style.display = 'none'; document.body.appendChild(i); return 1; })()`);
    const doc = await M.send('DOM.getDocument'); const q = await M.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#__qa' });
    await M.send('DOM.setFileInputFiles', { nodeId: q.nodeId, files: paths });
  }
  const dropOn = (M, id) => M.ev(`(() => { const t = tabs.get(${J(id)}); const dt = new DataTransfer(); for (const f of document.getElementById('__qa').files) dt.items.add(f); t.sftpEl.querySelector('.files').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); return 1; })()`);
  const rowsOf = (M, id) => M.ev(`JSON.stringify([...tabs.get(${J(id)}).sftpEl.querySelectorAll('.f')].map(r => r.querySelector('.n').textContent))`).then(x => JSON.parse(x || '[]'));
  const waitRows = async (M, id, pred, ms = 10000) => { const t0 = Date.now(); let r = []; while (Date.now() - t0 < ms) { r = await rowsOf(M, id); if (pred(r)) return r; await sleep(250); } return r; };
  const rowAct = (M, id, name, fn) => M.ev(`(() => { const r = [...tabs.get(${J(id)}).sftpEl.querySelectorAll('.f')].find(x => x.querySelector('.n').textContent === ${J(name)}); if (!r) return false; ${fn}; return true; })()`);
  const answerAsk = async (M, v) => { await M.waitFor('!document.getElementById("askm").classList.contains("hidden")', 4000); await M.ev(`(() => { document.getElementById('aski').value = ${J(v)}; document.getElementById('askok').click(); return 1; })()`); await sleep(500); };
  const failed = (M, id, ms) => M.waitFor(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).failed)`, ms);

  SECTIONS.panel = async () => {
    const M = ctx.M();
    S.section('SFTP panel (browse, create, rename, delete, drag-and-drop upload, follow the terminal folder)');
    await closeLeafs(); await M.ev('window.confirm = () => true; 1');
    await SV.sh('rm -rf ~/pnl && mkdir -p ~/pnl/sub "$HOME/pnl/sp ace" && echo a > ~/pnl/a.txt && echo hostile > "$HOME/pnl/<b id=pwn>bold<b>.txt"');
    const id = await openSession(baseSsh({ name: 'panel' })); await waitLive(id); await M.waitFor(`tabs.get(${J(id)}).cwd !== '.'`, 10000);
    S.ok('panel starts in the home folder', (await M.ev(`tabs.get(${J(id)}).cwd`)) === '/home/tester');
    await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/pnl'); 1`); let rows = await waitRows(M, id, r => r.includes('a.txt'));
    S.ok('listing shows files and folders', ['a.txt', 'sub', 'sp ace'].every(n => rows.includes(n)), rows.join());
    S.ok('a hostile file name is displayed as text', rows.includes('<b id=pwn>bold<b>.txt') && (await M.ev(`!tabs.get(${J(id)}).sftpEl.querySelector('.files b') && !document.getElementById('pwn')`)), J(rows) + ' ' + await M.ev(`tabs.get(${J(id)}).sftpEl.querySelector('.files').innerHTML.slice(0, 400)`));
    S.ok('folders are listed before files', rows.indexOf('sub') < rows.indexOf('a.txt'));
    await rowAct(M, id, 'sp ace', 'r.ondblclick()'); await sleep(900);
    S.ok('double-click a folder (name with a space) opens it', (await M.ev(`tabs.get(${J(id)}).cwd`)) === '/home/tester/pnl/sp ace');
    await M.ev(`tabs.get(${J(id)}).sftpEl.querySelector('[data-a=up]').click(); 1`); await sleep(900);
    S.ok('the Up button goes to the parent', (await M.ev(`tabs.get(${J(id)}).cwd`)) === '/home/tester/pnl');
    const typePath = p => M.ev(`(() => { const t = tabs.get(${J(id)}); const p = t.sftpEl.querySelector('.path'); p.value = ${J(p)}; p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return 1; })()`);
    await typePath('/no/such/folder'); await sleep(900);
    S.ok('typing a missing path reports an error and keeps the old listing', /SFTP/.test(await M.ev('document.getElementById("stext").textContent')) && (await M.ev(`tabs.get(${J(id)}).cwd`)) === '/home/tester/pnl');
    await typePath('/tmp'); await sleep(900); S.ok('typing a path jumps there', (await M.ev(`tabs.get(${J(id)}).cwd`)) === '/tmp');
    await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/pnl'); 1`); await sleep(900);
    await M.ev(`tabs.get(${J(id)}).sftpEl.querySelector('[data-a=mk]').click(); 1`); await answerAsk(M, "new 'dir' $x;y");
    S.ok('New folder creates it (awkward name, no shell involved)', (await SV.sh('ls -1 ~/pnl')).split('\n').includes("new 'dir' $x;y"));
    await rowAct(M, id, 'a.txt', `r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 50 }))`); await sleep(250);
    const menuText = await M.ev('document.getElementById("ctx").textContent');
    S.ok('right-click menu offers Edit, Download, Rename, Delete, Copy path', ['Edit in MaroText', 'Download', 'Rename', 'Delete', 'Copy path'].every(x => menuText.includes(x)), menuText);
    await M.ev(`[...document.querySelectorAll('#ctx div')].find(d => d.textContent === 'Rename').click(); 1`); await answerAsk(M, 'renamed.txt');
    const ls1 = (await SV.sh('ls ~/pnl')).split('\n'); S.ok('Rename works', ls1.includes('renamed.txt') && !ls1.includes('a.txt'));
    await rowAct(M, id, 'renamed.txt', 'r.click()'); await M.ev(`tabs.get(${J(id)}).sftpEl.querySelector('[data-a=del]').click(); 1`); await sleep(1200);
    S.ok('Delete removes the selected file and refreshes the list', !(await SV.sh('ls ~/pnl')).split('\n').includes('renamed.txt') && !(await rowsOf(M, id)).includes('renamed.txt'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-drop-')); const f1 = path.join(dir, 'drop one.txt'), f2 = path.join(dir, 'ünï.bin'); fs.writeFileSync(f1, 'dropped!'); const blob = crypto.randomBytes(4 * 1024 * 1024); fs.writeFileSync(f2, blob);
    await filesFromDisk(M, [f1, f2]); await dropOn(M, id);
    await M.waitFor(`/Uploaded/.test(document.getElementById('stext').textContent)`, 15000); await sleep(600);
    S.ok('dropping files uploads them', (await SV.sh('cat "$HOME/pnl/drop one.txt"')) === 'dropped!');
    S.ok('a dropped 4 MB binary arrives intact', (await SV.sh("md5sum ~/pnl/ünï.bin | cut -d' ' -f1")) === crypto.createHash('md5').update(blob).digest('hex'));
    S.ok('the listing refreshes after the upload', (await waitRows(M, id, r => r.includes('drop one.txt'))).includes('drop one.txt'));
    await typeLine(id, 'cd /var/log'); S.ok('the panel follows the terminal when you cd', await M.waitFor(`tabs.get(${J(id)}).cwd === '/var/log'`, 20000), await M.ev(`tabs.get(${J(id)}).cwd`));
    await typeLine(id, "cd '/home/tester/pnl/sp ace'"); S.ok('following works for folder names with spaces', await M.waitFor(`tabs.get(${J(id)}).cwd === '/home/tester/pnl/sp ace'`, 10000), await M.ev(`tabs.get(${J(id)}).cwd`));
    const setFol = on => M.ev(`(() => { const c = tabs.get(${J(id)}).sftpEl.querySelector('.fol'); c.checked = ${on}; c.dispatchEvent(new Event('change')); return 1; })()`);
    await setFol(false); await sleep(400); await typeLine(id, 'cd /tmp'); await sleep(2500);
    S.ok('with "Follow terminal folder" off the panel stays put', (await M.ev(`tabs.get(${J(id)}).cwd`)) !== '/tmp'); await setFol(true);
    await SV.sh('mkdir -p ~/pnl/many && cd ~/pnl/many && for i in $(seq 1 3000); do : > f$i.txt; done');
    const t0 = Date.now(); await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/pnl/many'); 1`); rows = await waitRows(M, id, r => r.length >= 3000, 25000);
    S.ok('a folder with 3000 files lists', rows.length === 3000, rows.length + ' rows in ' + (Date.now() - t0) + ' ms'); S.ok('and the app stays responsive', (await M.ev('1+1', 5000)) === 2);
    await closeLeafs(); await SV.sh('rm -rf ~/pnl'); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  };

  SECTIONS.monitor = async () => {
    const M = ctx.M();
    S.section('Monitoring bar');
    await closeLeafs(); await M.ev('setMonitor(true); 1');
    const id = await openSession(baseSsh({ name: 'mon' })); await waitLive(id);
    S.ok('the monitor bar appears with CPU, RAM, network, uptime, user, disks', await M.waitFor(`(() => { const b = tabs.get(${J(id)}).monEl; return b && !b.classList.contains('hidden') && ['cpu', 'mem', 'net', 'up', 'usr', 'dsk', 'host'].every(c => !!b.querySelector('.mi.' + c)); })()`, 25000), await M.ev(`tabs.get(${J(id)}).monEl.textContent`));
    const txt = await M.ev(`tabs.get(${J(id)}).monEl.textContent`); S.ok("the host name shown is the server's", /ssh1/.test(txt), txt);
    S.ok('RAM and disk values are plausible', /RAM [\d.]+ [MG]B \/ [\d.]+ [MG]B/.test(txt) && /: \d+%/.test(txt), txt);
    await M.ev('document.getElementById("btnMon").click(); 1'); await sleep(700); S.ok('the Monitor switch hides the bar', await M.ev(`tabs.get(${J(id)}).monEl.classList.contains('hidden')`));
    await M.ev('document.getElementById("btnMon").click(); 1'); S.ok('switching it on shows the bar again', await M.waitFor(`!tabs.get(${J(id)}).monEl.classList.contains('hidden')`, 20000));
    await closeLeafs();
  };

  SECTIONS.protocols = async () => {
    const M = ctx.M();
    S.section('FTP, S3, Telnet, VNC, Serial, RDP, local shell');
    await closeLeafs(); await M.ev('window.confirm = () => true; 1');
    let id = await openSession({ type: 'ftp', name: 'ftp-t', host: SV.cfg.ftp.host, port: SV.cfg.ftp.port, username: SV.cfg.user, password: SV.cfg.pass });
    S.ok('FTP connects', await waitLive(id, 20000)); let rows = await waitRows(M, id, r => r.length > 0); S.ok('FTP file browser lists the home folder', rows.includes('readme.txt'), rows.join());
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-ftpdrop-')); const f = path.join(dir, 'up.txt'); fs.writeFileSync(f, 'via ftp drop'); await filesFromDisk(M, [f]); await dropOn(M, id);
    S.ok('FTP drag-and-drop upload', (await waitRows(M, id, r => r.includes('up.txt'), 12000)).includes('up.txt'));
    const c = await SV.ftpClient(); try { await c.remove('/up.txt'); } catch {} c.close(); await closeLeafs();
    id = await openSession({ type: 'ftp', name: 'ftp-bad', host: SV.cfg.ftp.host, port: SV.cfg.ftp.port, username: SV.cfg.user, password: 'wrong' });
    S.ok('FTP with a wrong password fails and says so', await failed(M, id, 20000) && /Connection failed/.test(await M.ev(`tabs.get(${J(id)}).sftpEl.textContent`)), await M.ev(`tabs.get(${J(id)}).sftpEl.textContent`)); await closeLeafs();
    const { S: S3, c: s3c } = SV.s3Client(); const bucket = 'ui-bucket-' + process.pid; await s3c.send(new S3.CreateBucketCommand({ Bucket: bucket })).catch(() => {}); await s3c.send(new S3.PutObjectCommand({ Bucket: bucket, Key: 'folder/obj.txt', Body: 'o' }));
    id = await openSession({ type: 's3', name: 's3-t', endpoint: SV.cfg.s3, region: 'us-east-1', bucket: '', username: 'test', password: 'test' });
    S.ok('S3 connects (no bucket: lists buckets)', await waitLive(id, 20000)); rows = await waitRows(M, id, r => r.includes(bucket)); S.ok('S3 browser lists the buckets', rows.includes(bucket), rows.join());
    await rowAct(M, id, bucket, 'r.ondblclick()'); rows = await waitRows(M, id, r => r.includes('folder')); S.ok('opening a bucket lists its folders', rows.includes('folder'), rows.join());
    await closeLeafs(); id = await openSession({ type: 's3', name: 's3-bad', endpoint: 'http://127.0.0.1:1', region: 'us-east-1', bucket: '', username: 'x', password: 'y' });
    S.ok('S3 with an unreachable endpoint fails with a message', await failed(M, id, 30000)); await closeLeafs();
    await s3c.send(new S3.DeleteObjectCommand({ Bucket: bucket, Key: 'folder/obj.txt' })); await s3c.send(new S3.DeleteBucketCommand({ Bucket: bucket })).catch(() => {});
    id = await openSession({ type: 'telnet', name: 'tel', host: SV.cfg.telnet.host, port: SV.cfg.telnet.port }); S.ok('Telnet connects', await waitLive(id, 15000));
    S.ok('Telnet shows a login prompt', await waitText(id, /login:/i, 10000), (await termText(id)).slice(-100)); await typeLine(id, 'tester'); await waitText(id, /Password/i, 8000); await typeLine(id, 'tpass');
    await sleep(1500); await typeLine(id, 'echo TELNET_$((6*7))'); S.ok('Telnet: log in and run a command', await waitText(id, /^TELNET_42$/m, 10000), (await termText(id)).slice(-200));
    await typeLine(id, 'exit'); S.ok('Telnet: exit closes the session', await M.waitFor(`!tabs.get(${J(id)}).live`, 10000)); await closeLeafs();
    id = await openSession({ type: 'telnet', name: 'tel-bad', host: SV.cfg.telnet.host, port: 1 }); S.ok('Telnet to a closed port fails', await failed(M, id, 10000)); await closeLeafs();
    id = await openSession({ type: 'vnc', name: 'vnc-t', host: SV.cfg.vnc.host, port: SV.cfg.vnc.port }); S.ok('VNC connects', await waitLive(id, 25000));
    const painted = await M.waitFor(`(() => { const cv = tabs.get(${J(id)}).el.querySelector('canvas'); if (!cv || cv.width < 100) return false; const g = cv.getContext('2d'); if (!g) return false; const d = g.getImageData(0, 0, cv.width, cv.height).data; let hits = 0; for (let i = 0; i < d.length; i += 4 * 97) if (d[i] !== d[i + 1] || d[i + 1] !== d[i + 2] || d[i] > 8) hits++; return hits > 20; })()`, 20000);
    S.ok('VNC shows the remote screen (canvas has content)', painted); await closeLeafs();
    id = await openSession({ type: 'vnc', name: 'vnc-bad', host: SV.cfg.vnc.host, port: 1 }); S.ok('VNC to a closed port fails with a message', await failed(M, id, 15000)); await closeLeafs();
    id = await openSession({ type: 'vnc', name: 'vnc-badport', host: SV.cfg.vnc.host, port: 99999 }); await sleep(3000); S.ok('VNC with an invalid port is handled (no crash)', (await M.ev('1+1', 5000)) === 2); await closeLeafs();
    if (process.platform === 'linux' && fs.existsSync('/tmp/ttyA')) {
      id = await openSession({ type: 'serial', name: 'ser', host: '/tmp/ttyA', port: 115200 }); S.ok('serial port opens', await waitLive(id, 10000));
      fs.writeFileSync('/tmp/ttyB', 'FROM_DEVICE_1\r\n'); S.ok('bytes from the device appear in the terminal', await waitText(id, /FROM_DEVICE_1/, 8000));
      await typeLine(id, 'TO_DEVICE'); await sleep(800);
      const got = (() => { const fd = fs.openSync('/tmp/ttyB', fs.constants.O_RDONLY | fs.constants.O_NONBLOCK); const b = Buffer.alloc(200); let n = 0; try { n = fs.readSync(fd, b, 0, 200, null); } catch {} fs.closeSync(fd); return b.slice(0, n).toString(); })();
      S.ok('typed text reaches the device', /TO_DEVICE/.test(got), got); await closeLeafs();
    } else S.skip('serial loop-back test', 'needs a virtual serial pair (Linux container with socat)');
    id = await openSession({ type: 'serial', name: 'ser-bad', host: process.platform === 'win32' ? 'COM99' : '/dev/ttyNOPE', port: 115200 }); S.ok('a missing serial port fails with a message', await failed(M, id, 10000)); await closeLeafs();
    id = await openSession({ type: 'serial', name: 'ser-badbaud', host: process.platform === 'win32' ? 'COM1' : '/dev/null', port: 1 }); S.ok('an absurd baud rate is refused', await failed(M, id, 10000)); await closeLeafs();
    await M.ev(`window.__rdpEv = []; api.rdp.onEvent((i, e) => window.__rdpEv.push((e.state || e.ev) + ':' + (e.text || ''))); 1`);
    id = await openSession({ type: 'rdp', name: 'rdp-bad', host: '127.0.0.1', port: 1, username: 'u', password: 'p' });
    S.ok('RDP to a refused port fails at once, with a clear message', await M.waitFor(`!!tabs.get(${J(id)}).failed && /refused/i.test(tabs.get(${J(id)}).el.querySelector('.rdpmsg').textContent)`, 8000), await M.ev(`tabs.get(${J(id)}).el.querySelector('.rdpmsg').textContent`));
    await closeLeafs(); id = await openSession({ type: 'rdp', name: 'rdp-nodns', host: 'no-such-host.invalid', username: 'u', password: 'p' });
    S.ok('RDP to an unknown host fails with a clear message', await M.waitFor(`!!tabs.get(${J(id)}).failed && /find the host/i.test(tabs.get(${J(id)}).el.querySelector('.rdpmsg').textContent)`, 15000), await M.ev(`tabs.get(${J(id)}).el.querySelector('.rdpmsg').textContent`));
    await closeLeafs(); id = await openSession({ type: 'rdp', name: 'rdp-badport', host: '127.0.0.1', port: 99999, username: 'u', password: 'p' });
    S.ok('RDP with an invalid port is refused with a message', await M.waitFor(`!!tabs.get(${J(id)}).failed && /port/i.test(tabs.get(${J(id)}).el.querySelector('.rdpmsg').textContent)`, 8000), await M.ev(`tabs.get(${J(id)}).el.querySelector('.rdpmsg').textContent`));
    S.ok('app responsive after the RDP failure', (await M.ev('1+1', 5000)) === 2); await closeLeafs(); await sleep(1200);
    if (process.platform === 'win32') S.ok('no rdphost.exe is left running after closing the tab', !/rdphost/i.test(require('child_process').execSync('tasklist', { encoding: 'utf8' })));
    await M.ev('document.getElementById("btnLocal").click(); 1'); await sleep(2500); const lid = await M.ev('activeId');
    S.ok('local terminal opens', await M.ev(`!!(tabs.get(${J(lid)}) && tabs.get(${J(lid)}).live)`)); await typeLine(lid, process.platform === 'win32' ? 'echo LOCAL_5' : 'echo LOCAL_$((2+3))');
    S.ok('local shell runs a command', await waitText(lid, /^LOCAL_5$/m, 10000), (await termText(lid)).slice(-200));
    await typeLine(lid, 'exit'); S.ok('local shell ends on exit', await M.waitFor(`!tabs.get(${J(lid)}).live`, 10000)); await closeLeafs();
    if (process.platform === 'win32') {
      const distros = require('child_process').spawnSync('wsl.exe', ['-l', '-q'], { encoding: 'utf16le' }).stdout.replace(/\0/g, '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      if (distros.length) { id = await openSession({ type: 'wsl', name: 'wsl-t', distro: distros[0] }); await sleep(5000); if (await M.ev(`!!tabs.get(${J(id)}).live`)) { await typeLine(id, 'echo WSL_$((1+1))'); S.ok('WSL shell runs a command', await waitText(id, /^WSL_2$/m, 10000), (await termText(id)).slice(-160)); } else S.skip('WSL session', 'the ' + distros[0] + ' distro has no interactive shell'); await closeLeafs(); }
      else S.skip('WSL session', 'no WSL distribution installed');
    }
  };

  SECTIONS.misc = async () => {
    const M = ctx.M();
    S.section('Settings, update dialog, tabs, connectivity dots, side pane');
    await closeLeafs(); await delAll();
    const items = await M.ev(`(() => { document.getElementById('btnSettings').click(); return [...document.getElementById('ctx').children].map(d => d.textContent).join(' | '); })()`);
    S.ok('Settings menu has update, connectivity, font, pane, log and About entries', /update/i.test(items) && /connectivity/i.test(items) && /font/i.test(items) && /pane/i.test(items) && /log folder/i.test(items) && /About/.test(items), items.slice(0, 220));
    await M.ev('document.body.click(); 1');
    await M.ev('openUpd(); 1'); await sleep(500); S.ok('the update dialog opens', await M.ev('!document.getElementById("updModal").classList.contains("hidden")'));
    S.ok('the update check finishes (never stuck on "Checking")', await M.waitFor('!/^Checking/.test(document.getElementById("updInfo").textContent)', 45000), await M.ev('document.getElementById("updInfo").textContent'));
    await M.ev('document.getElementById("updClose").click(); 1'); S.ok('the update dialog can be closed', await M.ev('document.getElementById("updModal").classList.contains("hidden")'));
    await saveSession({ type: 'ssh', name: 'up-host', host: ssh1.host, port: ssh1.port, username: 'x' }); await saveSession({ type: 'ssh', name: 'down-host', host: ssh1.host, port: 1, username: 'x' });
    await M.ev('recheck(); 1'); await M.waitFor(`[...document.querySelectorAll('#sessList .sess')].every(d => /\\b(on|off)\\b/.test(d.querySelector('.d').className))`, 25000);
    const dots = JSON.parse(await M.ev(`JSON.stringify([...document.querySelectorAll('#sessList .sess')].map(d => [d.querySelector('.nm').textContent, d.querySelector('.d').className]))`));
    S.ok('a reachable server gets a green dot', dots.some(([n, c]) => /up-host/.test(n) && /\bon\b/.test(c)), J(dots)); S.ok('an unreachable server gets a red dot', dots.some(([n, c]) => /down-host/.test(n) && /\boff\b/.test(c)), J(dots));
    await delAll();
    // folder context menu: "Connect all" must give every session its own tab (it used to nest them as splits), Duplicate adds a copy
    for (const n of ['f1', 'f2', 'f3']) await saveSession({ type: 'local', name: n, folder: 'Fold' });
    await M.ev(`(() => { const h = [...document.querySelectorAll('#sessList .grp')].find(g => g.querySelector('.gn').textContent === 'Fold'); h.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 40 })); return 1; })()`); await sleep(200);
    await M.ev(`[...document.querySelectorAll('#ctx div')].find(d => d.textContent === 'Connect all in folder').click(); 1`); await sleep(3500);
    S.ok('"Connect all in folder" opens one tab per session', (await M.ev('document.querySelectorAll("#tabs .tab").length')) === 3, String(await M.ev('document.querySelectorAll("#tabs .tab").length')));
    S.ok('and every tab holds exactly one pane (no nested splits)', await M.ev('[...wsps.values()].every(w => w.leaves.size === 1)'));
    await closeLeafs();
    await M.ev(`(() => { const d = [...document.querySelectorAll('#sessList .sess')].find(x => x.querySelector('.nm').firstChild.textContent === 'f1'); d.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 40 })); return 1; })()`); await sleep(200);
    await M.ev(`[...document.querySelectorAll('#ctx div')].find(d => d.textContent === 'Duplicate').click(); 1`); await sleep(800);
    S.ok('Duplicate adds a copy with a new id', (await M.ev('sessions.filter(s => /^f1/.test(s.name)).length')) === 2 && (await M.ev('new Set(sessions.map(s => s.id)).size')) === 4);
    await delAll();
    const a = await openSession({ type: 'local', name: 'L1' }); await openSession({ type: 'local', name: 'L2' }); const c = await openSession({ type: 'local', name: 'L3' }); await sleep(2500);
    S.ok('three tabs open', (await M.ev('document.querySelectorAll("#tabs .tab").length')) === 3); S.ok('the newest tab is active', await M.ev(`activeId === ${J(c)}`));
    await M.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', ctrlKey: true, bubbles: true })); 1`); S.ok('Ctrl+Tab moves to another tab', await M.ev(`activeId !== ${J(c)}`));
    await M.ev(`document.querySelectorAll('#tabs .tab')[1].dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true })); 1`); await sleep(600); S.ok('middle-click closes a tab', (await M.ev('document.querySelectorAll("#tabs .tab").length')) === 2);
    await M.ev(`document.querySelector('#tabs .tab .x').click(); 1`); await sleep(500); S.ok('the ✕ closes a tab', (await M.ev('document.querySelectorAll("#tabs .tab").length')) === 1);
    S.ok('closing a tab leaves a valid active tab', await M.ev('activeId !== null && !!tabs.get(activeId)'));
    await closeLeafs(); S.ok('closing the last tab brings back the welcome screen', await M.waitFor('!document.getElementById("welcome").classList.contains("hidden")', 3000));
    const r = await openSession(baseSsh({ name: 'rc' })); await waitLive(r); await M.ev(`reconnect(tabs.get(${J(r)})); 1`); await sleep(1500);
    S.ok('Reconnect replaces the pane with a fresh live session', await M.waitFor(`(() => { const t = [...tabs.values()].find(x => x.cfg.name === 'rc'); return !!(t && t.id !== ${J(r)} && t.live); })()`, 20000)); await closeLeafs();
    await closeLeafs();
    // reconnect inside a split keeps the layout: same direction, same position, same tab
    const sp1 = await openSession(baseSsh({ name: 'rc-split' })); await waitLive(sp1); await M.ev('quickSplit("v"); 1'); await sleep(2500);
    const lay = () => M.ev(`(() => { const w = [...wsps.values()][0]; const kids = [...w.leaves].map(l => l.el); const box = kids[0].parentElement; return JSON.stringify({ dir: box.dataset.dir, order: [...box.children].filter(c => c.classList.contains('leaf')).map(c => c.querySelector('.lt').textContent), tabs: document.querySelectorAll('#tabs .tab').length, leaves: kids.length }); })()`).then(JSON.parse);
    const before = await lay();
    await M.ev(`reconnect([...wsps.values()][0].leaves.values().next().value); 1`); await sleep(2500); const after = await lay();
    S.ok('reconnecting one pane of a split keeps the split direction, the position and the tab', before.dir === 'v' && after.dir === 'v' && J(before.order) === J(after.order) && after.tabs === 1 && after.leaves === 2, J(before) + ' -> ' + J(after));
    S.ok('the reconnected pane comes back live', await M.waitFor(`[...wsps.values()][0] && [...[...wsps.values()][0].leaves].every(l => l.live)`, 20000));
    await M.ev(`localStorage.removeItem('sideW'); localStorage.removeItem('sideRight'); applySide(); 1`); const w0 = await M.ev('document.getElementById("side").getBoundingClientRect().width');
    const sp = await M.ev(`(() => { const r = document.getElementById('sideSplit').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 100 }; })()`);
    await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sp.x, y: sp.y, button: 'left', clickCount: 1 }); await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sp.x + 120, y: sp.y, button: 'left' }); await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sp.x + 120, y: sp.y, button: 'left', clickCount: 1 });
    await sleep(400); const w1 = await M.ev('document.getElementById("side").getBoundingClientRect().width'); S.ok('dragging the splitter widens the session pane', w1 > w0 + 60, `${w0} -> ${w1}`);
    await M.ev(`localStorage.sideRight = '1'; applySide(); 1`); S.ok('the pane can be docked on the right', await M.ev('!!document.querySelector(".sideR")'));
    await M.ev(`localStorage.removeItem('sideW'); localStorage.removeItem('sideRight'); applySide(); 1`);
    S.ok('toolbar intact', await M.ev('document.getElementById("toolbar").children.length > 10'));
  };

  SECTIONS.robust = async () => {
    const M = ctx.M();
    S.section('Robustness: cleanup on the server, rapid open/close, many sessions, flaky connections');
    await closeLeafs(); await SV.sh("pkill -u tester -f 'sshd: tester@' ; true"); await sleep(1500);
    const count = async () => Number(await SV.sh("pgrep -fc 'sshd: tester@' || true")) || 0; const base = await count();
    const ids = []; for (let i = 0; i < 10; i++) ids.push(await openSession(baseSsh({ name: 'many' + i })));
    S.ok('ten simultaneous sessions all connect', (await Promise.all(ids.map(i => waitLive(i, 40000)))).every(Boolean));
    for (const [n, i] of ids.entries()) await typeLine(i, 'echo HELLO_FROM_' + n); S.ok('each session answers independently', (await Promise.all(ids.map((i, n) => waitText(i, new RegExp(`^HELLO_FROM_${n}$`, 'm'), 15000)))).every(Boolean));
    S.ok('the server counts all ten', (await count()) >= base + 10, String(await count()));
    await closeLeafs(); await sleep(3500); S.ok('closing every tab closes every server-side connection (no leaked sessions)', (await count()) <= base, `${await count()} left (base ${base})`);
    for (let i = 0; i < 25; i++) { const t = await openSession(baseSsh({ name: 'rapid' + i })); if (i % 2) await sleep(40); await M.ev(`(() => { const t = tabs.get(${J(t)}); if (t) closeLeaf(t); return 1; })()`); }
    await sleep(5000); S.ok('25 sessions opened and closed immediately leave nothing behind', (await M.ev('tabs.size')) === 0 && (await count()) <= base, `${await count()} server sessions, ${await M.ev('tabs.size')} tabs`);
    S.ok('app responsive after the churn', (await M.ev('1+1', 5000)) === 2);
    const hole = net.createServer(sock => { sock.on('error', () => {}); }); await new Promise(r => hole.listen(0, '127.0.0.1', r)); const hp = hole.address().port;
    const hop = await saveSession({ type: 'ssh', name: 'blackhole', host: '127.0.0.1', port: hp, username: 'x', password: 'y' });
    const t = await openSession(baseSsh({ name: 'cancel-test', jump: hop })); await sleep(1500); await M.ev(`(() => { const t = tabs.get(${J(t)}); if (t) closeLeaf(t); return 1; })()`);
    S.ok('closing a tab while its jump host is still being dialled finishes promptly', await M.ev('Promise.race([window.__pending.then(() => true), new Promise(r => setTimeout(() => r(false), 30000))])', 40000)); hole.close(); await delAll();
    const s = await openSession(baseSsh({ name: 'dropme' })); await waitLive(s); await SV.sh("pkill -u tester -f 'sshd: tester@' ; true");
    S.ok('a server-side disconnect is shown on the tab', await M.waitFor(`!tabs.get(${J(s)}).live`, 15000)); S.ok('the dead tab can be closed cleanly', (await M.ev(`closeLeaf(tabs.get(${J(s)})); tabs.has(${J(s)})`)) === false);
    const e = await openSession(baseSsh({ name: 'storm' })); await waitLive(e);
    await M.ev(`api.ssh.write(${J(e)}, toBin("python3 -c \\"import sys; sys.stdout.write('A'*2000000 + '\\\\n'); sys.stdout.write(''.join('\\\\x1b[%d;%dH#' % (i%40+1, i%100+1) for i in range(40000)))\\"; echo STORM_DONE\\n")); 1`);
    S.ok('a 2 MB line and 40 000 cursor moves are absorbed', await waitText(e, /STORM_DONE/, 60000)); S.ok('the UI is still responsive', (await M.ev('1+1', 8000)) === 2); await closeLeafs();
  };
};
