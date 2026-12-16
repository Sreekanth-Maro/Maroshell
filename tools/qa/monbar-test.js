// The remote-monitoring bar lives in the tab row (right side), not in its own row under the session.
//   node tools/qa/monbar-test.js <exe> [app dir]      (needs the Docker ssh1 server on 127.0.0.1:2222)
const fs = require('fs'), os = require('os'), path = require('path');
const { App, Suite, sleep } = require('./lib'); const SV = require('./servers');
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('Monitoring bar placement'); const J = JSON.stringify;
(async () => {
  const A = new App(exe, extra); await A.start(); const M = A.main;
  await M.waitFor("typeof connect === 'function' && typeof tabs.keys === 'function'", 30000);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const open = cfg => M.ev(`(async () => { const b = new Set(tabs.keys()); window.__p = connect(${J(cfg)}); await new Promise(r => setTimeout(r, 150)); return [...tabs.keys()].find(k => !b.has(k)); })()`);
  const ssh = n => ({ type: 'ssh', name: n, host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false });
  const vis = () => M.ev(`[...document.querySelectorAll('#monSlot .mon')].filter(m => m.offsetParent && !m.classList.contains('hidden')).length`);
  S.section('bar placement');
  const a = await open(ssh('mon-a')); S.ok('ssh connects', await M.waitFor(`!!(tabs.get(${J(a)}) && tabs.get(${J(a)}).live)`, 25000));
  S.ok('stats appear in the tab row', await M.waitFor(`(() => { const m = document.querySelector('#monSlot .mon.cur'); return !!m && m.offsetParent !== null && /CPU/.test(m.textContent); })()`, 25000), await M.ev(`document.getElementById('monSlot').innerText`));
  S.ok('no monitoring row left under the session', await M.ev(`document.querySelectorAll('.leaf .mon').length === 0`));
  const g = await M.ev(`(() => { const r = e => document.querySelector(e).getBoundingClientRect(); const slot = r('#monSlot'), tabs_ = r('#tabs'), row = r('#tabrow'), leaf = r('.leaf'), panes = r('#panes'); return { slotTop: slot.top, rowTop: row.top, rowH: row.height, tabsH: tabs_.height, leafBottom: leaf.bottom, panesBottom: panes.bottom, slotRight: slot.right, rowRight: row.right }; })()`);
  S.ok('the bar sits inside the tab row, on its right', g && g.slotTop >= g.rowTop - 1 && g.slotRight <= g.rowRight + 1, J(g));
  S.ok('the tab row did not grow (one line)', g && g.rowH <= 40, 'height ' + (g && g.rowH));
  S.ok('the session now reaches the bottom of the pane area (the freed row)', g && Math.abs(g.leafBottom - g.panesBottom) < 3, J(g));
  S.section('focus / tabs / panes');
  const l = await open({ type: 'local', name: 'plain' }); await sleep(1500);
  S.ok('a tab without monitoring shows no stats', (await vis()) === 0, await M.ev(`document.getElementById('monSlot').innerText`));
  await M.ev(`activate(${J(a)}); 1`); await sleep(400);
  S.ok('switching back shows the ssh stats again', (await vis()) === 1);
  const b = await open(ssh('mon-b')); await M.waitFor(`!!(tabs.get(${J(b)}) && tabs.get(${J(b)}).live)`, 25000); await sleep(4000);
  S.ok('two ssh tabs: only the active one shows its stats', (await vis()) === 1 && await M.ev(`document.querySelectorAll('#monSlot .mon').length === 2`));
  fs.mkdirSync(path.join(__dirname, '..', '..', 'qa-results'), { recursive: true }); await M.shot(path.join(__dirname, '..', '..', 'qa-results', 'monbar.png'));
  await M.ev(`closeTab(${J(b)}); 1`); await sleep(500);
  S.ok('closing a session removes its stats', await M.ev(`document.querySelectorAll('#monSlot .mon').length === 1`));
  S.section('toggle');
  await M.ev(`activate(${J(a)}); 1`); await sleep(400);
  await M.ev(`document.getElementById('btnMon').click(); 1`); await sleep(1200);
  S.ok('turning monitoring off hides the bar', (await vis()) === 0);
  await M.ev(`document.getElementById('btnMon').click(); 1`);
  S.ok('turning it on brings it back', await M.waitFor(`document.querySelectorAll('#monSlot .mon.cur:not(.hidden)').length === 1`, 20000));
  S.ok('no uncaught page errors', A.problems.length === 0, A.problems.join(' | '));
  S.summary(); await A.stop(); process.exit(S.fail ? 1 : 0);
})();
