// Real-browser checks for the settings page: vault lock setup and passphrase change, the idle lock, the lock
// screen, notification permission states, and the SimpleFIN sync report for many bridge replies.
// Run: node test/v3/browser-settings.mjs
// The SimpleFIN bridge is answered by the test (page.route) with permissive CORS headers, as in browser-vault.mjs,
// so no bank service is contacted. Notification permission is replaced in the page by a test double.
// Bodies passed to page.evaluate() run in the page, so the browser globals they use are declared here.
/* global localStorage, Storage */
import {
  createSuite,
  assert,
  act,
  go,
  expectStatus,
  open,
  storedWorkspace,
  today,
} from './harness.mjs';

const { scenario, finish } = await createSuite();
const PASS = 'correct horse battery';
const NEXT_PASS = 'a second passphrase';
const BRIDGE = /^https:\/\/(beta-)?bridge\.simplefin\.org\//;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization',
};
const QUOTA_BEHIND =
  'Saved. The lock copy on this device is behind, because this browser is out of storage space for FlowFinance. It catches up after your next change or your next unlock.';
const STALE =
  'The vault lock was changed in another window. Reload this page before you make more changes.';

async function addAccount(page, name, currency = 'USD', opening = '0.00') {
  await go(page, 'accounts');
  await page.evaluate(() => {
    const editor = document.getElementById('account-editor');
    if (editor) editor.open = true;
  });
  await page.fill('#account-form [name=name]', name);
  await page.selectOption('#account-form [name=currency]', currency);
  await page.fill('#account-form [name=opening]', opening);
  await page.click('#account-form button[type=submit]');
}

/** Run one request on the inbox database, where the app keeps the handle of the statement folder. */
const inboxRequest = (page, mode, value) =>
  page.evaluate(
    ([m, v]) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('flowfinance-v3-inbox', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('handles');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const s = r.result.transaction('handles', m).objectStore('handles'),
            q = m === 'readonly' ? s.get('folder') : s.put(v, 'folder');
          q.onerror = () => rej(q.error);
          q.onsuccess = () => {
            r.result.close();
            res(q.result);
          };
        };
      }),
    [mode, value]
  );
const linkInboxFolder = (page) => inboxRequest(page, 'readwrite', { name: 'Statements' });
const inboxFolder = (page) => inboxRequest(page, 'readonly');

async function enableLock(page, pass = PASS) {
  await go(page, 'data');
  await page.click('#vault-enable-btn');
  await page.fill('#vault-pass-new', pass);
  await page.fill('#vault-pass-confirm', pass);
  await page.click('#vault-setup-form button[type=submit]');
  await expectStatus(page, /Vault lock enabled/);
}

async function unlock(page, passphrase) {
  await page.waitForSelector('#lock-screen:not([hidden])');
  await page.fill('#lock-pass', passphrase);
  await page.click('#lock-form button[type=submit]');
}

const waitUnlocked = (page) =>
  page.waitForFunction(() => document.body.dataset.unlock === 'unlocked', null, { timeout: 20000 });

const text = (page, sel) => page.evaluate((s) => document.querySelector(s).textContent.trim(), sel);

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

async function changePassphrase(page, current, next, confirm = next) {
  await go(page, 'data');
  if (await page.isHidden('#vault-change-wrap')) await page.click('#vault-change-btn');
  await page.fill('#vault-change-form [name=current]', current);
  await page.fill('#vault-change-form [name=new]', next);
  await page.fill('#vault-change-form [name=confirm]', confirm);
}

// ── Vault lock settings ─────────────────────────────────────────────────────

await scenario(
  'vault setup: mismatched passphrases are refused and nothing is locked',
  async (page) => {
    await go(page, 'data');
    await page.click('#vault-enable-btn');
    await page.fill('#vault-pass-new', PASS);
    await page.fill('#vault-pass-confirm', PASS + 'x');
    await page.click('#vault-setup-form button[type=submit]');
    await page.waitForSelector('#vault-setup-error:not([hidden])');
    assert(
      (await text(page, '#vault-setup-error')) === 'Passphrases do not match.',
      'mismatch error text'
    );
    // "Not now" closes the dialog, and the lock stays off after a reload.
    await page.click('#vault-setup-skip');
    assert(await page.isHidden('#vault-setup-modal'), 'Not now did not close the dialog');
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    assert(await page.isHidden('#lock-screen'), 'a lock screen appeared though no lock was made');
    await go(page, 'data');
    assert(
      (await text(page, '#vault-status')).startsWith('Not enabled'),
      'vault status should say not enabled'
    );
  }
);

