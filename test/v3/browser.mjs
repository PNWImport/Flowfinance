// Real-browser end-to-end checks for V3. Run: node v3/test/browser.mjs
// Serves v3/ on a local port, drives Chromium via Playwright, exits non-zero on any failure.
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { serve, loadChromium } from './serve.mjs';

const chromium = loadChromium();
const { base, close } = await serve(join(dirname(fileURLToPath(import.meta.url)), '../../v3'));
const scratch = await mkdtemp(join(tmpdir(), 'ff-v3-'));

const results = [];
const browser = await chromium.launch();

async function scenario(name, fn, viewport = { width: 1280, height: 860 }, serviceWorkers = 'block') {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, serviceWorkers });
  const page = await ctx.newPage();
  const errors = [], external = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { if (!r.url().startsWith(base) && !r.url().startsWith('data:')) external.push(r.url()); });
  page.on('dialog', d => d.accept());
  try {
    await page.goto(base);
    await page.waitForSelector('nav button[data-page]');
    await fn(page);
    if (errors.length) throw new Error('console/page errors: ' + errors.join(' | '));
    if (external.length) throw new Error('external requests: ' + external.join(', '));
    results.push([name, true]);
  } catch (e) {
    results.push([name, false, e.message.split('\n')[0]]);
    await page.screenshot({ path: join(scratch, name.replace(/\W+/g, '_') + '.png'), fullPage: true }).catch(() => {});
  }
  await ctx.close();
}

const go = (page, name) => page.click(`nav button[data-page="${name}"]`);
const status = page => page.locator('#status');
async function expectStatus(page, re) {
  await page.waitForFunction(r => new RegExp(r, 'i').test(document.getElementById('status').textContent), re.source, { timeout: 15000 })
    .catch(async () => { throw new Error(`status never matched ${re}; was "${await status(page).textContent()}"`); });
}
const assert = (c, m) => { if (!c) throw new Error(m); };

await scenario('every page renders', async page => {
  const pages = await page.$$eval('nav button[data-page]', els => els.map(e => e.dataset.page));
  assert(pages.length >= 14, `expected 14+ pages, got ${pages.length}`);
  for (const p of pages) {
    await go(page, p);
    assert(await page.locator(`section#${p}`).isVisible(), `section ${p} not visible`);
  }
});

await scenario('sample workspace loads and persists across reload', async page => {
  await page.click('#demo');
  await expectStatus(page, /sample workspace loaded/);
  await go(page, 'transactions');
  const before = await page.locator('#entry-list tbody tr').count();
  assert(before > 0, 'no transactions after demo');
  await page.reload();
  await page.waitForSelector('nav button[data-page]');
  await go(page, 'transactions');
  await page.waitForFunction(n => document.querySelectorAll('#entry-list tbody tr').length === n, before);
  assert(await page.locator('#demo').isDisabled(), 'demo button should disable once workspace has data');
});

async function addAccountAndExpense(page) {
  await go(page, 'accounts');
  await page.locator('#account-editor summary').click().catch(() => {});
  await page.fill('#account-form [name=name]', 'E2E Checking');
  await page.fill('#account-form [name=opening]', '1000.00');
  await page.click('#account-form button[type=submit]');
  await expectStatus(page, /account/);
  await go(page, 'transactions');
  await page.locator('#entry-editor summary').click().catch(() => {});
  await page.fill('#entry-form [name=date]', '2024-05-10');
  await page.fill('#entry-form [name=description]', 'E2E groceries');
  await page.fill('#entry-form [name=amount]', '42.50');
  await page.fill('#entry-form [name=category]', 'Groceries');
  await page.click('#entry-form button[type=submit]');
  await expectStatus(page, /transaction saved/);
  await page.waitForSelector('#entry-list :text("E2E groceries")');
}

await scenario('manual account + transaction', async page => {
  await addAccountAndExpense(page);
  const row = await page.locator('#entry-list tr', { hasText: 'E2E groceries' }).innerText();
  assert(/42\.50/.test(row), `amount missing in row: ${row}`);
});

await scenario('encrypted backup, wipe, restore', async page => {
  await addAccountAndExpense(page);
  await go(page, 'imports');
  const pass = 'e2e-passphrase-123';
  await page.fill('#backup-form [name=pass]', pass);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backup-form button[type=submit]')]);
  const file = join(scratch, 'backup.json');
  await dl.saveAs(file);
  const text = await readFile(file, 'utf8');
  assert(JSON.parse(text).format === 'FlowFinanceV3', 'bad backup format');
  assert(!text.includes('E2E groceries'), 'backup leaks plaintext');

  await page.fill('#reset-workspace [name=confirm]', 'DELETE ALL');
  // Reset reloads the page to drop in-memory drafts.
  await Promise.all([page.waitForEvent('load'), page.click('#reset-workspace button[type=submit]')]);
  await page.waitForSelector('nav button[data-page]');
  await page.waitForFunction(() => !document.getElementById('demo').disabled, null, { timeout: 15000 });
  await go(page, 'transactions');
  assert(!(await page.locator('#entry-list :text("E2E groceries")').count()), 'reset did not remove data');

  await go(page, 'imports');
  await page.setInputFiles('#restore-form [name=file]', file);
  await page.fill('#restore-form [name=pass]', 'wrong-passphrase-xx');
  await page.click('#restore-form button[type=submit]');
  await page.waitForFunction(() => document.getElementById('status').className === 'error', null, { timeout: 15000 });
  await page.fill('#restore-form [name=pass]', pass);
  await page.click('#restore-form button[type=submit]');
  await expectStatus(page, /restor/);
  await go(page, 'transactions');
  await page.waitForSelector('#entry-list :text("E2E groceries")');
});

