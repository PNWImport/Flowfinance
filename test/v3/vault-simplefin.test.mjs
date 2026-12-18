// Vault lock, SimpleFIN client and sync planning tests. Run: node --test test/v3/
// The modules touch only localStorage, crypto.subtle and fetch, so Map-backed stubs are enough.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  vaultEnabled,
  vaultHasData,
  vaultEnable,
  vaultUnlock,
  vaultSave,
  vaultLoad,
  vaultChangePassphrase,
  vaultClearSnapshot,
  vaultPassphraseProblem,
  VAULT_PASSPHRASE_MIN_LENGTH,
  VAULT_PASSPHRASE_MIN_DISTINCT,
} from '../../v3/dist/vault.js';
import {
  simplefinSetUrl,
  simplefinGetUrl,
  simplefinVaultBound,
  simplefinClaim,
  simplefinSync,
  planSimplefinImport,
  applySimplefinPlan,
  simplefinBatchId,
  simplefinBatchLabel,
} from '../../v3/dist/simplefin.js';
import {
  validate,
  validateEntry,
  emptyWorkspace,
  restoreEntries,
  rememberRemoved,
  removeEntries,
  SF_REMOVED_LIMIT,
} from '../../v3/dist/domain.js';
import { isPristine } from '../../v3/dist/lifecycle.js';
import { taxBasis } from '../../v3/dist/tax.js';

const PASS = 'correct horse battery';
const enc = new TextEncoder();

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  };
}

/** Storage whose writes can be made to fail, chosen by key and by the call number for that key. */
function faultyStorage() {
  const base = memoryStorage();
  const counts = new Map();
  const store = {
    counts,
    shouldFail: () => false,
    getItem: base.getItem,
    removeItem: base.removeItem,
    clear: base.clear,
    setItem(k, v) {
      const n = (counts.get(k) ?? 0) + 1;
      counts.set(k, n);
      if (store.shouldFail(k, n)) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      base.setItem(k, v);
    },
  };
  return store;
}

beforeEach(() => {
  globalThis.localStorage = memoryStorage();
});

// ── Vault lock ────────────────────────────────────────────────────────────────

test('vault: a snapshot round-trips and a wrong passphrase is refused', async () => {
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode(JSON.stringify({ n: 1 })));
  assert.equal(vaultEnabled(), true);
  assert.equal(vaultHasData(), true);
  assert.deepEqual(await vaultLoad(await vaultUnlock(PASS)), { n: 1 });
  await assert.rejects(vaultUnlock('wrong passphrase'));
});

test('vault: enabling over an existing vault is refused and leaves it intact', async () => {
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode(JSON.stringify({ n: 2 })));
  await assert.rejects(vaultEnable('another passphrase'), /already exists/);
  assert.deepEqual(await vaultLoad(await vaultUnlock(PASS)), { n: 2 });
});

test('vault: a passphrase change re-encrypts the snapshot under the new key', async () => {
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode(JSON.stringify({ n: 3 })));
  const next = await vaultChangePassphrase(
    key,
    'a brand new passphrase',
    enc.encode(JSON.stringify({ n: 4 }))
  );
  assert.deepEqual(await vaultLoad(next), { n: 4 });
  await assert.rejects(vaultUnlock(PASS));
  assert.deepEqual(await vaultLoad(await vaultUnlock('a brand new passphrase')), { n: 4 });
});

test('vault: a passphrase change without the current workspace is refused and changes nothing', async () => {
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode(JSON.stringify({ n: 5 })));
  await assert.rejects(vaultChangePassphrase(key, 'a brand new passphrase'), /re-encrypted/);
  assert.deepEqual(await vaultLoad(await vaultUnlock(PASS)), { n: 5 });
});

test('vault: a failed snapshot write during a passphrase change changes nothing', async () => {
  const store = faultyStorage();
  globalThis.localStorage = store;
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode(JSON.stringify({ n: 6 })));
  store.counts.clear();
  store.shouldFail = (k) => k === 'ff-v3-vault-data';
  await assert.rejects(
    vaultChangePassphrase(key, 'a brand new passphrase', enc.encode(JSON.stringify({ n: 7 }))),
    /Quota/
  );
  store.shouldFail = () => false;
  assert.deepEqual(await vaultLoad(await vaultUnlock(PASS)), { n: 6 });
  await assert.rejects(vaultUnlock('a brand new passphrase'));
});

test('vault: if the passphrase write fails after the snapshot was re-encrypted, the old snapshot is put back', async () => {
  const store = faultyStorage();
  globalThis.localStorage = store;
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode(JSON.stringify({ n: 6 })));
  store.counts.clear();
  store.shouldFail = (k) => k === 'ff-v3-vault';
  await assert.rejects(
    vaultChangePassphrase(key, 'a brand new passphrase', enc.encode(JSON.stringify({ n: 7 }))),
    /Quota/
  );
  store.shouldFail = () => false;
  assert.deepEqual(await vaultLoad(await vaultUnlock(PASS)), { n: 6 });
});

test('vault: if even the restore fails, the error says so and the old passphrase still unlocks', async () => {
  const store = faultyStorage();
  globalThis.localStorage = store;
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode(JSON.stringify({ n: 6 })));
  store.counts.clear();
  // Fail the passphrase write, then the second write to the snapshot key (the restore).
  store.shouldFail = (k, n) => k === 'ff-v3-vault' || (k === 'ff-v3-vault-data' && n === 2);
  await assert.rejects(
    vaultChangePassphrase(key, 'a brand new passphrase', enc.encode(JSON.stringify({ n: 7 }))),
    /could not be put back/
  );
  store.shouldFail = () => false;
  await vaultUnlock(PASS); // the passphrase record was never replaced
});

test('vault: clearing the snapshot keeps the passphrase', async () => {
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode('{}'));
  vaultClearSnapshot();
  assert.equal(vaultHasData(), false);
  assert.equal(vaultEnabled(), true);
  await vaultUnlock(PASS);
});

// ── Lock passphrase rule: 12 characters, 8 different ones ─────────────────────

/** A lock written the way the previous version wrote it: the same format, with a passphrase of 8 characters. */
async function legacyLockMeta(passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode('FlowFinance:vault:1:PBKDF2-SHA256:600000:AES-256-GCM');
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    enc.encode('FlowFinance:vault:ok')
  );
  const b64 = (buf) => Buffer.from(buf).toString('base64');
  return JSON.stringify({ salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) });
}

test('lock passphrase: the rule counts characters, not UTF-16 units, and needs 8 different ones', () => {
  assert.equal(vaultPassphraseProblem(PASS), null);
  assert.equal(VAULT_PASSPHRASE_MIN_LENGTH, 12);
  assert.equal(VAULT_PASSPHRASE_MIN_DISTINCT, 8);
  // Eleven characters: one short.
  assert.match(vaultPassphraseProblem('abcdefghijk'), /at least 12 characters/);
  // Twelve characters with twelve different ones: accepted.
  assert.equal(vaultPassphraseProblem('abcdefghijkl'), null);
  // Exactly eight different characters in twelve: accepted, at the boundary.
  assert.equal(vaultPassphraseProblem('aabbccddefgh'), null);
  // Twelve characters with only six different ones: refused, even though the length is right.
  assert.match(vaultPassphraseProblem('aabbccddeeff'), /at least 8 different characters/);
  assert.match(vaultPassphraseProblem('aaaaaaaaaaaa'), /at least 8 different characters/);
  // Eleven emoji are eleven characters, though they are twenty-two UTF-16 units: still too short.
  assert.match(vaultPassphraseProblem('😀'.repeat(11)), /at least 12 characters/);
  assert.match(vaultPassphraseProblem(undefined), /Enter a passphrase/);
});

