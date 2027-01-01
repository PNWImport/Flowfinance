// Tests for notify.js, store.js, backup.js and migration.js edge cases.
// Browser globals (window, Notification, IndexedDB) are replaced by small in-test fakes.
import { test, describe, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

import {
  emptyWorkspace,
  createAccount,
  record,
  balances,
  budgetRows,
  validate,
} from '../../v3/dist/domain.js';
import { postOccurrence } from '../../v3/dist/planning.js';
import { WorkspaceStore } from '../../v3/dist/store.js';
import { encryptBackup, decryptBackup } from '../../v3/dist/backup.js';
import { migrateLegacy } from '../../v3/dist/migration.js';
import {
  notify,
  notificationsSupported,
  notificationsGranted,
  requestNotificationPermission,
  runNotificationCheck,
} from '../../v3/dist/notify.js';

// ---------- Notification fake ----------
const shown = [];
let focused = 0;
class FakeNotification {
  static permission = 'default';
  static requestResult = 'granted';
  static requested = 0;
  static async requestPermission() {
    FakeNotification.requested++;
    return FakeNotification.requestResult;
  }
  constructor(title, opts) {
    this.title = title;
    this.opts = opts;
    this.closed = false;
    shown.push(this);
  }
  close() {
    this.closed = true;
  }
}
function installNotifications(permission = 'granted') {
  globalThis.window = { Notification: FakeNotification, focus: () => focused++ };
  globalThis.Notification = FakeNotification;
  FakeNotification.permission = permission;
  FakeNotification.requested = 0;
  shown.length = 0;
}
function uninstallNotifications() {
  globalThis.window = {};
  delete globalThis.Notification;
}

function ws() {
  const w = emptyWorkspace();
  createAccount(w, { name: 'Checking', currency: 'USD', kind: 'checking', openingMinor: 0 }, 'chk');
  return w;
}

describe('notify: permission helpers', () => {
  test('unsupported browser: all helpers report false and never throw', async () => {
    uninstallNotifications();
    assert.equal(notificationsSupported(), false);
    assert.equal(notificationsGranted(), false);
    assert.equal(await requestNotificationPermission(), false);
    notify('x'); // no-op
  });
  test('granted short-circuits without prompting', async () => {
    installNotifications('granted');
    assert.equal(notificationsSupported(), true);
    assert.equal(notificationsGranted(), true);
    assert.equal(await requestNotificationPermission(), true);
    assert.equal(FakeNotification.requested, 0);
  });
  test('denied returns false without prompting', async () => {
    installNotifications('denied');
    assert.equal(notificationsGranted(), false);
    assert.equal(await requestNotificationPermission(), false);
    assert.equal(FakeNotification.requested, 0);
  });
  test('default prompts and reflects the user answer', async () => {
    installNotifications('default');
    FakeNotification.requestResult = 'granted';
    assert.equal(await requestNotificationPermission(), true);
    FakeNotification.requestResult = 'denied';
    assert.equal(await requestNotificationPermission(), false);
    assert.equal(FakeNotification.requested, 2);
  });
});

describe('notify()', () => {
  test('no-op when not granted', () => {
    installNotifications('default');
    notify('Hello');
    assert.equal(shown.length, 0);
  });
  test('shows with default icons, caller opts override, click focuses and closes', () => {
    installNotifications('granted');
    focused = 0;
    notify('Hello', { body: 'b', tag: 't', icon: '/custom.png' });
    assert.equal(shown.length, 1);
    const n = shown[0];
    assert.equal(n.title, 'Hello');
    assert.deepEqual(n.opts, {
      icon: '/custom.png',
      body: 'b',
      tag: 't',
    });
    notify('Plain');
    const icon = new URL(shown[1].opts.icon, new URL('../../v3/index.html', import.meta.url));
    assert.ok(existsSync(icon), `the default icon is a file that exists: ${icon}`);
    n.onclick();
    assert.equal(focused, 1);
    assert.equal(n.closed, true);
  });
  test('constructor throwing is swallowed', () => {
    installNotifications('granted');
    globalThis.Notification = class {
      static permission = 'granted';
      constructor() {
        throw new Error('insecure');
      }
    };
    globalThis.window.Notification = globalThis.Notification;
    assert.doesNotThrow(() => notify('x'));
  });

  describe('where a page may not create notifications (Chrome on Android)', () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const withWorker = (serviceWorker) =>
      Object.defineProperty(globalThis, 'navigator', {
        value: { serviceWorker },
        configurable: true,
        writable: true,
      });
    beforeEach(() => {
      installNotifications('granted');
      globalThis.Notification = class {
        static permission = 'granted';
        constructor() {
          throw new TypeError('Illegal constructor');
        }
      };
      globalThis.window.Notification = globalThis.Notification;
    });
    after(() => {
      if (own) Object.defineProperty(globalThis, 'navigator', own);
      else delete globalThis.navigator;
    });

    test('the service worker shows it', async () => {
      const calls = [];
      withWorker({
        ready: Promise.resolve({ showNotification: async (...args) => void calls.push(args) }),
      });
      assert.equal(await notify('Hello', { body: 'b', tag: 't' }), true);
      assert.deepEqual(calls, [['Hello', { icon: './icon.svg', body: 'b', tag: 't' }]]);
    });
    test('false when there is no service worker, or it refuses', async () => {
      withWorker(undefined);
      assert.equal(await notify('Hello'), false);
      withWorker({
        ready: Promise.resolve({
          showNotification: async () => {
            throw new TypeError('No notification permission');
          },
        }),
      });
      assert.equal(await notify('Hello'), false);
    });
  });
});

