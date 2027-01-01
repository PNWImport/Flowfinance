// Year in Review end-to-end checks: merchant/category comparison amounts, ten-year history,
// evidence drill-down, category suggestions, account/year filters, CSV export, privacy mode,
// plus long-list paging (import preview, transactions) and dashboard shortcut links.
// Run: node test/v3/browser-annual.mjs [name filter]
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createSuite,
  assert,
  go,
  expectStatus,
  act,
  loadDemo,
  download,
  storedWorkspace,
} from './harness.mjs';

const text = (page, sel) => page.locator(sel).innerText();
const rows = (page, sel) => page.locator(`${sel} tbody tr`).count();
const year = new Date().getFullYear();
// The fixtures are dated January of this year, so the page's clock is set to the middle of it.
const { scenario, finish, scratch } = await createSuite({ now: new Date(year, 5, 15, 12) });
const cur = String(year),
  prev = String(year - 1);

const mk = (id, date, description, category, deltaMinor, extra = {}) => ({
  accountId: 'acct-a',
  kind: deltaMinor < 0 ? 'expense' : 'refund',
  date,
  description,
  category,
  cleared: true,
  id,
  currency: 'USD',
  deltaMinor,
  ...extra,
});

const ledger = () => [
  mk('c-sb1', `${cur}-01-05`, 'Starbucks #1', 'Coffee', -1200),
  mk('c-sb2', `${cur}-01-06`, 'STARBUCKS 22', 'Coffee', -800),
  mk('c-gr', `${cur}-01-07`, 'Green Grocer', 'Groceries', -5000),
  mk('c-grr', `${cur}-01-08`, 'Green Grocer', 'Groceries', 1000),
  mk('c-deli', `${cur}-01-10`, 'Corner Deli', 'Uncategorized', -999),
  mk('p-sb', `${prev}-01-03`, 'Starbucks', 'Coffee', -500),
  mk('p-deli1', `${prev}-01-02`, 'Corner Deli', 'Dining', -700),
  mk('p-deli2', `${prev}-01-04`, 'Corner Deli', 'Dining', -800),
  mk('p-gr', `${prev}-01-09`, 'Green Grocer', 'Groceries', -3000),
  mk('b-book', `${cur}-01-11`, 'Book Nook', 'Books', -2500, { accountId: 'acct-b' }),
];

/** Replace the stored workspace's accounts/entries with a controlled ledger, then reload. */
async function seed(page, entries = ledger()) {
  await loadDemo(page);
  await page.evaluate(
    (entries) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('FlowFinanceV3Development', 1);
        r.onsuccess = () => {
          const tx = r.result.transaction('workspace', 'readwrite'),
            s = tx.objectStore('workspace'),
            g = s.get('current');
          g.onsuccess = () => {
            const w = g.result;
            const acct = (id, name) => ({
              name,
              kind: 'checking',
              currency: 'USD',
              openingMinor: 0,
              id,
              archived: false,
            });
            w.accounts = [
              ...w.accounts,
              acct('acct-a', 'Main checking'),
              acct('acct-b', 'Side card'),
            ];
            w.entries = entries;
            w.budgets = [];
            s.put(w, 'current');
          };
          tx.oncomplete = () => {
            r.result.close();
            res();
          };
          tx.onerror = () => rej(tx.error);
        };
      }),
    entries
  );
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  await go(page, 'annual');
  await page.selectOption('#annual-currency', 'USD');
}

const rowText = (page, root, key) =>
  page.locator(`${root} tbody tr`, { hasText: key }).first().innerText();
const change = (page, sel, value) =>
  page.evaluate(
    ([s, v]) => {
      const e = document.querySelector(s);
      e.value = v;
      e.dispatchEvent(new Event('change'));
    },
    [sel, value]
  );