test('lock passphrase: decomposed accents and combining marks count as the characters a person sees', () => {
  // Six accented letters typed as base letters plus combining marks: twelve code points, eight distinct, six characters.
  assert.match(
    vaultPassphraseProblem('a\u0301e\u0301i\u0301o\u0301u\u0301n\u0303'),
    /at least 12 characters/
  );
  // One letter with twelve different combining marks is one character.
  const marks =
    'a' + Array.from({ length: 12 }, (_, i) => String.fromCodePoint(0x0300 + i)).join('');
  assert.match(vaultPassphraseProblem(marks), /at least 12 characters/);
  // Twelve characters, one of them decomposed: accepted, and the accent counts once.
  assert.equal(vaultPassphraseProblem('e\u0301abcdefghijk'), null);
  assert.equal(vaultPassphraseProblem('éabcdefghijk'), null);
});

test('lock passphrase: seven different characters are refused, and emoji count as one character each', () => {
  assert.match(vaultPassphraseProblem('aabbccddefgg'), /at least 8 different characters/);
  const emoji = ['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆'];
  assert.equal(
    vaultPassphraseProblem([...emoji, emoji[0], emoji[1], emoji[2], emoji[3]].join('')),
    null
  );
  assert.match(vaultPassphraseProblem(emoji[0].repeat(12)), /at least 8 different characters/);
});

test('lock passphrase: unpaired surrogates count as the one replacement character the key sees', () => {
  // The key is made from UTF-8 bytes, where every unpaired surrogate becomes U+FFFD: twelve of them are one character.
  const lone = Array.from({ length: 12 }, (_, i) => String.fromCharCode(0xd800 + i)).join('');
  assert.match(vaultPassphraseProblem(lone), /at least 8 different characters/);
  // A valid surrogate pair is one emoji, so twelve real characters are accepted.
  assert.equal(vaultPassphraseProblem('\uD83D\uDE00' + 'abcdefghijk'), null);
});

test('lock passphrase: a weak passphrase is refused at setup, and nothing is written', async () => {
  await assert.rejects(vaultEnable('aaaaaaaaaaaa'), /at least 8 different characters/);
  await assert.rejects(vaultEnable('legacy-8'), /at least 12 characters/);
  assert.equal(vaultEnabled(), false);
  assert.equal(globalThis.localStorage.getItem('ff-v3-vault'), null);
});

test('lock passphrase: two set-ups under way at once leave one lock, and it opens with its own passphrase', async () => {
  const other = 'another passphrase here';
  const results = await Promise.allSettled([vaultEnable(PASS), vaultEnable(other)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const loser = results.findIndex((r) => r.status === 'rejected');
  assert.match(results[loser].reason.message, /A vault already exists/);
  // The first set-up to finish keeps the lock: its passphrase opens it, and the other one does not.
  const winnerPass = loser === 0 ? other : PASS;
  const loserPass = loser === 0 ? PASS : other;
  await vaultUnlock(winnerPass);
  await assert.rejects(vaultUnlock(loserPass));
});

test('lock passphrase: a change to a weak passphrase is refused and the old passphrase still works', async () => {
  const key = await vaultEnable(PASS);
  await vaultSave(key, enc.encode(JSON.stringify({ n: 8 })));
  await assert.rejects(vaultChangePassphrase(key, 'abcabcabcabc'), /at least 8 different/);
  await assert.rejects(vaultChangePassphrase(key, 'short one'), /at least 12 characters/);
  assert.deepEqual(await vaultLoad(await vaultUnlock(PASS)), { n: 8 });
});

test('lock passphrase: a lock made under the old 8-character rule still opens, and can be changed to the new rule', async () => {
  globalThis.localStorage.setItem('ff-v3-vault', await legacyLockMeta('legacy-8'));
  // Unlocking is not checked against the rule, so the older passphrase opens the lock.
  const key = await vaultUnlock('legacy-8');
  await vaultSave(key, enc.encode(JSON.stringify({ n: 9 })));
  assert.deepEqual(await vaultLoad(await vaultUnlock('legacy-8')), { n: 9 });
  const next = await vaultChangePassphrase(
    key,
    'a new passphrase here',
    enc.encode(JSON.stringify({ n: 10 }))
  );
  assert.deepEqual(await vaultLoad(next), { n: 10 });
  await assert.rejects(vaultUnlock('legacy-8'));
  assert.deepEqual(await vaultLoad(await vaultUnlock('a new passphrase here')), { n: 10 });
});

// ── SimpleFIN: bridge calls ───────────────────────────────────────────────────

const ACCESS = 'https://user:secret@bridge.simplefin.org/simplefin';
const START = '2026-01-01';

/** Replace fetch with a stub that answers every call with respond() and records each request. */
function stubFetch(respond) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({
      url: String(url),
      headers: init.headers ?? {},
      method: init.method ?? 'GET',
      signal: init.signal,
    });
    return respond();
  };
  return calls;
}
const json =
  (body, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status });
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

test('simplefin: the sync request goes to the access path plus /accounts, credentials in a header', async () => {
  const calls = stubFetch(
    json({ accounts: [{ id: 'A1', name: 'Checking', currency: 'usd', balance: '1.00' }] })
  );
  const sync = await simplefinSync(ACCESS, START);
  assert.equal(
    calls[0].url,
    `https://bridge.simplefin.org/simplefin/accounts?start-date=${Date.UTC(2026, 0, 1) / 1000}`
  );
  assert.match(calls[0].headers.Authorization, /^Basic /);
  assert.equal(sync.accounts[0].currency, 'USD');
  assert.equal(calls.length, 1, 'one request per sync, not one per account');
  assert.ok(calls[0].signal, 'requests carry a timeout signal');
});

test('simplefin: a trailing slash on the access URL does not double up', async () => {
  const calls = stubFetch(json({ accounts: [] }));
  await simplefinSync(ACCESS + '/', START);
  assert.match(calls[0].url, /^https:\/\/bridge\.simplefin\.org\/simplefin\/accounts\?/);
});

test('simplefin: transactions map to a date, trimmed text and a pending flag', async () => {
  stubFetch(
    json({
      accounts: [
        {
          id: 'A1',
          transactions: [
            { id: 'T1', posted: 1767225600, amount: '-4.50', description: ' Coffee ' },
            { id: 'T2', posted: 1767225600, amount: '3.00', pending: true },
            { id: 'T3', amount: '-1.00' },
          ],
        },
      ],
    })
  );
  const [acct] = (await simplefinSync(ACCESS, START)).accounts;
  assert.deepEqual(acct.transactions, [
    {
      id: 'T1',
      posted: '2026-01-01',
      amount: '-4.50',
      pending: false,
      description: 'Coffee',
      memo: '',
    },
    { id: 'T2', posted: '2026-01-01', amount: '3.00', pending: true, description: '', memo: '' },
    { id: 'T3', posted: null, amount: '-1.00', pending: false, description: '', memo: '' },
  ]);
});

test('simplefin: messages the bridge attaches are returned, not dropped', async () => {
  stubFetch(json({ accounts: [], errors: ['Bank needs sign-in', { msg: 'Card expired.' }] }));
  const sync = await simplefinSync(ACCESS, START);
  assert.deepEqual(sync.errors, ['Bank needs sign-in', 'Card expired.']);
});

test('simplefin: each failure gets one readable message', async () => {
  stubFetch(() => new Response('', { status: 402 }));
  await assert.rejects(simplefinSync(ACCESS, START), /payment required/);
  stubFetch(() => new Response('', { status: 403 }));
  await assert.rejects(simplefinSync(ACCESS, START), /access denied/);
  globalThis.fetch = async () => {
    throw new DOMException('The operation timed out.', 'TimeoutError');
  };
  await assert.rejects(simplefinSync(ACCESS, START), /did not answer in time/);
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(simplefinSync(ACCESS, START), /Could not reach SimpleFIN/);
  stubFetch(() => new Response('<html>', { status: 200 }));
  await assert.rejects(simplefinSync(ACCESS, START), /cannot read/);
  stubFetch(json({}));
  await assert.rejects(simplefinSync(ACCESS, START), /without accounts/);
});