describe('runNotificationCheck: budgets', () => {
  beforeEach(() => installNotifications('granted'));
  const budgetWs = (spend) => {
    const w = ws();
    w.budgets.push({
      id: 'b1',
      month: '2024-03',
      category: 'Food',
      limitMinor: 10000,
      currency: 'USD',
    });
    spend.forEach(([date, amt, cat = 'Food', kind = 'expense'], i) =>
      record(
        w,
        { accountId: 'chk', kind, date, description: 'x', amountMinor: amt, category: cat },
        `e${i}`
      )
    );
    return w;
  };
  test('under limit: nothing', () => {
    runNotificationCheck(budgetWs([['2024-03-05', 9999]]), '2024-03-20');
    assert.equal(shown.length, 0);
  });
  test('exactly at limit: "Reached" message', () => {
    runNotificationCheck(
      budgetWs([
        ['2024-03-05', 4000],
        ['2024-03-06', 6000],
      ]),
      '2024-03-20'
    );
    assert.equal(shown.length, 1);
    assert.equal(shown[0].title, 'Budget: Food');
    assert.equal(shown[0].opts.body, 'Reached budget limit for Food');
    assert.equal(shown[0].opts.tag, 'budget-b1-2024-03');
  });
  test('over limit: amount formatted from minor units', () => {
    runNotificationCheck(budgetWs([['2024-03-05', 12345]]), '2024-03-20');
    assert.equal(shown[0].opts.body, 'Over budget by 23.45 USD');
  });
  test('ignores other months, future dates, other categories and income', () => {
    const w = budgetWs([
      ['2024-02-28', 50000],
      ['2024-03-25', 50000],
      ['2024-03-05', 50000, 'Rent'],
      ['2024-03-05', 50000, 'Food', 'income'],
    ]);
    runNotificationCheck(w, '2024-03-20');
    assert.equal(shown.length, 0);
  });
  test('budget for another month or zero limit never alerts', () => {
    const w = budgetWs([['2024-03-05', 100]]);
    w.budgets[0].limitMinor = 0;
    w.budgets.push({
      id: 'b2',
      month: '2024-04',
      category: 'Food',
      limitMinor: 1,
      currency: 'USD',
    });
    runNotificationCheck(w, '2024-03-20');
    assert.equal(shown.length, 0);
  });
  test('counts spending as the Budget page does: own currency, net of refunds, split by part', () => {
    const check = (w) => {
      shown.length = 0;
      validate(w);
      runNotificationCheck(w, '2024-03-20');
      const { spentMinor, limitMinor } = budgetRows(w, '2024-03')[0];
      assert.equal(shown.length > 0, spentMinor >= limitMinor, 'agrees with the Budget page');
      return shown[0]?.opts.body;
    };
    const yen = budgetWs([]);
    createAccount(yen, { name: 'Y', currency: 'JPY', kind: 'checking', openingMinor: 0 }, 'yen');
    const food = { kind: 'expense', date: '2024-03-05', description: 'x', category: 'Food' };
    record(yen, { ...food, accountId: 'yen', amountMinor: 99999 });
    assert.equal(check(yen), undefined, 'yen do not count against a dollar budget');
    yen.budgets[0].currency = 'JPY';
    assert.equal(check(yen), 'Over budget by 89999 JPY');

    const refunded = budgetWs([['2024-03-05', 12000]]);
    record(refunded, {
      ...food,
      accountId: 'chk',
      kind: 'refund',
      amountMinor: 12000,
      refundOf: 'e0',
    });
    assert.equal(check(refunded), undefined, 'refunded spending does not count');

    const split = budgetWs([]);
    record(split, {
      ...food,
      accountId: 'chk',
      category: 'Misc',
      amountMinor: 20000,
      splits: [
        { category: 'Food', amountMinor: 15000 },
        { category: 'Home', amountMinor: 5000 },
      ],
    });
    assert.equal(check(split), 'Over budget by 50.00 USD');
  });
  test('denied permission: no alerts even when over', () => {
    installNotifications('denied');
    runNotificationCheck(budgetWs([['2024-03-05', 99999]]), '2024-03-20');
    assert.equal(shown.length, 0);
  });
  test('tolerates a workspace with missing collections', () => {
    assert.doesNotThrow(() => runNotificationCheck({}, '2024-03-20'));
    assert.equal(shown.length, 0);
  });
});

