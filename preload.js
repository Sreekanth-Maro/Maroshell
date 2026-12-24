const { contextBridge, ipcRenderer, webUtils } = require('electron');
const inv = (c, ...a) => ipcRenderer.invoke(c, ...a);
const on = (c, cb) => ipcRenderer.on(c, (_e, ...a) => cb(...a));
// Paths of dropped / picked File objects. Only real files the user dropped or chose have a path, so the page can never ask for an arbitrary path.
const pathsOf = files => [...(files || [])].map(f => { try { return webUtils.getPathForFile(f); } catch { return ''; } }).filter(Boolean);

contextBridge.exposeInMainWorld('api', {
  sessions: { list: () => inv('sessions:list'), save: s => inv('sessions:save', s), del: ids => inv('sessions:delete', ids), export: () => inv('sessions:export'), import: () => inv('sessions:import'), importFrom: kind => inv('sessions:import-from', kind) },
  vault: { status: () => inv('vault:status'), enable: (pw, remember) => inv('vault:enable', pw, !!remember), unlock: (pw, remember) => inv('vault:unlock', pw, !!remember), remember: on => inv('vault:remember', !!on), lock: () => inv('vault:lock'), change: (o, n) => inv('vault:change', o, n), disable: pw => inv('vault:disable', pw) },
  keys: { generate: o => inv('keys:generate', o), install: (tabId, pub) => inv('keys:install', tabId, pub) },
  macros: { load: () => inv('macros:load'), save: l => inv('macros:save', l) },
  clip: { read: () => inv('clip:read'), write: t => ipcRenderer.send('clip:write', t) },
  pickKey: () => inv('dlg:openKey'),
  rdp: { installFreerdp: () => inv('rdp:install-freerdp'), start: (id, cfg, rect) => inv('rdp:start', id, cfg, rect), cmd: (id, o) => ipcRenderer.send('rdp:cmd', id, o), close: id => ipcRenderer.send('rdp:close', id), onEvent: cb => on('rdp:event', cb) },
  shells: () => inv('local:shells'),
  version: () => inv('app:version'),
  platform: process.platform,
  secure: () => inv('secure:info'),
  cwd: { set: (id, on) => ipcRenderer.send('cwd:set', id, !!on), onData: cb => on('cwd:data', cb) },
  mon: { start: (id, cfg) => ipcRenderer.send('mon:start', id, cfg), stop: id => ipcRenderer.send('mon:stop', id), set: (id, on) => ipcRenderer.send('mon:set', id, !!on), onData: cb => on('mon:data', cb) },
  openLink: u => inv('link:open', u),
  update: { check: () => inv('update:check'), open: u => inv('update:open', u), install: () => inv('update:install'), onProgress: cb => on('update:progress', cb) },
  onAppError: cb => on('app:error', cb), showErrorLog: () => inv('errlog:show'),
  log: { start: (id, name) => inv('log:start', id, name), append: (id, t) => ipcRenderer.send('log:append', id, t), stop: id => ipcRenderer.send('log:stop', id), openFolder: () => inv('log:openFolder') },
  serialList: () => inv('serial:list'),
  vncOpen: (h, p) => inv('vnc:open', h, p),
  check: targets => inv('net:check', targets),
  forgetHost: (h, p) => inv('hosts:forget', h, p),
  ssh: {
    connect: (id, cfg) => inv('ssh:connect', id, cfg),
    write: (id, d) => ipcRenderer.send('ssh:write', id, d),
    resize: (id, c, r) => ipcRenderer.send('ssh:resize', id, c, r),
    close: id => ipcRenderer.send('ssh:close', id),
    onData: cb => on('ssh:data', cb), onClosed: cb => on('ssh:closed', cb), onSftpReady: cb => on('sftp:ready', cb)
  },
  edit: {
    open: it => inv('edit:open', it), openWindow: () => inv('edit:window'), targets: () => inv('edit:targets'),
    ready: () => ipcRenderer.send('editor:ready'), onOpen: cb => on('editor:open', cb), onCloseRequest: cb => on('editor:close-request', cb), closeReply: ok => ipcRenderer.send('editor:close-reply', !!ok),
    read: (id, p) => inv('edit:read', id, p), write: (id, p, buf, expect) => inv('edit:write', id, p, buf, expect),
    localOpen: () => inv('edit:local-open'), localDropFiles: files => inv('edit:local-drop', pathsOf(files)), localRead: p => inv('edit:local-read', p),
    localSave: (p, buf, expect) => inv('edit:local-save', p, buf, expect), localSaveAs: (name, buf) => inv('edit:local-saveas', name, buf)
  },
  xfer: { cancel: id => inv('xfer:cancel', id), list: () => inv('xfer:list'), clear: () => inv('xfer:clear'), onUpdate: cb => on('xfer:update', cb) },
  sftp: {
    list: (id, d) => inv('sftp:list', id, d), mkdir: (id, d) => inv('sftp:mkdir', id, d),
    rename: (id, a, b) => inv('sftp:rename', id, a, b), del: (id, p, d) => inv('sftp:delete', id, p, d),
    download: (id, items, quick) => inv('sftp:download', id, items, !!quick), upload: (id, dir) => inv('sftp:upload', id, dir), uploadFiles: (id, dir, files) => inv('sftp:upload', id, dir, pathsOf(files))
  }
});