test('simplefin: a literal % in a credential is sent as typed, not thrown', async () => {
  const calls = stubFetch(json({ accounts: [] }));
  await simplefinSync('https://user:100%@bridge.simplefin.org/simplefin', START);
  const encoded = calls[0].headers.Authorization.replace(/^Basic /, '');
  assert.equal(Buffer.from(encoded, 'base64').toString('utf8'), 'user:100%');
});

test('simplefin: a setup token that is not base64 gets a plain message and no request', async () => {
  const calls = stubFetch(json({}));
  await assert.rejects(simplefinClaim('not a token!!'), /not a SimpleFIN setup token/);
  assert.equal(calls.length, 0);
});

test('simplefin: a setup token that decodes to a non-https URL is refused before any request', async () => {
  const calls = stubFetch(json({}));
  await assert.rejects(simplefinClaim(b64('http://bridge.simplefin.org/x')), /https/);
  assert.equal(calls.length, 0);
});

test('simplefin: a rejected setup token says that tokens work once', async () => {
  stubFetch(() => new Response('', { status: 403 }));
  await assert.rejects(simplefinClaim(b64('https://bridge.simplefin.org/x')), /work once/);
});

test('simplefin: a claim returns the access URL', async () => {
  const calls = stubFetch(
    () => new Response('https://user:pw@bridge.simplefin.org/simplefin\n', { status: 200 })
  );
  const url = await simplefinClaim(b64('https://bridge.simplefin.org/x'));
  assert.equal(url, 'https://user:pw@bridge.simplefin.org/simplefin');
  assert.equal(calls[0].method, 'POST');
});

// ── SimpleFIN: the stored link ────────────────────────────────────────────────

test('simplefin: a vault-bound link cannot be re-saved without the vault key, and stays readable', async () => {
  const key = await vaultEnable(PASS);
  await simplefinSetUrl(ACCESS, key);
  assert.equal(simplefinVaultBound(), true);
  await assert.rejects(
    simplefinSetUrl('https://other.example.test/simplefin', null),
    /protected by the vault/
  );
  assert.equal(await simplefinGetUrl(key), ACCESS);
});

// ── SimpleFIN: sync planning (pure) ───────────────────────────────────────────

const acct = (over = {}) => ({
  id: 'acc-1',
  name: 'Checking',
  currency: 'USD',
  kind: 'checking',
  archived: false,
  openingMinor: 0,
  ...over,
});
const ledger = (accounts = [acct()], entries = []) => ({ accounts, entries });
const bank = (over = {}) => ({
  id: 'SF-1',
  name: 'Checking',
  currency: 'USD',
  org: '',
  transactions: [],
  ...over,
});
const txn = (over = {}) => ({
  id: 'T1',
  posted: '2026-03-05',
  amount: '-4.50',
  pending: false,
  description: 'Coffee',
  memo: '',
  ...over,
});
const syncOf = (...accounts) => ({ accounts, errors: [] });
const counter = () => {
  let n = 0;
  return () => `e-${++n}`;
};
/** Every planned row must pass the same validator the store applies before it writes. */
function assertLedgerValid(entries, accounts) {
  const map = new Map(accounts.map((a) => [a.id, a]));
  for (const e of entries) validateEntry(e, map);
}

test('sync planning: every planned row passes the ledger validator and takes its currency from the account', () => {
  const w = ledger();
  const plan = planSimplefinImport(
    w,
    syncOf(
      bank({ transactions: [txn(), txn({ id: 'T2', amount: '1200.00', description: 'Salary' })] })
    ),
    { newId: counter() }
  );
  assert.deepEqual(
    plan.entries.map((e) => [e.kind, e.deltaMinor, e.category, e.currency, e.sourceId]),
    [
      ['expense', -450, 'Uncategorized', 'USD', 'sf:acc-1:T1'],
      ['income', 120000, 'Income', 'USD', 'sf:acc-1:T2'],
    ]
  );
  assertLedgerValid(plan.entries, w.accounts);
});

test('sync planning: minor units follow the currency (JPY has none, KWD has three)', () => {
  const yen = acct({ id: 'acc-y', name: 'Yen', currency: 'JPY' });
  const dinar = acct({ id: 'acc-k', name: 'Dinar', currency: 'KWD' });
  const plan = planSimplefinImport(
    ledger([yen, dinar]),
    syncOf(
      bank({
        id: 'SF-Y',
        name: 'Yen',
        currency: 'JPY',
        transactions: [txn({ id: 'Y1', amount: '-1200' })],
      }),
      bank({
        id: 'SF-K',
        name: 'Dinar',
        currency: 'KWD',
        transactions: [txn({ id: 'K1', amount: '12.345' }), txn({ id: 'K2', amount: '1.2345' })],
      })
    ),
    { newId: counter() }
  );
  assert.deepEqual(
    plan.entries.map((e) => e.deltaMinor),
    [-1200, 12345]
  );
  assert.equal(plan.invalid, 1);
  assert.match(plan.reasons[0], /Too many decimal places/);
  assertLedgerValid(plan.entries, [yen, dinar]);
});

test('sync planning: a row that cannot be stored is counted and skipped, and the rest of the sync lands', () => {
  const w = ledger();
  const plan = planSimplefinImport(
    w,
    syncOf(
      bank({
        transactions: [
          txn({ id: 'A', amount: '-1.005' }), // too many decimals for USD
          txn({ id: 'B', amount: '0.00' }), // zero
          txn({ id: 'C', amount: '-2.00', pending: true }), // still pending
          txn({ id: 'D', amount: '-3.00', posted: null }), // no date
          txn({ id: 'F', amount: 'abc' }), // not a number
          txn({ id: 'G', amount: '-5.00' }),
        ],
      })
    ),
    { newId: counter() }
  );
  assert.deepEqual(
    plan.entries.map((e) => e.sourceId),
    ['sf:acc-1:G']
  );
  assert.equal(plan.pending, 1);
  assert.equal(plan.invalid, 4);
  assertLedgerValid(plan.entries, w.accounts);
});

test('sync planning: long descriptions are cut to the ledger limit; an oversized bridge id is skipped', () => {
  const w = ledger();
  const plan = planSimplefinImport(
    w,
    syncOf(
      bank({
        transactions: [
          txn({ id: 'L1', description: 'x'.repeat(300) }),
          txn({ id: 'z'.repeat(500), amount: '-9.00' }),
        ],
      })
    ),
    { newId: counter() }
  );
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.entries[0].description.length, 200);
  assert.equal(plan.invalid, 1);
  assertLedgerValid(plan.entries, w.accounts);
});

test('sync planning: a transaction already in the ledger, or repeated within one sync, is added once', () => {
  const existing = {
    id: 'old-1',
    accountId: 'acc-1',
    currency: 'USD',
    date: '2026-03-01',
    description: 'Coffee',
    kind: 'expense',
    deltaMinor: -450,
    category: 'Uncategorized',
    sourceId: 'sf:acc-1:T1',
  };
  const plan = planSimplefinImport(
    ledger(undefined, [existing]),
    syncOf(bank({ transactions: [txn(), txn({ id: 'T2' }), txn({ id: 'T2' })] })),
    { newId: counter() }
  );
  assert.equal(plan.duplicate, 2);
  assert.deepEqual(
    plan.entries.map((e) => e.sourceId),
    ['sf:acc-1:T2']
  );
});

test('sync planning: a bridge transaction id only counts as a duplicate within its own account', () => {
  const w = ledger([acct(), acct({ id: 'acc-2', name: 'Savings' })]);
  const plan = planSimplefinImport(
    w,
    syncOf(
      bank({ transactions: [txn()] }),
      bank({ id: 'SF-2', name: 'Savings', transactions: [txn()] })
    ),
    { newId: counter() }
  );
  assert.deepEqual(
    plan.entries.map((e) => [e.accountId, e.sourceId]),
    [
      ['acc-1', 'sf:acc-1:T1'],
      ['acc-2', 'sf:acc-2:T1'],
    ]
  );
});