describe('runNotificationCheck: bills', () => {
  beforeEach(() => installNotifications('granted'));
  const billWs = (s) => {
    const w = ws();
    w.planning = {
      schedules: [
        {
          id: 's1',
          kind: 'expense',
          accountId: 'chk',
          description: 'Rent',
          amountMinor: 150000,
          frequency: 'monthly',
          start: '2024-01-15',
          ...s,
        },
      ],
    };
    return w;
  };
  test('due today', () => {
    runNotificationCheck(billWs({}), '2024-03-15');
    assert.equal(shown.length, 1);
    assert.equal(shown[0].title, 'Bill due: Rent');
    assert.equal(shown[0].opts.body, 'Due today · 1500.00 USD');
    assert.equal(shown[0].opts.tag, 'recurring-s1-2024-03-15');
  });
  test('overdue uses the latest occurrence on or before today', () => {
    runNotificationCheck(billWs({}), '2024-03-20');
    assert.equal(shown[0].opts.body, 'Overdue since 2024-03-15 · 1500.00 USD');
  });
  test('weekly and yearly cadence', () => {
    runNotificationCheck(billWs({ frequency: 'weekly', start: '2024-03-01' }), '2024-03-16');
    assert.equal(shown[0].opts.tag, 'recurring-s1-2024-03-15');
    shown.length = 0;
    runNotificationCheck(billWs({ frequency: 'yearly', start: '2022-06-01' }), '2024-07-01');
    assert.equal(shown[0].opts.tag, 'recurring-s1-2024-06-01');
  });
  test('not yet started, income schedules and ended schedules are skipped', () => {
    runNotificationCheck(billWs({ start: '2024-04-01' }), '2024-03-20');
    runNotificationCheck(billWs({ kind: 'income' }), '2024-03-20');
    runNotificationCheck(billWs({ end: '2024-02-28' }), '2024-03-20');
    assert.equal(shown.length, 0);
  });
  test('already recorded occurrence is not reported', () => {
    const w = billWs({});
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-15',
      description: 'Rent',
      amountMinor: 150000,
      category: 'Housing',
    });
    runNotificationCheck(w, '2024-03-20');
    assert.equal(shown.length, 0);
  });
  test('a posted occurrence stays recorded after its entry is renamed', () => {
    const w = billWs({ category: 'Housing', active: true });
    postOccurrence(w, 's1', '2024-03-15', '2024-03-20').description = 'Rent, March';
    runNotificationCheck(w, '2024-03-20');
    assert.equal(shown.length, 0);
  });
  test('paused schedules and archived accounts are skipped', () => {
    runNotificationCheck(billWs({ active: false }), '2024-03-20');
    const w = billWs({});
    w.accounts[0].archived = true;
    runNotificationCheck(w, '2024-03-20');
    assert.equal(shown.length, 0);
  });
  test('amounts use the decimals of the account currency', () => {
    const w = billWs({ accountId: 'yen', amountMinor: 80000 });
    createAccount(w, { name: 'Y', currency: 'JPY', kind: 'checking', openingMinor: 0 }, 'yen');
    runNotificationCheck(w, '2024-03-15');
    assert.equal(shown[0].opts.body, 'Due today · 80000 JPY');
  });
  test('unknown account leaves the currency blank', () => {
    runNotificationCheck(billWs({ accountId: 'gone' }), '2024-03-15');
    assert.equal(shown[0].opts.body, 'Due today · 1500.00 ');
  });
  test('monthly bill on the 31st is due on the last day of short months', () => {
    runNotificationCheck(billWs({ start: '2024-01-31' }), '2024-02-29');
    assert.equal(shown[0].opts.tag, 'recurring-s1-2024-02-29');
  });
  test('monthly bill on the 31st returns to the 31st after a short month', () => {
    runNotificationCheck(billWs({ start: '2024-01-31' }), '2024-03-31');
    assert.equal(shown[0].opts.tag, 'recurring-s1-2024-03-31');
  });
  test('yearly bill on Feb 29 is due on Feb 28 in a non-leap year', () => {
    runNotificationCheck(billWs({ start: '2024-02-29', frequency: 'yearly' }), '2025-02-28');
    assert.equal(shown[0].opts.tag, 'recurring-s1-2025-02-28');
  });
});