await scenario(
  'vault setup that cannot write its lock copy is undone, so the lock can be set up again',
  async (page) => {
    await go(page, 'data');
    await failLockCopyWrites(page);
    await page.click('#vault-enable-btn');
    await page.fill('#vault-pass-new', PASS);
    await page.fill('#vault-pass-confirm', PASS);
    await page.click('#vault-setup-form button[type=submit]');
    await page.waitForSelector('#vault-setup-error:not([hidden])');
    const msg = await text(page, '#vault-setup-error');
    assert(/out of storage space/.test(msg), `setup error: ${msg}`);
    const meta = await page.evaluate(() => localStorage.getItem('ff-v3-vault'));
    assert(meta === null, 'the half-made lock was left in place');
    assert(await page.isVisible('#vault-enable-btn'), 'Enable is not offered again');
    // After a reload (writes work again) setup succeeds.
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    assert(await page.isHidden('#lock-screen'), 'a reload showed a lock screen');
    await enableLock(page);
  }
);

await scenario(
  'change passphrase: every refusal keeps the old passphrase working',
  async (page) => {
    await addAccount(page, 'Kept Account');
    await expectStatus(page, /account/);
    await enableLock(page);
    assert(
      (await text(page, '#vault-status')) ===
        'Vault lock is active. App locks after 15 minutes of inactivity.',
      'active vault status'
    );
    await changePassphrase(page, PASS, NEXT_PASS, NEXT_PASS + '!');
    await act(
      page,
      () => page.click('#vault-change-form button[type=submit]'),
      /^New passphrases do not match\.$/,
      {
        error: true,
      }
    );
    await changePassphrase(page, PASS, 'aaaaaaaaaaaaaa');
    await act(
      page,
      () => page.click('#vault-change-form button[type=submit]'),
      /^Use at least 8 different characters for your vault passphrase\.$/,
      { error: true }
    );
    await changePassphrase(page, 'not the passphrase', NEXT_PASS);
    await act(
      page,
      () => page.click('#vault-change-form button[type=submit]'),
      /^Current passphrase is wrong\.$/,
      {
        error: true,
      }
    );
    // Cancel hides and clears the form.
    await page.click('#vault-change-cancel');
    assert(await page.isHidden('#vault-change-wrap'), 'Cancel did not hide the form');
    await page.click('#vault-change-btn');
    assert(
      (await page.inputValue('#vault-change-form [name=current]')) === '',
      'Cancel did not clear the form'
    );
    await page.reload();
    await unlock(page, PASS);
    await waitUnlocked(page);
    await go(page, 'accounts');
    assert((await page.textContent('body')).includes('Kept Account'), 'data lost');
  }
);

await scenario(
  'change passphrase: the new one opens the data and the old one is refused',
  async (page) => {
    await addAccount(page, 'Moved Account');
    await expectStatus(page, /account/);
    await enableLock(page);
    await changePassphrase(page, PASS, NEXT_PASS);
    await act(
      page,
      () => page.click('#vault-change-form button[type=submit]'),
      /^Vault passphrase changed\.$/
    );
    assert(await page.isHidden('#vault-change-wrap'), 'the form stayed open after the change');
    await page.reload();
    await unlock(page, PASS);
    await page.waitForSelector('#lock-error:not([hidden])');
    assert((await text(page, '#lock-error')) === 'Wrong passphrase. Try again.', 'wrong pass text');
    assert(
      (await page.inputValue('#lock-pass')) === '',
      'the wrong passphrase stayed in the field'
    );
    await unlock(page, NEXT_PASS);
    await waitUnlocked(page);
    await go(page, 'accounts');
    assert((await page.textContent('body')).includes('Moved Account'), 'data lost after change');
  }
);

await scenario(
  'disable vault lock: the app opens without a passphrase afterwards',
  async (page) => {
    await addAccount(page, 'Open Account');
    await expectStatus(page, /account/);
    await enableLock(page);
    await act(page, () => page.click('#vault-disable-btn'), /^Vault lock removed\.$/);
    assert(await page.isVisible('#vault-enable-btn'), 'Enable not offered after removal');
    assert(await page.isHidden('#vault-change-btn'), 'Change still offered after removal');
    const keys = await page.evaluate(() => [
      localStorage.getItem('ff-v3-vault'),
      localStorage.getItem('ff-v3-vault-data'),
    ]);
    assert(keys[0] === null && keys[1] === null, 'the lock copy was not deleted');
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    assert(await page.isHidden('#lock-screen'), 'still locked after removing the lock');
    await go(page, 'accounts');
    assert((await page.textContent('body')).includes('Open Account'), 'data lost on removal');
  }
);