test('sync planning: accounts link only on an exact name (ignoring case) and currency', () => {
  const w = ledger([
    acct({ id: 'acc-1', name: 'Checking' }),
    acct({ id: 'acc-2', name: 'Joint' }),
    acct({ id: 'acc-3', name: 'Joint' }),
    acct({ id: 'acc-4', name: 'Old card', archived: true }),
    acct({ id: 'acc-5', name: 'Card' }),
    acct({ id: 'acc-6', name: 'Card', archived: true }),
  ]);
  const plan = planSimplefinImport(
    w,
    syncOf(
      bank({ id: 'S1', name: 'checking', transactions: [txn({ id: 'C1' })] }),
      bank({ id: 'S2', name: 'Checkng' }),
      bank({ id: 'S3', name: 'Joint' }),
      bank({ id: 'S4', name: 'Old card' }),
      bank({ id: 'S5', name: 'Card', transactions: [txn({ id: 'K1', amount: '-7.00' })] }),
      bank({ id: 'S6', name: 'Checking', currency: 'EUR' }),
      bank({ id: 'S7', name: 'Mystery', currency: null }),
      bank({ id: 'S8', name: '' })
    ),
    { newId: counter() }
  );
  assert.deepEqual(
    plan.entries.map((e) => e.accountId),
    ['acc-1', 'acc-5']
  );
  assert.deepEqual(plan.ambiguous, ['Joint']);
  assert.deepEqual(plan.unlinked, ['Checkng', 'Old card', 'Checking']);
  assert.deepEqual(plan.missingDetails, ['Mystery', 'Unnamed account']);
  assertLedgerValid(plan.entries, w.accounts);
});

test('sync planning: two bank accounts with one name and currency are both skipped, never merged', () => {
  const plan = planSimplefinImport(
    ledger(),
    syncOf(
      bank({ id: 'SF-A', name: 'Checking', transactions: [txn({ id: 'A1' })] }),
      bank({ id: 'SF-B', name: 'CHECKING', transactions: [txn({ id: 'B1', amount: '-9.00' })] })
    ),
    { newId: counter() }
  );
  assert.deepEqual(plan.entries, []);
  assert.deepEqual(plan.bankAmbiguous, ['Checking', 'CHECKING']);
  assert.deepEqual(plan.ambiguous, []);
});

test('sync planning: a row the user deleted is not imported again, and is counted', () => {
  const w = { ...ledger(), simplefinRemoved: ['sf:acc-1:T1'] };
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ transactions: [txn(), txn({ id: 'T2', amount: '-1.00' })] })),
    { newId: counter() }
  );
  assert.equal(plan.removed, 1);
  assert.deepEqual(
    plan.entries.map((e) => e.sourceId),
    ['sf:acc-1:T2']
  );
  assertLedgerValid(plan.entries, w.accounts);
});

test('sync planning: one batch id per sync, so Roll back and the Imports list see each sync separately', () => {
  const first = planSimplefinImport(
    ledger(),
    syncOf(bank({ transactions: [txn(), txn({ id: 'T2' })] }))
  );
  const ids = new Set(first.entries.map((e) => e.batchId));
  assert.equal(ids.size, 1);
  const [id] = ids;
  assert.match(id, /^sf-\d{8}T\d{6}-[0-9a-f]{8}$/);
  const second = planSimplefinImport(ledger(), syncOf(bank({ transactions: [txn()] })));
  assert.notEqual(second.entries[0].batchId, id);
});

test('sync batch ids get a readable label; other batches do not', () => {
  assert.equal(
    simplefinBatchLabel('sf-20261217T123456-1a2b3c4d'),
    'SimpleFIN sync, 2026-12-17 12:34 UTC'
  );
  // The earlier monthly batch ids keep a readable label too.
  assert.equal(simplefinBatchLabel('sf-sync-2026-03'), 'SimpleFIN sync, 2026-03');
  assert.equal(simplefinBatchLabel(undefined), null);
  assert.match(
    simplefinBatchId(new Date('2026-12-17T12:34:56.789Z')),
    /^sf-20261217T123456-[0-9a-f]{8}$/
  );
});

test('simplefin: a body that times out while it is read reports the timeout', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    },
  });
  await assert.rejects(simplefinSync(ACCESS, START), /did not answer in time/);
});

test('simplefin: an access refusal tells the person how to reconnect', async () => {
  stubFetch(() => new Response('', { status: 403 }));
  await assert.rejects(simplefinSync(ACCESS, START), /Disconnect SimpleFIN in settings/);
});

test('ledger: a deleted SimpleFIN row is remembered, restored once, and never duplicated', () => {
  const row = {
    id: 'r1',
    accountId: 'acc-1',
    currency: 'USD',
    date: '2026-03-05',
    description: 'Coffee',
    kind: 'expense',
    deltaMinor: -450,
    category: 'Uncategorized',
    sourceId: 'sf:acc-1:T1',
  };
  const w = ledger(undefined, [row]);
  const removed = removeEntries(w, ['r1']);
  rememberRemoved(w, removed);
  assert.deepEqual(w.simplefinRemoved, ['sf:acc-1:T1']);
  // Undo puts the row back and forgets the deletion.
  restoreEntries(w, removed);
  assert.equal(w.entries.length, 1);
  assert.equal(w.simplefinRemoved, undefined);
  // A second copy of the same bank row is refused, not added.
  assert.throws(() => restoreEntries(w, removed), /already in the ledger again/);
  assert.equal(w.entries.length, 1);
});

test('ledger: only SimpleFIN rows are remembered, and the list is capped', () => {
  const w = ledger(undefined, []);
  rememberRemoved(w, [{ sourceId: 'csv:1' }, { id: 'no-source' }]);
  assert.equal(w.simplefinRemoved, undefined);
  rememberRemoved(w, [{ sourceId: 'sf:acc-1:T1' }, { sourceId: 'sf:acc-1:T1' }]);
  assert.deepEqual(w.simplefinRemoved, ['sf:acc-1:T1']);
  const many = Array.from({ length: SF_REMOVED_LIMIT + 5 }, (_, i) => ({
    sourceId: `sf:acc-1:${i}`,
  }));
  rememberRemoved(w, many);
  assert.equal(w.simplefinRemoved.length, SF_REMOVED_LIMIT);
  assert.equal(w.simplefinRemoved[0], 'sf:acc-1:5');
  assert.doesNotThrow(() =>
    validate({ ...emptyWorkspace(), simplefinRemoved: w.simplefinRemoved })
  );
});

test('ledger: the SimpleFIN removal list must hold unique sf: source ids', () => {
  assert.doesNotThrow(() => validate({ ...emptyWorkspace(), simplefinRemoved: ['sf:acc-1:T1'] }));
  for (const bad of [['csv:1'], ['sf:a:1', 'sf:a:1'], [42], 'sf:a:1'])
    assert.throws(
      () => validate({ ...emptyWorkspace(), simplefinRemoved: bad }),
      /Invalid SimpleFIN removal list/
    );
});

// ── SimpleFIN: entries the user made by hand, amounts, dates and error wording ──

const hand = (over = {}) => ({
  id: 'h1',
  accountId: 'acc-1',
  currency: 'USD',
  date: '2026-03-05',
  description: 'Coffee',
  kind: 'expense',
  deltaMinor: -450,
  category: 'Food',
  ...over,
});

test('sync planning: a transaction entered by hand is linked to the bank row, not added again', () => {
  const plan = planSimplefinImport(
    ledger(undefined, [hand()]),
    syncOf(bank({ transactions: [txn()] })),
    { newId: counter() }
  );
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.matched, 1);
  assert.deepEqual(plan.adopt, [{ entryId: 'h1', sourceId: 'sf:acc-1:T1' }]);
});