// ---------- minimal IndexedDB fake (one object store, async callbacks) ----------
class FakeDB {
  constructor(initial) {
    this.data = new Map([['current', structuredClone(initial)]]);
    this.closed = false;
  }
  close() {
    this.closed = true;
  }
  transaction() {
    const data = this.data;
    const staged = new Map();
    const tx = {
      aborted: false,
      abort() {
        tx.aborted = true;
        globalThis.queueMicrotask(() => tx.onabort?.());
      },
      objectStore: () => ({
        get(k) {
          const req = {};
          globalThis.queueMicrotask(() => {
            req.result = structuredClone(data.get(k));
            req.onsuccess?.();
            if (!tx.aborted) {
              for (const [sk, v] of staged) data.set(sk, v);
              globalThis.queueMicrotask(() => tx.oncomplete?.());
            }
          });
          return req;
        },
        put(v, k) {
          staged.set(k, structuredClone(v));
        },
      }),
    };
    return tx;
  }
}

describe('WorkspaceStore', () => {
  const mk = () => new WorkspaceStore(new FakeDB(ws()));
  test('read returns the validated workspace', async () => {
    const w = await mk().read();
    assert.equal(w.accounts[0].id, 'chk');
    assert.equal(w.revision, 0);
  });
  test('read rejects an invalid stored record', async () => {
    const s = new WorkspaceStore(new FakeDB({ schema: 99 }));
    await assert.rejects(s.read(), /Unsupported workspace schema/);
  });
  test('mutate increments revision exactly once and persists', async () => {
    const s = mk();
    const { workspace, result } = await s.mutate((w) => {
      record(
        w,
        {
          accountId: 'chk',
          kind: 'expense',
          date: '2024-01-02',
          description: 'x',
          amountMinor: 250,
          category: 'C',
        },
        'e1'
      );
      return 'ok';
    });
    assert.equal(result, 'ok');
    assert.equal(workspace.revision, 1);
    const again = await s.read();
    assert.equal(again.revision, 1);
    assert.equal(balances(again).get('chk'), -250);
  });
  test('stale expectedRevision is refused and nothing is written', async () => {
    const s = mk();
    await s.mutate(() => {});
    await assert.rejects(
      s.mutate(() => {}, 0),
      /Data changed in another operation/
    );
    assert.equal((await s.read()).revision, 1);
    assert.equal((await s.mutate(() => {}, 1)).workspace.revision, 2);
  });
  test('mutation that throws aborts with its own error', async () => {
    const s = mk();
    await assert.rejects(
      s.mutate((w) => {
        w.accounts = [];
        throw new Error('boom');
      }),
      /boom/
    );
    const w = await s.read();
    assert.equal(w.accounts.length, 1);
    assert.equal(w.revision, 0);
  });
  test('async mutation and revision tampering are rejected', async () => {
    const s = mk();
    await assert.rejects(
      s.mutate(async () => {}),
      /Async mutation is not supported/
    );
    await assert.rejects(
      s.mutate((w) => {
        w.revision = 50;
      }),
      /must not alter revision/
    );
    assert.equal((await s.read()).revision, 0);
  });
  test('mutation producing an invalid workspace is not persisted', async () => {
    const s = mk();
    await assert.rejects(
      s.mutate((w) => {
        w.accounts[0].openingMinor = 1.5;
      })
    );
    assert.equal((await s.read()).accounts[0].openingMinor, 0);
  });
  test('guard refuses mutate but not replace/reset', async () => {
    const s = mk();
    s.guard = () => {
      throw new Error('locked');
    };
    let ran = false;
    await assert.rejects(
      s.mutate(() => {
        ran = true;
      }),
      /locked/
    );
    assert.equal(ran, false);
    const r = await s.reset('DELETE ALL');
    assert.equal(r.workspace.accounts.length, 0);
    assert.equal(r.workspace.revision, 1);
  });
  test('reset requires exact confirmation', async () => {
    const s = mk();
    await assert.rejects(s.reset('delete all'), /DELETE ALL/);
    assert.equal((await s.read()).accounts.length, 1);
  });
  test('replace copies the snapshot, keeps revision lineage and rejects invalid input', async () => {
    const s = mk();
    const snap = emptyWorkspace();
    snap.revision = 77;
    createAccount(snap, { name: 'New', currency: 'EUR', kind: 'savings', openingMinor: 123 }, 'n1');
    const { workspace } = await s.replace(snap, 0);
    assert.equal(workspace.revision, 1);
    assert.equal(workspace.accounts[0].openingMinor, 123);
    snap.accounts[0].openingMinor = 9;
    assert.equal((await s.read()).accounts[0].openingMinor, 123);
    // replace validates synchronously, before any transaction is opened.
    assert.throws(() => s.replace({ schema: 2 }), /schema/);
  });
  test('close closes the database', () => {
    const db = new FakeDB(ws());
    new WorkspaceStore(db).close();
    assert.equal(db.closed, true);
  });
});

