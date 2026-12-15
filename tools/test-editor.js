// Unit tests for the MaroText helpers (no Electron needed): node tools/test-editor.js
const C = require('../renderer/textcodec.js'); const assert = require('assert');
let n = 0; const t = (name, fn) => { try { fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };
const B = s => new TextEncoder().encode(s);

t('detects plain UTF-8', () => assert.deepStrictEqual(C.detect(B('héllo wörld € 日本')), { enc: 'utf-8', binary: false }));
t('detects UTF-8 BOM', () => assert.strictEqual(C.detect(Uint8Array.of(0xEF, 0xBB, 0xBF, 0x61)).enc, 'utf-8-bom'));
t('detects UTF-16 LE / BE BOM', () => { assert.strictEqual(C.detect(Uint8Array.of(0xFF, 0xFE, 0x61, 0)).enc, 'utf-16le'); assert.strictEqual(C.detect(Uint8Array.of(0xFE, 0xFF, 0, 0x61)).enc, 'utf-16be'); });
t('falls back to Windows-1252 for invalid UTF-8', () => assert.strictEqual(C.detect(Uint8Array.of(0x63, 0x61, 0x66, 0xE9)).enc, 'windows-1252'));
t('flags NUL bytes as binary', () => assert.strictEqual(C.detect(Uint8Array.of(0x7F, 0x45, 0x4C, 0x46, 0, 0, 1)).binary, true));
t('empty file is UTF-8 text', () => assert.deepStrictEqual(C.detect(new Uint8Array(0)), { enc: 'utf-8', binary: false }));

const samples = { 'utf-8': 'héllo € 日本 😀\nline2', 'utf-8-bom': 'héllo € 日本\r\nx', 'utf-16le': 'héllo € 日本 😀', 'utf-16be': 'héllo € 日本 😀', 'windows-1252': 'café – “quoted” € ñ', 'iso-8859-1': 'café ñ ü ©' };
for (const [enc, text] of Object.entries(samples)) t('round trip ' + enc, () => { const r = C.encode(text, enc); assert.strictEqual(r.lossy, false); assert.strictEqual(C.decode(r.bytes, enc), text); });
t('BOM is written for utf-8-bom and utf-16', () => { assert.deepStrictEqual([...C.encode('a', 'utf-8-bom').bytes.slice(0, 3)], [0xEF, 0xBB, 0xBF]); assert.deepStrictEqual([...C.encode('a', 'utf-16le').bytes.slice(0, 2)], [0xFF, 0xFE]); assert.deepStrictEqual([...C.encode('a', 'utf-16be').bytes.slice(0, 2)], [0xFE, 0xFF]); });
t('plain utf-8 gets no BOM', () => assert.deepStrictEqual([...C.encode('a', 'utf-8').bytes], [0x61]));
t('lossy conversion is reported', () => { const r = C.encode('日本 ok', 'windows-1252'); assert.strictEqual(r.lossy, true); assert.strictEqual(C.decode(r.bytes, 'windows-1252'), '?? ok'); const l = C.encode('€', 'iso-8859-1'); assert.strictEqual(l.lossy, true); });
t('large Latin-1 file decodes', () => { const big = new Uint8Array(300000).fill(0xE9); assert.strictEqual(C.decode(big, 'iso-8859-1').length, 300000); });
t('a file read as UTF-8 and saved back is byte identical', () => { const raw = B('a\r\nb\r\nä'); assert.deepStrictEqual(C.encode(C.decode(raw, 'utf-8'), 'utf-8').bytes, raw); });
t('a Windows-1252 file saved back is byte identical', () => { const raw = Uint8Array.of(0x63, 0x61, 0x66, 0xE9, 0x20, 0x93, 0x94, 0x80); assert.deepStrictEqual(C.encode(C.decode(raw, 'windows-1252'), 'windows-1252').bytes, raw); });

t('eol detection', () => {
  assert.deepStrictEqual(C.eolOf('a\nb\nc'), { eol: 'LF', mixed: false });
  assert.deepStrictEqual(C.eolOf('a\r\nb\r\n'), { eol: 'CRLF', mixed: false });
  assert.deepStrictEqual(C.eolOf('a\rb\r'), { eol: 'CR', mixed: false });
  assert.deepStrictEqual(C.eolOf('a\r\nb\nc\r\n'), { eol: 'CRLF', mixed: true });
  assert.deepStrictEqual(C.eolOf('no newline'), { eol: 'LF', mixed: false });
});
t('language overrides for config files', () => {
  assert.strictEqual(C.langByName('sshd_config'), 'ini'); assert.strictEqual(C.langByName('nginx.conf'), 'ini'); assert.strictEqual(C.langByName('.bashrc'), 'shell');
  assert.strictEqual(C.langByName('Dockerfile'), 'dockerfile'); assert.strictEqual(C.langByName('app.service'), 'ini'); assert.strictEqual(C.langByName('main.py'), null);
});
t('binary file names', () => { assert.ok(C.looksBinaryName('a.PNG')); assert.ok(C.looksBinaryName('x.tar.gz')); assert.ok(!C.looksBinaryName('notes.txt')); assert.ok(!C.looksBinaryName('script.sh')); });
console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : '')); 