test('sync planning: one hand-entered transaction matches one bank row, so an identical second row still imports', () => {
  const plan = planSimplefinImport(
    ledger(undefined, [hand()]),
    syncOf(bank({ transactions: [txn({ id: 'T1' }), txn({ id: 'T2' })] })),
    { newId: counter() }
  );
  assert.equal(plan.matched, 1);
  assert.deepEqual(
    plan.entries.map((e) => e.sourceId),
    ['sf:acc-1:T2']
  );
  assert.deepEqual(plan.adopt, [{ entryId: 'h1', sourceId: 'sf:acc-1:T1' }]);
});

test('sync planning: an entry with its own source id (OFX, CSV) is matched but keeps that id', () => {
  const plan = planSimplefinImport(
    ledger(undefined, [hand({ sourceId: '1001' })]),
    syncOf(bank({ transactions: [txn()] })),
    { newId: counter() }
  );
  assert.equal(plan.matched, 1);
  assert.deepEqual(plan.adopt, []);
  assert.equal(plan.entries.length, 0);
});

test('sync planning: a linked entry is matched by id on the next sync, even after the user edits its date', () => {
  const sync = syncOf(bank({ transactions: [txn()] }));
  const first = planSimplefinImport(ledger(undefined, [hand()]), sync, { newId: counter() });
  // The user corrects the date on the linked entry. Its id still matches, so nothing is added.
  const edited = hand({ sourceId: first.adopt[0].sourceId, date: '2026-03-06' });
  const second = planSimplefinImport(ledger(undefined, [edited]), sync, { newId: counter() });
  assert.equal(second.entries.length, 0);
  assert.equal(second.matched, 0);
  assert.equal(second.duplicate, 1);
});

test('sync planning: a linked entry the user deleted is not imported again', () => {
  const w = ledger(undefined, [hand({ sourceId: 'sf:acc-1:T1' })]);
  rememberRemoved(w, removeEntries(w, ['h1']));
  const plan = planSimplefinImport(w, syncOf(bank({ transactions: [txn()] })), {
    newId: counter(),
  });
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.removed, 1);
});

test('sync planning: a bank amount may carry zeros past the currency digits, but no other extra digit', () => {
  const jpy = acct({ id: 'acc-jp', name: 'Yen', currency: 'JPY' });
  const yen = planSimplefinImport(
    ledger([jpy]),
    syncOf(bank({ name: 'Yen', currency: 'JPY', transactions: [txn({ amount: '-1200.00' })] })),
    { newId: counter() }
  );
  assert.deepEqual(
    yen.entries.map((e) => e.deltaMinor),
    [-1200]
  );
  assertLedgerValid(yen.entries, [jpy]);
  const usd = planSimplefinImport(
    ledger(),
    syncOf(
      bank({
        transactions: [txn({ id: 'U1', amount: '-4.5000' }), txn({ id: 'U2', amount: '-4.505' })],
      })
    ),
    { newId: counter() }
  );
  assert.deepEqual(
    usd.entries.map((e) => e.deltaMinor),
    [-450]
  );
  assert.equal(usd.invalid, 1);
  assert.match(usd.reasons[0], /Too many decimal places for USD/);
});

test('sync planning: every distinct reason for a skipped row is kept, up to three', () => {
  const plan = planSimplefinImport(
    ledger(),
    syncOf(
      bank({
        transactions: [
          txn({ id: 'U2', amount: '-4.505' }),
          txn({ id: '', amount: '-1.00' }),
          txn({ id: 'Z', amount: '0.00' }),
        ],
      })
    ),
    { newId: counter() }
  );
  assert.equal(plan.invalid, 3);
  assert.deepEqual(plan.reasons, [
    'Too many decimal places for USD',
    'a transaction had no id or date',
    'a zero-amount transaction',
  ]);
});

test('sync planning: SimpleFIN rows in an account this sync did not link are counted', () => {
  const w = ledger(undefined, [hand({ sourceId: 'sf:acc-1:T1', id: 'e1', deltaMinor: -450 })]);
  const renamed = planSimplefinImport(w, syncOf(bank({ name: 'Joint', transactions: [] })), {
    newId: counter(),
  });
  assert.deepEqual(renamed.unlinked, ['Joint']);
  assert.equal(renamed.orphanRows, 1);
  const linked = planSimplefinImport(w, syncOf(bank({ transactions: [] })), { newId: counter() });
  assert.equal(linked.orphanRows, 0);
});

test('simplefin: a bank date must be a plausible Unix time, never 1970', async () => {
  stubFetch(
    json({
      accounts: [
        {
          id: 'A1',
          name: 'Checking',
          currency: 'USD',
          transactions: [
            { id: 'x1', posted: 0.5, amount: '-1.00' },
            { id: 'x2', posted: 1000, amount: '-1.00' },
            { id: 'x3', posted: '0x1A', amount: '-1.00' },
            { id: 'x4', posted: 1767225600, amount: '-1.00' },
          ],
        },
      ],
    })
  );
  const sync = await simplefinSync(ACCESS, START);
  assert.deepEqual(
    sync.accounts[0].transactions.map((t) => t.posted),
    [null, null, null, '2026-01-01']
  );
});

test('simplefin: a claim whose reply stalls says the token may be spent; a dropped reply reads as unreachable', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    },
  });
  await assert.rejects(
    simplefinClaim(b64('https://bridge.simplefin.org/x')),
    /token may already be used/
  );
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => {
      throw new TypeError('network error');
    },
  });
  await assert.rejects(
    simplefinClaim(b64('https://bridge.simplefin.org/x')),
    /Could not reach SimpleFIN/
  );
});

test('simplefin: a sync reply that drops mid-body reads as unreachable, not as an unreadable reply', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new TypeError('network error');
    },
  });
  await assert.rejects(simplefinSync(ACCESS, START), /Could not reach SimpleFIN/);
});

test('ledger: an undo is refused only for a copy in the same account; one bank id in two accounts is fine', () => {
  const savings = {
    id: 'r-sav',
    accountId: 'acc-sav',
    currency: 'USD',
    date: '2026-03-05',
    deltaMinor: -100,
    sourceId: '1001',
  };
  const checking = { ...savings, id: 'r-chk', accountId: 'acc-1' };
  const w = ledger(undefined, [savings]);
  restoreEntries(w, [checking]);
  assert.equal(w.entries.length, 2);
  assert.throws(
    () => restoreEntries(w, [{ ...checking, id: 'again' }]),
    /already in the ledger again/
  );
});

test('lifecycle: an empty SimpleFIN removal list is not data, so an empty backup is pristine', () => {
  assert.equal(isPristine({ ...emptyWorkspace(), simplefinRemoved: [] }), true);
  assert.equal(isPristine({ ...emptyWorkspace(), simplefinRemoved: ['sf:acc-1:T1'] }), false);
});

// ── Bank links and transfer pairing in the sync plan ──

const full = (accounts, entries = []) => ({ ...emptyWorkspace(), accounts, entries });
const second = (over = {}) => acct({ id: 'acc-2', name: 'Savings', ...over });
/** A stored SimpleFIN row for the planner tests. */
const stored = (over = {}) =>
  hand({ kind: 'expense', category: 'Uncategorized', batchId: 'sf-old', ...over });

test('sync planning: a bank account links to the local account of its name, and the link is stored with the rows', () => {
  const w = full([acct()]);
  const sync = syncOf(bank({ transactions: [txn()] }));
  const plan = planSimplefinImport(w, sync, { newId: counter(), batchId: 'sf-b1' });
  assert.deepEqual(plan.links, [{ accountId: 'acc-1', bankId: 'SF-1', name: 'Checking' }]);
  assert.equal(plan.entries.length, 1);
  applySimplefinPlan(w, plan);
  assert.equal(w.accounts[0].simplefinId, 'SF-1');
  validate(w);
  const again = planSimplefinImport(w, sync, { newId: counter() });
  assert.deepEqual(
    [again.links, again.entries.length, again.pairs.length, again.duplicate],
    [[], 0, 0, 1]
  );
});

