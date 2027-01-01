/**
 * SimpleFIN Bridge integration for FlowFinance V3.
 *
 * Users subscribe directly to SimpleFIN (~$1.50/month at simplefin.org).
 * FlowFinance never sees bank credentials: the user generates a one-time setup token on the
 * SimpleFIN site and pastes it here once. The access URL that the token yields is stored encrypted
 * (below) and is sent only to the SimpleFIN bridge, in a Basic-auth header.
 *
 * Data flows: User's browser → bridge.simplefin.org → FlowFinance (local only).
 * No FlowFinance server is involved.
 *
 * ─── Credential storage ───────────────────────────────────────────────────────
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
 *   4. Vault integration: when the vault lock is on, the DK is wrapped with the vault key
 *      (AES-256-GCM) and stored separately, so reading the credential needs the passphrase.
 *      When the vault is off, the DK is stored in localStorage next to the ciphertext. That
 *      stops casual reading of the credential, not someone with full access to this browser
 *      profile. Enable the vault lock to keep the device key wrapped.
 *
 * SimpleFIN Bridge spec: https://www.simplefin.org/protocol.html
 */

import { byHand, matchByHand, sameName } from './handmatch.js';
import { CURRENCIES, assert, minor, uid, validateEntry } from './domain.js';
import { pairSimplefinTransfers } from './intake.js';
import { taxBasis } from './tax.js';

const SF_CRED_KEY = 'ff-v3-sf-cred'; // JSON {v,iv,ct,mac} — encrypted access URL
const SF_DK_KEY = 'ff-v3-sf-dk'; // base64 raw device key (no vault)
const SF_DKW_KEY = 'ff-v3-sf-dkw'; // JSON {iv,ct} — device key wrapped with vault key

/** How long a bridge request may take before the sync reports that SimpleFIN did not answer. */
const BRIDGE_TIMEOUT_MS = 20_000;
/** How far back a sync asks the bridge for transactions. */
export const SIMPLEFIN_WINDOW_DAYS = 90;
const TIMEOUT_MESSAGE = 'SimpleFIN did not answer in time. Try again in a few minutes.';
/** A claim is one-time: after a timeout the token may already be spent, and a retry then fails. */
const CLAIM_TIMEOUT_MESSAGE =
  'SimpleFIN did not answer in time. The setup token may already be used. If a new try says so, create a new token at simplefin.org/token.';
const UNREACHABLE_MESSAGE =
  'Could not reach SimpleFIN. Check your connection and try again. If it keeps failing, the SimpleFIN bridge may be refusing connections from this browser. Nothing was changed.';

/** The only origins the release policy (CSP connect-src) lets the app reach. */
export const BRIDGE_ORIGINS = Object.freeze([
  'https://bridge.simplefin.org',
  'https://beta-bridge.simplefin.org',
]);
function assertBridgeHost(url, what) {
  let origin;
  try {
    origin = new URL(url).origin;
  } catch {
    origin = '';
  }
  if (!BRIDGE_ORIGINS.includes(origin))
    throw new Error(`${what} must point at bridge.simplefin.org. Nothing was changed.`);
}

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
    // A wrapped key must never fall back to a plain copy: that would silently unprotect it.
    if (localStorage.getItem(SF_DKW_KEY))
      throw new Error('SimpleFIN is protected by the vault. Unlock the app first.');
    localStorage.setItem(SF_DK_KEY, b64e(dk));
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
 * Exchange a one-time setup token for a permanent access URL. Setup tokens work once.
 * @param {string} setupToken  The token from simplefin.org/token
 * @returns {Promise<string>} The access URL.
 */
