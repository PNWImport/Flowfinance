/**
 * Local vault lock for FlowFinance V3.
 *
 * When enabled, an encrypted copy of the workspace is kept in localStorage and the app shows a
 * lock screen until the passphrase is accepted. The live IndexedDB store is not encrypted.
 *
 * Key derivation: PBKDF2-SHA256, 600 000 iterations, 32-byte key → AES-256-GCM.
 * The derived key is kept only in memory; nothing is written to disk in plaintext.
 *
 * The vault is optional: users who do not set a passphrase see no lock screen.
 */

export const VAULT_META_KEY = 'ff-v3-vault'; // localStorage: JSON { salt, iv, ct } – no key material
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
  if (vaultEnabled()) throw new Error('A vault already exists on this device');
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

/** Remove the encrypted snapshot but keep the passphrase (used when the workspace is deleted). */
export function vaultClearSnapshot() {
  localStorage.removeItem(VAULT_DATA_KEY);
}

/** Put back a localStorage item exactly as it was (null means it was absent). */
function restoreItem(key, previous) {
  if (previous === null) localStorage.removeItem(key);
  else localStorage.setItem(key, previous);
}

/**
 * Change passphrase. `plaintext` is the current workspace; it re-encrypts the saved snapshot under
 * the new key. Everything is encrypted before the first write. The snapshot is written first and
 * the passphrase record second. If the second write fails, the old snapshot is put back, so the old
 * passphrase still opens it. If putting it back also fails, the snapshot stays under the new key
 * until an unlock rebuilds it from the live ledger. The live ledger is never touched here.
 */
export async function vaultChangePassphrase(currentKey, newPassphrase, plaintext) {
  if (newPassphrase.length < 8)
    throw new Error('Use at least 8 characters for your vault passphrase');
  const meta = JSON.parse(localStorage.getItem(VAULT_META_KEY) ?? 'null');
  if (!meta) throw new Error('Vault not configured');
  if (!plaintext && vaultHasData())
    throw new Error('Pass the current workspace so the saved snapshot can be re-encrypted');
  await decryptData(currentKey, meta.iv, meta.ct); // throws DOMException on wrong key
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const newKey = await deriveKey(newPassphrase, salt);
  const verifier = await encryptData(newKey, enc.encode('FlowFinance:vault:ok'));
  const snapshot = plaintext ? await encryptData(newKey, plaintext) : null;
  const previousSnapshot = localStorage.getItem(VAULT_DATA_KEY);
  if (snapshot) localStorage.setItem(VAULT_DATA_KEY, JSON.stringify(snapshot));
  try {
    localStorage.setItem(
      VAULT_META_KEY,
      JSON.stringify({ salt: b64(salt), iv: verifier.iv, ct: verifier.ct })
    );
  } catch (err) {
    if (snapshot) {
      try {
        restoreItem(VAULT_DATA_KEY, previousSnapshot);
      } catch {
        // The live workspace is untouched. The next unlock rebuilds the snapshot from it.
        throw new Error(
          'Passphrase not changed. The lock copy could not be put back, so unlock with your old passphrase to rebuild it. Your live data is unchanged.'
        );
      }
    }
    throw err;
  }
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
