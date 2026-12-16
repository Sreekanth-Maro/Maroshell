// Checks every theme and terminal colour scheme in renderer/themes.js: node tools/test-themes.js
const T = require('../renderer/themes.js'); const assert = require('assert');
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };
const HEX = /^#[0-9a-f]{6}$/;
const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const UI = ['bg', 'p1', 'p2', 'p3', 'line', 'txt', 'dim', 'a1', 'a2', 'ok', 'bad', 'inp', 'edge', 'edge2', 'hov', 'sel', 'g1', 'g2', 'st1', 'st2'];
const TERM = ['background', 'foreground', 'cursor', 'selectionBackground', 'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
const COLS = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan'];

t('there are several themes, each with several terminal colour schemes', () => { assert.ok(T.THEMES.length >= 5); for (const th of T.THEMES) assert.ok(th.schemes.length >= 3, th.id); });
t('ids are unique', () => { const ids = T.THEMES.map(x => x.id); assert.strictEqual(new Set(ids).size, ids.length); for (const th of T.THEMES) { const s = th.schemes.map(x => x.id); assert.strictEqual(new Set(s).size, s.length, th.id); } });
t('names are MaroShell\'s own (no other product\'s name) and not empty', () => { for (const th of T.THEMES) { assert.ok(th.name && !/moba|putty|xterm|solarized|dracula|monokai|nord/i.test(th.name), th.name); for (const s of th.schemes) assert.ok(s.name && !/moba|putty|solarized|dracula|monokai|nord/i.test(s.name), s.name); } });
t('every theme defines every interface colour as a hex value', () => { for (const th of T.THEMES) for (const k of UI) assert.ok(HEX.test(th.ui[k] || ''), th.id + '.' + k + '=' + th.ui[k]); });
t('every scheme defines all 20 terminal colours as hex values', () => { for (const th of T.THEMES) for (const s of th.schemes) for (const k of TERM) assert.ok(HEX.test(s.term[k] || ''), th.id + '/' + s.id + '.' + k + '=' + s.term[k]); });
t('interface text is readable (contrast >= 4.5 on every surface)', () => { for (const th of T.THEMES) for (const surf of ['bg', 'p1', 'p2', 'p3']) assert.ok(ratio(th.ui.txt, th.ui[surf]) >= 4.5, th.id + ' txt on ' + surf + ' ' + ratio(th.ui.txt, th.ui[surf]).toFixed(1)); });
t('dim text and accents are readable (>= 3 on the main surfaces)', () => { for (const th of T.THEMES) for (const surf of ['bg', 'p1', 'p2']) for (const k of ['dim', 'a1']) assert.ok(ratio(th.ui[k], th.ui[surf]) >= 3, th.id + ' ' + k + ' on ' + surf + ' ' + ratio(th.ui[k], th.ui[surf]).toFixed(1)); });
t('terminal text is readable (>= 7 for plain text)', () => { for (const th of T.THEMES) for (const s of th.schemes) assert.ok(ratio(s.term.foreground, s.term.background) >= 7, th.id + '/' + s.id + ' ' + ratio(s.term.foreground, s.term.background).toFixed(1)); });
t('every terminal colour can be read on the background (>= 4.5)', () => { for (const th of T.THEMES) for (const s of th.schemes) for (const k of COLS) assert.ok(ratio(s.term[k], s.term.background) >= 4.5, th.id + '/' + s.id + ' ' + k + ' ' + ratio(s.term[k], s.term.background).toFixed(1)); });
t('bright black (comments and hints) is readable (>= 3); the original Neon scheme is kept exactly as it was', () => { for (const th of T.THEMES) for (const s of th.schemes) if (s.id !== 'neon') assert.ok(ratio(s.term.brightBlack, s.term.background) >= 3, th.id + '/' + s.id + ' ' + ratio(s.term.brightBlack, s.term.background).toFixed(1)); });
t('selected text stays readable (foreground on selection >= 4.5)', () => { for (const th of T.THEMES) for (const s of th.schemes) assert.ok(ratio(s.term.foreground, s.term.selectionBackground) >= 4.5, th.id + '/' + s.id); });
t('the first theme and scheme are the original look', () => { const d = T.THEMES[0]; assert.strictEqual(d.id, 'maroshell-black'); assert.strictEqual(d.ui.bg, '#000000'); assert.strictEqual(d.ui.a1, '#00e5ff'); assert.strictEqual(d.schemes[0].term.background, '#000000'); assert.strictEqual(d.schemes[0].term.cursor, '#00e5ff'); });
t('an unknown theme or scheme id falls back to the default', () => { const th = T.find('nope'); assert.strictEqual(th.id, 'maroshell-black'); assert.strictEqual(T.scheme(th, 'nope').id, th.schemes[0].id); });
console.log(n + ' passed');