export async function simplefinClaim(setupToken) {
  let claimUrl;
  try {
    claimUrl = new URL(atob(setupToken.trim()));
  } catch {
    throw new Error(
      'That is not a SimpleFIN setup token. Copy the whole token from simplefin.org/token.'
    );
  }
  // Validate the decoded claim URL before making any network request.
  if (claimUrl.protocol !== 'https:')
    throw new Error('SimpleFIN setup token must decode to an https:// URL.');
  assertBridgeHost(claimUrl.toString(), 'SimpleFIN setup token');
  const resp = await bridgeFetch(claimUrl.toString(), { method: 'POST' }, CLAIM_TIMEOUT_MESSAGE);
  if (resp.status === 403)
    throw new Error(
      'SimpleFIN rejected this setup token. Setup tokens work once: create a new one at simplefin.org/token.'
    );
  if (!resp.ok) throw new Error(`SimpleFIN claim failed (HTTP ${resp.status}).`);
  let body;
  try {
    body = await resp.text();
  } catch (err) {
    throw bridgeBodyError(err, CLAIM_TIMEOUT_MESSAGE);
  }
  const url = body.trim();
  if (!url.startsWith('https://'))
    throw new Error('Unexpected access URL from SimpleFIN — must begin with https://.');
  assertBridgeHost(url, 'SimpleFIN access URL');
  return url;
}

/**
 * Ask the bridge for every linked account and its transactions since `startDate`, in one request.
 * The bridge caps how many requests a day one access URL may make, so one sync costs one request.
 * @param {string} accessUrl
 * @param {string} startDate  ISO date string YYYY-MM-DD
 * @returns {Promise<{accounts: Array<{id,name,currency,org,transactions}>, errors: string[]}>}
 *   `currency` is null when the bridge did not say; `errors` holds messages the bridge attached.
 */
export async function simplefinSync(accessUrl, startDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate))
    throw new Error(`simplefinSync: invalid startDate "${startDate}" — expected YYYY-MM-DD`);
  const ts = new Date(startDate + 'T00:00:00Z').getTime();
  if (Number.isNaN(ts))
    throw new Error(`simplefinSync: startDate "${startDate}" is not a valid date`);
  const url = accountsUrl(accessUrl);
  url.searchParams.set('start-date', String(Math.floor(ts / 1000)));
  const data = await bridgeGet(url.toString(), accessUrl);
  const list = Array.isArray(data?.accounts) ? data.accounts : null;
  const errors = bridgeErrors(data);
  if (!list && errors.length === 0) throw new Error('SimpleFIN sent a response without accounts.');
  return { accounts: (list ?? []).map(mapAccount), errors };
}

// ── Sync planning ─────────────────────────────────────────────────────────────
// Pure: these read the workspace and the bridge response and return what to add. Nothing is written
// here, so a sync is one ledger write, and the rules can be tested without a browser.

/** The key a bank row is matched on when the user entered the same transaction by hand. */
function manualKey(accountId, date, deltaMinor) {
  return `${accountId}|${date}|${deltaMinor}`;
}

/** A bank account ID the app can store and match: text with something besides spaces, at most 200 characters. */
const validBankId = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 200;
/** The most characters a source id can hold (domain.js). A longer one is skipped, not stored. */
const SOURCE_ID_MAX = 500;