await scenario('annual: merchant comparison shows exact yearly nets and changes', async (page) => {
  await seed(page);
  assert(
    (await page.inputValue('#annual-year')) === cur,
    `year defaults to ${await page.inputValue('#annual-year')}`
  );
  const cov = await text(page, '#annual-coverage');
  assert(/Selected year · \d{4}-01-01 to/.test(cov), `coverage period missing: ${cov}`);
  assert(cov.includes('6 records') && cov.includes('4 records'), `record counts wrong: ${cov}`);
  assert(
    /0 \/ \d+ accounts/.test(cov) &&
      cov.includes('accounts have user-confirmed full-period statement coverage'),
    `statement coverage wrong: ${cov}`
  );
  // Brand normalisation merges both Starbucks descriptors; refunds reduce the grocer's spend.
  const sb = await rowText(page, '#annual-rows', 'Starbucks');
  assert(/USD 20\.00\s+USD 5\.00\s+\+USD 15\.00/.test(sb), `Starbucks row wrong: ${sb}`);
  const gr = await rowText(page, '#annual-rows', 'green grocer');
  assert(/USD 40\.00\s+USD 30\.00\s+\+USD 10\.00/.test(gr), `grocer row wrong: ${gr}`);
  const deli = await rowText(page, '#annual-rows', 'corner deli');
  assert(/USD 9\.99\s+USD 15\.00\s+USD -5\.01/.test(deli), `deli row wrong: ${deli}`);
  // Merchant only in the selected year: prior year had records, so it shows a recorded zero.
  const book = await rowText(page, '#annual-rows', 'book nook');
  assert(/USD 25\.00\s+USD 0\.00 recorded\s+\+USD 25\.00/.test(book), `book row wrong: ${book}`);
  assert(
    (await text(page, '#annual-history')).includes('Select a merchant or category'),
    'history placeholder missing'
  );
});

await scenario('annual: view records opens ten-year history and evidence', async (page) => {
  await seed(page);
  await page
    .locator('#annual-rows tbody tr', { hasText: 'Starbucks' })
    .getByRole('button', { name: 'View records' })
    .click();
  await page.waitForSelector('#annual-evidence tbody tr');
  assert((await rows(page, '#annual-evidence')) === 3, 'expected 3 evidence rows');
  const ev = await text(page, '#annual-evidence');
  for (const s of ['STARBUCKS 22', 'Starbucks #1', 'USD -12.00', 'Main checking'])
    assert(ev.includes(s), `evidence missing ${s}: ${ev}`);
  assert((await rows(page, '#annual-history')) === 10, 'history should list ten years');
  const hist = await text(page, '#annual-history');
  assert(
    (await page.locator('#annual-history thead').textContent()).includes('Year · Starbucks'),
    `history header wrong: ${hist}`
  );
  const line = (y) => page.locator('#annual-history tbody tr', { hasText: String(y) }).innerText();
  assert(/USD 20\.00\s+1\s+6/.test(await line(year)), `current year line: ${await line(year)}`);
  assert(
    /USD 5\.00\s+1\s+4/.test(await line(year - 1)),
    `prior year line: ${await line(year - 1)}`
  );
  assert(/No data\s+0\s+0/.test(await line(year - 5)), `empty year: ${await line(year - 5)}`);
  // Changing grouping clears the drill-down.
  await page.selectOption('#annual-group', 'category');
  await page.waitForFunction(() =>
    document.getElementById('annual-history').textContent.includes('Select a merchant')
  );
  assert((await rows(page, '#annual-evidence')) === 0, 'evidence not cleared');
  const coffee = await rowText(page, '#annual-rows', 'Coffee');
  assert(/USD 20\.00\s+USD 5\.00\s+\+USD 15\.00/.test(coffee), `Coffee row: ${coffee}`);
  const unc = await rowText(page, '#annual-rows', 'Uncategorized');
  assert(/USD 9\.99\s+USD 0\.00 recorded/.test(unc), `Uncategorized row: ${unc}`);
});