describe('backup format validation', () => {
  const pass = 'correct horse battery';
  let text;
  test('envelope fields and fresh salt/iv per encryption', async () => {
    const w = ws();
    text = await encryptBackup(w, pass);
    const b = JSON.parse(text);
    assert.equal(b.format, 'FlowFinanceV3');
    assert.equal(b.version, 1);
    assert.equal(b.iterations, 600000);
    assert.equal(Buffer.from(b.salt, 'base64').length, 16);
    assert.equal(Buffer.from(b.iv, 'base64').length, 12);
    const b2 = JSON.parse(await encryptBackup(w, pass));
    assert.notEqual(b2.salt, b.salt);
    assert.notEqual(b2.iv, b.iv);
  });
  test('passphrase length boundaries', async () => {
    const w = ws();
    await assert.rejects(encryptBackup(w, 'x'.repeat(11)), /12–1024/);
    await assert.rejects(encryptBackup(w, 'x'.repeat(1025)), /12–1024/);
    await assert.rejects(encryptBackup(w, 123456789012), /12–1024/);
    const ok = await encryptBackup(w, 'x'.repeat(12));
    assert.equal((await decryptBackup(ok, 'x'.repeat(12))).accounts[0].id, 'chk');
  });
  test('refuses to encrypt an invalid workspace', async () => {
    await assert.rejects(encryptBackup({ schema: 1, revision: -1 }, pass));
  });
  test('rejects unsupported envelope variants', async () => {
    for (const patch of [
      { format: 'X' },
      { version: 2 },
      { iterations: 1000 },
      { cipher: 'AES-128-GCM' },
      { kdf: 'scrypt' },
    ]) {
      const b = { ...JSON.parse(text), ...patch };
      await assert.rejects(decryptBackup(JSON.stringify(b), pass), /Unsupported backup format/);
    }
    await assert.rejects(decryptBackup('null', pass), /Unsupported backup format/);
  });
  test('rejects malformed fields', async () => {
    const b = JSON.parse(text);
    await assert.rejects(
      decryptBackup(JSON.stringify({ ...b, salt: 42 }), pass),
      /Invalid backup field/
    );
    await assert.rejects(
      decryptBackup(JSON.stringify({ ...b, iv: Buffer.alloc(8).toString('base64') }), pass),
      /Malformed backup/
    );
    await assert.rejects(
      decryptBackup(JSON.stringify({ ...b, data: Buffer.alloc(8).toString('base64') }), pass),
      /Malformed backup/
    );
  });
  test('rejects garbage JSON', async () => {
    await assert.rejects(decryptBackup('not json', pass), SyntaxError);
  });
});