test('sync planning: a bank account renamed at the bank keeps its link and adds nothing twice', () => {
  const w = full(
    [acct({ simplefinId: 'SF-1' })],
    [hand({ id: 'e1', sourceId: 'sf:acc-1:T1', deltaMinor: -450 })]
  );
  const plan = planSimplefinImport(
    w,
    syncOf(
      bank({
        name: 'Everyday Checking',
        transactions: [txn({ id: 'T1' }), txn({ id: 'T2', amount: '-2.00', posted: '2026-03-06' })],
      })
    ),
    { newId: counter() }
  );
  assert.deepEqual(plan.links, []);
  assert.deepEqual(plan.unlinked, []);
  assert.equal(plan.duplicate, 1);
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.entries[0].sourceId, 'sf:acc-1:T2');
  assert.equal(plan.orphanRows, 0);
  assert.deepEqual(plan.staleLinks, []);
});

test('sync planning: a stored link is not taken over by a name match to another bank account', () => {
  const w = full([acct({ simplefinId: 'SF-1' })]);
  const plan = planSimplefinImport(
    w,
    syncOf(
      bank({ id: 'SF-1', name: 'Renamed', transactions: [] }),
      bank({ id: 'SF-9', name: 'Checking', transactions: [txn()] })
    ),
    { newId: counter() }
  );
  assert.deepEqual(plan.linkedElsewhere, ['Checking']);
  assert.deepEqual(plan.links, []);
  assert.equal(plan.entries.length, 0);
});

test('sync planning: a stale stored link is kept, not replaced by a name match, and is reported', () => {
  const w = full([acct({ simplefinId: 'SF-OLD' })]);
  const plan = planSimplefinImport(w, syncOf(bank({ id: 'SF-NEW', transactions: [txn()] })), {
    newId: counter(),
  });
  assert.deepEqual(plan.links, []);
  assert.deepEqual(plan.linkedElsewhere, ['Checking']);
  assert.deepEqual(plan.staleLinks, ['Checking']);
  assert.equal(plan.entries.length, 0);
  applySimplefinPlan(w, plan);
  assert.equal(w.accounts[0].simplefinId, 'SF-OLD');
  validate(w);
  // When the old bank account is in a later reply, its link is live again and its rows land in the same account.
  const back = planSimplefinImport(w, syncOf(bank({ id: 'SF-OLD', transactions: [txn()] })), {
    newId: counter(),
  });
  assert.deepEqual(back.links, []);
  assert.deepEqual(back.staleLinks, []);
  assert.equal(back.entries.length, 1);
  assert.equal(back.entries[0].sourceId, 'sf:acc-1:T1');
});

test('sync planning: a stale stored link with no name match is reported, and its rows are orphans', () => {
  const w = full(
    [acct({ simplefinId: 'SF-OLD' })],
    [stored({ id: 'e0', sourceId: 'sf:acc-1:T0', deltaMinor: -100 })]
  );
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ id: 'SF-2', name: 'Joint', transactions: [] })),
    {
      newId: counter(),
    }
  );
  assert.deepEqual(plan.staleLinks, ['Checking']);
  assert.deepEqual(plan.unlinked, ['Joint']);
  assert.equal(plan.orphanRows, 1);
  assert.deepEqual(plan.links, []);
});

test('sync planning: a bank account without an ID is not linked, and a changed currency is skipped', () => {
  const noId = planSimplefinImport(
    full([acct()]),
    syncOf(bank({ id: '', transactions: [txn()] })),
    {
      newId: counter(),
    }
  );
  assert.deepEqual(noId.missingDetails, ['Checking']);
  assert.equal(noId.entries.length, 0);
  assert.deepEqual(noId.links, []);
  const changed = planSimplefinImport(
    full([acct({ simplefinId: 'SF-1' })]),
    syncOf(bank({ currency: 'EUR', transactions: [txn()] })),
    { newId: counter() }
  );
  assert.deepEqual(changed.currencyChanged, ['Checking']);
  assert.equal(changed.entries.length, 0);
});

test('sync planning: a new row pairs with a stored row in another account, and the pair validates', () => {
  const w = full(
    [acct({ simplefinId: 'SF-1' }), second({ simplefinId: 'SF-2' })],
    [
      stored({
        id: 'sav-in',
        accountId: 'acc-2',
        kind: 'income',
        category: 'Income',
        deltaMinor: 5000,
        sourceId: 'sf:acc-2:S1',
      }),
    ]
  );
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ transactions: [txn({ id: 'T9', posted: '2026-03-04', amount: '-50.00' })] })),
    { newId: counter(), batchId: 'sf-new' }
  );
  assert.equal(plan.entries.length, 1);
  assert.deepEqual(
    plan.pairs.map((p) => p.days),
    [1]
  );
  applySimplefinPlan(w, plan);
  validate(w);
  const legs = w.entries.filter((e) => e.kind === 'transfer');
  assert.equal(legs.length, 2);
  assert.equal(legs[0].pairId, legs[1].pairId);
  assert.deepEqual(legs.map((e) => e.matchedCategory).sort(), ['Income', 'Uncategorized']);
  assert.deepEqual(
    legs.map((e) => e.category),
    ['Transfer', 'Transfer']
  );
});

test('sync planning: legs already in the ledger pair on a sync that adds no rows', () => {
  const w = full(
    [acct(), second()],
    [
      stored({ id: 'o1', sourceId: 'sf:acc-1:X1', deltaMinor: -5000 }),
      stored({
        id: 'i1',
        accountId: 'acc-2',
        kind: 'income',
        category: 'Income',
        deltaMinor: 5000,
        sourceId: 'sf:acc-2:X2',
      }),
    ]
  );
  const plan = planSimplefinImport(w, syncOf(bank({ transactions: [] })), { newId: counter() });
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.pairs.length, 1);
  applySimplefinPlan(w, plan);
  validate(w);
  assert.equal(w.entries.filter((e) => e.kind === 'transfer').length, 2);
});

test('sync planning: legs the user unlinked are not paired again', () => {
  const w = full(
    [acct(), second()],
    [
      stored({ id: 'o1', sourceId: 'sf:acc-1:X1', deltaMinor: -5000, notTransfer: true }),
      stored({
        id: 'i1',
        accountId: 'acc-2',
        kind: 'income',
        category: 'Income',
        deltaMinor: 5000,
        sourceId: 'sf:acc-2:X2',
        notTransfer: true,
      }),
    ]
  );
  const plan = planSimplefinImport(w, syncOf(bank({ transactions: [] })), { newId: counter() });
  assert.equal(plan.pairs.length, 0);
});

test('sync planning: a hand entry that a bank row adopts can be one side of a pair', () => {
  const w = full(
    [acct({ simplefinId: 'SF-1' }), second({ simplefinId: 'SF-2' })],
    [
      hand({ id: 'h1', kind: 'expense', category: 'Uncategorized', deltaMinor: -450 }),
      stored({
        id: 's1',
        accountId: 'acc-2',
        kind: 'income',
        category: 'Income',
        deltaMinor: 450,
        sourceId: 'sf:acc-2:S1',
      }),
    ]
  );
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ transactions: [txn({ id: 'T1', amount: '-4.50' })] })),
    {
      newId: counter(),
    }
  );
  assert.deepEqual(plan.adopt, [{ entryId: 'h1', sourceId: 'sf:acc-1:T1' }]);
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.pairs.length, 1);
  applySimplefinPlan(w, plan);
  validate(w);
  const h1 = w.entries.find((e) => e.id === 'h1');
  assert.equal(h1.sourceId, 'sf:acc-1:T1');
  assert.equal(h1.kind, 'transfer');
});