/**
 * Plan the ledger entries for a sync. Nothing is written here: applySimplefinPlan writes the plan, inside the
 * same write that planned it.
 *
 * Linking. A local account keeps the bank account it is linked to: `simplefinId`, the bank's own ID. A sync
 * matches it by that ID, so a rename at the bank does not break the link if the bank keeps the ID. A bank account
 * with no stored link is linked by name and currency to exactly one active local account that has no link yet.
 * Two unlinked bank accounts with the same name and currency cannot be told apart, so both are skipped. A bank
 * account that is already linked, or stored on an archived account, takes no part in that count, so an unlinked bank
 * account can link to the one unlinked local account of that name. A stored link is never moved to another bank
 * account. When its bank account is missing from the reply, the link stays, nothing is imported for it, and the
 * account is listed in `staleLinks`. Two bank accounts that share one ID identify neither, so both are skipped and
 * listed in `duplicateIds`. Anything that does not match is reported, never guessed at.
 *
 * Duplicates. Rows the user deleted earlier are not imported again. A transaction the user entered by hand (no
 * SimpleFIN id, same account, date and amount) is the same transaction as the bank row, so it is linked instead
 * of added again. So is one a few days apart when the merchant matches too (see handmatch.js). Each such entry
 * matches one bank row. The link gives the entry its SimpleFIN source id. Without the merchant, the row is added
 * and listed in `lookalikes`.
 *
 * Transfers. After the new rows are counted, the whole ledger is paired for transfers (pairSimplefinTransfers).
 * The pairs are listed here and written by applySimplefinPlan. `ambiguousPairs` counts only the rows this sync adds
 * or adopts that could be a transfer but were not paired, so an old unmatched pair is not reported again.
 *
 * @param {{accounts: object[], entries: object[], simplefinRemoved?: string[], tax?: object}} workspace
 * @param {{accounts: object[]}} sync  The result of simplefinSync().
 * @param {{newId?: () => string, batchId?: string}} [options]  `batchId` labels every row this sync adds.
 * @returns {{entries: object[], adopt: {entryId: string, sourceId: string}[],
 *   links: {accountId: string, bankId: string, name: string}[],
 *   pairs: {outId: string, inId: string, pairId: string, days: number}[], ambiguousPairs: number,
 *   duplicate: number, matched: number, removed: number, pending: number, invalid: number, reasons: string[],
 *   unlinked: string[], linkedElsewhere: string[], archivedIds: string[], duplicateIds: string[],
 *   missingDetails: string[], ambiguous: string[], bankAmbiguous: string[], currencyChanged: string[],
 *   staleLinks: string[], orphanRows: number}}
 *   `links` are the links this sync stores, all for accounts that had none. `orphanRows` counts SimpleFIN rows in
 *   active local accounts that this sync did not link.
 */