await scenario('annual: category suggestion evidence and approval persist', async (page) => {
  await seed(page);
  const sug = await rowText(page, '#annual-suggestions', 'Corner Deli');
  assert(/Dining/.test(sug) && /2 matching records/.test(sug), `suggestion wrong: ${sug}`);
  await page.click('#annual-suggestions button:has-text("2 matching records")');
  await page.waitForFunction(
    () => document.querySelectorAll('#annual-evidence tbody tr').length === 2
  );
  const ev = await text(page, '#annual-evidence');
  assert(ev.includes(`${prev}-01-02`) && ev.includes(`${prev}-01-04`), `evidence: ${ev}`);
  await act(
    page,
    () => page.click('#annual-suggestions button:has-text("Apply category")'),
    /Category updated by your approval/
  );
  assert((await rows(page, '#annual-suggestions')) === 0, 'suggestion should be gone');
  const stored = await storedWorkspace(page);
  assert(
    stored.entries?.find((e) => e.id === 'c-deli')?.category === 'Dining',
    'approved category not persisted'
  );
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  await go(page, 'annual');
  await page.selectOption('#annual-group', 'category');
  const dining = await rowText(page, '#annual-rows', 'Dining');
  assert(/USD 9\.99\s+USD 15\.00\s+USD -5\.01/.test(dining), `Dining after reload: ${dining}`);
  assert(
    !(await page.locator('#annual-rows tbody tr', { hasText: 'Uncategorized' }).count()),
    'Uncategorized still listed after approval'
  );
});

await scenario('annual: account filter, invalid year and older year', async (page) => {
  await seed(page);
  const opts = await page.$$eval('#annual-account option', (o) => o.map((x) => x.textContent));
  assert(opts.includes('Main checking') && opts.includes('Side card'), `accounts: ${opts}`);
  await page.selectOption('#annual-account', { label: 'Side card' });
  await page.waitForFunction(() => document.querySelectorAll('#annual-rows tbody tr').length === 1);
  const book = await rowText(page, '#annual-rows', 'book nook');
  // No prior-year records on this account: change is not computable.
  assert(/USD 25\.00\s+No data\s+Insufficient data/.test(book), `filtered row: ${book}`);
  assert((await rows(page, '#annual-suggestions')) === 0, 'no suggestions on side card');
  await change(page, '#annual-year', '1');
  await page.waitForFunction(() =>
    document.getElementById('annual-rows').textContent.includes('Select a valid year and currency.')
  );
  assert((await text(page, '#annual-evidence')).includes('No selection.'), 'evidence not reset');
  await page.selectOption('#annual-account', '');
  await change(page, '#annual-year', prev);
  const sb = await rowText(page, '#annual-rows', 'Starbucks');
  assert(/USD 5\.00\s+No data\s+Insufficient data/.test(sb), `prior-year view: ${sb}`);
  assert((await text(page, '#annual-coverage')).includes(`${prev}-12-31`), 'full year window');
});

await scenario('annual: comparison CSV export contents', async (page) => {
  await seed(page);
  const file = await download(
    page,
    () => page.click('#annual-export'),
    join(scratch, 'annual.csv')
  );
  const lines = (await readFile(file, 'utf8')).split('\r\n');
  assert(lines[0].startsWith('Group,Currency,Current period start'), `header: ${lines[0]}`);
  const sb = lines.find((l) => l.startsWith('"Starbucks"'));
  assert(sb, `no Starbucks line: ${lines.join(' / ')}`);
  const c = sb.split(',');
  assert(c[1] === 'USD' && c[2] === `${cur}-01-01` && c[4] === `${prev}-01-01`, `periods: ${sb}`);
  assert(c[6] === '20.00' && c[7] === '5.00' && c[8] === '15.00', `amounts: ${sb}`);
  assert(c[9] === '6' && c[10] === '4', `counts: ${sb}`);
  const book = lines.find((l) => l.startsWith('"book nook"')).split(',');
  assert(book[7] === '0', `recorded zero expected: ${book}`);
  assert(lines.length === 5, `expected 4 groups, got ${lines.length - 1}`);
});

await scenario('annual: privacy mode hides figures and blocks export', async (page) => {
  await seed(page);
  await page.click('#privacy');
  for (const id of ['#annual-rows', '#annual-evidence', '#annual-suggestions', '#annual-history'])
    assert((await text(page, id)).includes('Hidden by privacy mode.'), `${id} not hidden`);
  assert(!(await text(page, '#annual-rows')).includes('USD 20.00'), 'figures leak in privacy');
  let downloaded = false;
  page.once('download', () => (downloaded = true));
  await act(page, () => page.click('#annual-export'), /Turn off privacy mode before exporting/, {
    error: true,
  });
  assert(!downloaded, 'export downloaded despite privacy mode');
});