test('sync planning: an amount with two possible partners is reported and left alone', () => {
  const w = full(
    [acct(), second()],
    [
      stored({ id: 'o1', sourceId: 'sf:acc-1:X1', deltaMinor: -5000, date: '2026-03-10' }),
      stored({
        id: 'i1',
        accountId: 'acc-2',
        kind: 'income',
        category: 'Income',
        deltaMinor: 5000,
        date: '2026-03-08',
        sourceId: 'sf:acc-2:X2',
      }),
      stored({
        id: 'i2',
        accountId: 'acc-2',
        kind: 'income',
        category: 'Income',
        deltaMinor: 5000,
        date: '2026-03-12',
        sourceId: 'sf:acc-2:X3',
      }),
    ]
  );
  // A sync with nothing new does not report the stored rows again.
  const quiet = planSimplefinImport(w, syncOf(bank({ transactions: [] })), { newId: counter() });
  assert.equal(quiet.pairs.length, 0);
  assert.equal(quiet.ambiguousPairs, 0);
  // A new row in the same amount is reported. The stored rows keep their two partners, so the new row has two too.
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ transactions: [txn({ id: 'T9', posted: '2026-03-10', amount: '-50.00' })] })),
    { newId: counter() }
  );
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.pairs.length, 0);
  assert.equal(plan.ambiguousPairs, 1);
});

test('sync planning: a bank account whose ID cannot be stored does not make a same-name account ambiguous', () => {
  const plan = planSimplefinImport(
    full([acct()]),
    syncOf(bank({ id: '', name: 'Checking' }), bank({ id: 'SF-2', name: 'Checking' })),
    { newId: counter() }
  );
  assert.deepEqual(plan.links, [{ accountId: 'acc-1', bankId: 'SF-2', name: 'Checking' }]);
  assert.deepEqual(plan.bankAmbiguous, []);
  assert.deepEqual(plan.missingDetails, ['Checking']);
});

test('sync planning: a bank ID that an archived account stores does not make a same-name account ambiguous', () => {
  const w = full([
    acct(),
    acct({ id: 'acc-old', name: 'Checking', archived: true, simplefinId: 'SF-1' }),
  ]);
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ id: 'SF-1', name: 'Checking' }), bank({ id: 'SF-2', name: 'Checking' })),
    { newId: counter() }
  );
  assert.deepEqual(plan.archivedIds, ['Checking']);
  assert.deepEqual(plan.bankAmbiguous, []);
  assert.deepEqual(plan.links, [{ accountId: 'acc-1', bankId: 'SF-2', name: 'Checking' }]);
});

test('sync planning: a bank account linked by ID does not make a same-name account ambiguous', () => {
  const w = full([acct({ simplefinId: 'SF-1' }), acct({ id: 'acc-3', name: 'Checking' })]);
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ id: 'SF-1', transactions: [] }), bank({ id: 'SF-9', transactions: [] })),
    { newId: counter() }
  );
  assert.deepEqual(plan.links, [{ accountId: 'acc-3', bankId: 'SF-9', name: 'Checking' }]);
  assert.deepEqual(plan.bankAmbiguous, []);
});

test('sync planning: a bank account that shares its ID does not make a same-name account ambiguous', () => {
  const plan = planSimplefinImport(
    full([acct({ id: 'acc-3' })]),
    syncOf(
      bank({ id: 'SF-5', name: 'Checking', transactions: [] }),
      bank({ id: 'SF-5', name: 'Savings', transactions: [] }),
      bank({ id: 'SF-9', name: 'Checking', transactions: [] })
    ),
    { newId: counter() }
  );
  assert.deepEqual(plan.duplicateIds, ['Checking', 'Savings']);
  assert.deepEqual(plan.links, [{ accountId: 'acc-3', bankId: 'SF-9', name: 'Checking' }]);
  assert.deepEqual(plan.bankAmbiguous, []);
});

test('sync planning: a linked bank account whose reply has no currency is reported as linked, not as missing details', () => {
  const w = full([acct({ simplefinId: 'SF-1' })], [stored({ id: 's1', sourceId: 'sf:acc-1:T1' })]);
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ currency: null, transactions: [txn({ id: 'T1' })] })),
    { newId: counter() }
  );
  assert.deepEqual(plan.unreportedCurrency, ['Checking']);
  assert.deepEqual(plan.missingDetails, []);
  assert.deepEqual(plan.links, []);
  assert.deepEqual(plan.staleLinks, []);
  assert.equal(plan.entries.length, 0);
});

test('sync planning: a whitespace-only transaction id is skipped with a reason, not stored', () => {
  const plan = planSimplefinImport(
    full([acct()]),
    syncOf(bank({ transactions: [txn({ id: '   ' })] })),
    { newId: counter() }
  );
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.invalid, 1);
  assert.deepEqual(plan.reasons, ['a transaction had no id or date']);
});

test('sync planning: a bank ID of exactly 200 characters links, and a source id of exactly 500 characters imports', () => {
  const bankId = 'B'.repeat(200);
  const plan = planSimplefinImport(
    full([acct()]),
    syncOf(bank({ id: bankId, transactions: [txn({ id: 'X'.repeat(491) })] })),
    { newId: counter() }
  );
  assert.deepEqual(plan.links, [{ accountId: 'acc-1', bankId, name: 'Checking' }]);
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.entries[0].sourceId.length, 500);
  assert.equal(plan.invalid, 0);
});

test('sync planning: a tax-reviewed expense is not paired by a sync, so it stays an expense for the tax report', () => {
  const reviewed = stored({
    id: 'o1',
    sourceId: 'sf:acc-1:X1',
    deltaMinor: -5000,
    date: '2026-03-10',
  });
  const w = full([acct(), second()], [reviewed]);
  w.tax = {
    reviews: [
      {
        id: 'r1',
        entryId: 'o1',
        basis: taxBasis(reviewed),
        businessMinor: 5000,
        purpose: 'Client meeting',
        reference: '',
        reviewedAt: '2026-03-11T00:00:00.000Z',
        remember: false,
      },
    ],
  };
  const plan = planSimplefinImport(
    w,
    syncOf(
      bank({
        id: 'SF-2',
        name: 'Savings',
        transactions: [
          txn({ id: 'Y1', posted: '2026-03-10', amount: '50.00', description: 'Deposit' }),
        ],
      })
    ),
    { newId: counter() }
  );
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.pairs.length, 0);
  assert.equal(plan.ambiguousPairs, 1);
  applySimplefinPlan(w, plan);
  validate(w);
  assert.equal(w.entries.find((e) => e.id === 'o1').kind, 'expense');
});

test('sync planning: a hand entry that a bank row adopts counts toward ambiguous pairs', () => {
  const w = full(
    [acct({ simplefinId: 'SF-1' }), second({ simplefinId: 'SF-2' })],
    [
      hand({ id: 'h1', kind: 'expense', category: 'Uncategorized', deltaMinor: -450 }),
      stored({
        id: 's1',
        accountId: 'acc-2',
        kind: 'income',
        category: 'Income',
        deltaMinor: 450,
        date: '2026-03-04',
        sourceId: 'sf:acc-2:S1',
      }),
      stored({
        id: 's2',
        accountId: 'acc-2',
        kind: 'income',
        category: 'Income',
        deltaMinor: 450,
        date: '2026-03-06',
        sourceId: 'sf:acc-2:S2',
      }),
    ]
  );
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ transactions: [txn({ id: 'T1', amount: '-4.50' })] })),
    {
      newId: counter(),
    }
  );
  assert.deepEqual(plan.adopt, [{ entryId: 'h1', sourceId: 'sf:acc-1:T1' }]);
  assert.equal(plan.pairs.length, 0);
  assert.equal(plan.ambiguousPairs, 1);
});

test('restore: a copy whose id is already in the ledger is refused, so an undo cannot duplicate a row', () => {
  const w = full([acct()], [hand({ id: 'h9' })]);
  assert.throws(() => restoreEntries(w, [hand({ id: 'h9' })]), /already in the ledger again/);
  assert.equal(w.entries.length, 1);
});