describe('migrateLegacy edge cases', () => {
  const opt = { currency: 'USD', balanceMode: 'opening-balance' };
  const base = () => ({
    version: 1,
    accounts: [{ id: 'a', name: 'Chk', type: 'asset', subtype: 'checking', balance: '10.50' }],
    transactions: [],
  });
  const tx = (o) => ({
    id: 't1',
    accountId: 'a',
    date: '2024-01-05',
    description: 'D',
    amount: 5,
    type: 'expense',
    category: 'C',
    ...o,
  });
  const run = (raw, o = opt) => migrateLegacy(JSON.stringify(raw), o);

  test('account kinds are mapped from legacy subtypes', () => {
    const raw = base();
    raw.accounts = [
      ['asset', 'investment'],
      ['asset', 'weird'],
      ['asset', undefined],
      ['liability', 'creditcard'],
      ['liability', 'credit-card'],
      ['liability', 'mortgage'],
      ['liability', 'loan'],
      ['liability', 'heloc'],
    ].map(([type, subtype], i) => ({ id: i, name: `A${i}`, type, subtype, balance: 0 }));
    const kinds = run(raw).snapshot.accounts.map((a) => a.kind);
    assert.deepEqual(kinds, [
      'brokerage',
      'asset',
      'asset',
      'credit-card',
      'credit-card',
      'mortgage',
      'loan',
      'liability',
    ]);
  });
  test('unknown account type is rejected', () => {
    const raw = base();
    raw.accounts[0].type = 'equity';
    assert.throws(() => run(raw), /Unknown legacy account type/);
  });
  test('liability balance is stored negative in minor units', () => {
    const raw = base();
    raw.accounts[0] = {
      id: 'l',
      name: 'Loan',
      type: 'liability',
      subtype: 'loan',
      balance: '1234.56',
    };
    assert.equal(run(raw).snapshot.accounts[0].openingMinor, -123456);
  });
  test('amount parsing: decimals, too many places, commas and symbols are rejected', () => {
    const raw = base();
    raw.transactions = [tx({ amount: '12.34' })];
    assert.equal(run(raw).snapshot.entries[0].deltaMinor, -1234);
    for (const bad of ['1,000.00', '$5', '', 'abc']) {
      raw.transactions = [tx({ amount: bad })];
      assert.throws(() => run(raw), /Invalid decimal amount/, bad);
    }
    raw.transactions = [tx({ amount: '1.234' })];
    assert.throws(() => run(raw), /Too many decimal places/);
    raw.transactions = [tx({ amount: null })];
    assert.throws(() => run(raw), /Missing legacy amount/);
  });
  test('zero JPY and per-account currency', () => {
    const raw = base();
    raw.accounts.push({ id: 'j', name: 'Yen', type: 'asset', currency: 'JPY', balance: 500 });
    raw.transactions = [tx({ accountId: 'j', amount: 300, type: 'income' })];
    const { snapshot } = run(raw);
    assert.equal(snapshot.accounts[1].currency, 'JPY');
    assert.equal(snapshot.accounts[1].openingMinor, 500);
    assert.equal(snapshot.entries[0].deltaMinor, 300);
    raw.transactions = [tx({ accountId: 'j', amount: '1.5' })];
    assert.throws(() => run(raw), /Too many decimal places for JPY/);
  });
  test('non-positive amounts and bad directions are rejected', () => {
    const raw = base();
    raw.transactions = [tx({ amount: -5 })];
    assert.throws(() => run(raw), /must be positive/);
    raw.transactions = [tx({ amount: 0 })];
    assert.throws(() => run(raw), /must be positive/);
    raw.transactions = [tx({ type: 'transfer' })];
    assert.throws(() => run(raw), /Unsupported legacy direction/);
  });
  test('dates: invalid calendar date and month mismatch', () => {
    const raw = base();
    raw.transactions = [tx({ date: '2023-02-29' })];
    assert.throws(() => run(raw));
    raw.transactions = [tx({ date: '2024-01-05', month: '2024-02' })];
    assert.throws(() => run(raw), /date\/month mismatch/);
    raw.transactions = [tx({ date: '2024-02-29', month: '2024-02' })];
    assert.equal(run(raw).snapshot.entries[0].date, '2024-02-29');
  });
  test('duplicate IDs and currency mismatches', () => {
    const raw = base();
    raw.accounts.push({ ...raw.accounts[0] });
    assert.throws(() => run(raw), /Duplicate legacy account ID/);
    const r2 = base();
    r2.transactions = [tx(), tx()];
    assert.throws(() => run(r2), /Duplicate legacy transaction ID/);
    r2.transactions = [tx({ currency: 'EUR' })];
    assert.throws(() => run(r2), /currency differs/);
  });
  test('missing/blank IDs and text', () => {
    const raw = base();
    raw.transactions = [tx({ id: '  ' })];
    assert.throws(() => run(raw), /Invalid or missing legacy ID/);
    raw.transactions = [tx({ description: '' })];
    assert.throws(() => run(raw), /Invalid legacy text/);
    raw.transactions = [tx({ category: 'x'.repeat(201) })];
    assert.throws(() => run(raw), /Invalid legacy text/);
  });
  test('splits are converted to minor units; splits on transfers refused', () => {
    const raw = base();
    raw.transactions = [
      tx({
        amount: '10.00',
        splits: [
          { category: 'A', amount: '4.25' },
          { category: 'B', amount: 5.75 },
        ],
      }),
    ];
    assert.deepEqual(run(raw).snapshot.entries[0].splits, [
      { category: 'A', amountMinor: 425 },
      { category: 'B', amountMinor: 575 },
    ]);
    raw.transactions = [tx({ splits: 'x' })];
    assert.throws(() => run(raw), /Invalid legacy splits/);
    raw.transactions = [tx({ isTransfer: true, transferPairId: 'p', splits: [] })];
    assert.throws(() => run(raw), /manual repair/);
  });
  test('structural validation and garbage input', () => {
    assert.throws(() => migrateLegacy('[]', opt), /Malformed legacy record/);
    assert.throws(
      () => migrateLegacy('{"version":2,"accounts":[],"transactions":[]}', opt),
      /version-1/
    );
    assert.throws(() => migrateLegacy('nope', opt), SyntaxError);
    assert.throws(() => migrateLegacy('{}', { currency: 'ZZZ', balanceMode: 'opening-balance' }));
  });
  test('empty export yields empty workspace with mode-specific warning', () => {
    const r = migrateLegacy('{"version":1,"accounts":[],"transactions":[]}', {
      ...opt,
      balanceMode: 'current-snapshot',
    });
    assert.equal(r.accountCount, 0);
    assert.equal(r.entryCount, 0);
    assert.match(r.warnings.at(-1), /derived so final balances equal/);
    assert.match(run(base()).warnings.at(-1), /treated as opening balances/);
  });
  test('legacy ids are recorded as sourceId and transfer category is forced', () => {
    const raw = base();
    raw.accounts.push({ id: 'b', name: 'Sav', type: 'asset', balance: 0 });
    raw.transactions = [
      tx({ id: 7, isTransfer: true, transferPairId: 'p' }),
      tx({ id: 8, accountId: 'b', type: 'income', isTransfer: true, transferPairId: 'p' }),
    ];
    const e = run(raw).snapshot.entries;
    assert.equal(e[0].sourceId, 'legacy:7');
    assert.equal(e[0].category, 'Transfer');
    assert.equal(e[0].pairId, e[1].pairId);
    assert.equal(e[0].deltaMinor + e[1].deltaMinor, 0);
  });
});

