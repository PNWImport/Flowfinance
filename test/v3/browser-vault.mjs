// Real-browser checks for the vault lock, Delete all, backup restore, lock-copy recovery and SimpleFIN sync.
// Run: node test/v3/browser-vault.mjs   (also run by test/v3/run-browser.mjs)
// The SimpleFIN bridge is answered by the test (page.route), so no bank service is contacted. Those
// answers carry permissive CORS headers so the app is exercised; how the real bridge answers browsers
// is not known from here and stays an open item in docs/roadmap.md.
// Bodies passed to page.evaluate() run in the page, so the browser globals they use are declared here.
/* global localStorage, Storage */
import { createSuite, assert, act, go, expectStatus, open, storedWorkspace } from './harness.mjs';

const { scenario, finish } = await createSuite();
const PASS = 'correct horse battery';
const NEXT_PASS = 'a second passphrase';
const BRIDGE = /bridge\.simplefin\.org/;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization',
};
const STALE = /changed in another window/;
const QUOTA = /out of storage space|Nothing was changed/;
// A page that is an SVG document has no icon link, so Chromium requests /favicon.ico for it and logs the 404.
// The app makes no such request, and its own 404s still fail a scenario through the response watcher.
const FAVICON_404 = /status of 404 \(Not Found\)/;

async function addChecking(page) {
  await submitAccount(page, 'E2E Checking', '1000.00');
  await expectStatus(page, /account/);
}

async function submitAccount(page, name, opening = '0.00') {
  await go(page, 'accounts');
  // Open the editor without toggling it: a click on its summary would close an editor that is already open.
  await page.evaluate(() => {
    const editor = document.getElementById('account-editor');
    if (editor) editor.open = true;
  });
  await page.fill('#account-form [name=name]', name);
  await page.selectOption('#account-form [name=currency]', 'USD');
  await page.fill('#account-form [name=opening]', opening);
  await page.click('#account-form button[type=submit]');
}

async function enableLock(page) {
  await go(page, 'data');
  await page.click('#vault-enable-btn');
  await page.fill('#vault-pass-new', PASS);
  await page.fill('#vault-pass-confirm', PASS);
  await page.click('#vault-setup-form button[type=submit]');
  await expectStatus(page, /Vault lock enabled/);
}

async function unlock(page, passphrase) {
  await page.waitForSelector('#lock-screen:not([hidden])');
  await page.fill('#lock-pass', passphrase);
  await page.click('#lock-form button[type=submit]');
}

/** The lock screen hides before the lock copy is checked, so checks that read the data wait for this. */
function waitUnlocked(page) {
  return page.waitForFunction(() => document.body.dataset.unlock === 'unlocked', null, {
    timeout: 20000,
  });
}

async function bodyText(page) {
  return page.evaluate(() => document.body.textContent ?? '');
}

/** Every write of the lock copy fails the way a full browser storage does. The ledger is not affected. */
function failLockCopyWrites(page) {
  return page.evaluate((key) => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key)
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return set.call(this, name, value);
    };
  }, 'ff-v3-vault-data');
}

/** Delete the app's database from a same-origin page that does not run the app, so no open connection holds it. */
async function deleteWorkspaceDatabase(ctx, base, watch) {
  const helper = await ctx.newPage();
  watch(helper);
  await helper.goto(base + 'icon.svg');
  await helper.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase('FlowFinanceV3Development');
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        setTimeout(() => reject(new Error('deleting the database was blocked')), 15000);
      })
  );
  await helper.close();
}

/** The SimpleFIN bridge as a test double: the claim returns an access URL, and each sync returns one
 * fixed set of accounts. Every sync request is recorded in `calls`. */