test('sync planning: a link that names a missing account cannot be applied', () => {
  const w = full([acct()]);
  assert.throws(
    () =>
      applySimplefinPlan(w, {
        links: [{ accountId: 'nope', bankId: 'SF-1', name: 'x' }],
        adopt: [],
        entries: [],
        pairs: [],
      }),
    /Account does not exist/
  );
});

test('sync planning: each reason a bank account is not linked has its own list', () => {
  // A bank ID that an archived local account still stores is not linked again.
  const archived = planSimplefinImport(
    full([acct({ archived: true, simplefinId: 'SF-1' })]),
    syncOf(bank({ id: 'SF-1', transactions: [txn()] })),
    { newId: counter() }
  );
  assert.deepEqual(archived.archivedIds, ['Checking']);
  assert.deepEqual(archived.links, []);
  assert.equal(archived.entries.length, 0);
  // Two unlinked bank accounts with one name and currency: neither is guessed.
  const twinBank = planSimplefinImport(
    full([acct()]),
    syncOf(bank({ id: 'SF-1' }), bank({ id: 'SF-2' })),
    {
      newId: counter(),
    }
  );
  assert.deepEqual(twinBank.bankAmbiguous, ['Checking', 'Checking']);
  assert.deepEqual(twinBank.links, []);
  // Two unlinked local accounts with one name and currency: the match is not guessed.
  const twinLocal = planSimplefinImport(
    full([acct(), second({ name: 'Checking' })]),
    syncOf(bank({ id: 'SF-1' })),
    { newId: counter() }
  );
  assert.deepEqual(twinLocal.ambiguous, ['Checking']);
  assert.deepEqual(twinLocal.links, []);
  // The matching local account already has a different bank link.
  const elsewhere = planSimplefinImport(
    full([acct({ simplefinId: 'SF-9' })]),
    syncOf(bank({ id: 'SF-1' })),
    {
      newId: counter(),
    }
  );
  assert.deepEqual(elsewhere.linkedElsewhere, ['Checking']);
  // No local account has the name and currency at all.
  const unmatched = planSimplefinImport(
    full([acct()]),
    syncOf(bank({ id: 'SF-1', name: 'Joint' })),
    {
      newId: counter(),
    }
  );
  assert.deepEqual(unmatched.unlinked, ['Joint']);
  // A bank ID that two bank accounts in one reply share identifies neither, so no rows are imported.
  const shared = planSimplefinImport(
    full([acct({ simplefinId: 'SF-1' })]),
    syncOf(
      bank({ id: 'SF-1', transactions: [txn()] }),
      bank({ id: 'SF-1', name: 'Savings', transactions: [txn({ id: 'T2' })] })
    ),
    { newId: counter() }
  );
  assert.deepEqual(shared.duplicateIds, ['Checking', 'Savings']);
  assert.deepEqual(shared.links, []);
  assert.equal(shared.entries.length, 0);
  // A live link whose bank account reports no currency is kept and reported as unreported, not as missing details.
  const noCurrency = planSimplefinImport(
    full([acct({ simplefinId: 'SF-1' })]),
    syncOf(bank({ currency: null, transactions: [txn()] })),
    { newId: counter() }
  );
  assert.deepEqual(noCurrency.unreportedCurrency, ['Checking']);
  assert.deepEqual(noCurrency.missingDetails, []);
  assert.deepEqual(noCurrency.currencyChanged, []);
  assert.equal(noCurrency.entries.length, 0);
});

test('sync planning: a blank bank ID, or one over 200 characters, is not linked', () => {
  for (const id of ['   ', 'x'.repeat(201)]) {
    const plan = planSimplefinImport(full([acct()]), syncOf(bank({ id, transactions: [txn()] })), {
      newId: counter(),
    });
    assert.deepEqual(plan.missingDetails, ['Checking'], id);
    assert.deepEqual(plan.links, [], id);
    assert.equal(plan.entries.length, 0, id);
  }
});

test('sync planning: a transaction id too long to store is skipped with a reason, and the rest of the sync lands', () => {
  const plan = planSimplefinImport(
    full([acct({ simplefinId: 'SF-1' })]),
    syncOf(bank({ transactions: [txn({ id: 'y'.repeat(500) }), txn({ id: 'T2' })] })),
    { newId: counter() }
  );
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.entries[0].sourceId, 'sf:acc-1:T2');
  assert.equal(plan.invalid, 1);
  assert.deepEqual(plan.reasons, ['a transaction id is too long to store']);
});

test('sync planning: a hand entry is not adopted by a transaction id too long to store', () => {
  const w = full(
    [acct({ simplefinId: 'SF-1' })],
    [hand({ id: 'h1', deltaMinor: -450, date: '2026-03-05' })]
  );
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ transactions: [txn({ id: 'y'.repeat(500) })] })),
    { newId: counter() }
  );
  assert.deepEqual(plan.adopt, []);
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.invalid, 1);
  applySimplefinPlan(w, plan);
  validate(w);
  assert.equal(w.entries[0].sourceId, undefined);
});

test('sync planning: adopting a hand entry keeps a current tax review current, and leaves a stale one stale', () => {
  const entry = hand({ id: 'h1', deltaMinor: -450, date: '2026-03-05' });
  const staleEntry = { ...entry, deltaMinor: -999 };
  const taxReview = (id, basis) => ({
    id,
    entryId: 'h1',
    basis,
    businessMinor: 0,
    purpose: '',
    reference: '',
    remember: false,
    reviewedAt: '2026-03-06T00:00:00.000Z',
  });
  const w = full([acct({ simplefinId: 'SF-1' })], [entry]);
  w.tax = {
    reviews: [taxReview('r-current', taxBasis(entry)), taxReview('r-stale', taxBasis(staleEntry))],
  };
  validate(w);
  const plan = planSimplefinImport(
    w,
    syncOf(bank({ transactions: [txn({ id: 'T1', amount: '-4.50' })] })),
    { newId: counter() }
  );
  assert.deepEqual(plan.adopt, [{ entryId: 'h1', sourceId: 'sf:acc-1:T1' }]);
  applySimplefinPlan(w, plan);
  validate(w);
  const adopted = w.entries.find((e) => e.id === 'h1');
  assert.equal(adopted.sourceId, 'sf:acc-1:T1');
  assert.equal(w.tax.reviews[0].basis, taxBasis(adopted));
  assert.equal(w.tax.reviews[1].basis, taxBasis(staleEntry));
});

test('sync planning: orphan rows count only rows in active accounts that this sync did not link', () => {
  const row = stored({ id: 'o1', sourceId: 'sf:acc-1:X1', deltaMinor: -100 });
  // Its bank account is missing from the reply: an orphan.
  const missing = planSimplefinImport(full([acct({ simplefinId: 'SF-1' })], [row]), syncOf(), {
    newId: counter(),
  });
  assert.equal(missing.orphanRows, 1);
  // Its bank account is in the reply with a new currency: a currency change, not an orphan.
  const changed = planSimplefinImport(
    full([acct({ simplefinId: 'SF-1' })], [row]),
    syncOf(bank({ currency: 'EUR' })),
    { newId: counter() }
  );
  assert.deepEqual(changed.currencyChanged, ['Checking']);
  assert.equal(changed.orphanRows, 0);
  // Its account is archived, so it is no longer part of the ledger.
  const archivedRows = planSimplefinImport(full([acct({ archived: true })], [row]), syncOf(), {
    newId: counter(),
  });
  assert.equal(archivedRows.orphanRows, 0);
  // This sync links its account by name, so it is not an orphan.
  const linked = planSimplefinImport(full([acct()], [row]), syncOf(bank({ transactions: [] })), {
    newId: counter(),
  });
  assert.equal(linked.orphanRows, 0);
});

test('simplefin: a setup token for a host outside the bridge is refused before any request', async () => {
  const calls = stubFetch(json({}));
  const token = b64('https://evil.example.test/claim/abc');
  await assert.rejects(simplefinClaim(token), /must point at bridge\.simplefin\.org/);
  assert.equal(calls.length, 0);
});
