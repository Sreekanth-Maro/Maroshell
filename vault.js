// App-level encryption for saved secrets (passwords, key passphrases, S3 secrets).
// A master password is stretched with scrypt into a 256-bit key; every secret is sealed with AES-256-GCM (random IV, authenticated).
// The key lives only in memory while the app is unlocked. Only a salt and an encrypted check value are stored, never the password or the key.
const crypto = require('crypto');

const PREFIX = 'mp:';
const PARAMS = { N: 1 << 15, r: 8, p: 1 };
const CHECK = 'maroshell-vault-check';
const MIN_LEN = 8;

const derive = (password, salt, prm = PARAMS) => new Promise((res, rej) =>
  crypto.scrypt(String(password), salt, 32, { N: prm.N, r: prm.r, p: prm.p, maxmem: 256 * 1024 * 1024 }, (e, k) => e ? rej(e) : res(k)));

const seal = (key, text) => {
  if (!text) return '';
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
};
// Throws when the key is wrong or the data was changed.
const open = (key, s) => {
  if (!s) return '';
  const b = Buffer.from(String(s).slice(PREFIX.length), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
};
const isSealed = s => typeof s === 'string' && s.startsWith(PREFIX);

// A new vault: returns what to store (meta) and the key to keep in memory.
async function create(password) {
  if (typeof password !== 'string' || password.length < MIN_LEN) throw new Error(`The master password needs at least ${MIN_LEN} characters`);
  const salt = crypto.randomBytes(16), key = await derive(password, salt);
  return { key, meta: { v: 1, kdf: 'scrypt', ...PARAMS, salt: salt.toString('base64'), check: seal(key, CHECK) } };
}
// The key when the password is right, otherwise null.
async function unlock(meta, password) {
  try {
    if (!meta || meta.v !== 1 || typeof password !== 'string' || !password) return null;
    const key = await derive(password, Buffer.from(meta.salt, 'base64'), meta);
    return open(key, meta.check) === CHECK ? key : null;
  } catch { return null; }
}

// True when this key opens the vault (used for a key that was remembered on this computer).
const verify = (meta, key) => { try { return !!meta && open(key, meta.check) === CHECK; } catch { return false; } };

module.exports = { create, unlock, verify, seal, open, isSealed, MIN_LEN, PREFIX };