async function routeBridge(page, calls) {
  const now = Math.floor(Date.now() / 1000);
  const ago = (days) => now - days * 86400;
  await page.route(BRIDGE, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      return route.fulfill({
        status: 200,
        headers: CORS,
        contentType: 'text/plain',
        body: 'https://user:pw@bridge.simplefin.org/simplefin',
      });
    }
    calls.push(req.url());
    const body = {
      errors: ['Savings needs sign-in'],
      accounts: [
        {
          id: 'SF-1',
          name: 'E2E Checking',
          currency: 'USD',
          org: { name: 'Test Bank' },
          transactions: [
            { id: 't-1', posted: ago(2), amount: '-12.34', description: 'Coffee' },
            { id: 't-2', posted: ago(3), amount: '2500.00', description: 'Salary' },
            { id: 't-3', posted: ago(3), amount: '-1.005', description: 'Too precise' },
            { id: 't-4', posted: ago(1), amount: '-5.00', pending: true, description: 'Pending' },
            { id: 't-5', posted: ago(4), amount: '-7.00', description: 'Coffee' },
          ],
        },
        { id: 'SF-2', name: 'Unknown card', currency: 'USD', transactions: [] },
      ],
    };
    return route.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

/** Connect SimpleFIN through the settings form and wait until the sync controls appear. */
async function connectSimplefin(page) {
  await go(page, 'data');
  const token = Buffer.from('https://bridge.simplefin.org/simplefin/claim/test-token').toString(
    'base64'
  );
  await page.fill('#simplefin-claim-form [name=token]', token);
  await page.click('#simplefin-claim-btn');
  await page.waitForFunction(() => !document.getElementById('simplefin-sync-wrap').hidden, null, {
    timeout: 20000,
  });
}

/** Press Sync and return what the sync reported. */
async function syncAndRead(page) {
  await page.click('#simplefin-sync-btn');
  await page.waitForFunction(
    () => !/Syncing/.test(document.getElementById('simplefin-sync-status').textContent),
    null,
    { timeout: 20000 }
  );
  return page.textContent('#simplefin-sync-status');
}

/** Record one expense by hand on the transactions page. */
async function enterExpense(page, { account, date, description, amount }) {
  await go(page, 'transactions');
  await open(page, 'entry-editor');
  const value = await page.evaluate(
    (label) =>
      [...document.querySelectorAll('#entry-form [name=accountId] option')].find((o) =>
        o.textContent.includes(label)
      )?.value ?? '',
    account
  );
  assert(value, `no account named ${account} in the transaction form`);
  await page.selectOption('#entry-form [name=accountId]', value);
  await page.fill('#entry-form [name=date]', date);
  await page.fill('#entry-form [name=description]', description);
  await page.fill('#entry-form [name=amount]', amount);
  await act(page, () => page.click('#entry-form button[type=submit]'), /Transaction saved/);
}

await scenario(
  'passphrase lock: a wrong passphrase is refused and the right one opens the data',
  async (page) => {
    await addChecking(page);
    await enableLock(page);
    await page.reload();
    await unlock(page, 'wrong passphrase');
    await page.waitForSelector('#lock-error:not([hidden])');
    await unlock(page, PASS);
    await page.waitForFunction(() => document.getElementById('lock-screen').hidden);
    await waitUnlocked(page);
    await go(page, 'accounts');
    assert((await bodyText(page)).includes('E2E Checking'), 'the account did not survive the lock');
  }
);

await scenario(
  'Delete all under a lock: the lock copy goes too, so unlocking cannot bring the data back',
  async (page) => {
    await addChecking(page);
    await enableLock(page);
    await go(page, 'data');
    await page.fill('#reset-workspace [name=confirm]', 'DELETE ALL');
    await page.click('#reset-workspace button[type=submit]');
    await page.waitForSelector('#lock-screen:not([hidden])', { timeout: 20000 });
    await unlock(page, PASS);
    await page.waitForFunction(() => document.getElementById('lock-screen').hidden);
    await waitUnlocked(page);
    await go(page, 'accounts');
    assert(
      !(await bodyText(page)).includes('E2E Checking'),
      'the deleted account came back after unlock: the lock copy was not removed'
    );
  }
);

await scenario(
  'backup restore under the lock: restoring an empty backup empties the lock copy too',
  async (page) => {
    await enableLock(page);
    await go(page, 'data');
    // An encrypted backup of the empty ledger.
    await page.fill('#backup-form [name=pass]', PASS);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#backup-form button[type=submit]'),
    ]);
    const backupPath = await download.path();
    // The ledger gains an account, which the lock copy follows.
    await addChecking(page);
    await go(page, 'data');
    await page.setInputFiles('#restore-form [name=file]', backupPath);
    await page.fill('#restore-form [name=pass]', PASS);
    await page.click('#restore-form button[type=submit]');
    await expectStatus(page, /Backup authenticated and restored/);
    // If the restore left the old copy in place, unlocking would bring the removed account back.
    await page.reload();
    await unlock(page, PASS);
    await page.waitForFunction(() => document.getElementById('lock-screen').hidden);
    await waitUnlocked(page);
    await go(page, 'accounts');
    assert(
      !(await bodyText(page)).includes('E2E Checking'),
      'the account the backup removed came back after unlock: the lock copy was not refreshed'
    );
  }
);