export function planSimplefinImport(
  workspace,
  sync,
  { newId = uid, batchId = simplefinBatchId() } = {}
) {
  const known = new Set();
  for (const e of workspace.entries ?? [])
    if (typeof e.sourceId === 'string') known.add(e.sourceId);
  const removed = new Set(workspace.simplefinRemoved ?? []);
  // Entries that did not come from SimpleFIN, by account, date and amount. A bank row can claim one of them.
  const manual = new Map();
  for (const e of workspace.entries ?? []) {
    if (typeof e.sourceId === 'string' && e.sourceId.startsWith('sf:')) continue;
    const key = manualKey(e.accountId, e.date, e.deltaMinor);
    if (!manual.has(key)) manual.set(key, []);
    manual.get(key).push(e);
  }
  const accounts = workspace.accounts ?? [];
  const active = accounts.filter((a) => !a.archived);
  const bankIds = new Set(sync.accounts.map((b) => b.id).filter(validBankId));
  // How many bank accounts in this reply carry each ID. An ID that two of them carry identifies neither.
  const idCount = new Map();
  for (const b of sync.accounts)
    if (validBankId(b.id)) idCount.set(b.id, (idCount.get(b.id) ?? 0) + 1);
  const shared = (id) => (idCount.get(id) ?? 0) > 1;
  // A stored link counts only while its bank account is in this reply.
  const live = (a) => typeof a.simplefinId === 'string' && bankIds.has(a.simplefinId);
  const linkedTo = new Map();
  for (const a of active) if (live(a)) linkedTo.set(a.simplefinId, a);
  // Bank IDs stored on any account, archived ones included, so a new link never repeats one.
  const storedIds = new Set(
    accounts.map((a) => a.simplefinId).filter((s) => typeof s === 'string')
  );
  const plan = {
    entries: [],
    adopt: [],
    lookalikes: [],
    links: [],
    pairs: [],
    ambiguousPairs: 0,
    duplicate: 0,
    matched: 0,
    removed: 0,
    pending: 0,
    invalid: 0,
    reasons: [],
    unlinked: [],
    linkedElsewhere: [],
    archivedIds: [],
    duplicateIds: [],
    missingDetails: [],
    unreportedCurrency: [],
    ambiguous: [],
    bankAmbiguous: [],
    currencyChanged: [],
    staleLinks: [],
    orphanRows: 0,
  };
  const bankKey = (b) => `${b.name.trim().toLowerCase()}\u0000${b.currency}`;
  // A bank account that cannot be matched by name takes no part in name counting, so it cannot make a name ambiguous:
  // one whose ID cannot be stored, one whose ID a local account already stores (linked, or archived), and one that
  // shares its ID with another bank account.
  const byName = sync.accounts.filter(
    (b) => validBankId(b.id) && !shared(b.id) && !storedIds.has(b.id)
  );
  const bankCounts = new Map();
  for (const b of byName)
    if (b.name && b.currency) bankCounts.set(bankKey(b), (bankCounts.get(bankKey(b)) ?? 0) + 1);
  const claimed = new Set();
  for (const bank of sync.accounts) {
    const label = bank.name || 'Unnamed account';
    if (validBankId(bank.id) && shared(bank.id)) {
      plan.duplicateIds.push(label);
      continue;
    }
    let target = validBankId(bank.id) ? linkedTo.get(bank.id) : undefined;
    if (target) {
      if (!bank.currency) {
        plan.unreportedCurrency.push(label);
        continue;
      }
      if (target.currency !== bank.currency) {
        plan.currencyChanged.push(label);
        continue;
      }
    } else {
      if (!bank.name || !bank.currency || !validBankId(bank.id)) {
        plan.missingDetails.push(label);
        continue;
      }
      // A bank ID that any local account still stores, archived or not, is not linked again.
      if (storedIds.has(bank.id)) {
        plan.archivedIds.push(label);
        continue;
      }
      if (bankCounts.get(bankKey(bank)) > 1) {
        plan.bankAmbiguous.push(label);
        continue;
      }
      const wanted = bank.name.trim().toLowerCase();
      const sameName = active.filter(
        (a) => a.currency === bank.currency && a.name.trim().toLowerCase() === wanted
      );
      // Only an account with no stored link takes a name match. A stored link is kept, even when it is stale.
      const matches = sameName.filter((a) => a.simplefinId === undefined && !claimed.has(a.id));
      if (matches.length === 0) {
        if (sameName.length) plan.linkedElsewhere.push(label);
        else plan.unlinked.push(label);
        continue;
      }
      if (matches.length > 1) {
        plan.ambiguous.push(label);
        continue;
      }
      target = matches[0];
      plan.links.push({ accountId: target.id, bankId: bank.id, name: target.name });
    }
    claimed.add(target.id);
    const part = simplefinEntries({
      account: target,
      transactions: bank.transactions,
      known,
      removed,
      manual,
      newId,
      batchId,
    });
    plan.entries.push(...part.entries);
    plan.adopt.push(...part.adopt);
    plan.lookalikes.push(...part.lookalikes);
    plan.duplicate += part.duplicate;
    plan.matched += part.matched;
    plan.removed += part.removed;
    plan.pending += part.pending;
    plan.invalid += part.invalid;
    for (const r of part.reasons)
      if (plan.reasons.length < 3 && !plan.reasons.includes(r)) plan.reasons.push(r);
  }
  plan.staleLinks = active
    .filter((a) => typeof a.simplefinId === 'string' && !bankIds.has(a.simplefinId))
    .map((a) => a.name);
  // SimpleFIN rows in active accounts that this sync did not link. An account whose bank account is in the reply,
  // even with a changed currency or a shared ID, is linked, so its rows are reported on their own, not here.
  const linkedIds = new Set([...linkedTo.values()].map((a) => a.id));
  const activeIds = new Set(active.map((a) => a.id));
  plan.orphanRows = (workspace.entries ?? []).filter(
    (e) =>
      typeof e.sourceId === 'string' &&
      e.sourceId.startsWith('sf:') &&
      activeIds.has(e.accountId) &&
      !linkedIds.has(e.accountId) &&
      !claimed.has(e.accountId)
  ).length;
  // Pairing reads the whole ledger, so a row that posts later still pairs with an earlier one. A hand entry that
  // this sync adopts reads as a SimpleFIN row, as it will once the write applies.
  const adopted = new Map(plan.adopt.map((a) => [a.entryId, a.sourceId]));
  const view = (workspace.entries ?? []).map((e) =>
    adopted.has(e.id) ? { ...e, sourceId: adopted.get(e.id) } : e
  );
  const reviewed = new Set((workspace.tax?.reviews ?? []).map((r) => r.entryId));
  const found = pairSimplefinTransfers([...view, ...plan.entries], accounts, reviewed, newId);
  const touched = new Set([...plan.entries.map((e) => e.id), ...plan.adopt.map((a) => a.entryId)]);
  plan.pairs = found.pairs;
  plan.ambiguousPairs = found.ambiguousIds.filter((id) => touched.has(id)).length;
  return plan;
}

