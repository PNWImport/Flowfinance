// Real-browser end-to-end checks for V3. Run: node v3/test/browser.mjs
// Serves v3/ on a local port, drives Chromium via Playwright, exits non-zero on any failure.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSuite, assert, go, expectStatus } from './harness.mjs';
import { serve } from './serve.mjs';

const { scenario, finish, scratch } = await createSuite();

await scenario('every page renders', async (page) => {
  const pages = await page.$$eval('nav button[data-page]', (els) => els.map((e) => e.dataset.page));
  assert(pages.length >= 14, `expected 14+ pages, got ${pages.length}`);
  for (const p of pages) {
    await go(page, p);
    assert(await page.locator(`section#${p}`).isVisible(), `section ${p} not visible`);
  }
});

await scenario('sample workspace loads and persists across reload', async (page) => {
  await page.click('#demo');
  await expectStatus(page, /sample workspace loaded/);
  await go(page, 'transactions');
  const before = await page.locator('#entry-list tbody tr').count();
  assert(before > 0, 'no transactions after demo');
  await page.reload();
  await page.waitForSelector('nav button[data-page]');
  await go(page, 'transactions');
  await page.waitForFunction(
    (n) => document.querySelectorAll('#entry-list tbody tr').length === n,
    before
  );
  assert(
    await page.locator('#demo').isDisabled(),
    'demo button should disable once workspace has data'
  );
});

async function addAccountAndExpense(page) {
  await go(page, 'accounts');
  await page
    .locator('#account-editor summary')
    .click()
    .catch(() => {});
  await page.fill('#account-form [name=name]', 'E2E Checking');
  await page.fill('#account-form [name=opening]', '1000.00');
  await page.click('#account-form button[type=submit]');
  await expectStatus(page, /account/);
  await go(page, 'transactions');
  await page
    .locator('#entry-editor summary')
    .click()
    .catch(() => {});
  await page.fill('#entry-form [name=date]', '2024-05-10');
  await page.fill('#entry-form [name=description]', 'E2E groceries');
  await page.fill('#entry-form [name=amount]', '42.50');
  await page.fill('#entry-form [name=category]', 'Groceries');
  await page.click('#entry-form button[type=submit]');
  await expectStatus(page, /transaction saved/);
  await page.waitForSelector('#entry-list :text("E2E groceries")');
}

await scenario('manual account + transaction', async (page) => {
  await addAccountAndExpense(page);
  const row = await page.locator('#entry-list tr', { hasText: 'E2E groceries' }).innerText();
  assert(/42\.50/.test(row), `amount missing in row: ${row}`);
});

await scenario('encrypted backup, wipe, restore', async (page) => {
  await addAccountAndExpense(page);
  await go(page, 'data');
  const pass = 'e2e-passphrase-123';
  await page.fill('#backup-form [name=pass]', pass);
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#backup-form button[type=submit]'),
  ]);
  const file = join(scratch, 'backup.json');
  await dl.saveAs(file);
  const text = await readFile(file, 'utf8');
  assert(JSON.parse(text).format === 'FlowFinanceV3', 'bad backup format');
  assert(!text.includes('E2E groceries'), 'backup leaks plaintext');

  await page.fill('#reset-workspace [name=confirm]', 'DELETE ALL');
  // Reset reloads the page to drop in-memory drafts.
  await Promise.all([
    page.waitForEvent('load'),
    page.click('#reset-workspace button[type=submit]'),
  ]);
  await page.waitForSelector('nav button[data-page]');
  await page.waitForFunction(() => !document.getElementById('demo').disabled, null, {
    timeout: 15000,
  });
  await go(page, 'transactions');
  assert(
    !(await page.locator('#entry-list :text("E2E groceries")').count()),
    'reset did not remove data'
  );

  await go(page, 'data');
  await page.setInputFiles('#restore-form [name=file]', file);
  await page.fill('#restore-form [name=pass]', 'wrong-passphrase-xx');
  await page.click('#restore-form button[type=submit]');
  await expectStatus(page, /incorrect passphrase/, { error: true });
  await page.fill('#restore-form [name=pass]', pass);
  await page.click('#restore-form button[type=submit]');
  await expectStatus(page, /restor/);
  await go(page, 'transactions');
  await page.waitForSelector('#entry-list :text("E2E groceries")');
});

await scenario('CSV import preview, commit, dedupe, rollback', async (page) => {
  await addAccountAndExpense(page);
  const csv = join(scratch, 'stmt.csv');
  await writeFile(
    csv,
    'Date,Description,Amount\n2024-06-01,Imported coffee,-4.25\n2024-06-02,Imported pay,1500.00\n2024-06-03,"Quoted, comma",-10\n'
  );
  await go(page, 'imports');
  const preview = async () => {
    await page.setInputFiles('#import-form [name=file]', csv);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /rows reviewed/);
  };
  await preview();
  assert(
    /3 records · 0 invalid · 0 duplicate/.test(await page.locator('#import-summary').innerText()),
    'unexpected first preview summary'
  );
  await page.click('#commit-import');
  await expectStatus(page, /3 rows imported/);
  await preview();
  assert(
    /3 duplicate/.test(await page.locator('#import-summary').innerText()),
    're-import should flag 3 duplicates'
  );
  await go(page, 'transactions');
  await page.waitForSelector('#entry-list :text("Quoted, comma")');
  await go(page, 'imports');
  await page.locator('#batches button', { hasText: 'Roll back' }).first().click();
  await expectStatus(page, /./);
  await go(page, 'transactions');
  await page.waitForFunction(
    () => !document.querySelector('#entry-list').textContent.includes('Imported coffee')
  );
});

