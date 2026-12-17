// "Follow terminal folder" keeps working after "su -" (a root shell): the login user cannot read root's shell folder on the server, so the panel
// follows the prompt title instead; titles from other machines are ignored; back at the login user the server-side check takes over again.
//   node tools/qa/rootfollow-test.js <exe> [app dir]      (needs the Docker ssh1 server on 127.0.0.1:2222 whose root password is "rootpw")
const { App, Suite, sleep } = require('./lib'); const SV = require('./servers');
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('Follow terminal folder as root'); const J = JSON.stringify;
(async () => {
  const A = new App(exe, extra); await A.start(); const M = A.main;
  await M.waitFor("typeof connect === 'function' && typeof tabs.keys === 'function'", 30000);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const cfg = { type: 'ssh', name: 'rootfollow', host: SV.cfg.ssh1.host, port: SV.cfg.ssh1.port, username: SV.cfg.user, password: SV.cfg.pass, authType: 'password', autoReconnect: false };
  const id = await M.ev(`(async () => { const b = new Set(tabs.keys()); window.__p = connect(${J(cfg)}); await new Promise(r => setTimeout(r, 150)); return [...tabs.keys()].find(k => !b.has(k)); })()`);
  S.ok('ssh connects', await M.waitFor(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`, 25000));
  const type = async text => { await M.ev(`if (activeId !== ${J(id)}) activate(${J(id)}); tabs.get(${J(id)}).term.focus()`); await sleep(60); await M.type(text); await M.enter(); };
  const cwd = () => M.ev(`tabs.get(${J(id)}).cwd`);
  const at = (p, ms = 12000) => M.waitFor(`tabs.get(${J(id)}).cwd === ${J(p)}`, ms);
  await M.waitFor(`tabs.get(${J(id)}).cwd !== '.'`, 15000); await sleep(1500);
  S.section('as the login user');
  await type('cd /var/log'); S.ok('follows cd as the login user', await at('/var/log'), await cwd());
  S.section('after su -');
  await type('su -'); await sleep(1200); await type('rootpw'); await sleep(1500);
  await type('cd /etc'); S.ok('follows cd in the root shell', await at('/etc'), await cwd());
  await type('cd /var/lib'); S.ok('...and the next one', await at('/var/lib'), await cwd());
  await type("mkdir -p '/tmp/with space' && cd '/tmp/with space'"); S.ok('...also a folder with a space', await at('/tmp/with space'), await cwd());
  await type('cd'); // /root: the panel is logged in as the login user, so the server refuses to list it; the refusal must be shown and the panel left where it was
  S.ok('cd to /root (title says ~) is attempted: the refusal is shown, the panel stays put', await M.waitFor(`/permission|denied|SFTP:/i.test(document.getElementById('stext').textContent)`, 8000) && (await cwd()) === '/tmp/with space', await M.ev(`document.getElementById('stext').textContent`));
  S.section('titles that must be ignored');
  await type('cd /usr'); await at('/usr');
  await M.ev(`tabs.get(${J(id)}).term.write('\\x1b]0;root@some-other-machine: /opt\\x07'); 1`); await sleep(1500);
  S.ok('a title from another machine does not move the panel', (await cwd()) === '/usr', await cwd());
  await M.ev(`tabs.get(${J(id)}).term.write('\\x1b]0;just a title /opt\\x07'); 1`); await sleep(800);
  S.ok('a title that is not user@host: folder does not move it', (await cwd()) === '/usr', await cwd());
  S.section('back to the login user');
  await type('exit'); await sleep(1500);
  await type('cd /tmp'); S.ok('follows again after leaving the root shell', await at('/tmp'), await cwd());
  S.ok('no uncaught page errors', A.problems.length === 0, A.problems.join(' | '));
  S.summary(); await A.stop(); process.exit(S.fail ? 1 : 0);
})();
