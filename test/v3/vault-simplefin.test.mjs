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
} from '../../v3/dist/vault.js';
import {
  simplefinSetUrl,
  simplefinGetUrl,
  simplefinVaultBound,
  simplefinClaim,
  simplefinSync,
  planSimplefinImport,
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

// ── SimpleFIN: bridge calls ───────────────────────────────────────────────────

const ACCESS = 'https://user:secret@bridge.example.test/simplefin';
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
    `https://bridge.example.test/simplefin/accounts?start-date=${Date.UTC(2026, 0, 1) / 1000}`
  );
  assert.match(calls[0].headers.Authorization, /^Basic /);
  assert.equal(sync.accounts[0].currency, 'USD');
  assert.equal(calls.length, 1, 'one request per sync, not one per account');
  assert.ok(calls[0].signal, 'requests carry a timeout signal');
});

test('simplefin: a trailing slash on the access URL does not double up', async () => {
  const calls = stubFetch(json({ accounts: [] }));
  await simplefinSync(ACCESS + '/', START);
  assert.match(calls[0].url, /^https:\/\/bridge\.example\.test\/simplefin\/accounts\?/);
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
  await simplefinSync('https://user:100%@bridge.example.test/simplefin', START);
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
  await assert.rejects(simplefinClaim(b64('http://claim.example.test/x')), /https/);
  assert.equal(calls.length, 0);
});

test('simplefin: a rejected setup token says that tokens work once', async () => {
  stubFetch(() => new Response('', { status: 403 }));
  await assert.rejects(simplefinClaim(b64('https://claim.example.test/x')), /work once/);
});

test('simplefin: a claim returns the access URL', async () => {
  const calls = stubFetch(
    () => new Response('https://user:pw@bridge.example.test/simplefin\n', { status: 200 })
  );
  const url = await simplefinClaim(b64('https://claim.example.test/x'));
  assert.equal(url, 'https://user:pw@bridge.example.test/simplefin');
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
    simplefinClaim(b64('https://claim.example.test/x')),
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
    simplefinClaim(b64('https://claim.example.test/x')),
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
