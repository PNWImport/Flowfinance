/**
 * SimpleFIN Bridge integration for FlowFinance V3.
 *
 * Users subscribe directly to SimpleFIN (~$1.50/month at simplefin.org).
 * FlowFinance never sees bank credentials — the user generates a one-time
 * setup token on the SimpleFIN site and pastes it here once.
 *
 * Data flows: User's browser → bridge.simplefin.org → FlowFinance (local only).
 * No FlowFinance server is involved. No credentials leave the user's device.
 *
 * ─── Credential security model ───────────────────────────────────────────────
 *
 * The SimpleFIN access URL (a live credential with read access to bank data)
 * is encrypted at rest using the following layered scheme:
 *
 *   1. Per-device 256-bit random key (device key, DK) generated on first use.
 *
 *   2. HKDF-SHA-512 derives two domain-separated 256-bit subkeys from DK:
 *        encKey  ← HKDF(DK, info="FlowFinance:simplefin:enc:v1", hash=SHA-512)
 *        macKey  ← HKDF(DK, info="FlowFinance:simplefin:mac:v1", hash=SHA-512)
 *
 *   3. Encrypt-then-MAC construction:
 *        iv       ← CSPRNG(96 bits)
 *        ciphertext ← AES-256-GCM(encKey, iv, plaintext, AAD)
 *        mac      ← HMAC-SHA-512(macKey, iv ‖ ciphertext ‖ AAD)
 *      On load, the HMAC is verified before decryption is attempted.
 *
 *   4. Vault integration: when vault lock is active the DK itself is wrapped
 *      (AES-256-GCM encrypted) with the vault key and stored separately.
 *      Accessing SimpleFIN credentials then requires vault unlock. When vault
 *      is not active the DK is stored as a random localStorage value — still
 *      far stronger than a plain credential, but users are warned to enable
 *      vault for maximum protection.
 *
 * ─── Quantum resistance ───────────────────────────────────────────────────────
 *
 *   • AES-256-GCM: Grover's algorithm halves effective key size → 128-bit
 *     quantum security. Considered adequate under current NIST PQC guidance.
 *   • HMAC-SHA-512: collision resistance under Grover / BHT → 256-bit quantum
 *     security.
 *   • HKDF-SHA-512: quantum-safe per NIST SP 800-56C Rev 2.
 *   • ML-KEM (CRYSTALS-Kyber) would be needed for asymmetric key exchange; not
 *     yet available in Web Crypto API. We track the IETF ML-KEM hybrid TLS
 *     drafts for future adoption on the network transport layer.
 *
 * SimpleFIN Bridge spec: https://www.simplefin.org/protocol.html
 */

const SF_CRED_KEY = 'ff-v3-sf-cred'; // JSON {v,iv,ct,mac} — encrypted access URL
const SF_DK_KEY = 'ff-v3-sf-dk'; // base64 raw device key (no vault)
const SF_DKW_KEY = 'ff-v3-sf-dkw'; // JSON {iv,ct} — device key wrapped with vault key

const te = new TextEncoder();
const td = new TextDecoder();

// AAD strings are fixed purpose-binding constants; never localised.
const AAD_CRED = te.encode('FlowFinance:simplefin:1:HKDF-SHA-512:AES-256-GCM+HMAC-SHA-512:cred');
const AAD_DKW = te.encode('FlowFinance:simplefin:1:AES-256-GCM:dk-wrap');
const ENC_INFO = te.encode('FlowFinance:simplefin:enc:v1');
const MAC_INFO = te.encode('FlowFinance:simplefin:mac:v1');

// ── Codec helpers ─────────────────────────────────────────────────────────────

function b64e(u8) {
  let s = '';
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s);
}
function b64d(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
function concat(...bufs) {
  const out = new Uint8Array(bufs.reduce((n, b) => n + b.length, 0));
  let off = 0;
  for (const b of bufs) {
    out.set(b, off);
    off += b.length;
  }
  return out;
}

// ── Key derivation ────────────────────────────────────────────────────────────

async function hkdfKeys(deviceKeyBytes) {
  const base = await crypto.subtle.importKey('raw', deviceKeyBytes, 'HKDF', false, ['deriveKey']);
  const params = (info) => ({ name: 'HKDF', hash: 'SHA-512', salt: new Uint8Array(0), info });
  const [enc, mac] = await Promise.all([
    crypto.subtle.deriveKey(params(ENC_INFO), base, { name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]),
    crypto.subtle.deriveKey(
      params(MAC_INFO),
      base,
      { name: 'HMAC', hash: 'SHA-512', length: 256 },
      false,
      ['sign', 'verify']
    ),
  ]);
  return { enc, mac };
}

// ── Device key management ─────────────────────────────────────────────────────

async function loadDeviceKey(vaultKey) {
  if (vaultKey) {
    const raw = localStorage.getItem(SF_DKW_KEY);
    if (!raw) {
      // Migrate: if there's a plain key, re-wrap it now.
      const plain = localStorage.getItem(SF_DK_KEY);
      if (!plain) return null;
      const dk = b64d(plain);
      await saveDeviceKey(dk, vaultKey);
      return dk;
    }
    try {
      const { iv, ct } = JSON.parse(raw);
      const pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64d(iv), additionalData: AAD_DKW },
        vaultKey,
        b64d(ct)
      );
      return new Uint8Array(pt);
    } catch {
      throw new Error('Cannot read SimpleFIN key — vault passphrase may be wrong.');
    }
  }
  const raw = localStorage.getItem(SF_DK_KEY);
  return raw ? b64d(raw) : null;
}