await scenario(
  'a lock copy that cannot be written is reported after an entry is saved',
  async (page) => {
    await enableLock(page);
    await failLockCopyWrites(page);
    await act(
      page,
      () => addAccount(page, 'Behind Account'),
      new RegExp('^' + QUOTA_BEHIND.replace(/[.]/g, '\\.') + '$'),
      {
        error: true,
      }
    );
    const ws = await storedWorkspace(page);
    assert(
      ws.accounts.some((a) => a.name === 'Behind Account'),
      'the ledger write was not kept'
    );
  }
);

await scenario(
  'idle lock: after 15 idle minutes the app locks and the passphrase reopens it',
  async (page) => {
    await page.clock.install();
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    await addAccount(page, 'Idle Account');
    await expectStatus(page, /account/);
    await enableLock(page);
    await page.clock.runFor('14:00');
    assert(await page.isHidden('#lock-screen'), 'locked before 15 minutes');
    // A late pointer event from the last click can reset the idle timer in
    // Firefox, so give a full idle period here; the 14-minute check above
    // already shows it does not lock early.
    await page.clock.runFor('15:01');
    await page.waitForSelector('#lock-screen:not([hidden])');
    assert(await page.isHidden('.shell'), 'the data stayed visible behind the lock');
    assert(
      (await page.evaluate(() => document.body.dataset.unlock)) === 'locked',
      'body not marked locked'
    );
    await unlock(page, PASS);
    await waitUnlocked(page);
    await go(page, 'accounts');
    assert((await page.textContent('body')).includes('Idle Account'), 'data missing after unlock');
  }
);

await scenario(
  'a lock changed in another window stops this window from unlocking or changing it',
  async (page, { ctx, base, watch }) => {
    await enableLock(page);
    await page.reload();
    await page.waitForSelector('#lock-screen:not([hidden])');
    const other = await ctx.newPage();
    watch(other);
    await other.goto(base + 'icon.svg');
    await other.evaluate(() =>
      localStorage.setItem('ff-v3-vault', localStorage.getItem('ff-v3-vault') + ' ')
    );
    await other.close();
    await page.waitForSelector('#lock-error:not([hidden])');
    assert((await text(page, '#lock-error')) === STALE, 'lock screen did not name the change');
    await page.fill('#lock-pass', PASS);
    await page.click('#lock-form button[type=submit]');
    assert((await text(page, '#lock-error')) === STALE, 'unlock went ahead with a stale lock');
    assert(await page.isVisible('#lock-screen'), 'unlocked with a stale lock');
  },
  { allowErrors: /status of 404 \(Not Found\)/ }
);

await scenario(
  'lock screen "delete all data" waits for a tab that holds the data, and keeps the lock until then',
  async (page) => {
    await enableLock(page);
    await page.reload();
    await page.waitForSelector('#lock-screen:not([hidden])');
    await page.evaluate(
      () =>
        new Promise((res) => {
          const r = indexedDB.open('FlowFinanceV3Development', 1);
          r.onsuccess = () => {
            window.__holder = r.result;
            res();
          };
        })
    );
    await page.evaluate(
      () => (document.getElementById('lock-destroy').closest('details').open = true)
    );
    await page.click('#lock-destroy');
    await page.waitForFunction(() =>
      /Close other FlowFinance tabs/.test(document.getElementById('lock-error').textContent)
    );
    const locked = () => page.evaluate(() => localStorage.getItem('ff-v3-vault') !== null);
    assert(await locked(), 'the lock was removed before the data');
    await Promise.all([page.waitForEvent('load'), page.evaluate(() => window.__holder.close())]);
    assert(!(await locked()), 'the lock is left after everything was deleted');
  }
);

await scenario('Delete all V3 data also forgets the statement folder', async (page) => {
  await linkInboxFolder(page);
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  assert(await inboxFolder(page), 'the test folder was not linked');
  await go(page, 'data');
  await page.fill('#reset-workspace [name=confirm]', 'DELETE ALL');
  await Promise.all([
    page.waitForEvent('load'),
    page.click('#reset-workspace button[type=submit]'),
  ]);
  await page.waitForSelector('nav button[data-page] svg');
  assert(!(await inboxFolder(page)), 'the statement folder is still linked');
});

