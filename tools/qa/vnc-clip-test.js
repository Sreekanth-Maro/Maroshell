// VNC clipboard, both directions, against the Docker TigerVNC container (needs xclip in it; QA_ENV=win ports).
//   node tools/qa/vnc-clip-test.js <electron.exe or MaroShell.exe> [app dir for a source run]
// Remote side is read/written with `docker exec vnc xclip`; local side through the app's own clipboard bridge (api.clip).
const { execSync } = require('child_process');
const { App, Suite, sleep } = require('./lib');
const exe = process.argv[2], extra = process.argv.slice(3), S = new Suite('VNC clipboard'); const J = JSON.stringify;
const dx = cmd => execSync(`docker exec vnc sh -c ${J('DISPLAY=:1 ' + cmd)}`, { encoding: 'utf8' });
(async () => {
  const A = new App(exe, extra); await A.start(); const M = A.main;
  await M.waitFor("typeof connect === 'function' && typeof tabs.keys === 'function'", 30000);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // other windows on this PC (soak runs) must not decide the result
  S.section('probe');
  await M.ev(`api.clip.write('probe-123')`); await sleep(300);
  const ok = (await M.ev('api.clip.read()')) === 'probe-123';
  if (!ok) { S.skip('Windows clipboard unusable in this session', 'write/read probe failed'); S.summary(); await A.stop(); process.exit(0); }
  S.ok('clipboard bridge works', ok);
  const id = await M.ev(`(async () => { const b = new Set(tabs.keys()); window.__p = connect({ type: 'vnc', name: 'clip', host: '127.0.0.1', port: 5901 }); await new Promise(r => setTimeout(r, 150)); return [...tabs.keys()].find(k => !b.has(k)); })()`);
  S.ok('VNC connects', await M.waitFor(`!!(tabs.get(${J(id)}) && tabs.get(${J(id)}).live)`, 25000));
  S.section('local -> remote (automatic, no button)');
  const mark1 = 'from-pc-' + Date.now();
  await M.ev(`api.clip.write(${J(mark1)})`);
  let got = ''; for (let i = 0; i < 20 && got.trim() !== mark1; i++) { await sleep(500); try { got = dx('xclip -selection clipboard -o'); } catch { got = ''; } }
  S.ok('text copied on the PC arrives in the remote clipboard on its own', got.trim() === mark1, got);
  S.section('remote -> local');
  const mark2 = 'from-remote-' + Date.now();
  dx(`sh -c 'echo -n ${mark2} | xclip -selection clipboard -i'`); await sleep(2500);
  const local = await M.ev('api.clip.read()');
  S.ok('text copied in the remote arrives in the PC clipboard', local === mark2, local);
  S.section('no echo / ping-pong');
  await sleep(2500); S.ok('PC clipboard keeps the remote text (not overwritten by an echo)', (await M.ev('api.clip.read()')) === mark2);
  S.ok('unicode survives', await (async () => {
    const u = 'caf\u00e9 \u2713 \u65e5\u672c'; await M.ev(`api.clip.write(${J(u)})`);
    for (let i = 0; i < 20; i++) { await sleep(500); try { if (execSync(`docker exec vnc sh -c ${J('DISPLAY=:1 xclip -selection clipboard -o')}`).equals(Buffer.from(u, 'utf8'))) return true; } catch {} }
    return false; })());
  S.ok('no uncaught page errors', A.problems.length === 0, A.problems.join(' | '));
  S.summary(); await A.stop(); process.exit(S.fail ? 1 : 0);
})();