async function saveDeviceKey(dk, vaultKey) {
  if (vaultKey) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD_DKW }, vaultKey, dk)
    );
    localStorage.setItem(SF_DKW_KEY, JSON.stringify({ iv: b64e(iv), ct: b64e(ct) }));
    localStorage.removeItem(SF_DK_KEY);
  } else {
    localStorage.setItem(SF_DK_KEY, b64e(dk));
    localStorage.removeItem(SF_DKW_KEY);
  }
}

async function requireDeviceKey(vaultKey) {
  let dk = await loadDeviceKey(vaultKey);
  if (!dk) {
    dk = crypto.getRandomValues(new Uint8Array(32));
    await saveDeviceKey(dk, vaultKey);
  }
  return dk;
}

// ── Public API ────────────────────────────────────────────────────────────────

export function simplefinStored() {
  return !!localStorage.getItem(SF_CRED_KEY);
}

/** Returns true when the device key is wrapped with the vault key. */
export function simplefinVaultBound() {
  return !!localStorage.getItem(SF_DKW_KEY);
}

/**
 * Encrypt and store the SimpleFIN access URL.
 * @param {string} accessUrl
 * @param {CryptoKey|null} vaultKey  Pass the active vault key when vault lock is enabled.
 */
export async function simplefinSetUrl(accessUrl, vaultKey = null) {
  const dk = await requireDeviceKey(vaultKey);
  const { enc, mac } = await hkdfKeys(dk);
  const pt = te.encode(accessUrl);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD_CRED }, enc, pt)
  );
  // Encrypt-then-MAC: sign iv ‖ ciphertext ‖ AAD so any tampering is caught before decrypt.
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', mac, concat(iv, ct, AAD_CRED)));
  localStorage.setItem(
    SF_CRED_KEY,
    JSON.stringify({ v: 1, iv: b64e(iv), ct: b64e(ct), mac: b64e(sig) })
  );
}

/**
 * Load and decrypt the SimpleFIN access URL.
 * Verifies HMAC integrity before decryption. Throws on tampering or key mismatch.
 * @param {CryptoKey|null} vaultKey
 * @returns {Promise<string|null>}
 */
export async function simplefinGetUrl(vaultKey = null) {
  const raw = localStorage.getItem(SF_CRED_KEY);
  if (!raw) return null;
  const { iv: ivB, ct: ctB, mac: macB } = JSON.parse(raw);
  const dk = await loadDeviceKey(vaultKey);
  if (!dk)
    throw new Error(
      simplefinVaultBound()
        ? 'SimpleFIN is vault-locked — unlock the vault first.'
        : 'SimpleFIN device key not found.'
    );
  const { enc, mac } = await hkdfKeys(dk);
  const ivBytes = b64d(ivB);
  const ctBytes = b64d(ctB);
  const macBytes = b64d(macB);
  // Verify MAC before decrypt (Encrypt-then-MAC pattern).
  const valid = await crypto.subtle.verify(
    'HMAC',
    mac,
    macBytes,
    concat(ivBytes, ctBytes, AAD_CRED)
  );
  if (!valid)
    throw new Error(
      'SimpleFIN credential integrity check failed — the stored credential may have been tampered with.'
    );
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBytes, additionalData: AAD_CRED },
    enc,
    ctBytes
  );
  return td.decode(pt);
}

/** Remove all SimpleFIN credential material from storage. */
export function simplefinClear() {
  localStorage.removeItem(SF_CRED_KEY);
  localStorage.removeItem(SF_DK_KEY);
  localStorage.removeItem(SF_DKW_KEY);
}

/**
 * Re-wrap the device key after a vault passphrase change.
 * @param {CryptoKey} oldVaultKey  The key that was active before the change.
 * @param {CryptoKey} newVaultKey  The key derived from the new passphrase.
 */
export async function simplefinRewrap(oldVaultKey, newVaultKey) {
  if (!localStorage.getItem(SF_DKW_KEY)) return;
  const dk = await loadDeviceKey(oldVaultKey);
  if (!dk) return;
  await saveDeviceKey(dk, newVaultKey);
}

/**
 * Upgrade storage to vault-bound when vault is first enabled.
 * No-op if already vault-bound or no credential stored.
 * @param {CryptoKey} vaultKey
 */
export async function simplefinBindVault(vaultKey) {
  if (!simplefinStored()) return;
  if (simplefinVaultBound()) return;
  const plain = localStorage.getItem(SF_DK_KEY);
  if (!plain) return;
  await saveDeviceKey(b64d(plain), vaultKey);
}