await scenario(
  'lock screen "delete all data" wipes the device and opens an empty app',
  async (page) => {
    await addAccount(page, 'Doomed Account');
    await expectStatus(page, /account/);
    await enableLock(page);
    await linkInboxFolder(page);
    await page.evaluate(() => localStorage.setItem('flowfinance_bills', '[]')); // V2's, on the same site
    await page.reload();
    await page.waitForSelector('#lock-screen:not([hidden])');
    await page.evaluate(() => {
      const d = document.getElementById('lock-destroy').closest('details');
      if (d) d.open = true;
    });
    await Promise.all([page.waitForEvent('load'), page.click('#lock-destroy')]);
    await page.waitForSelector('nav button[data-page] svg');
    assert(await page.isHidden('#lock-screen'), 'lock screen shown after deleting everything');
    const keys = await page.evaluate(() => Object.keys(localStorage).join());
    assert(keys === 'flowfinance_bills', `only V2 settings should be left: ${keys}`);
    assert(!(await inboxFolder(page)), 'the statement folder is still linked');
    await go(page, 'accounts');
    assert(!(await page.textContent('body')).includes('Doomed Account'), 'data survived delete');
  }
);

// ── Storage notice ──────────────────────────────────────────────────────────

/** Make the engine report itself as Safari on a Mac, on an iPhone, or opened from the Home Screen. */
async function asApple(
  page,
  { touchPoints = 0, installed = false, vendor = 'Apple Computer, Inc.' }
) {
  await page.addInitScript(
    ([v, t, i]) => {
      const set = (k, value) => Object.defineProperty(navigator, k, { value, configurable: true });
      set('vendor', v);
      set('maxTouchPoints', t);
      set('standalone', i);
    },
    [vendor, touchPoints, installed]
  );
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
}

await scenario(
  'storage notice: an iPhone browser is told to use the Home Screen; "Got it" is remembered, the backup note stays',
  async (page) => {
    await asApple(page, { touchPoints: 5 });
    assert(
      (await text(page, '#storage-notice h2')) === 'Add FlowFinance to your Home Screen',
      'title'
    );
    assert(await page.isVisible('#storage-notice'), 'not shown on the overview');
    const y = (sel) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().top);
    assert(
      (await y('#storage-notice')) < (await y('#welcome')),
      'must come before the first account'
    );
    await page.click('#storage-notice [data-go=data]');
    assert(await page.isVisible('#backup-form'), 'Back up does not open the backup form');
    assert(/starts empty there/.test(await text(page, '#storage-note')), 'no note by the backup');
    await go(page, 'overview');
    await page.click('#storage-notice-dismiss');
    assert(await page.isHidden('#storage-notice'), 'still shown after Got it');
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    assert(await page.isHidden('#storage-notice'), 'shown again after a reload');
    await go(page, 'data');
    assert(await page.isVisible('#storage-note'), 'the note by the backup must stay');
  },
  { viewport: { width: 375, height: 760 } }
);

await scenario(
  'storage notice: not shown from the Home Screen, or in an engine without the 7-day rule',
  async (page) => {
    await asApple(page, { touchPoints: 5, installed: true });
    assert(await page.isHidden('#storage-notice'), 'shown in an installed app');
    await asApple(page, { vendor: 'Google Inc.' });
    assert(await page.isHidden('#storage-notice'), 'shown in Chrome');
    await go(page, 'data');
    assert(await page.isHidden('#storage-note'), 'backup note shown in Chrome');
  }
);

// ── Notifications ───────────────────────────────────────────────────────────

/** Replace window.Notification before the app loads. `mode` is the starting permission, or 'none' for an
 * engine without notifications; `answer` is what a permission request returns. Shown notifications are
 * recorded in window.__shown. */
async function fakeNotifications(page, mode, answer = 'granted') {
  await page.addInitScript(
    ([m, a]) => {
      if (m === 'none') {
        delete window.Notification;
        return;
      }
      window.__shown = [];
      class FakeNotification {
        static permission = m;
        static async requestPermission() {
          FakeNotification.permission = a;
          return a;
        }
        constructor(title, opts) {
          window.__shown.push({ title, body: opts?.body });
        }
        close() {}
        addEventListener() {}
      }
      Object.defineProperty(window, 'Notification', {
        value: FakeNotification,
        configurable: true,
        writable: true,
      });
    },
    [mode, answer]
  );
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  await go(page, 'data');
}