/**
 * Write a plan from planSimplefinImport: store new bank links, adopt hand entries, add the new rows and mark the
 * matched transfers. Call it inside the same write that planned the rows. The store validates the result before it
 * commits, so a plan that does not fit changes nothing.
 */
export function applySimplefinPlan(workspace, plan) {
  for (const link of plan.links) {
    const a = workspace.accounts.find((x) => x.id === link.accountId);
    assert(a, 'Account does not exist');
    a.simplefinId = link.bankId;
  }
  for (const adoption of plan.adopt) {
    const hand = workspace.entries.find((x) => x.id === adoption.entryId);
    if (!hand || hand.sourceId !== undefined) continue;
    // A tax review's basis includes the source id, so adoption would drop a current review. A review that was
    // current stays current and is re-stamped; one that was already stale stays stale.
    const current = (workspace.tax?.reviews ?? []).filter(
      (r) => r.entryId === hand.id && r.basis === taxBasis(hand)
    );
    hand.sourceId = adoption.sourceId;
    for (const r of current) r.basis = taxBasis(hand);
  }
  workspace.entries.push(...plan.entries);
  if (!plan.pairs.length) return;
  const byId = new Map(workspace.entries.map((e) => [e.id, e]));
  for (const p of plan.pairs) {
    const out = byId.get(p.outId),
      inn = byId.get(p.inId);
    assert(out && inn, 'Transfer leg is missing');
    for (const e of [out, inn]) {
      e.matchedCategory = e.category;
      e.kind = 'transfer';
      e.category = 'Transfer';
      e.pairId = p.pairId;
    }
  }
}

/**
 * Turn one bank account's transactions into entries for the local account it is linked to.
 * A row that cannot be stored is counted and skipped, never thrown, so the rest of the sync lands.
 * `known` holds the source keys already in the ledger and is updated as rows are accepted. `removed`
 * holds the source keys the user deleted, which are counted and not imported again. `manual` holds the
 * entries the user entered by hand, keyed by manualKey(). A bank row that matches one links to it
 * (`adopt`) and is not added again.
 */
