/**
 * Local vault lock for FlowFinance V3.
 *
 * When enabled, the workspace is encrypted at rest in IndexedDB under a user passphrase.
 * The app shows a lock screen before init() until the passphrase is accepted.
 *
 * Key derivation: PBKDF2-SHA256, 600 000 iterations, 32-byte key → AES-256-GCM.
 * The derived key is kept only in memory; nothing is written to disk in plaintext.
 *
 * The vault is optional: users who do not set a passphrase see no lock screen.
 */

const VAULT_META_KEY = 'ff-v3-vault'; // localStorage: JSON { salt, iv, test } – no key material
const VAULT_DATA_KEY = 'ff-v3-vault-data'; // localStorage: base64 encrypted workspace snapshot
const IDLE_MS = 15 * 60 * 1000; // lock after 15 min idle
const ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(buf) {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}
function bytes(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function deriveKey(passphrase, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

const aad = enc.encode('FlowFinance:vault:1:PBKDF2-SHA256:600000:AES-256-GCM');

async function encryptData(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, data);
  return { iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

async function decryptData(key, iv, ct) {
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes(iv), additionalData: aad },
    key,
    bytes(ct)
  );
}

/** Is vault mode enabled? (meta record exists in localStorage) */
export function vaultEnabled() {
  return !!localStorage.getItem(VAULT_META_KEY);
}

/** Is there an encrypted snapshot saved? */
export function vaultHasData() {
  return !!localStorage.getItem(VAULT_DATA_KEY);
}

/**
 * Enable the vault by setting a passphrase. Encrypts a small test payload so we can verify
 * the passphrase on subsequent unlocks. Returns the derived key (kept in memory only).
 */
export async function vaultEnable(passphrase) {
  if (passphrase.length < 8) throw new Error('Use at least 8 characters for your vault passphrase');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt);
  const { iv, ct } = await encryptData(key, enc.encode('FlowFinance:vault:ok'));
  localStorage.setItem(VAULT_META_KEY, JSON.stringify({ salt: b64(salt), iv, ct }));
  return key;
}

/**
 * Attempt to unlock with the given passphrase. Returns the derived key on success, throws on
 * wrong passphrase (AES-GCM authentication tag mismatch → DOMException).
 */
export async function vaultUnlock(passphrase) {
  const meta = JSON.parse(localStorage.getItem(VAULT_META_KEY) ?? 'null');
  if (!meta) throw new Error('Vault not configured');
  const key = await deriveKey(passphrase, bytes(meta.salt));
  await decryptData(key, meta.iv, meta.ct); // throws if wrong passphrase
  return key;
}

/**
 * Save an encrypted workspace snapshot (call after every successful mutate when vault is active).
 * `plaintext` is a Uint8Array of the JSON-encoded workspace.
 */
export async function vaultSave(key, plaintext) {
  const { iv, ct } = await encryptData(key, plaintext);
  localStorage.setItem(VAULT_DATA_KEY, JSON.stringify({ iv, ct }));
}

/**
 * Load and decrypt the saved workspace snapshot. Returns a parsed workspace object.
 * Throws if no snapshot exists or decryption fails.
 */
export async function vaultLoad(key) {
  const raw = localStorage.getItem(VAULT_DATA_KEY);
  if (!raw) throw new Error('No vault snapshot found');
  const { iv, ct } = JSON.parse(raw);
  const plain = await decryptData(key, iv, ct);
  return JSON.parse(dec.decode(plain));
}

/** Disable vault mode — removes meta and cached snapshot from localStorage. */
export function vaultDisable() {
  localStorage.removeItem(VAULT_META_KEY);
  localStorage.removeItem(VAULT_DATA_KEY);
}

/** Change passphrase: re-encrypts the test payload (call vaultSave separately to re-encrypt data). */
export async function vaultChangePassphrase(currentKey, newPassphrase, plaintext) {
  if (newPassphrase.length < 8)
    throw new Error('Use at least 8 characters for your vault passphrase');
  // Verify the current key is correct before committing a passphrase change.
  const meta = JSON.parse(localStorage.getItem(VAULT_META_KEY) ?? 'null');
  if (!meta) throw new Error('Vault not configured');
  await decryptData(currentKey, meta.iv, meta.ct); // throws DOMException on wrong key
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const newKey = await deriveKey(newPassphrase, salt);
  const { iv, ct } = await encryptData(newKey, enc.encode('FlowFinance:vault:ok'));
  localStorage.setItem(VAULT_META_KEY, JSON.stringify({ salt: b64(salt), iv, ct }));
  if (plaintext) await vaultSave(newKey, plaintext);
  return newKey;
}

/** Auto-lock timer — call resetIdle() on any user interaction; onLock fires when idle expires. */
export class IdleLock {
  #timer = 0;
  #onLock;
  constructor(onLock) {
    this.#onLock = onLock;
  }
  reset() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#onLock(), IDLE_MS);
  }
  stop() {
    clearTimeout(this.#timer);
  }
}
