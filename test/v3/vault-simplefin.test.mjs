// Vault lock and SimpleFIN client tests. Run: node --test test/v3/
// Both modules touch only localStorage, crypto.subtle and fetch, so a Map-backed stub is enough.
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
} from '../../v3/dist/vault.js';
import { simplefinAccounts, simplefinTransactions } from '../../v3/dist/simplefin.js';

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

beforeEach(() => {
  globalThis.localStorage = memoryStorage();
});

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

function stubFetch(body) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers ?? {} });
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return calls;
}

const ACCESS = 'https://user:secret@bridge.example.test/simplefin';

test('simplefin: accounts are read from the access path plus /accounts, credentials in a header', async () => {
  const calls = stubFetch({
    accounts: [{ id: 'A1', name: 'Checking', currency: 'usd', balance: '1.00' }],
  });
  const accounts = await simplefinAccounts(ACCESS);
  assert.equal(calls[0].url, 'https://bridge.example.test/simplefin/accounts');
  assert.match(calls[0].headers.Authorization, /^Basic /);
  assert.equal(accounts[0].currency, 'USD');
});

test('simplefin: a trailing slash on the access URL does not double up', async () => {
  const calls = stubFetch({ accounts: [] });
  await simplefinAccounts(ACCESS + '/');
  assert.equal(calls[0].url, 'https://bridge.example.test/simplefin/accounts');
});

test('simplefin: transactions request sends start-date to the same endpoint', async () => {
  const calls = stubFetch({
    accounts: [
      {
        id: 'A1',
        transactions: [{ id: 'T1', posted: 1767225600, amount: '-4.50', description: ' Coffee ' }],
      },
    ],
  });
  const txns = await simplefinTransactions(ACCESS, 'A1', '2026-01-01');
  assert.equal(
    calls[0].url,
    `https://bridge.example.test/simplefin/accounts?start-date=${Date.UTC(2026, 0, 1) / 1000}`
  );
  assert.deepEqual(txns, [
    { id: 'T1', posted: '2026-01-01', amount: '-4.50', description: 'Coffee', memo: '' },
  ]);
});