await scenario(
  'mobile layout has no horizontal overflow',
  async (page) => {
    await page.click('#demo');
    await expectStatus(page, /sample workspace loaded/);
    const pages = await page.$$eval('nav button[data-page]', (els) =>
      els.map((e) => e.dataset.page)
    );
    const wide = [];
    for (const p of pages) {
      await page.evaluate((n) => document.querySelector(`nav button[data-page="${n}"]`).click(), p);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      if (over > 1) wide.push(`${p}(+${over}px)`);
    }
    assert(!wide.length, 'overflowing pages: ' + wide.join(', '));
  },
  { viewport: { width: 375, height: 740 } }
);

await scenario(
  'service worker verifies release and serves offline',
  async (page) => {
    // Fails if v3/sw.js digests are stale: install rejects on any hash mismatch.
    // `ready` resolves only once a worker is active, i.e. every asset passed digest verification.
    const state = await page.evaluate(() =>
      Promise.race([
        navigator.serviceWorker.ready.then(({ active }) =>
          active.state === 'activated'
            ? 'activated'
            : new Promise((r) =>
                active.addEventListener(
                  'statechange',
                  () => active.state === 'activated' && r('activated')
                )
              )
        ),
        new Promise((r) => setTimeout(() => r('not active after 20s'), 20000)),
      ])
    );
    assert(state === 'activated', `service worker ${state}`);
    // Playwright's WebKit driver errors on any offline navigation, service worker or not (driver limitation);
    // install-time digest verification above still runs on every engine.
    if (process.env.FF_BROWSER === 'webkit') return;
    await page.context().setOffline(true);
    await page.reload();
    await page.waitForSelector('nav button[data-page]');
    assert(
      await page.evaluate(
        () =>
          getComputedStyle(document.querySelector('.shell')).display !== 'block' ||
          innerWidth <= 760
      ),
      'stylesheet missing offline'
    );
    await page.context().setOffline(false);
  },
  { serviceWorkers: 'allow' }
);

await scenario(
  'works offline from a host that redirects /index.html to /, as Cloudflare Pages does',
  async (page, { root }) => {
    const host = await serve(root, { redirectIndex: true });
    try {
      await page.goto(host.base);
      await page.waitForSelector('nav button[data-page] svg');
      const installed = await page.evaluate(() =>
        Promise.race([
          navigator.serviceWorker.ready.then(() => true),
          new Promise((r) => setTimeout(r, 20000, false)),
        ])
      );
      assert(installed, 'the service worker did not install');
      if (process.env.FF_BROWSER === 'webkit') return; // offline navigation: see above
      await page.context().setOffline(true);
      for (const path of ['', 'index.html']) {
        await page.goto(host.base + path);
        await page.waitForSelector('nav button[data-page] svg');
      }
      await page.context().setOffline(false);
    } finally {
      host.close();
    }
  },
  // The second test server is on its own port of this machine.
  { serviceWorkers: 'allow', allowExternal: /^http:\/\/127\.0\.0\.1:\d+\// }
);

await scenario('edits made on one page appear on every other page', async (page) => {
  // Only the visible page renders; the rest must refresh when opened.
  await page.click('#demo');
  await expectStatus(page, /sample workspace loaded/);
  const before = {};
  for (const p of ['reports', 'annual', 'intelligence', 'budget']) {
    await go(page, p);
    before[p] = await page.locator(`section#${p}`).innerText();
  } // rendered once, pre-edit
  await go(page, 'transactions');
  await page
    .locator('#entry-editor summary')
    .click()
    .catch(() => {});
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await page.fill('#entry-form [name=date]', today);
  await page.fill('#entry-form [name=description]', 'Zebra crossing toll');
  await page.fill('#entry-form [name=amount]', '98765.43');
  await page.fill('#entry-form [name=category]', 'Zebra tolls');
  await page.click('#entry-form button[type=submit]');
  await expectStatus(page, /transaction saved/);
  await go(page, 'overview');
  assert(
    /Zebra tolls/.test(await page.locator('#categories').innerText()),
    'overview categories are stale'
  );
  for (const p of ['reports', 'annual']) {
    await go(page, p);
    assert(
      (await page.locator(`section#${p}`).innerText()) !== before[p],
      `${p} is stale after an edit`
    );
  }
  await go(page, 'budget'); // unaffected by this edit: must be unchanged, and must not throw
  assert(
    (await page.locator('section#budget').innerText()) === before.budget,
    'budget changed unexpectedly'
  );
});

await scenario('search, filters and paging on the transaction list', async (page) => {
  await page.click('#demo');
  await expectStatus(page, /sample workspace loaded/);
  await go(page, 'transactions');
  const count = async () =>
    Number(
      (await page.locator('#entry-pagination span').innerText()).match(/^(\d+) transactions/)[1]
    );
  const settle = () =>
    page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
  const all = await count();
  await page.fill('#search', 'rent');
  await settle();
  const rent = await count();
  assert(rent > 0 && rent < all, `search did not narrow: ${rent}/${all}`);
  assert(
    (await page.locator('#entry-list tbody tr').allInnerTexts()).every((t) => /rent/i.test(t)),
    'non-matching row shown'
  );
  await page.fill('#search', 'rent zzz');
  await settle();
  assert((await count()) === 0, 'narrowed search should be empty');
  await page.fill('#search', 'RENT');
  await settle(); // widening after narrowing must rescan
  assert((await count()) === rent, 'case-insensitive widen failed');
  await page.fill('#search', '');
  await settle();
  assert((await count()) === all, 'clearing search did not restore the list');
  await page.selectOption('#filter-status', 'cleared');
  const cleared = await count();
  await page.selectOption('#filter-status', 'pending');
  assert(cleared + (await count()) === all, 'status filters do not partition the list');
});

await finish();