export function simplefinEntries({
  account,
  transactions,
  known,
  removed = new Set(),
  manual = new Map(),
  newId = uid,
  batchId = simplefinBatchId(),
}) {
  const out = {
    entries: [],
    adopt: [],
    lookalikes: [],
    duplicate: 0,
    matched: 0,
    removed: 0,
    pending: 0,
    invalid: 0,
    reasons: [],
  };
  const accounts = new Map([[account.id, account]]);
  const skip = (reason) => {
    out.invalid++;
    if (out.reasons.length < 3 && !out.reasons.includes(reason)) out.reasons.push(reason);
  };
  for (const t of transactions) {
    // A pending row gets a new identity when it posts, so importing it now would duplicate it later.
    if (t.pending) {
      out.pending++;
      continue;
    }
    if (typeof t.id !== 'string' || !t.id.trim() || !t.posted) {
      skip('a transaction had no id or date');
      continue;
    }
    // Scoped to the local account: a bridge transaction id is unique within one bank account.
    const sourceId = `sf:${account.id}:${t.id}`;
    // A longer id would be refused by the store, and an adopted hand entry would then fail the whole sync.
    if (sourceId.length > SOURCE_ID_MAX) {
      skip('a transaction id is too long to store');
      continue;
    }
    if (known.has(sourceId)) {
      out.duplicate++;
      continue;
    }
    if (removed.has(sourceId)) {
      out.removed++;
      continue;
    }
    let amount;
    try {
      amount = bridgeMinor(t.amount, account.currency);
    } catch (err) {
      skip(err.message);
      continue;
    }
    if (amount === 0) {
      skip('a zero-amount transaction');
      continue;
    }
    const income = amount > 0;
    const entry = {
      id: newId(),
      accountId: account.id,
      currency: account.currency,
      date: t.posted,
      description:
        (t.description || t.memo || 'SimpleFIN import').slice(0, 200).trim() || 'SimpleFIN import',
      kind: income ? 'income' : 'expense',
      deltaMinor: amount,
      category: income ? 'Income' : 'Uncategorized',
      sourceId,
      batchId,
    };
    try {
      validateEntry(entry, accounts);
    } catch (err) {
      skip(err.message);
      continue;
    }
    known.add(sourceId);
    out.entries.push(entry);
  }
  // A bank row that is already here is linked, not added again. One entry matches one row, so two equal bank rows
  // still add a second entry when the user entered one.
  const link = (row, entry) => {
    out.matched++;
    if (typeof entry.sourceId !== 'string')
      out.adopt.push({ entryId: entry.id, sourceId: row.sourceId });
    const same = manual.get(manualKey(account.id, entry.date, entry.deltaMinor));
    same.splice(same.indexOf(entry), 1);
  };
  const linkSameDay = (fits) => {
    out.entries = out.entries.filter((row) => {
      const entry = manual
        .get(manualKey(account.id, row.date, row.deltaMinor))
        ?.find((e) => fits(e.description, row.description, e));
      if (entry) link(row, entry);
      return !entry;
    });
  };
  // First what a file brought in, which has the bank's own date.
  linkSameDay((a, b, e) => !byHand(e, false) && (sameName(a, b) || sameName(b, a)));
  // Banks post card purchases days later, so those added by hand are compared by amount, near date and merchant.
  const near = () =>
    matchByHand([...manual.values()].flat(), account.id, out.entries, { file: false });
  const sure = new Map([...near()].filter(([, hit]) => hit.sure));
  for (const [row, { entry }] of sure) link(row, entry);
  out.entries = out.entries.filter((row) => !sure.has(row));
  linkSameDay(() => true); // the same day and amount is enough, whatever it was called
  for (const [row, { entry }] of near())
    out.lookalikes.push({ bank: row.description, hand: entry.description });
  return out;
}

/**
 * A batch id for one sync. The Imports list shows it, and Roll back removes that sync's rows only, so the
 * id is unique per sync, not per month.
 */
export function simplefinBatchId(now = new Date()) {
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, ''); // e.g. 20261217T123456
  return `sf-${stamp}-${uid().slice(0, 8)}`;
}

/** A readable name for a SimpleFIN batch in the Imports list, or null for any other batch. */
export function simplefinBatchLabel(batchId) {
  const id = batchId ?? '';
  const m = /^sf-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-/.exec(id);
  if (m) return `SimpleFIN sync, ${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]} UTC`;
  // Batches from the earlier monthly form, sf-sync-YYYY-MM, keep their month.
  const monthly = /^sf-sync-(\d{4})-(\d{2})$/.exec(id);
  return monthly ? `SimpleFIN sync, ${monthly[1]}-${monthly[2]}` : null;
}

/**
 * A bank amount is a decimal string. Zeros beyond the currency's digits ("-1200.00" for JPY, "-4.5000" for
 * USD) are accepted. Any other extra digit is still refused, so no amount is ever rounded.
 */
function bridgeMinor(raw, code) {
  const digits = CURRENCIES[code];
  const m = typeof raw === 'string' ? /^([+-]?\d+)\.(\d+)$/.exec(raw.trim()) : null;
  if (m && digits !== undefined && m[2].length > digits && /^0+$/.test(m[2].slice(digits)))
    return minor(digits ? `${m[1]}.${m[2].slice(0, digits)}` : m[1], code);
  return minor(raw, code);
}

// ── Internal helpers ──────────────────────────────────────────────────────────

/**
 * fetch() with the bridge timeout. Network failures and timeouts get messages a person can act on. The
 * timeout also covers the reply body, so a reply that stalls while it is sent fails the same way.
 */
