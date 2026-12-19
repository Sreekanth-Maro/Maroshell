// Drives the real app: MaroText opens, edits and saves local files. node tools/editor-test.js <electron-or-app-exe> [app args...]  (run under xvfb on Linux)
const { spawn } = require('child_process'); const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'); const WS = require('ws');
const exe = process.argv[2], extra = process.argv.slice(3), port = 9100 + Math.floor(Math.random() * 400);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-ed-')); fs.writeFileSync(path.join(prof, 'sessions.json'), '[]');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'maro-edfiles-'));
const app = spawn(exe, [`--user-data-dir=${prof}`, `--remote-debugging-port=${port}`, ...extra], { stdio: 'ignore', env: { ...process.env, MARO_TRUST_NEW_HOSTS: '1' } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = u => new Promise((res, rej) => http.get(u, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); }).on('error', rej));
let pass = 0, fail = 0; const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const done = code => { try { app.kill(); } catch {} setTimeout(() => process.exit(code), 400); };
(async () => {
  const pages = async () => JSON.parse(await get(`http://127.0.0.1:${port}/json`)).filter(x => x.type === 'page');
  let page; for (let i = 0; i < 60 && !page; i++) { try { page = (await pages()).find(x => /index\.html/.test(x.url)); } catch {} if (!page) await sleep(500); }
  if (!page) { console.log('FAIL window never appeared'); return done(1); }
  const problems = [];
  // one CDP connection per window: M = the main MaroShell window, E = the MaroText window
  const conn = async pg => {
    const ws = new WS(pg.webSocketDebuggerUrl); await new Promise(r => ws.on('open', r)); let id = 0;
    ws.on('message', m => { const d = JSON.parse(m); if (d.method === 'Runtime.exceptionThrown' && !/Canceled/.test((d.params.exceptionDetails.exception || {}).description || '')) problems.push('EXC ' + (d.params.exceptionDetails.exception || {}).description); if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') problems.push('LOG ' + d.params.entry.text + ' ' + (d.params.entry.url || '')); });
    const send = (method, params) => new Promise(res => { const n = ++id; const to = setTimeout(() => { ws.off('message', h); res({}); }, 10000); const h = m => { const d = JSON.parse(m); if (d.id === n) { clearTimeout(to); ws.off('message', h); res(d.result); } }; ws.on('message', h); try { ws.send(JSON.stringify({ id: n, method, params })); } catch { clearTimeout(to); res({}); } }); // a closed page never answers: give up after 10 s
    const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) console.log('EVAL ERROR:', (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text); return r.result && r.result.value; };
    await send('Runtime.enable'); await send('Log.enable');
    return { send, ev, key: async (k, code, vk, mod) => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers: mod || 0 }); } };
  };
  const M = await conn(page); await sleep(2500);
  ok('only the main window exists at start', (await pages()).length === 1);
  await M.ev('document.getElementById("btnEdit").click()');
  let epage; for (let i = 0; i < 40 && !epage; i++) { epage = (await pages()).find(x => /editor\.html/.test(x.url)); if (!epage) await sleep(250); }
  ok('the Edit button opens the MaroText window', !!epage);
  if (!epage) return done(1);
  const Ed = await conn(epage); const ev = Ed.ev, send = Ed.send, key = Ed.key;
  for (let i = 0; i < 60 && !(await ev('!!window.monaco && monaco.editor.getEditors().length === 1')); i++) await sleep(250);
  await M.ev('document.getElementById("btnEdit").click()'); await sleep(600);
  ok('pressing Edit again reuses the same window', (await pages()).length === 2);
  // open local files the way a user does: real File objects (here from a hidden file input), never raw paths typed by the page
  const openFilesIn = async paths => {
    await ev(`(() => { const o = document.getElementById('__qa'); if (o) o.remove(); const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.id = '__qa'; i.style.display = 'none'; document.body.appendChild(i); return 1; })()`);
    const doc = await send('DOM.getDocument'); const q = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#__qa' });
    await send('DOM.setFileInputFiles', { nodeId: q.nodeId, files: paths });
    return ev(`MaroText.openFiles([...document.getElementById('__qa').files])`);
  };
  const wr = (n, data) => { const p = path.join(work, n); fs.writeFileSync(p, data); return p; };

  // ---- open a local UTF-8 file with CRLF line endings
  const f1 = wr('hello.py', 'print("héllo")\r\nx = 1\r\n');
  await openFilesIn([f1]);
  for (let i = 0; i < 40 && !(await ev('!!window.monaco && monaco.editor.getEditors().length > 0 && !!monaco.editor.getEditors()[0].getModel()')); i++) await sleep(500);
  ok('editor loads Monaco', await ev('!!window.monaco && monaco.editor.getEditors().length === 1'));
  ok('window title shows the file', await ev('document.title') === 'hello.py - MaroText', await ev('document.title'));
  ok('file shows in a file tab', await ev('[...document.querySelectorAll(".mt-tab .mt-tn")].map(e => e.textContent).join()') === 'hello.py');
  ok('language detected from the file name', await ev('monaco.editor.getEditors()[0].getModel().getLanguageId()') === 'python');
  ok('text decoded as UTF-8 and CRLF kept', await ev('JSON.stringify(monaco.editor.getEditors()[0].getModel().getValue())') === JSON.stringify('print("héllo")\n' + 'x = 1\n'.replace(/^/, '')) || (await ev('monaco.editor.getEditors()[0].getModel().getEOL() === "\\r\\n"')));
  ok('status bar shows CRLF and UTF-8', (await ev('document.querySelector("[data-s=eol]").textContent')) === 'CRLF' && (await ev('document.querySelector("[data-s=enc]").textContent')) === 'UTF-8');
  ok('starts as Saved', (await ev('document.querySelector("[data-s=state]").textContent')) === 'Saved');

  // ---- type, then Ctrl+S
  await ev('(() => { const e = monaco.editor.getEditors()[0]; e.focus(); e.setPosition({ lineNumber: 3, column: 1 }); return 1; })()');
  await send('Input.insertText', { text: 'y = 2' }); await sleep(300);
  ok('typing marks the file Modified', (await ev('document.querySelector("[data-s=state]").textContent')) === 'Modified' && (await ev('document.querySelector(".mt-tab.mod") !== null')));
  ok('Modified file shows a dot in the window title', (await ev('document.title')).startsWith('●'), await ev('document.title'));
  await key('s', 'KeyS', 83, 2); await sleep(1200);
  const disk1 = fs.readFileSync(f1, 'utf8');
  ok('Ctrl+S writes the file, keeping CRLF and UTF-8', disk1 === 'print("héllo")\r\nx = 1\r\ny = 2', JSON.stringify(disk1));
  ok('after saving the file is Saved again', (await ev('document.querySelector("[data-s=state]").textContent')) === 'Saved');
  // undo back to the saved text must show as saved, redo as modified
  await ev('monaco.editor.getEditors()[0].focus()'); await key('z', 'KeyZ', 90, 2); await sleep(200);
  ok('undo past the save point shows Modified', (await ev('document.querySelector("[data-s=state]").textContent')) === 'Modified');
  await key('y', 'KeyY', 89, 2); await sleep(200);
  ok('redo back to the saved text shows Saved', (await ev('document.querySelector("[data-s=state]").textContent')) === 'Saved');

  // ---- changed on disk behind the editor's back
  fs.writeFileSync(f1, 'changed elsewhere\n'); const t = Date.now() / 1000 + 5; fs.utimesSync(f1, t, t);
  await ev('(() => { const e = monaco.editor.getEditors()[0]; e.setPosition({ lineNumber: 1, column: 1 }); return 1; })()'); await send('Input.insertText', { text: 'Z' });
  await key('s', 'KeyS', 83, 2); await sleep(1000);
  ok('conflict dialog appears when the file changed on disk', await ev('!document.querySelector(".mt-dlg").classList.contains("hidden") && /changed/i.test(document.querySelector(".mt-dlgt").textContent)'));
  ok('disk file untouched until the user decides', fs.readFileSync(f1, 'utf8') === 'changed elsewhere\n');
  await ev('document.querySelectorAll(".mt-dlgb button")[0].click()'); await sleep(1200); // Overwrite it
  ok('Overwrite saves the editor text', fs.readFileSync(f1, 'utf8').startsWith('Zprint("héllo")'), JSON.stringify(fs.readFileSync(f1, 'utf8').slice(0, 30)));

  // ---- a Windows-1252 file round-trips byte for byte
  const raw = Buffer.from([0x63, 0x61, 0x66, 0xE9, 0x20, 0x93, 0x71, 0x94, 0x0A]); const f2 = wr('latin.txt', raw);
  await openFilesIn([f2]); await sleep(1500);
  ok('non-UTF-8 file detected as Windows-1252', (await ev('document.querySelector("[data-s=enc]").textContent')).startsWith('Windows-1252'));
  await ev('(() => { const e = monaco.editor.getEditors()[0]; e.focus(); e.setPosition({ lineNumber: 2, column: 1 }); return 1; })()'); await send('Input.insertText', { text: 'ñ' });
  await key('s', 'KeyS', 83, 2); await sleep(1000);
  const disk2 = fs.readFileSync(f2); ok('Windows-1252 saved back as the same bytes (+ the new ñ)', Buffer.compare(disk2, Buffer.concat([raw, Buffer.from([0xF1])])) === 0, disk2.toString('hex'));

  // ---- unsaved changes block closing
  await send('Input.insertText', { text: 'dirty' }); await sleep(200);
  await ev('document.querySelector(".mt-tab.on .mt-tx").click()'); await sleep(500);
  ok('closing a modified file asks first', await ev('!document.querySelector(".mt-dlg").classList.contains("hidden") && /Unsaved/.test(document.querySelector(".mt-dlgt").textContent)'));
  await ev('document.querySelectorAll(".mt-dlgb button")[2].click()'); await sleep(400); // Cancel
  ok('Cancel keeps the file open', await ev('document.querySelectorAll(".mt-tab").length') === 2);
  await ev('document.querySelector(".mt-tab.on .mt-tx").click()'); await sleep(400); await ev('document.querySelectorAll(".mt-dlgb button")[1].click()'); await sleep(500); // Don't save
  ok("'Don't save' closes it and leaves the disk alone", await ev('document.querySelectorAll(".mt-tab").length') === 1 && Buffer.compare(fs.readFileSync(f2), Buffer.concat([raw, Buffer.from([0xF1])])) === 0);

  // ---- a 3 MB file opens quickly and stays responsive
  const big = wr('big.log', Array.from({ length: 60000 }, (_, i) => `2026-01-01 12:00:00 INFO line ${i} some log text here for size`).join('\n')); const t0 = Date.now();
  await openFilesIn([big]);
  for (let i = 0; i < 60 && !(await ev('[...document.querySelectorAll(".mt-tab .mt-tn")].some(e => e.textContent === "big.log")')); i++) await sleep(250);
  const took = Date.now() - t0; ok('a 3 MB file opens in under 6 seconds', took < 6000, took + ' ms, ' + fs.statSync(big).size + ' bytes');
  ok('large file shows all its lines', await ev('monaco.editor.getEditors()[0].getModel().getLineCount()') === 60000);
  await ev('document.querySelector(".mt-tab.on .mt-tx").click()'); await sleep(300);

  // ---- toolbar, Find, wrap, empty file
  await ev('document.querySelector(".mt-bar [data-a=find]").click()'); await sleep(500);
  ok('Find widget opens', await ev('!!document.querySelector(".mt .find-widget.visible")'));
  await ev('document.querySelector(".mt-bar [data-a=wrap]").click()');
  ok('Word wrap toggles', await ev('monaco.editor.getEditors()[0].getOption(monaco.editor.EditorOption.wordWrap)') === 'on');
  await ev('document.querySelector(".mt-bar [data-a=new]").click()'); await sleep(600);
  ok('New file opens an untitled tab', await ev('document.querySelectorAll(".mt-tab").length') === 2);
  await ev('document.querySelector(".mt-bar [data-a=opts]").click()'); await sleep(200);
  ok('Options menu lists settings', /Word wrap/.test(await ev('document.getElementById("mtctx").textContent')));

  // ---- remote files over SFTP (needs a test server: ED_SSH=host:port:user:password and ED_CONTAINER=<docker container name>)
  if (process.env.ED_SSH) {
    const { execSync } = require('child_process'); const [host, port, user, pw] = process.env.ED_SSH.split(':'), box = process.env.ED_CONTAINER;
    const sh = c => execSync(`docker exec ${box} sh -c ${JSON.stringify(c)}`, { encoding: 'utf8' }).trim();
    await M.ev(`connect({ type: 'ssh', name: 'T', host: ${JSON.stringify(host)}, port: ${port}, username: ${JSON.stringify(user)}, password: ${JSON.stringify(pw)}, authType: 'password' })`);
    let ready = false; for (let i = 0; i < 40 && !ready; i++) { await sleep(500); ready = await M.ev(`(() => { const t = [...tabs.values()].find(x => x.cfg.name === 'T'); return !!(t && t.cwd && t.cwd !== '.' && t.sftpEl.querySelectorAll('.f').length > 0); })()`); }
    ok('SSH session connected and file browser listed', ready);
    const dbl = name => M.ev(`(() => { const t = [...tabs.values()].find(x => x.cfg.name === 'T'); const r = [...t.sftpEl.querySelectorAll('.f')].find(x => x.querySelector('.n').textContent === ${JSON.stringify(name)}); if (!r) return false; r.ondblclick(); return true; })()`);
    ok('file is listed in the browser', await dbl('notes.conf'));
    for (let i = 0; i < 20 && !(await ev('[...document.querySelectorAll(".mt-tab .mt-tn")].some(e => e.textContent === "notes.conf")')); i++) await sleep(500);
    ok('double-click opens the server file in MaroText', await ev('[...document.querySelectorAll(".mt-tab .mt-tn")].some(e => e.textContent === "notes.conf")'));
    ok('server text is shown, language mode is INI', (await ev('monaco.editor.getEditors()[0].getModel().getValue()')) === sh('cat /home/tester/notes.conf') + '\n' && (await ev('monaco.editor.getEditors()[0].getModel().getLanguageId()')) === 'ini');
    ok('tab tooltip shows the server path', (await ev('document.querySelector(".mt-tab.on").title')).endsWith(':/home/tester/notes.conf'));
    const before = sh('stat -c "%a %U" /home/tester/notes.conf');
    await ev('(() => { const e = monaco.editor.getEditors()[0]; e.focus(); e.setPosition({ lineNumber: 1, column: 1 }); return 1; })()'); await send('Input.insertText', { text: '# edited in MaroText\n' });
    await key('s', 'KeyS', 83, 2); await sleep(1500);
    ok('Ctrl+S writes the file back to the server', sh('head -1 /home/tester/notes.conf') === '# edited in MaroText', sh('head -2 /home/tester/notes.conf'));
    ok('server keeps the file mode and owner', sh('stat -c "%a %U" /home/tester/notes.conf') === before, before + ' -> ' + sh('stat -c "%a %U" /home/tester/notes.conf'));
    ok('after saving the tab is Saved', (await ev('document.querySelector("[data-s=state]").textContent')) === 'Saved');
    // a second change made on the server meanwhile
    sh('sleep 1; echo "# someone else" >> /home/tester/notes.conf');
    await send('Input.insertText', { text: 'x' }); await key('s', 'KeyS', 83, 2); await sleep(1200);
    ok('server conflict is detected', await ev('!document.querySelector(".mt-dlg").classList.contains("hidden") && /changed/i.test(document.querySelector(".mt-dlgt").textContent)'));
    ok('server file untouched until the user decides', sh('tail -1 /home/tester/notes.conf') === '# someone else');
    await ev('document.querySelectorAll(".mt-dlgb button")[1].click()'); await sleep(1500); // Reload it (lose my edits)
    ok('Reload shows the server version', (await ev('monaco.editor.getEditors()[0].getModel().getValue()')).includes('# someone else') && (await ev('document.querySelector("[data-s=state]").textContent')) === 'Saved');
    // Save As for a brand-new file, onto the server
    await ev('document.querySelector(".mt-bar [data-a=new]").click()'); await sleep(500);
    await ev('monaco.editor.getEditors()[0].focus()'); await send('Input.insertText', { text: 'created remotely\n' });
    await ev('document.querySelector(".mt-bar [data-a=saveas]").click()'); await sleep(600);
    ok('Save As offers the server', (await ev('[...document.querySelectorAll(".mt-picklist div")].map(d => d.textContent).join("|")')).includes('(server)'));
    await ev('[...document.querySelectorAll(".mt-picklist div")].find(d => d.textContent.includes("(server)")).click()'); await sleep(500);
    await ev('(() => { document.querySelector(".mt-dlgin").value = "/home/tester/new-from-maro.txt"; document.querySelectorAll(".mt-dlgb button")[0].click(); return 1; })()'); await sleep(1500);
    ok('new file is created on the server', sh('cat /home/tester/new-from-maro.txt') === 'created remotely');
    ok('the tab is renamed after Save As', await ev('document.querySelector(".mt-tab.on .mt-tn").textContent') === 'new-from-maro.txt');
    // connection gone: Save must explain, keep the edits
    await M.ev(`(() => { const t = [...tabs.values()].find(x => x.cfg.name === 'T'); closeLeaf(t); return 1; })()`); await sleep(800);
    await ev('monaco.editor.getEditors()[0].focus()'); await sleep(400);
    await send('Input.insertText', { text: 'more' }); await key('s', 'KeyS', 83, 2); await sleep(1200);
    ok('saving after the session closed explains and keeps the edits', await ev('!document.querySelector(".mt-dlg").classList.contains("hidden") && /Could not save/.test(document.querySelector(".mt-dlgt").textContent)') && (await ev('document.querySelector("[data-s=state]").textContent')) === 'Modified');
    await ev('document.querySelectorAll(".mt-dlgb button")[0].click()');
  }


  // ---- FTP (ED_FTP_CONTAINER=<docker container running pyftpdlib on 127.0.0.1:2121, user tester/tpass>)
  const openBrowserFile = async (sessName, file) => { // wait for the listing, double-click the file
    let ready = false; for (let i = 0; i < 40 && !ready; i++) { await sleep(500); ready = await M.ev(`(() => { const t = [...tabs.values()].find(x => x.cfg.name === ${JSON.stringify(sessName)}); return !!(t && t.live && t.sftpEl.querySelectorAll('.f').length > 0); })()`); }
    if (!ready) return false;
    await M.ev(`(() => { const t = [...tabs.values()].find(x => x.cfg.name === ${JSON.stringify(sessName)}); [...t.sftpEl.querySelectorAll('.f')].find(x => x.querySelector('.n').textContent === ${JSON.stringify(file)}).ondblclick(); return 1; })()`);
    for (let i = 0; i < 20 && !(await ev(`[...document.querySelectorAll(".mt-tab .mt-tn")].some(e => e.textContent === ${JSON.stringify(file)})`)); i++) await sleep(500);
    return await ev(`[...document.querySelectorAll(".mt-tab .mt-tn")].some(e => e.textContent === ${JSON.stringify(file)})`);
  };
  if (process.env.ED_FTP_CONTAINER) {
    const { execSync } = require('child_process'); const box = process.env.ED_FTP_CONTAINER; const sh = c => execSync(`docker exec ${box} sh -c ${JSON.stringify(c)}`, { encoding: 'utf8' }).trim();
    await M.ev(`connect({ type: 'ftp', name: 'F', host: '127.0.0.1', port: 2121, username: 'tester', password: 'tpass' })`);
    ok('FTP: double-click opens the file in MaroText', await openBrowserFile('F', 'readme.txt'));
    ok('FTP: server text is shown', (await ev('monaco.editor.getEditors()[0].getModel().getValue()')).startsWith('ftp file one'));
    await ev('(() => { const e = monaco.editor.getEditors()[0]; e.focus(); e.setPosition({ lineNumber: 1, column: 1 }); return 1; })()'); await send('Input.insertText', { text: 'EDITED ' });
    await key('s', 'KeyS', 83, 2); await sleep(1500);
    ok('FTP: Ctrl+S uploads the change', sh('head -1 /home/tester/readme.txt') === 'EDITED ftp file one', sh('head -1 /home/tester/readme.txt'));
    sh('sleep 2; echo "other change" >> /home/tester/readme.txt');
    await send('Input.insertText', { text: 'x' }); await key('s', 'KeyS', 83, 2); await sleep(1500);
    ok('FTP: server-side change is detected before overwriting', await ev('!document.querySelector(".mt-dlg").classList.contains("hidden") && /changed/i.test(document.querySelector(".mt-dlgt").textContent)') && sh('tail -1 /home/tester/readme.txt') === 'other change');
    await ev('document.querySelectorAll(".mt-dlgb button")[3].click()'); await sleep(300); // Cancel
  }
  // ---- S3 (ED_S3=1: a moto server on 127.0.0.1:5000 with bucket "demo"); the file is read back with the AWS SDK
  if (process.env.ED_S3) {
    const S = require(path.join(process.cwd(), 'node_modules', '@aws-sdk', 'client-s3')); const cl = new S.S3Client({ region: 'us-east-1', endpoint: 'http://127.0.0.1:5000', forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
    const body = async () => (await (await cl.send(new S.GetObjectCommand({ Bucket: 'demo', Key: 'config.yaml' }))).Body.transformToString());
    await M.ev(`connect({ type: 's3', name: 'S', endpoint: 'http://127.0.0.1:5000', region: 'us-east-1', bucket: 'demo', username: 'test', password: 'test' })`);
    ok('S3: double-click opens the object in MaroText', await openBrowserFile('S', 'config.yaml'));
    ok('S3: object text shown, language mode YAML', (await ev('monaco.editor.getEditors()[0].getModel().getValue()')).startsWith('name: demo') && (await ev('monaco.editor.getEditors()[0].getModel().getLanguageId()')) === 'yaml');
    await ev('(() => { const e = monaco.editor.getEditors()[0]; e.focus(); e.setPosition({ lineNumber: 1, column: 1 }); return 1; })()'); await send('Input.insertText', { text: '# edited\n' });
    await key('s', 'KeyS', 83, 2); await sleep(1500);
    ok('S3: Ctrl+S puts the object back', (await body()).startsWith('# edited\nname: demo'), JSON.stringify((await body()).slice(0, 40)));
    ok('S3: tab is Saved afterwards', (await ev('document.querySelector("[data-s=state]").textContent')) === 'Saved');
  }

  const shot = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(process.env.ED_SHOT || path.join(work, 'shot.png'), Buffer.from(shot.data, 'base64'));
  const targets = await send('Target.getTargets'); console.log('INFO editor web workers running: ' + (targets.targetInfos || []).filter(t => t.type === 'worker').length + ' (0 means Monaco is using its in-page fallback, which also works)');
  ok('no script errors or CSP violations', problems.length === 0, problems.slice(0, 4).join(' | '));
  console.log(`\n${pass}/${pass + fail} passed`); done(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); done(1); });
