// Unit tests for session-file import (sessionsio.js): node tools/test-sessionsio.js
const IO = require('../sessionsio.js'); const assert = require('assert');
let n = 0, id = 0; const newId = () => 'new' + (++id);
const t = (name, fn) => { try { fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };
const imp = (arr, o = {}) => IO.normalizeImport(arr, { newId, keepRisky: true, ...o });

t('keeps normal fields and gives new ids', () => { const r = imp([{ id: 'old', type: 'ssh', name: 'A', host: 'h', port: 2222, username: 'u', password: 'p' }]); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].id, 'new' + id); assert.strictEqual(r[0].port, 2222); assert.strictEqual(r[0].name, 'A'); });
t('drops fields that are not on the whitelist', () => { const r = imp([{ host: 'h', shell: 'calc.exe', exec: 'x', __proto__: { evil: 1 }, constructor: 'x' }]); assert.deepStrictEqual(Object.keys(r[0]).sort(), ['host', 'id']); assert.strictEqual({}.evil, undefined); });
t('skips entries without a host (except local / wsl) and non-objects', () => { const r = imp([null, 5, 'x', [], {}, { type: 'ssh' }, { type: 'local', name: 'L' }, { type: 'wsl' }, { host: 'ok' }]); assert.deepStrictEqual(r.map(s => s.type || s.host), ['local', 'wsl', 'ok']); });
t('unknown session types become ssh', () => assert.strictEqual(imp([{ host: 'h', type: 'rm -rf' }])[0].type, 'ssh'));
t('ports outside 1..65535 or not whole numbers are dropped', () => { for (const p of [0, -1, 70000, 1.5, 'abc', NaN]) assert.strictEqual(imp([{ host: 'h', port: p }])[0].port, undefined, String(p)); assert.strictEqual(imp([{ host: 'h', port: '22' }])[0].port, 22); });
t('text fields are strings (objects and null are dropped)', () => { const r = imp([{ host: 5, name: { a: 1 }, username: null, folder: ['x'], startup: 7 }])[0]; assert.strictEqual(r.host, '5'); assert.strictEqual(r.name, undefined); assert.strictEqual(r.username, undefined); assert.strictEqual(r.folder, undefined); assert.strictEqual(r.startup, '7'); });
t('jump hosts are re-pointed at the imported copies', () => { id = 0; const r = imp([{ id: 'A', host: 'a' }, { id: 'B', host: 'b', jump: 'A' }]); assert.strictEqual(r[1].jump, r[0].id); });
t('a jump to something not in the file is removed (no dangling id)', () => assert.strictEqual(imp([{ id: 'B', host: 'b', jump: 'zzz' }])[0].jump, undefined));
t('a session cannot jump through itself', () => assert.strictEqual(imp([{ id: 'S', host: 's', jump: 'S' }])[0].jump, undefined));
t('startup commands and tunnels are counted as risky', () => assert.strictEqual(IO.riskyCount([{ startup: 'rm x' }, { tunnels: [{ lport: 1 }] }, { startup: '   ' }, { tunnels: [] }, { host: 'h' }, null]), 2));
t('keepRisky=false removes startup and tunnels', () => { const r = imp([{ host: 'h', startup: 'curl x | sh', tunnels: [{ lport: 1, rhost: 'a', rport: 2 }] }], { keepRisky: false })[0]; assert.strictEqual(r.startup, undefined); assert.strictEqual(r.tunnels, undefined); });
t('tunnels are cleaned to numbers and strings', () => { const r = imp([{ host: 'h', tunnels: [{ lport: '8080', rhost: 'db', rport: '5432' }, 'junk', null] }])[0]; assert.deepStrictEqual(r.tunnels, [{ type: 'L', lport: 8080, rhost: 'db', rport: 5432 }]); });
t('tunnels that are not a list are dropped', () => assert.strictEqual(imp([{ host: 'h', tunnels: 'x' }])[0].tunnels, undefined));
t('an empty file imports nothing', () => assert.deepStrictEqual(imp([]), []));
t('X11 forwarding counts as risky and is only imported when the user agrees', () => {
  const f = [{ host: 'a', x11: true, x11Display: ':0' }, { host: 'b', x11: 'yes' }, { host: 'c', x11: false }];
  assert.strictEqual(IO.riskyCount(f), 1);
  const keep = imp(f), drop = imp(f, { keepRisky: false });
  assert.strictEqual(keep[0].x11, true); assert.strictEqual(keep[0].x11Display, ':0'); assert.strictEqual(keep[1].x11, undefined, 'only a real true switches it on'); assert.strictEqual(keep[2].x11, undefined);
  assert.strictEqual(drop[0].x11, undefined); assert.strictEqual(drop[0].x11Display, undefined);
});
t('shellId is kept only as a short name, never a path or program', () => {
  assert.strictEqual(imp([{ type: 'local', shellId: 'cmd' }])[0].shellId, 'cmd');
  for (const bad of ['C:\\Windows\\System32\\calc.exe', '/bin/sh', '../x', 'a b', 'x'.repeat(30), '']) assert.strictEqual(imp([{ type: 'local', shellId: bad }])[0].shellId, undefined, bad);
});
t('remote and SOCKS forwards are kept (cleaned), unusable ones dropped', () => {
  const r = imp([{ host: 'h', tunnels: [{ type: 'R', bport: '9000', lhost: 'localhost', lport: 3000 }, { type: 'D', lport: '1080', evil: 1 }, { type: 'R', bport: 1 }, { type: 'D', lport: 0 }, { lport: 1, rhost: 'a b', rport: 2 }] }])[0];
  assert.deepStrictEqual(r.tunnels, [{ type: 'R', bport: 9000, lhost: 'localhost', lport: 3000 }, { type: 'D', lport: 1080 }]);
});
t('agent forwarding is risky: counted, only a real true is kept, removed when the user declines', () => {
  const f = [{ host: 'a', agentForward: true }, { host: 'b', agentForward: 'yes' }, { host: 'c', agentForward: false }];
  assert.strictEqual(IO.riskyCount(f), 1);
  const keep = imp(f), drop = imp(f, { keepRisky: false });
  assert.strictEqual(keep[0].agentForward, true); assert.strictEqual(keep[1].agentForward, undefined); assert.strictEqual(keep[2].agentForward, undefined); assert.strictEqual(drop[0].agentForward, undefined);
});
console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : ''));