describe('migration: text escaped by V2', () => {
  test('names and descriptions arrive as the user wrote them', () => {
    const tx = { id: 1, accountId: 1, date: '2024-03-05', type: 'expense', category: 'A &lt; B' };
    const long = 'R&amp;D '.repeat(40).trim(); // over 200 characters only because of the escapes
    const raw = {
      version: 1,
      accounts: [{ id: 1, name: 'Mom &amp; Dad', type: 'asset', balance: 1 }],
      transactions: [
        { ...tx, description: 'AT&amp;T &lt;store&gt;', amount: 5 },
        { ...tx, id: 2, description: '&amp;lt; typed by hand', amount: 5 },
        { ...tx, id: 3, description: long, amount: 5 },
      ],
    };
    const { snapshot: s } = migrateLegacy(JSON.stringify(raw), {
      currency: 'USD',
      balanceMode: 'opening-balance',
    });
    assert.equal(s.accounts[0].name, 'Mom & Dad');
    assert.deepEqual(
      s.entries.map((e) => e.description),
      ['AT&T <store>', '&lt; typed by hand', 'R&D '.repeat(40).trim()]
    );
    assert.equal(s.entries[0].category, 'A < B');
  });
});

describe('mutation-hardening boundaries', () => {
  beforeEach(() => installNotifications('granted'));
  const budgetOn = (dates, today) => {
    const w = ws();
    w.budgets.push({
      id: 'b1',
      month: '2024-03',
      category: 'Food',
      limitMinor: 100,
      currency: 'USD',
    });
    dates.forEach((date, i) =>
      record(
        w,
        {
          accountId: 'chk',
          kind: 'expense',
          date,
          description: 'x',
          amountMinor: 100,
          category: 'Food',
        },
        `e${i}`
      )
    );
    runNotificationCheck(w, today);
  };
  test('budget spend includes entries dated today and on the 1st of the month', () => {
    budgetOn(['2024-03-20'], '2024-03-20');
    assert.equal(shown.length, 1);
    shown.length = 0;
    budgetOn(['2024-03-01'], '2024-03-20');
    assert.equal(shown.length, 1);
    assert.equal(shown[0].opts.body, 'Reached budget limit for Food');
  });
  const bill = (s, entries = []) => {
    const w = ws();
    createAccount(w, { name: 'Other', currency: 'USD', kind: 'checking', openingMinor: 0 }, 'oth');
    entries.forEach((e) => record(w, e));
    w.planning = {
      schedules: [
        {
          id: 's1',
          kind: 'expense',
          accountId: 'chk',
          description: 'Rent',
          amountMinor: 150000,
          frequency: 'monthly',
          start: '2024-01-15',
          ...s,
        },
      ],
    };
    return w;
  };
  test('a schedule ending on the occurrence date still reports it', () => {
    runNotificationCheck(bill({ end: '2024-03-15' }), '2024-03-20');
    assert.equal(shown.length, 1);
    assert.equal(shown[0].opts.tag, 'recurring-s1-2024-03-15');
  });
  test('a same-named entry on a different account does not count as recorded', () => {
    const e = {
      accountId: 'oth',
      kind: 'expense',
      date: '2024-03-15',
      description: 'Rent',
      amountMinor: 150000,
      category: 'Housing',
    };
    runNotificationCheck(bill({}, [e]), '2024-03-20');
    assert.equal(shown.length, 1);
  });
  test('current-snapshot mode derives openings so final balances equal exported balances', () => {
    const raw = {
      version: 1,
      accounts: [{ id: 'a', name: 'Chk', type: 'asset', balance: '100.00' }],
      transactions: [
        {
          id: 't',
          accountId: 'a',
          date: '2024-01-05',
          description: 'D',
          amount: '30.00',
          type: 'expense',
          category: 'C',
        },
      ],
    };
    const { snapshot } = migrateLegacy(JSON.stringify(raw), {
      currency: 'USD',
      balanceMode: 'current-snapshot',
    });
    assert.equal(snapshot.accounts[0].openingMinor, 13000);
    assert.equal(balances(snapshot).get(snapshot.accounts[0].id), 10000);
  });
  test('distinct legacy transfer pairs map to distinct pair ids', () => {
    const t = (id, accountId, type, p) => ({
      id,
      accountId,
      date: '2024-01-05',
      description: 'D',
      amount: 5,
      type,
      category: 'C',
      transferPairId: p,
    });
    const raw = {
      version: 1,
      accounts: [
        { id: 'a', name: 'A', type: 'asset', balance: 0 },
        { id: 'b', name: 'B', type: 'asset', balance: 0 },
      ],
      transactions: [
        t(1, 'a', 'expense', 'p'),
        t(2, 'b', 'income', 'p'),
        t(3, 'a', 'expense', 'q'),
        t(4, 'b', 'income', 'q'),
      ],
    };
    const e = migrateLegacy(JSON.stringify(raw), {
      currency: 'USD',
      balanceMode: 'opening-balance',
    }).snapshot.entries;
    assert.equal(e[0].pairId, e[1].pairId);
    assert.equal(e[2].pairId, e[3].pairId);
    assert.notEqual(e[0].pairId, e[2].pairId);
  });
});