await scenario(
  'notifications: an engine without them says so and offers no button',
  async (page) => {
    await fakeNotifications(page, 'none');
    assert(
      (await text(page, '#notify-status')) === 'Notifications are not supported in this browser.',
      'unsupported text'
    );
    assert(await page.isHidden('#notify-enable-btn'), 'button shown though unsupported');
  }
);

await scenario('notifications: blocked permission explains how to allow them', async (page) => {
  await fakeNotifications(page, 'denied');
  assert(
    (await text(page, '#notify-status')) ===
      'Notifications are blocked. Allow them in your browser site settings, then reload.',
    'denied text'
  );
  assert(await page.isHidden('#notify-enable-btn'), 'button shown though blocked');
});

await scenario('notifications: refusing the prompt shows the blocked message', async (page) => {
  await fakeNotifications(page, 'default', 'denied');
  assert((await text(page, '#notify-enable-btn')) === 'Enable notifications', 'enable label');
  await page.click('#notify-enable-btn');
  await page.waitForFunction(() =>
    /blocked/.test(document.getElementById('notify-status').textContent)
  );
  assert(await page.isHidden('#notify-enable-btn'), 'button shown after refusal');
});

await scenario(
  'notifications: allowing them offers a test that shows a notification',
  async (page) => {
    await fakeNotifications(page, 'default', 'granted');
    await page.click('#notify-enable-btn');
    await page.waitForFunction(() =>
      /enabled/.test(document.getElementById('notify-status').textContent)
    );
    assert(
      (await text(page, '#notify-status')) ===
        'Notifications are enabled — budget alerts and upcoming bills will appear as browser notifications.',
      'granted text'
    );
    assert((await text(page, '#notify-enable-btn')) === 'Send a test notification', 'test label');
    await page.click('#notify-enable-btn');
    await page.waitForFunction(() =>
      window.__shown.some((n) => n.body === 'Notifications are working!')
    );
    const shown = await page.evaluate(() =>
      window.__shown.find((n) => n.body === 'Notifications are working!')
    );
    assert(shown.title === 'FlowFinance', `test notification title ${shown.title}`);
  }
);

await scenario(
  'notifications: where pages may not create them (Chrome on Android), the service worker shows them',
  async (page) => {
    await page.addInitScript(() => {
      window.__shown = [];
      class PageMayNot {
        static permission = 'granted';
        constructor() {
          throw new TypeError('Illegal constructor');
        }
      }
      Object.defineProperty(window, 'Notification', { value: PageMayNot, configurable: true });
      window.ServiceWorkerRegistration.prototype.showNotification = async function (title, opts) {
        if (window.__refuse) throw new TypeError('refused');
        window.__shown.push({ title, body: opts.body, worker: !!this.active });
      };
    });
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    await go(page, 'data');
    await page.click('#notify-enable-btn');
    await page.waitForFunction(() => window.__shown.length === 1);
    const [n] = await page.evaluate(() => window.__shown);
    assert(n.body === 'Notifications are working!' && n.worker, JSON.stringify(n));
    await page.evaluate(() => (window.__refuse = true));
    await page.click('#notify-enable-btn');
    await page.waitForFunction(() =>
      /did not accept/.test(document.getElementById('notify-status').textContent)
    );
  },
  { serviceWorkers: 'allow' }
);

await scenario(
  'notifications: a due bill is announced on opening, after unlocking, and not while amounts are hidden',
  async (page) => {
    await addAccount(page, 'Bills account');
    await expectStatus(page, /account/);
    await go(page, 'recurring');
    await page.evaluate(() =>
      document.getElementById('schedule-form').closest('details')?.setAttribute('open', '')
    );
    await page.fill('#schedule-form [name=description]', 'Water bill');
    await page.fill('#schedule-form [name=category]', 'Home');
    await page.fill('#schedule-form [name=amount]', '35.00');
    await page.fill('#schedule-form [name=start]', await today(page));
    await act(page, () => page.click('#schedule-form button[type=submit]'), /.+/);
    const titles = () => page.evaluate(() => window.__shown.map((n) => n.title));
    const announced = async () => (await titles()).includes('Bill due: Water bill');
    await fakeNotifications(page, 'granted');
    assert(await announced(), 'not announced when the app opened');

    await page.evaluate(() => (window.__shown.length = 0));
    await page.click('#privacy');
    await addAccount(page, 'Second');
    await expectStatus(page, /account/);
    assert(!(await titles()).length, 'an amount was announced while amounts are hidden');
    await page.click('#privacy');

    await enableLock(page);
    await page.reload();
    await page.waitForSelector('#lock-screen:not([hidden])');
    assert(!(await titles()).length, 'announced while locked');
    await unlock(page, PASS);
    await waitUnlocked(page);
    assert(await announced(), 'not announced after unlocking');
  }
);