await scenario('CSV import preview, commit, dedupe, rollback', async page => {
  await addAccountAndExpense(page);
  const csv = join(scratch, 'stmt.csv');
  await writeFile(csv, 'Date,Description,Amount\n2024-06-01,Imported coffee,-4.25\n2024-06-02,Imported pay,1500.00\n2024-06-03,"Quoted, comma",-10\n');
  await go(page, 'imports');
  const preview = async () => {
    await page.setInputFiles('#import-form [name=file]', csv);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /rows reviewed/);
  };
  await preview();
  assert(/3 records · 0 invalid · 0 duplicate/.test(await page.locator('#import-summary').innerText()), 'unexpected first preview summary');
  await page.click('#commit-import');
  await expectStatus(page, /3 rows imported/);
  await preview();
  assert(/3 duplicate/.test(await page.locator('#import-summary').innerText()), 're-import should flag 3 duplicates');
  await go(page, 'transactions');
  await page.waitForSelector('#entry-list :text("Quoted, comma")');
  await go(page, 'imports');
  await page.locator('#batches button', { hasText: 'Roll back' }).first().click();
  await expectStatus(page, /./);
  await go(page, 'transactions');
  await page.waitForFunction(() => !document.querySelector('#entry-list').textContent.includes('Imported coffee'));
});

await scenario('mobile layout has no horizontal overflow', async page => {
  await page.click('#demo');
  await expectStatus(page, /sample workspace loaded/);
  const pages = await page.$$eval('nav button[data-page]', els => els.map(e => e.dataset.page));
  const wide = [];
  for (const p of pages) {
    await page.evaluate(n => document.querySelector(`nav button[data-page="${n}"]`).click(), p);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) wide.push(`${p}(+${over}px)`);
  }
  assert(!wide.length, 'overflowing pages: ' + wide.join(', '));
}, { width: 375, height: 740 });

await scenario('service worker verifies release and serves offline', async page => {
  // Fails if v3/sw.js digests are stale: install rejects on any hash mismatch.
  const state = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration() ?? await new Promise(r => setTimeout(async () => r(await navigator.serviceWorker.getRegistration()), 1500));
    if (!reg) return 'not registered';
    const sw = reg.installing || reg.waiting || reg.active;
    if (sw.state === 'activated') return 'activated';
    return await new Promise(r => { sw.addEventListener('statechange', () => { if (['activated', 'redundant'].includes(sw.state)) r(sw.state); }); setTimeout(() => r('timeout:' + sw.state), 20000); });
  });
  assert(state === 'activated', `service worker ${state}`);
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForSelector('nav button[data-page]');
  assert(await page.evaluate(() => getComputedStyle(document.querySelector('.shell')).display !== 'block' || innerWidth <= 760), 'stylesheet missing offline');
  await page.context().setOffline(false);
}, undefined, 'allow');

await scenario('edits made on one page appear on every other page', async page => {
  // Only the visible page renders; the rest must refresh when opened.
  await page.click('#demo');
  await expectStatus(page, /sample workspace loaded/);
  const before = {};
  for (const p of ['reports', 'annual', 'intelligence', 'budget']) { await go(page, p); before[p] = await page.locator(`section#${p}`).innerText(); } // rendered once, pre-edit
  await go(page, 'transactions');
  await page.locator('#entry-editor summary').click().catch(() => {});
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await page.fill('#entry-form [name=date]', today);
  await page.fill('#entry-form [name=description]', 'Zebra crossing toll');
  await page.fill('#entry-form [name=amount]', '98765.43');
  await page.fill('#entry-form [name=category]', 'Zebra tolls');
  await page.click('#entry-form button[type=submit]');
  await expectStatus(page, /transaction saved/);
  await go(page, 'overview');
  assert(/Zebra tolls/.test(await page.locator('#categories').innerText()), 'overview categories are stale');
  for (const p of ['reports', 'annual']) {
    await go(page, p);
    assert(await page.locator(`section#${p}`).innerText() !== before[p], `${p} is stale after an edit`);
  }
  await go(page, 'budget'); // unaffected by this edit: must be unchanged, and must not throw
  assert(await page.locator('section#budget').innerText() === before.budget, 'budget changed unexpectedly');
});

await scenario('search, filters and paging on the transaction list', async page => {
  await page.click('#demo');
  await expectStatus(page, /sample workspace loaded/);
  await go(page, 'transactions');
  const count = async () => Number((await page.locator('#entry-pagination span').innerText()).match(/^(\d+) transactions/)[1]);
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))));
  const all = await count();
  await page.fill('#search', 'rent'); await settle();
  const rent = await count();
  assert(rent > 0 && rent < all, `search did not narrow: ${rent}/${all}`);
  assert((await page.locator('#entry-list tbody tr').allInnerTexts()).every(t => /rent/i.test(t)), 'non-matching row shown');
  await page.fill('#search', 'rent zzz'); await settle();
  assert(await count() === 0, 'narrowed search should be empty');
  await page.fill('#search', 'RENT'); await settle(); // widening after narrowing must rescan
  assert(await count() === rent, 'case-insensitive widen failed');
  await page.fill('#search', ''); await settle();
  assert(await count() === all, 'clearing search did not restore the list');
  await page.selectOption('#filter-status', 'cleared');
  const cleared = await count();
  await page.selectOption('#filter-status', 'pending');
  assert(cleared + await count() === all, 'status filters do not partition the list');
});

await browser.close();
close();

let failed = 0;
for (const [name, ok, msg] of results) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '\n      ' + msg}`);
  if (!ok) failed++;
}
console.log(`\n${results.length - failed}/${results.length} scenarios passed${failed ? `; screenshots in ${scratch}` : ''}`);
process.exit(failed ? 1 : 0);
