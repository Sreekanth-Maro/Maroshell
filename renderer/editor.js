// MaroText: the built-in editor. One "MaroText" tab in the main tab bar holds every open file as a file tab, backed by Monaco (the VS Code editor).
// Files come from a session's file browser (SFTP / FTP / S3) or from this computer. Loaded after app.js and shares its globals.
(() => {
  const C = window.TextCodec, MONACO_BASE = '../node_modules/monaco-editor/min/vs';
  const WARN_BYTES = 5 * 1024 * 1024;
  const DEF = { wrap: false, ws: false, minimap: true, lineNumbers: true, theme: 'dark', font: 14, trim: false, finalNl: false };
  let opts = { ...DEF }; try { opts = { ...DEF, ...JSON.parse(localStorage.getItem('mtOpts') || '{}') }; } catch {}
  const persist = () => localStorage.setItem('mtOpts', JSON.stringify(opts));
  const E = { ws: null, root: null, ed: null, monaco: null, files: [], cur: null, seq: 0, untitled: 0, loading: null, ui: {} };
  const FONT = 'Consolas, "Cascadia Mono", "DejaVu Sans Mono", "Liberation Mono", "Ubuntu Mono", monospace';

  // ---------- Monaco ----------
  function loadMonaco() {
    if (E.loading) return E.loading;
    return E.loading = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = MONACO_BASE + '/loader.js';
      s.onerror = () => rej(new Error('The editor component could not be loaded.'));
      s.onload = () => {
        window.MonacoEnvironment = { getWorkerUrl: () => 'monaco-worker.js' };
        window.require.config({ paths: { vs: MONACO_BASE } });
        window.require(['vs/editor/editor.main'], () => {
          const m = window.monaco, base = { inherit: true, rules: [] };
          m.editor.defineTheme('maro-dark', { ...base, base: 'vs-dark', colors: { 'editor.background': '#05060a', 'editor.foreground': '#c9d1e0', 'editorGutter.background': '#05060a', 'editorLineNumber.foreground': '#3a4156', 'editorLineNumber.activeForeground': '#9aa4b8', 'editor.lineHighlightBackground': '#0b0e16', 'editorCursor.foreground': '#00e5ff', 'editor.selectionBackground': '#1b3a5c', 'editor.inactiveSelectionBackground': '#142a44', 'editorIndentGuide.background1': '#161a26', 'minimap.background': '#05060a', 'editorWidget.background': '#0a0c12', 'editorWidget.border': '#252c40', 'scrollbarSlider.background': '#1c213066' } });
          m.editor.defineTheme('maro-light', { ...base, base: 'vs', colors: { 'editor.background': '#fbfcfe' } });
          res(m);
        }, e => rej(e instanceof Error ? e : new Error('The editor component could not be started.')));
      };
      document.head.appendChild(s);
    });
  }

  // ---------- the editor tab ----------
  const el = (tag, cls, html) => { const d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; };
  function buildUi(pane) {
    const root = el('div', 'mt');
    root.innerHTML = `
      <div class="mt-bar">
        <button data-a="new" title="New file (Ctrl+N)">＋ New</button><button data-a="open" title="Open a file from this computer (Ctrl+O)">📂 Open</button>
        <button data-a="save" title="Save (Ctrl+S)">💾 Save</button><button data-a="saveas" title="Save As (Ctrl+Shift+S)">Save As</button><button data-a="saveall" title="Save all modified files">Save all</button>
        <span class="mt-sep"></span>
        <button data-a="undo" title="Undo (Ctrl+Z)">↶</button><button data-a="redo" title="Redo (Ctrl+Y)">↷</button>
        <span class="mt-sep"></span>
        <button data-a="find" title="Find (Ctrl+F)">⌕ Find</button><button data-a="replace" title="Find and replace (Ctrl+H)">Replace</button><button data-a="goto" title="Go to line (Ctrl+G)">Go to line</button>
        <span class="mt-sep"></span>
        <button data-a="wrap" title="Word wrap (Alt+Z)">Wrap</button><button data-a="reload" title="Discard changes and read the file again">⟳ Reload</button>
        <span class="mt-grow"></span>
        <button data-a="fm" title="Smaller text (Ctrl+-)">A−</button><button data-a="fp" title="Larger text (Ctrl++)">A+</button><button data-a="opts" title="Editor options">⚙ Options</button>
      </div>
      <div class="mt-tabs"></div>
      <div class="mt-body"><div class="mt-ed"></div><div class="mt-empty"><div class="mt-big">MaroText</div><div>Open a file from this computer, or double-click a file in the SFTP / FTP / S3 browser to edit it on the server.<br>Ctrl+S saves it straight back.</div><div class="mt-empty-btns"><button data-a="new">＋ New file</button><button data-a="open">📂 Open file…</button></div></div><div class="mt-msg hidden"></div></div>
      <div class="mt-status"><span class="mt-src"></span><span class="mt-grow"></span><span class="si" data-s="pos" title="Go to line">Ln 1, Col 1</span><span class="si" data-s="indent" title="Indentation">Spaces: 4</span><span class="si" data-s="enc" title="Encoding">UTF-8</span><span class="si" data-s="eol" title="Line endings">LF</span><span class="si" data-s="lang" title="Language">Plain Text</span><span class="si mt-state" data-s="state"></span></div>
      <div class="mt-dlg hidden"><div class="mt-dlgbox"><div class="mt-dlgt"></div><div class="mt-dlgm"></div><div class="mt-dlgb"></div></div></div>
      <div class="mt-pick hidden"><div class="mt-pickbox"><div class="mt-pickt"></div><input spellcheck="false"><div class="mt-picklist"></div></div></div>`;
    pane.appendChild(root);
    const q = s => root.querySelector(s);
    E.root = root; E.ui = { tabs: q('.mt-tabs'), host: q('.mt-ed'), empty: q('.mt-empty'), msg: q('.mt-msg'), src: q('.mt-src'), dlg: q('.mt-dlg'), pick: q('.mt-pick'),
      pos: q('[data-s=pos]'), indent: q('[data-s=indent]'), enc: q('[data-s=enc]'), eol: q('[data-s=eol]'), lang: q('[data-s=lang]'), state: q('[data-s=state]') };
    root.addEventListener('click', e => { const a = e.target.closest('[data-a]'); if (a) act(a.dataset.a, e); const s = e.target.closest('[data-s]'); if (s) statusClick(s.dataset.s, e); });
    root.addEventListener('dragover', e => { if ([...(e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); root.classList.add('drop'); } });
    root.addEventListener('dragleave', e => { if (e.target === root) root.classList.remove('drop'); });
    root.addEventListener('drop', async e => { e.preventDefault(); root.classList.remove('drop'); const paths = [...e.dataTransfer.files].map(f => api.filePath(f)).filter(Boolean); if (paths.length) openPaths(paths); });
  }
  function ensureWs() {
    if (E.ws && wsps.has(E.ws.id)) return E.ws;
    const ws = newWorkspace({ name: 'MaroText' }); ws.editor = true; E.ws = ws; E.files = []; E.cur = null; E.ed = null;
    ws.tab.querySelector('.dot').outerHTML = '<span class="mt-ic">✎</span>';
    buildUi(ws.pane); renderTabs(); return ws;
  }
  async function show() {
    const ws = ensureWs(); activateWs(ws);
    if (!E.ed) await startEditor();
    if (E.ed) { E.ed.layout(); E.ed.focus(); }
    return ws;
  }
  async function startEditor() {
    const msg = E.ui.msg; msg.textContent = 'Loading editor…'; msg.classList.remove('hidden');
    try { await loadMonaco(); } catch (e) { msg.textContent = e.message; return; }
    msg.classList.add('hidden');
    if (!E.root || !E.root.isConnected || E.ed) return;
    const m = window.monaco;
    E.ed = m.editor.create(E.ui.host, { model: null, theme: 'maro-' + opts.theme, automaticLayout: true, fontFamily: FONT, fontSize: opts.font, wordWrap: opts.wrap ? 'on' : 'off', renderWhitespace: opts.ws ? 'all' : 'selection',
      minimap: { enabled: opts.minimap }, lineNumbers: opts.lineNumbers ? 'on' : 'off', scrollBeyondLastLine: false, mouseWheelZoom: true, bracketPairColorization: { enabled: true }, smoothScrolling: true, cursorSmoothCaretAnimation: 'on',
      tabSize: 4, insertSpaces: true, detectIndentation: true, renderLineHighlight: 'all', fixedOverflowWidgets: true, padding: { top: 6 }, contextmenu: true, quickSuggestions: false, suggestOnTriggerCharacters: false, wordBasedSuggestions: 'off', parameterHints: { enabled: false } });
    const ed = E.ed;
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => save(E.cur));
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyMod.Shift | m.KeyCode.KeyS, () => saveAs(E.cur));
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyO, () => openLocal());
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyN, () => newFile());
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyW, () => closeFile(E.cur));
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Equal, () => fontStep(1));
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Minus, () => fontStep(-1));
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.PageDown, () => stepTab(1));
    ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.PageUp, () => stepTab(-1));
    ed.onDidChangeCursorPosition(updateStatus); ed.onDidChangeCursorSelection(updateStatus);
    ed.onDidChangeModelContent(() => { updateStatus(); const d = dirty(E.cur); if (E.cur && d !== E.cur._d) { E.cur._d = d; renderTabs(); } }); // rebuild the tab strip only when a file flips between saved and modified
    ed.onDidChangeModelOptions && ed.onDidChangeModelOptions(updateStatus);
    for (const f of E.files) if (!f.model) f.model = makeModel(f);
    if (E.cur) select(E.cur); else if (E.files.length) select(E.files[0]);
    syncEmpty();
  }

  // ---------- files ----------
  const dirty = f => !!f && (f.forceDirty || (f.model && f.model.getAlternativeVersionId() !== f.savedVer));
  const srcLabel = f => f.src.kind === 'remote' ? `${f.src.label}:${f.src.path}` : f.src.kind === 'local' ? f.src.path : 'Not saved yet';
  function makeModel(f) {
    const m = window.monaco, uri = m.Uri.from({ scheme: 'maro', path: '/' + f.id + '/' + f.name });
    const model = m.editor.createModel(f.text, C.langByName(f.name) || undefined, uri);
    const eol = f.eol || (f.src.kind === 'local' && ON_WIN ? 'CRLF' : 'LF');
    model.setEOL(eol === 'CRLF' ? m.editor.EndOfLineSequence.CRLF : m.editor.EndOfLineSequence.LF);
    f.savedVer = model.getAlternativeVersionId(); f.text = null; return model;
  }
  function addFile(name, src, bytes, mtime) {
    const det = bytes ? C.detect(bytes) : { enc: 'utf-8', binary: false };
    const text = bytes ? C.decode(bytes, det.enc) : '';
    const eo = C.eolOf(text);
    const f = { id: 'f' + (++E.seq), name, src, enc: det.enc, mtime: mtime == null ? null : mtime, raw: bytes && bytes.length < 20 * 1024 * 1024 ? bytes : null, text, eol: /[\r\n]/.test(text) ? eo.eol : null, mixed: eo.mixed, model: null, forceDirty: false };
    E.files.push(f);
    if (E.ed) f.model = makeModel(f);
    return f;
  }
  const sameSrc = (a, b) => a.kind === b.kind && (a.kind === 'local' ? a.path === b.path : a.kind === 'remote' && a.sid === b.sid && a.path === b.path);

  async function openRemote(t, rec, size) {
    const label = t.cfg.name || t.cfg.host || 'server', src = { kind: 'remote', sid: t.id, path: rec.path, label };
    await show();
    const have = E.files.find(f => sameSrc(f.src, src)); if (have) return select(have);
    if (size > WARN_BYTES && !confirm(`${rec.name} is ${fmtSize(size)}. Large files can make the editor slow. Open it anyway?`)) return;
    setStatus(`Opening ${rec.name} …`);
    const r = await api.edit.read(t.id, rec.path);
    if (!r.ok) { setStatus('Could not open ' + rec.name + ': ' + r.error); return alertBox('Could not open the file', r.error); }
    finishOpen(rec.name, src, r.data.data, r.data.mtime);
  }
  async function openLocal() {
    await show();
    const r = await api.edit.localOpen();
    if (!r.ok) return alertBox('Could not open the file', r.error);
    for (const f of r.data) openLocalFile(f);
  }
  async function openPaths(paths) {
    await show();
    const r = await api.edit.localDrop(paths);
    if (!r.ok) return alertBox('Could not open the file', r.error);
    for (const f of r.data) openLocalFile(f);
  }
  function openLocalFile(f) {
    const src = { kind: 'local', path: f.path }, have = E.files.find(x => sameSrc(x.src, src)); if (have) return select(have);
    if (f.size > WARN_BYTES && !confirm(`${f.name} is ${fmtSize(f.size)}. Large files can make the editor slow. Open it anyway?`)) return;
    finishOpen(f.name, src, f.data, f.mtime);
  }
  function finishOpen(name, src, bytes, mtime) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (C.detect(u8).binary && !confirm(`${name} looks like a binary file, not text. Opening it can show garbage and saving may damage it. Open it anyway?`)) return;
    const f = addFile(name, src, u8, mtime); select(f);
    if (f.mixed) setStatus(`${name}: mixed line endings, normalised to ${f.eol} (saving will keep that)`); else setStatus(`Opened ${name}`);
  }
  function newFile() { show().then(() => { const f = addFile('untitled-' + (++E.untitled) + '.txt', { kind: 'new' }, null, null); select(f); }); }

  function select(f) {
    if (!f) return;
    if (E.cur && E.ed && E.cur.model && E.cur !== f) E.cur.view = E.ed.saveViewState();
    E.cur = f;
    if (E.ed && f.model) { E.ed.setModel(f.model); if (f.view) E.ed.restoreViewState(f.view); E.ed.focus(); }
    renderTabs(); updateStatus(); syncEmpty();
  }
  function stepTab(d) { if (E.files.length < 2) return; select(E.files[(E.files.indexOf(E.cur) + d + E.files.length) % E.files.length]); }
  function syncEmpty() { if (!E.ui.empty) return; E.ui.empty.classList.toggle('hidden', E.files.length > 0); E.ui.host.classList.toggle('hidden', E.files.length === 0); }
  function renderTabs() {
    if (!E.ui.tabs) return;
    const box = E.ui.tabs; box.textContent = '';
    for (const f of E.files) {
      f._d = dirty(f);
      const t = el('div', 'mt-tab' + (f === E.cur ? ' on' : '') + (f._d ? ' mod' : '')); t.title = srcLabel(f);
      t.innerHTML = '<span class="mt-tn"></span><span class="mt-tx" title="Close (Ctrl+W)">✕</span>'; t.querySelector('.mt-tn').textContent = (dirty(f) ? '● ' : '') + f.name;
      t.onclick = e => { if (e.target.classList.contains('mt-tx')) closeFile(f); else select(f); };
      t.onauxclick = e => { if (e.button === 1) closeFile(f); };
      t.oncontextmenu = e => { e.preventDefault(); menu(e, [['Save', () => save(f)], ['Save As…', () => saveAs(f)], ['Copy path', () => api.clip.write(f.src.kind === 'remote' ? f.src.path : f.src.path || f.name)], ['Close', () => closeFile(f)], ['Close others', () => closeOthers(f)]]); };
      box.appendChild(t);
    }
    if (E.ws) E.ws.tab.querySelector('.t').textContent = 'MaroText' + (E.files.some(dirty) ? ' ●' : '');
    window.onbeforeunload = E.files.some(dirty) ? () => false : null; // main shows the "unsaved changes" question
  }
  function updateStatus() {
    const u = E.ui; if (!u.pos) return; const f = E.cur, ed = E.ed;
    if (!f || !ed || !f.model) { u.pos.textContent = ''; u.indent.textContent = ''; u.enc.textContent = ''; u.eol.textContent = ''; u.lang.textContent = ''; u.state.textContent = ''; u.src.textContent = ''; return; }
    const p = ed.getPosition() || { lineNumber: 1, column: 1 }, sel = ed.getSelection(), n = sel && !sel.isEmpty() ? ed.getModel().getValueInRange(sel).length : 0;
    u.pos.textContent = `Ln ${p.lineNumber}, Col ${p.column}` + (n ? `  (${n} selected)` : '');
    const o = f.model.getOptions(); u.indent.textContent = o.insertSpaces ? 'Spaces: ' + o.tabSize : 'Tab size: ' + o.tabSize;
    u.enc.textContent = C.label(f.enc); u.eol.textContent = f.model.getEOL() === '\r\n' ? 'CRLF' : 'LF';
    const lid = f.model.getLanguageId(), lang = window.monaco.languages.getLanguages().find(l => l.id === lid); u.lang.textContent = lang ? (lang.aliases && lang.aliases[0]) || lid : lid;
    u.state.textContent = dirty(f) ? 'Modified' : 'Saved'; u.state.classList.toggle('mod', dirty(f));
    u.src.textContent = srcLabel(f);
  }

  // ---------- saving ----------
  function prepare(f) { // optional tidy-ups applied just before writing
    const model = f.model, edits = [];
    if (opts.trim) for (let i = 1; i <= model.getLineCount(); i++) { const s = model.getLineContent(i), m = /[ \t]+$/.exec(s); if (m) edits.push({ range: new window.monaco.Range(i, s.length - m[0].length + 1, i, s.length + 1), text: '' }); }
    if (opts.finalNl) { const n = model.getLineCount(); if (model.getLineContent(n) !== '') edits.push({ range: new window.monaco.Range(n, model.getLineMaxColumn(n), n, model.getLineMaxColumn(n)), text: model.getEOL() }); }
    if (edits.length) model.pushEditOperations([], edits, () => null);
  }
  async function save(f) {
    if (!f || !f.model) return false;
    if (f.src.kind === 'new') return saveAs(f);
    prepare(f);
    const enc = await encodeFor(f); if (!enc) return false;
    return write(f, enc, f.mtime);
  }
  async function encodeFor(f) {
    const r = C.encode(f.model.getValue(), f.enc);
    if (r.lossy && !confirm(`Some characters in ${f.name} cannot be stored as ${C.label(f.enc)} and would become "?". Save anyway?\n\nCancel, then pick another encoding (UTF-8 keeps everything) by clicking the encoding in the status bar.`)) return null;
    return r.bytes;
  }
  async function write(f, bytes, expect) {
    let r;
    if (f.src.kind === 'remote') r = await api.edit.write(f.src.sid, f.src.path, bytes, expect);
    else r = await api.edit.localSave(f.src.path, bytes, expect);
    if (!r.ok && r.code === 'CHANGED') {
      const c = await dlg('File changed', `${f.name} was changed by someone or something else after you opened it. What do you want to do?`, ['Overwrite it', 'Reload it (lose my edits)', 'Save as…', 'Cancel']);
      if (c === 0) return write(f, bytes, null);
      if (c === 1) { await reload(f, true); return false; }
      if (c === 2) return saveAs(f);
      return false;
    }
    if (!r.ok) {
      const noConn = /not ready|closed|No such|not connected|ECONN|Not connected/i.test(r.error);
      setStatus('Save failed: ' + r.error);
      await alertBox('Could not save ' + f.name, r.error + (f.src.kind === 'remote' && noConn ? '\n\nThe connection may have dropped. Your edits are still here: reconnect the session and press Save, or use Save As to keep a copy on this computer.' : '\n\nYour edits are still here. Use Save As to keep a copy somewhere else.'));
      return false;
    }
    f.mtime = r.data.mtime == null ? null : r.data.mtime; f.savedVer = f.model.getAlternativeVersionId(); f.forceDirty = false;
    f.raw = bytes.length < 20 * 1024 * 1024 ? bytes : null; renderTabs(); updateStatus(); setStatus(`Saved ${f.name}` + (f.src.kind === 'remote' ? ' on ' + f.src.label : ''));
    return true;
  }
  function targets() { // file browsers this editor can save into
    const out = [];
    for (const t of tabs.values()) { const ok = t.live && (['ftp', 's3'].includes(t.cfg.type) || (t.cfg.type === 'ssh' && t.cwd && t.cwd !== '.')); if (ok) out.push(t); }
    return out;
  }
  async function saveAs(f) {
    if (!f || !f.model) return false;
    const opts2 = [['This computer…', 'local']]; for (const t of targets()) opts2.push([`On ${t.cfg.name || t.cfg.host} (server)…`, t]);
    let dest = 'local';
    if (opts2.length > 1) { const i = await pickList('Save to', opts2.map(o => o[0])); if (i == null) return false; dest = opts2[i][1]; }
    prepare(f);
    const bytes = await encodeFor(f); if (!bytes) return false;
    if (dest === 'local') {
      const r = await api.edit.localSaveAs(f.name, bytes);
      if (!r.ok) { await alertBox('Could not save', r.error); return false; }
      if (r.data.canceled) return false;
      return rebind(f, { kind: 'local', path: r.data.path }, r.data.name, r.data.mtime, bytes);
    }
    const dir = dest.cwd && dest.cwd !== '.' ? dest.cwd : '/';
    const path = await ask('Save on ' + (dest.cfg.name || dest.cfg.host) + ' as (full path):', join(dir, f.name)); if (!path) return false;
    const w = await api.edit.write(dest.id, path, bytes, null);
    if (!w.ok) { await alertBox('Could not save', w.error); return false; }
    return rebind(f, { kind: 'remote', sid: dest.id, path, label: dest.cfg.name || dest.cfg.host }, path.split('/').pop() || f.name, w.data.mtime, bytes);
  }
  function rebind(f, src, name, mtime, bytes) {
    f.src = src; f.name = name; f.mtime = mtime == null ? null : mtime; f.savedVer = f.model.getAlternativeVersionId(); f.forceDirty = false; f.raw = bytes;
    const lang = C.langByName(name); if (lang && f.model.getLanguageId() === 'plaintext') window.monaco.editor.setModelLanguage(f.model, lang);
    renderTabs(); updateStatus(); setStatus('Saved ' + name); return true;
  }
  async function reload(f, force) {
    if (!f || f.src.kind === 'new') return;
    if (!force && dirty(f) && !confirm(`Discard your changes to ${f.name} and read it again?`)) return;
    const r = f.src.kind === 'remote' ? await api.edit.read(f.src.sid, f.src.path) : await api.edit.localRead(f.src.path);
    if (!r.ok) return alertBox('Could not reload', r.error);
    const bytes = r.data.data instanceof Uint8Array ? r.data.data : new Uint8Array(r.data.data);
    f.enc = C.detect(bytes).enc; f.raw = bytes; f.mtime = r.data.mtime == null ? null : r.data.mtime; f.forceDirty = false;
    f.model.setValue(C.decode(bytes, f.enc)); f.savedVer = f.model.getAlternativeVersionId(); renderTabs(); updateStatus(); setStatus('Reloaded ' + f.name);
  }

  // ---------- closing ----------
  async function closeFile(f) {
    if (!f) return true;
    if (dirty(f)) {
      const c = await dlg('Unsaved changes', `Save your changes to ${f.name} before closing?`, ['Save', "Don't save", 'Cancel']);
      if (c === 0) { if (!(await save(f))) return false; } else if (c !== 1) return false;
    }
    const i = E.files.indexOf(f); E.files.splice(i, 1);
    if (E.cur === f) { E.cur = E.files[Math.min(i, E.files.length - 1)] || null; if (E.ed) E.ed.setModel(E.cur ? E.cur.model : null); if (E.cur && E.cur.view && E.ed) E.ed.restoreViewState(E.cur.view); }
    if (f.model) f.model.dispose();
    renderTabs(); updateStatus(); syncEmpty(); return true;
  }
  async function closeOthers(keep) { for (const f of [...E.files]) if (f !== keep) if (!(await closeFile(f))) return; }
  async function closeAll() { for (const f of [...E.files]) if (!(await closeFile(f))) return false; return true; }
  function removed() { if (E.ed) { try { E.ed.dispose(); } catch {} } E.ed = null; E.ws = null; E.root = null; E.ui = {}; E.files.forEach(f => { try { f.model && f.model.dispose(); } catch {} }); E.files = []; E.cur = null; E.untitled = 0; window.onbeforeunload = null; }

  // ---------- dialogs ----------
  function dlg(title, message, buttons) {
    return new Promise(res => {
      const d = E.ui.dlg; if (!d) return res(buttons.length - 1);
      d.querySelector('.mt-dlgt').textContent = title; d.querySelector('.mt-dlgm').textContent = message;
      const b = d.querySelector('.mt-dlgb'); b.textContent = '';
      const done = i => { d.classList.add('hidden'); document.removeEventListener('keydown', key, true); res(i); };
      const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(buttons.length - 1); } };
      buttons.forEach((label, i) => { const x = el('button', i === 0 ? 'primary' : ''); x.textContent = label; x.onclick = () => done(i); b.appendChild(x); });
      d.classList.remove('hidden'); document.addEventListener('keydown', key, true); b.firstChild.focus();
    });
  }
  const alertBox = (title, message) => E.ui.dlg ? dlg(title, message, ['OK']) : Promise.resolve(alert(title + '\n\n' + message));
  function pickList(title, labels) { // small searchable list; resolves with the index or null
    return new Promise(res => {
      const p = E.ui.pick, inp = p.querySelector('input'), list = p.querySelector('.mt-picklist'); p.querySelector('.mt-pickt').textContent = title; inp.value = '';
      let shown = [];
      const done = v => { p.classList.add('hidden'); inp.onkeydown = inp.oninput = null; p.onmousedown = null; res(v); };
      const render = () => {
        const f = inp.value.trim().toLowerCase(); list.textContent = ''; shown = [];
        labels.forEach((l, i) => { if (!f || l.toLowerCase().includes(f)) shown.push(i); });
        shown.slice(0, 200).forEach((i, n) => { const d = el('div', n === 0 ? 'on' : ''); d.textContent = labels[i]; d.onclick = () => done(i); list.appendChild(d); });
      };
      inp.oninput = render; inp.onkeydown = e => { if (e.key === 'Enter' && shown.length) done(shown[0]); if (e.key === 'Escape') done(null); };
      p.onmousedown = e => { if (e.target === p) done(null); };
      render(); p.classList.remove('hidden'); inp.focus();
    });
  }

  // ---------- toolbar, status bar, options ----------
  function fontStep(d) { opts.font = Math.max(8, Math.min(40, opts.font + d)); persist(); if (E.ed) E.ed.updateOptions({ fontSize: opts.font }); }
  function applyOpts() { if (!E.ed) return; E.ed.updateOptions({ wordWrap: opts.wrap ? 'on' : 'off', renderWhitespace: opts.ws ? 'all' : 'selection', minimap: { enabled: opts.minimap }, lineNumbers: opts.lineNumbers ? 'on' : 'off', fontSize: opts.font }); window.monaco.editor.setTheme('maro-' + opts.theme); persist(); }
  const run = id => { if (E.ed) { E.ed.focus(); const a = E.ed.getAction(id); if (a) a.run(); } };
  function act(a, e) {
    const ed = E.ed, f = E.cur;
    if (a === 'new') newFile(); else if (a === 'open') openLocal(); else if (a === 'save') save(f); else if (a === 'saveas') saveAs(f);
    else if (a === 'saveall') (async () => { for (const x of [...E.files]) if (dirty(x)) if (!(await save(x))) return; })();
    else if (a === 'undo' && ed) { ed.focus(); ed.trigger('maro', 'undo', null); } else if (a === 'redo' && ed) { ed.focus(); ed.trigger('maro', 'redo', null); }
    else if (a === 'find') run('actions.find'); else if (a === 'replace') run('editor.action.startFindReplace'); else if (a === 'goto') run('editor.action.gotoLine');
    else if (a === 'wrap') { opts.wrap = !opts.wrap; applyOpts(); }
    else if (a === 'reload') reload(f); else if (a === 'fm') fontStep(-1); else if (a === 'fp') fontStep(1);
    else if (a === 'opts') {
      const tick = on => (on ? '✓ ' : '    ');
      menu(e, [[tick(opts.wrap) + 'Word wrap', () => { opts.wrap = !opts.wrap; applyOpts(); }], [tick(opts.ws) + 'Show whitespace', () => { opts.ws = !opts.ws; applyOpts(); }],
        [tick(opts.minimap) + 'Minimap', () => { opts.minimap = !opts.minimap; applyOpts(); }], [tick(opts.lineNumbers) + 'Line numbers', () => { opts.lineNumbers = !opts.lineNumbers; applyOpts(); }],
        [tick(opts.trim) + 'Trim trailing spaces on save', () => { opts.trim = !opts.trim; persist(); }], [tick(opts.finalNl) + 'End files with a newline on save', () => { opts.finalNl = !opts.finalNl; persist(); }],
        [opts.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', () => { opts.theme = opts.theme === 'dark' ? 'light' : 'dark'; applyOpts(); }],
        ['Command palette (F1)', () => run('editor.action.quickCommand')], ['Reset text size', () => { opts.font = DEF.font; applyOpts(); }]]);
    }
  }
  async function statusClick(s, e) {
    const f = E.cur; if (!f || !f.model) return;
    if (s === 'pos') run('editor.action.gotoLine');
    else if (s === 'eol') menu(e, [['LF (Unix)', () => setEol(f, 'LF')], ['CRLF (Windows)', () => setEol(f, 'CRLF')]]);
    else if (s === 'enc') menu(e, [...C.ENCODINGS.map(x => [`Reopen with ${x.label}`, () => reopenAs(f, x.id)]), ...C.ENCODINGS.map(x => [`Save as ${x.label}`, () => { f.enc = x.id; f.forceDirty = true; renderTabs(); updateStatus(); }])]);
    else if (s === 'indent') menu(e, [['Indent with spaces: 2', () => indent(f, true, 2)], ['Indent with spaces: 4', () => indent(f, true, 4)], ['Indent with spaces: 8', () => indent(f, true, 8)], ['Indent with tabs (size 4)', () => indent(f, false, 4)], ['Indent with tabs (size 8)', () => indent(f, false, 8)], ['Convert indentation to spaces', () => run('editor.action.indentationToSpaces')], ['Convert indentation to tabs', () => run('editor.action.indentationToTabs')]]);
    else if (s === 'lang') {
      const langs = window.monaco.languages.getLanguages().slice().sort((a, b) => ((a.aliases && a.aliases[0]) || a.id).localeCompare((b.aliases && b.aliases[0]) || b.id));
      const i = await pickList('Language mode', langs.map(l => (l.aliases && l.aliases[0]) || l.id)); if (i != null) { window.monaco.editor.setModelLanguage(f.model, langs[i].id); updateStatus(); }
    }
  }
  function setEol(f, eol) { const m = window.monaco; f.model.setEOL(eol === 'CRLF' ? m.editor.EndOfLineSequence.CRLF : m.editor.EndOfLineSequence.LF); f.forceDirty = true; renderTabs(); updateStatus(); }
  function indent(f, spaces, size) { f.model.updateOptions({ insertSpaces: spaces, tabSize: size, indentSize: size }); updateStatus(); }
  function reopenAs(f, enc) {
    if (!f.raw) return alertBox('Cannot reopen', 'This file is too large to keep the original bytes for re-decoding. Close it and open it again.');
    if (dirty(f) && !confirm('Reopening with another encoding discards your unsaved changes. Continue?')) return;
    f.enc = enc; f.model.setValue(C.decode(f.raw, enc)); f.savedVer = f.model.getAlternativeVersionId(); f.forceDirty = false; renderTabs(); updateStatus(); setStatus(`${f.name} reopened as ${C.label(enc)}`);
  }

  window.MaroText = { show, openRemote, openLocal, openPaths, newFile, closeAll, removed, hasDirty: () => E.files.some(dirty), isOpen: () => !!E.ws };
})();