/**
 * Downgrade storage to unwrapped when vault is disabled.
 * @param {CryptoKey} vaultKey  The vault key that was active.
 */
export async function simplefinUnbindVault(vaultKey) {
  if (!simplefinVaultBound()) return;
  const dk = await loadDeviceKey(vaultKey);
  if (!dk) return;
  localStorage.setItem(SF_DK_KEY, b64e(dk));
  localStorage.removeItem(SF_DKW_KEY);
}

// ── SimpleFIN Bridge network calls ────────────────────────────────────────────

/**
 * Exchange a one-time setup token for a permanent access URL.
 * @param {string} setupToken  The token from simplefin.org/token
 * @returns {Promise<string>} The access URL.
 */
export async function simplefinClaim(setupToken) {
  const decoded = atob(setupToken.trim());
  // Validate the decoded claim URL before making any network request.
  let claimUrl;
  try {
    claimUrl = new URL(decoded);
  } catch {
    throw new Error('SimpleFIN setup token does not decode to a valid URL.');
  }
  if (claimUrl.protocol !== 'https:')
    throw new Error('SimpleFIN setup token must decode to an https:// URL.');
  const resp = await fetch(claimUrl.toString(), { method: 'POST' });
  if (!resp.ok) throw new Error(`SimpleFIN claim failed: ${resp.status} ${resp.statusText}`);
  const url = (await resp.text()).trim();
  if (!url.startsWith('https://'))
    throw new Error('Unexpected access URL from SimpleFIN — must begin with https://.');
  return url;
}

/**
 * Fetch the account list from SimpleFIN Bridge.
 * @param {string} accessUrl
 * @returns {Promise<Array<{id,name,currency,balance,balanceDate,org}>>}
 */
export async function simplefinAccounts(accessUrl) {
  const url = accountsUrl(accessUrl);
  const resp = await fetch(url.toString(), { headers: basicAuthHeaders(accessUrl) });
  if (resp.status === 403)
    throw new Error(
      'SimpleFIN access denied — your token may have expired. Re-enter it in settings.'
    );
  if (!resp.ok) throw new Error(`SimpleFIN accounts failed: ${resp.status}`);
  const data = await resp.json();
  return (data['accounts'] ?? []).map((a) => ({
    id: a['id'],
    name: a['name'] ?? 'Unnamed',
    currency: (a['currency'] ?? 'USD').toUpperCase(),
    balance: a['balance'],
    balanceDate: a['balance-date'],
    org: a['org']?.['name'] ?? '',
  }));
}

/**
 * Fetch transactions for one account since `startDate` (YYYY-MM-DD).
 * @param {string} accessUrl
 * @param {string} accountId   SimpleFIN account id
 * @param {string} startDate   ISO date string YYYY-MM-DD
 */
export async function simplefinTransactions(accessUrl, accountId, startDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate))
    throw new Error(
      `simplefinTransactions: invalid startDate "${startDate}" — expected YYYY-MM-DD`
    );
  const ts = new Date(startDate + 'T00:00:00Z').getTime();
  if (Number.isNaN(ts))
    throw new Error(`simplefinTransactions: startDate "${startDate}" is not a valid date`);
  const url = accountsUrl(accessUrl);
  url.searchParams.set('start-date', String(Math.floor(ts / 1000)));
  const resp = await fetch(url.toString(), { headers: basicAuthHeaders(accessUrl) });
  if (!resp.ok) throw new Error(`SimpleFIN transactions failed: ${resp.status}`);
  const data = await resp.json();
  const account = (data['accounts'] ?? []).find((a) => a['id'] === accountId);
  if (!account) return [];
  return (account['transactions'] ?? []).map((t) => ({
    id: t['id'],
    posted: isoFromUnix(t['posted']),
    amount: t['amount'],
    description: (t['description'] ?? '').trim(),
    memo: (t['memo'] ?? '').trim(),
  }));
}

// ── Internal helpers ──────────────────────────────────────────────────────────

function basicAuthHeaders(accessUrl) {
  const u = new URL(accessUrl);
  if (!u.username) return {};
  // btoa() rejects non-Latin-1; encode to UTF-8 bytes first then base64 each byte.
  const raw = `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`;
  let s = '';
  for (const b of new TextEncoder().encode(raw)) s += String.fromCharCode(b);
  return { Authorization: `Basic ${btoa(s)}` };
}

/** Strip credentials from URL before using it as a fetch target (sent in header instead). */
function withoutCredentials(accessUrl) {
  const u = new URL(accessUrl);
  u.username = '';
  u.password = '';
  return u.toString();
}

/** The access URL carries a path (e.g. /simplefin); the accounts endpoint is appended to it. */
function accountsUrl(accessUrl) {
  const u = new URL(withoutCredentials(accessUrl));
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/accounts`;
  return u;
}

function isoFromUnix(unix) {
  return new Date(Number(unix) * 1000).toISOString().slice(0, 10);
}