await scenario(
  'backup restore is refused when the lock copy cannot be written, and the ledger keeps its data',
  async (page) => {
    await enableLock(page);
    await go(page, 'data');
    await page.fill('#backup-form [name=pass]', PASS);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#backup-form button[type=submit]'),
    ]);
    const backupPath = await download.path();
    await addChecking(page);
    await go(page, 'data');
    await failLockCopyWrites(page);
    await page.setInputFiles('#restore-form [name=file]', backupPath);
    await page.fill('#restore-form [name=pass]', PASS);
    await act(page, () => page.click('#restore-form button[type=submit]'), QUOTA, { error: true });
    await go(page, 'accounts');
    assert(
      (await bodyText(page)).includes('E2E Checking'),
      'the refused restore removed the account from the ledger'
    );
    // After a reload the lock copy still holds the account, so unlocking shows the same data.
    await page.reload();
    await unlock(page, PASS);
    await waitUnlocked(page);
    await go(page, 'accounts');
    assert(
      (await bodyText(page)).includes('E2E Checking'),
      'the account was lost after the refused restore'
    );
  }
);

await scenario(
  'lock copy that cannot be read pauses changes, and nothing overwrites it until the lock is turned off',
  async (page) => {
    await addChecking(page);
    await enableLock(page);
    // The state a damaged profile leaves: the lock copy does not decrypt and the live ledger is empty.
    await page.evaluate(async () => {
      localStorage.setItem(
        'ff-v3-vault-data',
        JSON.stringify({ iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAA' })
      );
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('FlowFinanceV3Development');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('workspace', 'readwrite');
          const store = tx.objectStore('workspace');
          const get = store.get('current');
          get.onsuccess = () =>
            store.put(
              {
                schema: 1,
                revision: get.result.revision + 1,
                accounts: [],
                entries: [],
                budgets: [],
              },
              'current'
            );
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    });
    await page.reload();
    await unlock(page, PASS);
    await page.waitForFunction(() => document.getElementById('lock-screen').hidden);
    await waitUnlocked(page);
    await expectStatus(page, /Changes are paused/, { error: true });
    // A change is refused before it reaches the database, so the damaged copy stays as it was.
    await act(
      page,
      () => submitAccount(page, 'Refused while paused', '5.00'),
      /Changes are paused/,
      { error: true }
    );
    const copy = await page.evaluate(() => localStorage.getItem('ff-v3-vault-data'));
    assert(copy.includes('AAAAAAAAAAAAAAAA'), 'the unreadable lock copy was overwritten');
    // Turning the lock off is the explicit way to start over; the copy is removed with it.
    await go(page, 'data');
    await page.click('#vault-disable-btn');
    await expectStatus(page, /Vault lock removed/);
    assert(
      (await page.evaluate(() => localStorage.getItem('ff-v3-vault-data'))) === null,
      'the lock copy was kept after the lock was turned off'
    );
    await act(page, () => submitAccount(page, 'After the lock', '5.00'), /account/);
  }
);

await scenario(
  'lock copy: when the ledger database is lost, unlocking rebuilds the data from the lock copy',
  async (page, { ctx, base, watch }) => {
    await enableLock(page);
    const before = await page.evaluate(() => localStorage.getItem('ff-v3-vault-data'));
    await addChecking(page);
    // The lock copy follows the ledger write. Wait for it before the page is closed.
    await page.waitForFunction(
      (prev) => localStorage.getItem('ff-v3-vault-data') !== prev,
      before,
      { timeout: 20000 }
    );
    await page.close();
    await deleteWorkspaceDatabase(ctx, base, watch);
    const reopened = await ctx.newPage();
    watch(reopened);
    await reopened.goto(base);
    await unlock(reopened, PASS);
    await waitUnlocked(reopened);
    await go(reopened, 'accounts');
    assert(
      (await bodyText(reopened)).includes('E2E Checking'),
      'the account did not come back from the lock copy'
    );
  },
  { allowErrors: FAVICON_404 }
);

await scenario(
  'vault setup that cannot write its lock copy is taken back, and the dialog says why',
  async (page) => {
    await addChecking(page);
    await failLockCopyWrites(page);
    await go(page, 'data');
    await page.click('#vault-enable-btn');
    await page.fill('#vault-pass-new', PASS);
    await page.fill('#vault-pass-confirm', PASS);
    await page.click('#vault-setup-form button[type=submit]');
    await page.waitForFunction(
      () => {
        const error = document.getElementById('vault-setup-error');
        return !error.hidden && /out of storage space/.test(error.textContent);
      },
      null,
      { timeout: 20000 }
    );
    await page.reload();
    assert(
      (await page.evaluate(() => localStorage.getItem('ff-v3-vault'))) === null,
      'a half-made lock was left behind'
    );
    await go(page, 'accounts');
    assert(
      (await bodyText(page)).includes('E2E Checking'),
      'the account was lost during the failed setup'
    );
  }
);

await scenario(
  'change passphrase: a wrong current passphrase is refused, and the new one opens the vault',
  async (page) => {
    await addChecking(page);
    await enableLock(page);
    await go(page, 'data');
    await page.click('#vault-change-btn');
    await page.fill('#vault-change-form [name=current]', 'not the passphrase');
    await page.fill('#vault-change-form [name=new]', NEXT_PASS);
    await page.fill('#vault-change-form [name=confirm]', NEXT_PASS);
    await act(
      page,
      () => page.click('#vault-change-form button[type=submit]'),
      /Current passphrase is wrong/,
      { error: true }
    );
    await page.fill('#vault-change-form [name=current]', PASS);
    await act(
      page,
      () => page.click('#vault-change-form button[type=submit]'),
      /Vault passphrase changed/
    );
    await page.reload();
    await unlock(page, PASS);
    await page.waitForSelector('#lock-error:not([hidden])');
    await unlock(page, NEXT_PASS);
    await page.waitForFunction(() => document.getElementById('lock-screen').hidden);
    await waitUnlocked(page);
    await go(page, 'accounts');
    assert(
      (await bodyText(page)).includes('E2E Checking'),
      'the account did not survive the passphrase change'
    );
  }
);

await scenario(
  'two windows: a lock removed in one window is reported in the other, which stays locked until reloaded',
  async (page, { ctx, base, watch }) => {
    await addChecking(page);
    await enableLock(page);
    const other = await ctx.newPage();
    watch(other);
    await other.goto(base);
    await other.waitForSelector('#lock-screen:not([hidden])');
    // The first window still holds the key, so it can remove the lock.
    await go(page, 'data');
    await page.click('#vault-disable-btn');
    await expectStatus(page, /Vault lock removed/);
    // The locked window hears about the change, and refuses its old passphrase instead of trying it.
    await other.waitForFunction(
      () => /changed in another window/.test(document.getElementById('lock-error').textContent),
      null,
      { timeout: 20000 }
    );
    await unlock(other, PASS);
    await other.waitForFunction(
      () =>
        !document.getElementById('lock-error').hidden &&
        /changed in another window/.test(document.getElementById('lock-error').textContent),
      null,
      { timeout: 20000 }
    );
    // Removing the lock keeps the ledger, so a reload shows the account.
    await other.reload();
    await other.waitForSelector('nav button[data-page] svg');
    await go(other, 'accounts');
    assert(
      (await bodyText(other)).includes('E2E Checking'),
      'removing the lock in one window lost the data'
    );
  }
);

await scenario(
  'two windows: an unlocked window refuses its own changes after the lock is removed in another window',
  async (page, { ctx, base, watch }) => {
    await addChecking(page);
    await enableLock(page);
    const other = await ctx.newPage();
    watch(other);
    await other.goto(base);
    await unlock(other, PASS);
    await waitUnlocked(other);
    await go(page, 'data');
    await page.click('#vault-disable-btn');
    await expectStatus(page, /Vault lock removed/);
    await other.waitForFunction(
      () => /changed in another window/.test(document.getElementById('status').textContent),
      null,
      { timeout: 20000 }
    );
    await act(other, () => submitAccount(other, 'Refused after the change', '5.00'), STALE, {
      error: true,
    });
    const ws = await storedWorkspace(other);
    assert(
      !ws.accounts.some((a) => a.name === 'Refused after the change'),
      'a window that still held the old key saved a change'
    );
  }
);

await scenario(
  'SimpleFIN: one request per sync; rows that fit import, the rest are reported, a second sync adds nothing',
  async (page) => {
    const calls = [];
    await routeBridge(page, calls);
    await addChecking(page);
    await connectSimplefin(page);

    const first = await syncAndRead(page);
    assert(/Imported 3 new transactions\./.test(first), `first sync: ${first}`);
    assert(
      /Too many decimal places for USD/.test(first),
      `first sync did not report the bad row: ${first}`
    );
    assert(/1 still pending/.test(first), `first sync did not report the pending row: ${first}`);
    assert(
      /Unknown card/.test(first),
      `first sync did not name the unlinked bank account: ${first}`
    );
    assert(
      /Savings needs sign-in/.test(first),
      `first sync did not show the bridge message: ${first}`
    );
    assert(calls.length === 1, `a sync should make one bridge request, made ${calls.length}`);

    await page.reload();
    await go(page, 'data');
    const second = await syncAndRead(page);
    assert(/No new transactions\. 3 already in your ledger/.test(second), `second sync: ${second}`);
    assert(calls.length === 2, `second sync request count: ${calls.length}`);
  },
  { bypassCSP: true, allowExternal: BRIDGE }
);

await scenario(
  'SimpleFIN: a row the user deleted is not imported again, and undo brings it back once',
  async (page) => {
    const calls = [];
    await routeBridge(page, calls);
    await addChecking(page);
    await connectSimplefin(page);
    assert(/Imported 3 new transactions\./.test(await syncAndRead(page)), 'first sync');

    await go(page, 'transactions');
    await page.click('button[aria-label="Delete Salary"]');
    await expectStatus(page, /Deleted\./);

    await go(page, 'data');
    const afterDelete = await syncAndRead(page);
    assert(
      /No new transactions\. 2 already in your ledger\. 1 transaction you deleted earlier was not imported again\./.test(
        afterDelete
      ),
      `a deleted row was not remembered: ${afterDelete}`
    );

    await go(page, 'transactions');
    await page.click('#undo');
    await expectStatus(page, /Deletion undone/);

    await go(page, 'data');
    const afterUndo = await syncAndRead(page);
    assert(
      /No new transactions\. 3 already in your ledger/.test(afterUndo),
      `undo did not clear the deletion: ${afterUndo}`
    );
    assert(
      calls.length === 3,
      `three syncs should make three bridge requests, made ${calls.length}`
    );
  },
  { bypassCSP: true, allowExternal: BRIDGE }
);

await scenario(
  'SimpleFIN: an expense entered by hand is linked to its bank row, not imported again',
  async (page) => {
    const calls = [];
    await routeBridge(page, calls);
    await addChecking(page);
    // The bank reports this coffee two days ago. The same day and amount are entered by hand first.
    const posted = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    await enterExpense(page, {
      account: 'E2E Checking',
      date: posted,
      description: 'Coffee',
      amount: '12.34',
    });
    const before = (await storedWorkspace(page)).entries.length;
    await connectSimplefin(page);

    const first = await syncAndRead(page);
    assert(/Imported 2 new transactions\./.test(first), `first sync: ${first}`);
    assert(
      /1 transaction you entered by hand matches the bank and was linked, not added again\./.test(
        first
      ),
      `the hand entry was not linked: ${first}`
    );
    let ws = await storedWorkspace(page);
    assert(
      ws.entries.length === before + 2,
      `expected two imports beside the hand entry: ${ws.entries.length - before} added`
    );
    const sameDay = ws.entries.filter((e) => e.date === posted && e.description === 'Coffee');
    assert(sameDay.length === 1, `the bank row was added beside the hand entry: ${sameDay.length}`);
    assert(
      typeof sameDay[0].sourceId === 'string' && sameDay[0].sourceId.startsWith('sf:'),
      'the hand entry was not linked to its bank row'
    );

    // A later sync recognises the linked row by its bank id, so it adds nothing.
    await page.reload();
    await go(page, 'data');
    const second = await syncAndRead(page);
    assert(/No new transactions\./.test(second), `second sync: ${second}`);
    ws = await storedWorkspace(page);
    assert(
      ws.entries.length === before + 2,
      `the second sync changed the ledger: ${ws.entries.length - before} added`
    );
  },
  { bypassCSP: true, allowExternal: BRIDGE }
);

await finish();