// ── SimpleFIN ───────────────────────────────────────────────────────────────

/** Answer the bridge: the claim returns an access URL; each sync answers with `reply.next()` (an object with
 * status and body). */
async function routeBridge(page, reply) {
  await page.route(BRIDGE, async (route) => {
    if (route.request().method() === 'POST')
      return route.fulfill({
        status: 200,
        headers: CORS,
        contentType: 'text/plain',
        body: 'https://user:pw@bridge.simplefin.org/simplefin',
      });
    const { status = 200, body } = reply.next();
    return route.fulfill({
      status,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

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

async function syncAndRead(page) {
  await go(page, 'data');
  await page.click('#simplefin-sync-btn');
  await page.waitForFunction(
    () => !/Syncing/.test(document.getElementById('simplefin-sync-status').textContent),
    null,
    { timeout: 20000 }
  );
  return (await page.textContent('#simplefin-sync-status')).trim();
}

const expectIn = (report, sentence) =>
  assert(report.includes(sentence), `sync report lacks "${sentence}"\n      got: ${report}`);

await scenario(
  'SimpleFIN: a token that is not a setup token is refused with a clear message',
  async (page) => {
    await go(page, 'data');
    await page.fill('#simplefin-claim-form [name=token]', 'not-base64-!!');
    await page.click('#simplefin-claim-btn');
    await page.waitForFunction(() => document.getElementById('simplefin-claim-error').textContent);
    assert(
      (await text(page, '#simplefin-claim-error')) ===
        'That is not a SimpleFIN setup token. Copy the whole token from simplefin.org/token.',
      'claim error text'
    );
    assert(await page.isHidden('#simplefin-sync-wrap'), 'sync offered after a refused token');
  }
);

await scenario(
  'SimpleFIN: a revoked connection reports the failure, and Disconnect unlinks it',
  async (page) => {
    await routeBridge(page, { next: () => ({ status: 403, body: {} }) });
    await connectSimplefin(page);
    assert(
      (await text(page, '#simplefin-status')) ===
        'Connected — your bank accounts sync via SimpleFIN Bridge.',
      'connected status'
    );
    assert(await page.isVisible('#simplefin-vault-warn'), 'no warning for an unlocked credential');
    const report = await syncAndRead(page);
    assert(
      report ===
        'Sync failed: SimpleFIN access denied. The connection may have expired or been revoked. Disconnect SimpleFIN in settings, then connect again with a new setup token.',
      `403 report: ${report}`
    );
    await page.click('#simplefin-disconnect-btn');
    await page.waitForFunction(() => !document.getElementById('simplefin-token-wrap').hidden);
    assert((await text(page, '#simplefin-status')).startsWith('Not connected.'), 'still connected');
    assert(await page.isHidden('#simplefin-disconnect-btn'), 'Disconnect still shown');
  },
  { allowExternal: BRIDGE, allowErrors: /403/ }
);

await scenario(
  'SimpleFIN under the lock: the credential is vault-locked and survives a passphrase change',
  async (page) => {
    await routeBridge(page, { next: () => ({ body: { accounts: [], errors: [] } }) });
    await enableLock(page);
    await connectSimplefin(page);
    assert(
      (await text(page, '#simplefin-status')) ===
        'Connected · vault-locked — your credential is encrypted and requires vault unlock.',
      'vault-locked status'
    );
    await changePassphrase(page, PASS, NEXT_PASS);
    await act(
      page,
      () => page.click('#vault-change-form button[type=submit]'),
      /^Vault passphrase changed\.$/
    );
    assert(
      (await text(page, '#simplefin-status')).startsWith('Connected · vault-locked'),
      'link lost after the passphrase change'
    );
    const report = await syncAndRead(page);
    assert(
      report === 'No new transactions. Requests cover the last 90 days.',
      `empty sync: ${report}`
    );
    // Removing the lock unwraps the credential, so it still syncs without a passphrase.
    await act(page, () => page.click('#vault-disable-btn'), /^Vault lock removed\.$/);
    assert(
      (await text(page, '#simplefin-status')) ===
        'Connected — your bank accounts sync via SimpleFIN Bridge.',
      'status after removing the lock'
    );
    assert(
      (await syncAndRead(page)) === 'No new transactions. Requests cover the last 90 days.',
      'sync after removing the lock'
    );
  },
  { allowExternal: BRIDGE }
);

await scenario(
  'SimpleFIN sync report names every account it could not link, and what it skipped',
  async (page) => {
    const now = Math.floor(Date.now() / 1000);
    const ago = (d) => now - d * 86400;
    for (const [name, cur] of [
      ['Checking', 'USD'],
      ['Savings', 'USD'],
      ['Twin', 'USD'],
      ['Twin', 'USD'],
    ]) {
      await addAccount(page, name, cur);
      await expectStatus(page, /account/);
    }
    const replies = [
      {
        body: {
          errors: ['Card needs sign-in', { msg: 'Rate limited.' }, 'Third'],
          accounts: [
            {
              id: 'SF-C',
              name: 'Checking',
              currency: 'USD',
              transactions: [
                { id: 'c1', posted: ago(2), amount: '-10.00', description: 'Coffee' },
                {
                  id: 'c2',
                  posted: ago(1),
                  amount: '-3.00',
                  pending: true,
                  description: 'Pending',
                },
                { id: '', posted: ago(1), amount: '-4.00', description: 'No id' },
              ],
            },
            {
              id: 'SF-S',
              name: 'Savings',
              currency: 'USD',
              transactions: [
                { id: 's1', posted: ago(3), amount: '50.00', description: 'Interest' },
              ],
            },
            { id: 'SF-T', name: 'Twin', currency: 'USD', transactions: [] },
            { id: 'SF-N', name: 'Nowhere', currency: 'USD', transactions: [] },
            { id: 'SF-D', name: 'Dup One', currency: 'USD', transactions: [] },
            { id: 'SF-D', name: 'Dup Two', currency: 'USD', transactions: [] },
            { id: '', name: 'Blank Id', currency: 'USD', transactions: [] },
            { id: 'SF-B1', name: 'Bank Twin', currency: 'USD', transactions: [] },
            { id: 'SF-B2', name: 'Bank Twin', currency: 'USD', transactions: [] },
          ],
        },
      },
      {
        body: {
          errors: [],
          accounts: [
            {
              id: 'SF-C',
              name: 'Checking',
              currency: 'USD',
              transactions: [{ id: 'c1', posted: ago(2), amount: '-10.00', description: 'Coffee' }],
            },
            { id: 'SF-S2', name: 'Savings', currency: 'USD', transactions: [] },
          ],
        },
      },
      {
        body: {
          errors: [],
          accounts: [{ id: 'SF-C', name: 'Checking', transactions: [] }],
        },
      },
      {
        body: {
          errors: [],
          accounts: [{ id: 'SF-C', name: 'Checking', currency: 'EUR', transactions: [] }],
        },
      },
    ];
    let i = 0;
    await routeBridge(page, { next: () => replies[Math.min(i++, replies.length - 1)] });
    await connectSimplefin(page);

    const first = await syncAndRead(page);
    expectIn(first, 'Imported 2 new transactions.');
    expectIn(first, '1 pending transaction will import once it posts.');
    expectIn(first, '1 skipped (a transaction had no id or date).');
    expectIn(
      first,
      'Linked by name: Checking, Savings. Later syncs match each bank account by its ID.'
    );
    expectIn(
      first,
      'Skipped, because two or more bank accounts in this reply share one ID, so their rows were not imported: Dup One, Dup Two.'
    );
    expectIn(
      first,
      'Not linked, because a bank account is missing a name or currency, or has an ID that cannot be stored: Blank Id.'
    );
    expectIn(
      first,
      'Not linked, because no active account has the same name and currency: Nowhere.'
    );
    expectIn(
      first,
      'Skipped, because more than one bank account has the same name and currency: Bank Twin, Bank Twin.'
    );
    expectIn(first, 'Skipped, because more than one account matches: Twin.');
    expectIn(first, 'Money in that matches no transfer is counted as income.');
    expectIn(first, 'Requests cover the last 90 days.');
    expectIn(first, 'SimpleFIN reported: Card needs sign-in. 2 more reported.');
    const ws = await storedWorkspace(page);
    const imported = ws.entries.filter((e) => e.sourceId?.startsWith('sf:'));
    assert(
      imported
        .map((e) => e.deltaMinor)
        .sort((a, b) => a - b)
        .join() === '-1000,5000',
      `imported amounts ${imported.map((e) => e.deltaMinor)}`
    );

    const second = await syncAndRead(page);
    expectIn(second, 'No new transactions. 1 already in your ledger.');
    expectIn(
      second,
      'Not linked, because the local account with that name and currency is already linked to a bank account: Savings.'
    );
    expectIn(
      second,
      'Linked accounts whose bank account is not in this reply, so nothing was imported for them: Savings. Their links stay, because this version cannot remove a bank link.'
    );
    expectIn(second, '1 SimpleFIN transaction is in local accounts this sync did not import into.');
    assert(!/SimpleFIN reported/.test(second), `no bridge messages were sent: ${second}`);

    const third = await syncAndRead(page);
    expectIn(
      third,
      'Linked, but the bank reported no currency, so nothing was imported for: Checking.'
    );

    const fourth = await syncAndRead(page);
    expectIn(
      fourth,
      "Skipped, because the bank account's currency no longer matches its linked account: Checking."
    );
    const after = await storedWorkspace(page);
    assert(
      after.entries.filter((e) => e.sourceId?.startsWith('sf:')).length === 2,
      'later syncs added rows'
    );
  },
  { allowExternal: BRIDGE }
);

await scenario(
  'SimpleFIN sync report: a hand entry is linked, a deleted row stays deleted',
  async (page) => {
    const now = Math.floor(Date.now() / 1000);
    const ago = (d) => now - d * 86400;
    const day = (d) => new Date((now - d * 86400) * 1000).toISOString().slice(0, 10);
    await addAccount(page, 'Checking');
    await expectStatus(page, /account/);
    // A hand entry the bank will report too.
    await go(page, 'transactions');
    await open(page, 'entry-editor');
    const acct = await page.evaluate(
      () =>
        [...document.querySelectorAll('#entry-form [name=accountId] option')].find((o) =>
          o.textContent.includes('Checking')
        )?.value
    );
    await page.selectOption('#entry-form [name=accountId]', acct);
    await page.fill('#entry-form [name=date]', day(5));
    await page.fill('#entry-form [name=description]', 'Groceries by hand');
    await page.fill('#entry-form [name=amount]', '42.50');
    await act(page, () => page.click('#entry-form button[type=submit]'), /Transaction saved/);
    const rows = [
      { id: 'h1', posted: ago(5), amount: '-42.50', description: 'GROCERY' },
      { id: 'd1', posted: ago(4), amount: '-8.00', description: 'Snack' },
    ];
    await routeBridge(page, {
      next: () => ({
        body: {
          errors: [],
          accounts: [{ id: 'SF-C', name: 'Checking', currency: 'USD', transactions: rows }],
        },
      }),
    });
    await connectSimplefin(page);
    const first = await syncAndRead(page);
    expectIn(first, 'Imported 1 new transaction.');
    expectIn(
      first,
      '1 transaction you entered by hand matches the bank and was linked, not added again.'
    );
    let ws = await storedWorkspace(page);
    const hand = ws.entries.find((e) => e.description === 'Groceries by hand');
    assert(hand?.sourceId === `sf:${acct}:h1`, `hand entry not linked: ${hand?.sourceId}`);
    assert(ws.entries.length === 2, `entries after first sync: ${ws.entries.length}`);
    // Delete the imported snack and sync again: it is not brought back.
    await go(page, 'transactions');
    const snackRow = page.locator('tr', { hasText: 'Snack' }).first();
    await snackRow.locator('button', { hasText: /Delete/ }).click();
    await expectStatus(page, /deleted/i);
    const second = await syncAndRead(page);
    expectIn(second, 'No new transactions. 1 already in your ledger.');
    expectIn(second, '1 transaction you deleted earlier was not imported again.');
    ws = await storedWorkspace(page);
    assert(!ws.entries.some((e) => e.description === 'Snack'), 'the deleted row came back');
  },
  { allowExternal: BRIDGE }
);

await finish();
