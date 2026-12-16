// Unit tests for the master-password vault (vault.js): node tools/test-vault.js
const V = require('../vault.js'); const assert = require('assert');
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; } };

(async () => {
  const { key, meta } = await V.create('correct horse battery');
  await t('a secret round-trips', () => assert.strictEqual(V.open(key, V.seal(key, 'p@ss wörd ✓')), 'p@ss wörd ✓'));
  await t('sealed text is marked, never contains the secret', () => { const s = V.seal(key, 'hunter2hunter2'); assert.ok(V.isSealed(s)); assert.ok(!Buffer.from(s.slice(3), 'base64').toString('latin1').includes('hunter2')); });
  await t('the same secret seals differently each time (random IV)', () => assert.notStrictEqual(V.seal(key, 'x'), V.seal(key, 'x')));
  await t('empty secret stays empty', () => { assert.strictEqual(V.seal(key, ''), ''); assert.strictEqual(V.open(key, ''), ''); });
  await t('the right password unlocks and gives the same key', async () => { const k = await V.unlock(meta, 'correct horse battery'); assert.ok(k && k.equals(key)); });
  await t('a wrong password does not unlock', async () => { assert.strictEqual(await V.unlock(meta, 'correct horse batterz'), null); assert.strictEqual(await V.unlock(meta, ''), null); });
  await t('a wrong key cannot read a secret', async () => { const other = (await V.create('another password!')).key; assert.throws(() => V.open(other, V.seal(key, 'secret'))); });
  await t('a changed secret is detected (authenticated)', () => { const s = V.seal(key, 'secret'); const b = Buffer.from(s.slice(3), 'base64'); b[b.length - 1] ^= 1; assert.throws(() => V.open(key, V.PREFIX + b.toString('base64'))); });
  await t('two vaults with the same password get different salts and keys', async () => { const b = await V.create('correct horse battery'); assert.notStrictEqual(b.meta.salt, meta.salt); assert.ok(!b.key.equals(key)); });
  await t('short passwords are refused', async () => { await assert.rejects(() => V.create('short')); await assert.rejects(() => V.create('')); await assert.rejects(() => V.create(undefined)); });
  await t('stored meta holds no password or key', () => { const j = JSON.stringify(meta); assert.ok(!j.includes('correct horse')); assert.ok(!j.includes(key.toString('base64'))); assert.ok(!j.includes(key.toString('hex'))); });
  await t('damaged or foreign meta is refused, not thrown', async () => { assert.strictEqual(await V.unlock(null, 'x'), null); assert.strictEqual(await V.unlock({ v: 9 }, 'x'), null); assert.strictEqual(await V.unlock({ ...meta, salt: '!!' }, 'correct horse battery'), null); });
  console.log(`${n} passed`);
})();