async function bridgeFetch(url, init = {}, timeoutMessage = TIMEOUT_MESSAGE) {
  const signal =
    typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(BRIDGE_TIMEOUT_MS) : undefined;
  try {
    return await fetch(url, { ...init, signal });
  } catch (err) {
    if (err?.name === 'TimeoutError') throw new Error(timeoutMessage);
    throw new Error(UNREACHABLE_MESSAGE);
  }
}

/**
 * A reply body that could not be read. A stall is a timeout, a dropped connection is a network failure,
 * and anything else means the reply itself is unreadable.
 */
function bridgeBodyError(err, timeoutMessage = TIMEOUT_MESSAGE) {
  if (err?.name === 'TimeoutError') return new Error(timeoutMessage);
  if (err instanceof TypeError) return new Error(UNREACHABLE_MESSAGE);
  return new Error('SimpleFIN sent a response this app cannot read.');
}

/** GET one bridge endpoint, credential in a header. Status codes map to messages in one place. */
async function bridgeGet(url, accessUrl) {
  const resp = await bridgeFetch(url, { headers: basicAuthHeaders(accessUrl) });
  if (resp.status === 402)
    throw new Error(
      'SimpleFIN needs attention on your subscription (payment required). Check your SimpleFIN account.'
    );
  if (resp.status === 403)
    throw new Error(
      'SimpleFIN access denied. The connection may have expired or been revoked. Disconnect SimpleFIN in settings, then connect again with a new setup token.'
    );
  if (!resp.ok) throw new Error(`SimpleFIN request failed (HTTP ${resp.status}).`);
  try {
    return await resp.json();
  } catch (err) {
    throw bridgeBodyError(err);
  }
}

/** Messages the bridge attaches to a response, such as an account that needs signing in again. */
function bridgeErrors(data) {
  const raw = Array.isArray(data?.errors) ? data.errors : [];
  return raw.slice(0, 20).map((e) => {
    const text =
      typeof e === 'string'
        ? e
        : typeof e?.msg === 'string'
          ? e.msg
          : typeof e?.message === 'string'
            ? e.message
            : '';
    return text.trim().slice(0, 300) || 'The bank connection reported a problem.';
  });
}

/** Keep only the bridge fields this app uses. Anything unexpected becomes empty, never a crash. */
function mapAccount(a) {
  const transactions = Array.isArray(a?.transactions) ? a.transactions : [];
  return {
    id: typeof a?.id === 'string' ? a.id : '',
    name: typeof a?.name === 'string' ? a.name.trim() : '',
    currency:
      typeof a?.currency === 'string' && a.currency.trim() ? a.currency.trim().toUpperCase() : null,
    org: typeof a?.org?.name === 'string' ? a.org.name : '',
    transactions: transactions.map(mapTransaction),
  };
}

function mapTransaction(t) {
  return {
    id: typeof t?.id === 'string' ? t.id : '',
    posted: isoFromUnix(t?.posted),
    amount: typeof t?.amount === 'string' ? t.amount : '',
    pending: t?.pending === true,
    description: typeof t?.description === 'string' ? t.description.trim() : '',
    memo: typeof t?.memo === 'string' ? t.memo.trim() : '',
  };
}

/** Percent-decode one part of a URL credential. A literal % that is not an escape stays as typed. */
function credentialPart(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function basicAuthHeaders(accessUrl) {
  const u = new URL(accessUrl);
  if (!u.username) return {};
  // btoa() rejects non-Latin-1; encode to UTF-8 bytes first then base64 each byte.
  const raw = `${credentialPart(u.username)}:${credentialPart(u.password)}`;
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

/**
 * Bridge timestamps are whole Unix seconds. Returns the UTC calendar date, or null when the value is
 * missing or is not a plausible bank date. A missing or odd date must never become 1970-01-01.
 */
function isoFromUnix(unix) {
  let seconds = NaN;
  if (typeof unix === 'number') seconds = unix;
  else if (typeof unix === 'string' && /^\d+$/.test(unix.trim())) seconds = Number(unix.trim());
  // Whole seconds from 2000-01-01 on. Anything else is not a bank date.
  if (!Number.isSafeInteger(seconds) || seconds < 946_684_800) return null;
  const d = new Date(seconds * 1000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}
