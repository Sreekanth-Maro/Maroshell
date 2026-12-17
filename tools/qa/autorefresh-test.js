// The SFTP panel refreshes on its own: files created or deleted elsewhere (here: a second SSH connection) show up without pressing refresh,
// selection and scroll survive a refresh, and nothing refreshes while the panel is folded away.
//   node tools/qa/autorefresh-test.js <exe> [app dir]      (needs the Docker ssh1 server on 127.0.0.1:2222)
const { App, Suite, sleep } = require('./lib'); const SV = require('./servers');
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('SFTP panel auto refresh'); const J = JSON.stringify;
(async () => {
  const A = new App(exe, extra); await A.start(); const M = A.main;
  await M.waitFor("typeof connect === 'function' && typeof tabs.keys === 'function'", 30000);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const cfg = { type: 'ssh', name: 'autoref', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false };
  await SV.sh('rm -rf ~/ar && mkdir -p ~/ar && echo a > ~/ar/one.txt && echo b > ~/ar/two.txt');
  const id = await M.ev(`(async () => { const b = new Set(tabs.keys()); window.__p = connect(${J(cfg)}); await new Promise(r => setTimeout(r, 150)); return [...tabs.keys()].find(k => !b.has(k)); })()`);
  S.ok('ssh connects', await M.waitFor(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`, 25000));
  await M.waitFor(`tabs.get(${J(id)}).cwd !== '.'`, 15000);
  const rows = () => M.ev(`JSON.stringify([...tabs.get(${J(id)}).sftpEl.querySelectorAll('.f .n')].map(n => n.textContent))`).then(x => JSON.parse(x || '[]'));
  const until = async (pred, ms) => { const t0 = Date.now(); let r = []; while (Date.now() - t0 < ms) { r = await rows(); if (pred(r)) return { r, ms: Date.now() - t0 }; await sleep(200); } return { r, ms: -1 }; };
  await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/ar'); 1`);
  S.ok('the folder is listed', (await until(r => r.includes('one.txt'), 8000)).ms >= 0);
  S.section('files appear and disappear on their own');
  await SV.sh('echo c > ~/ar/new-file.txt');
  let u = await until(r => r.includes('new-file.txt'), 10000); S.ok('a file created elsewhere appears without refresh', u.ms >= 0, u.ms + ' ms ' + J(u.r));
  S.ok('...within about 3 seconds', u.ms >= 0 && u.ms < 3500, u.ms + ' ms');
  await SV.sh('mkdir ~/ar/newdir');
  u = await until(r => r.includes('newdir'), 10000); S.ok('a new folder appears', u.ms >= 0);
  await SV.sh('rm ~/ar/two.txt');
  u = await until(r => !r.includes('two.txt'), 10000); S.ok('a file deleted elsewhere disappears', u.ms >= 0, J(u.r));
  await SV.sh('echo more-data-here >> ~/ar/one.txt');
  S.ok('a file that grows shows its new size', await M.waitFor(`(() => { const r = [...tabs.get(${J(id)}).sftpEl.querySelectorAll('.f')].find(x => x.querySelector('.n').textContent === 'one.txt'); return !!r && r.querySelector('.s').textContent !== ''; })()`, 8000));
  S.section('what a refresh must not disturb');
  await M.ev(`[...tabs.get(${J(id)}).sftpEl.querySelectorAll('.f')].find(x => x.querySelector('.n').textContent === 'one.txt').click(); 1`);
  await SV.sh('echo d > ~/ar/zz.txt');
  await until(r => r.includes('zz.txt'), 10000);
  S.ok('the selected file stays selected after a refresh', await M.ev(`tabs.get(${J(id)}).sel.length === 1 && tabs.get(${J(id)}).sel[0].name === 'one.txt' && !![...tabs.get(${J(id)}).sftpEl.querySelectorAll('.f.sel')].length`));
  const m0 = await M.ev(`(() => { const f = tabs.get(${J(id)}).sftpEl.querySelector('.files'); window.__mark = f.firstElementChild; return 1; })()`);
  await sleep(5000);
  S.ok('an unchanged folder is not redrawn', await M.ev(`tabs.get(${J(id)}).sftpEl.querySelector('.files').firstElementChild === window.__mark`));
  S.section('only when shown');
  await M.ev(`tabs.get(${J(id)}).sftpEl.classList.add('collapsed'); 1`);
  await SV.sh('echo e > ~/ar/hidden-panel.txt'); await sleep(5000);
  S.ok('a folded-away panel is left alone', !(await rows()).includes('hidden-panel.txt'));
  await M.ev(`tabs.get(${J(id)}).sftpEl.classList.remove('collapsed'); 1`);
  S.ok('it catches up once shown again', (await until(r => r.includes('hidden-panel.txt'), 10000)).ms >= 0);
  S.section('manual navigation still wins');
  await M.ev(`sftpGo(tabs.get(${J(id)}), '/home/tester/ar/newdir'); 1`); await sleep(3500);
  S.ok('the panel stays in the folder you opened (not pulled back by a refresh)', (await M.ev(`tabs.get(${J(id)}).cwd`)) === '/home/tester/ar/newdir');
  S.ok('no uncaught page errors', A.problems.length === 0, A.problems.join(' | '));
  await SV.sh('rm -rf ~/ar'); S.summary(); await A.stop(); process.exit(S.fail ? 1 : 0);
})();