await scenario(
  'dashboard: add-transaction shortcut without accounts asks for one',
  async (page) => {
    await page.click('[data-go="transactions"][data-open="entry-editor"]');
    await expectStatus(page, /Add an account before recording a transaction/);
    assert(await page.locator('section#accounts').isVisible(), 'accounts page not shown');
    assert(
      await page.evaluate(() => document.getElementById('account-editor').open),
      'account editor not opened'
    );
    await go(page, 'overview');
    await page.locator('[data-go="imports"]').first().click();
    assert(await page.locator('section#imports').isVisible(), 'imports page not shown');
  }
);

await scenario('import preview and transaction list page through 150 rows', async (page) => {
  await go(page, 'accounts');
  await page
    .locator('#account-editor summary')
    .click()
    .catch(() => {});
  await page.fill('#account-form [name=name]', 'Paging checking');
  await page.fill('#account-form [name=opening]', '0');
  await page.click('#account-form button[type=submit]');
  await expectStatus(page, /account/);
  const lines = ['Date,Description,Amount'];
  for (let i = 1; i <= 150; i++)
    lines.push(`2024-03-${String((i % 28) + 1).padStart(2, '0')},Row ${i},-${i}.00`);
  const csv = join(scratch, 'paging.csv');
  await writeFile(csv, lines.join('\n') + '\n');
  await go(page, 'imports');
  await page.setInputFiles('#import-form [name=file]', csv);
  await page.click('#import-form button[type=submit]');
  await expectStatus(page, /rows reviewed/);
  const nav = '#import-pagination';
  assert((await text(page, nav)).includes('Page 1 / 2'), `nav: ${await text(page, nav)}`);
  assert((await rows(page, '#preview')) === 100, 'first page should list 100');
  const p1 = await text(page, '#preview');
  await page.click(`${nav} button:has-text("Next")`);
  await page.waitForFunction(() =>
    document.getElementById('import-pagination').textContent.includes('Page 2 / 2')
  );
  assert((await rows(page, '#preview')) === 50, 'second page should list 50');
  assert((await text(page, '#preview')) !== p1, 'second preview page repeats first page');
  assert(await page.locator(`${nav} button:has-text("Next")`).isDisabled(), 'next enabled');
  await page.click(`${nav} button:has-text("Clear selection")`);
  assert(
    /150 records · 0 invalid · 0 duplicate candidates · 0 selected/.test(
      await text(page, '#import-summary')
    ),
    'clear failed'
  );
  assert(await page.locator('#commit-import').isDisabled(), 'commit should disable');
  await page.click(`${nav} button:has-text("Select ready rows")`);
  assert(/150 selected/.test(await text(page, '#import-summary')), 'select ready failed');
  await page.click(`${nav} button:has-text("Previous")`);
  await page.waitForFunction(() =>
    document.getElementById('import-pagination').textContent.includes('Page 1 / 2')
  );
  await page.click('#commit-import');
  await expectStatus(page, /150 rows imported/);
  await go(page, 'transactions');
  const tnav = '#entry-pagination';
  assert(
    (await text(page, tnav)).includes('150 transactions · Page 1 / 2'),
    `tx nav: ${await text(page, tnav)}`
  );
  assert((await rows(page, '#entry-list')) === 100, 'tx page 1 rows');
  await page.click(`${tnav} button:has-text("Next")`);
  await page.waitForFunction(() =>
    document.getElementById('entry-pagination').textContent.includes('Page 2 / 2')
  );
  assert((await rows(page, '#entry-list')) === 50, 'tx page 2 rows');
  const tp2 = await text(page, '#entry-list');
  await page.click(`${tnav} button:has-text("Previous")`);
  await page.waitForFunction(() =>
    document.getElementById('entry-pagination').textContent.includes('Page 1 / 2')
  );
  assert((await rows(page, '#entry-list')) === 100, 'tx back to page 1 rows');
  assert((await text(page, '#entry-list')) !== tp2, 'tx page 1 shows page 2 rows');
});

await finish();
