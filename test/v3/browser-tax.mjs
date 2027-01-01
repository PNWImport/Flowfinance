// FlowTax page end-to-end checks: review queue paging and search, business/personal split,
// suggestions from remembered reviews, out-of-date reviews, currency/account filters, exports.
// Run: node test/v3/browser-tax.mjs [name filter]
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSuite, assert, go, act, loadDemo, download, storedWorkspace } from './harness.mjs';

const text = (page, sel) => page.locator(sel).innerText();
const rows = (page, sel) => page.locator(`${sel} tbody tr`).count();
const year = String(new Date().getFullYear());
// The fixtures are dated January and February of this year, so the page's clock is set to the middle of it.
const { scenario, finish } = await createSuite({ now: new Date(Number(year), 5, 15, 12) });

const mk = (id, date, description, category, deltaMinor, extra = {}) => ({
  accountId: 'acct-usd',
  kind: deltaMinor < 0 ? 'expense' : 'refund',
  date: `${year}-${date}`,
  description,
  category,
  cleared: true,
  id,
  currency: 'USD',
  deltaMinor,
  ...extra,
});

/** Replace the stored workspace's accounts/entries with a controlled ledger, then reload. */
async function seed(page, build) {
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
            const usd = {
              name: 'Biz card',
              kind: 'credit-card',
              currency: 'USD',
              openingMinor: 0,
              id: 'acct-usd',
              archived: false,
            };
            const jpy = {
              name: 'Tokyo wallet',
              kind: 'checking',
              currency: 'JPY',
              openingMinor: 0,
              id: 'acct-jpy',
              archived: false,
            };
            w.accounts = [usd, jpy];
            w.entries = entries;
            w.budgets = [];
            delete w.planning;
            delete w.investments;
            s.put(w, 'current');
          };
          tx.oncomplete = () => {
            r.result.close();
            res();
          };
          tx.onerror = () => rej(tx.error);
        };
      }),
    build(mk)
  );
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  await go(page, 'tax');
}

const reviewButton = (page, desc) =>
  page.locator('#tax-queue tbody tr', { hasText: desc }).first().getByRole('button');

const basic = (mk) => [
  mk('e-host1', '01-10', 'Cloud host', 'Software', -2500),
  mk('e-host2', '02-10', 'Cloud host', 'Software', -5000),
  mk('e-lunch', '01-15', 'Team lunch', 'Food', -4000),
  mk('e-ref', '01-20', 'Store refund', 'Shopping', 1500),
];

await scenario('tax: metrics, split remainder, presets and history', async (page) => {
  await seed(page, basic);
  assert(
    (await text(page, '#tax-period')).includes(`${year}-01-01 to`) &&
      (await text(page, '#tax-period')).includes('4 eligible records'),
    `period wrong: ${await text(page, '#tax-period')}`
  );
  const metrics = await text(page, '#tax-metrics');
  for (const s of [
    /Net recorded spending\s+USD 100\.00/,
    /Unreviewed net\s+USD 100\.00/,
    /Gross expenses\s+USD 115\.00/,
    /Refunds received\s+USD 15\.00/,
  ])
    assert(s.test(metrics), `metric ${s} missing in: ${metrics}`);
  assert(
    (await text(page, '#tax-progress')).includes('0 of 4 records reviewed · 4 remaining'),
    'progress wrong'
  );
  await reviewButton(page, 'Team lunch').click();
  await page.waitForSelector('#tax-form:not([hidden])');
  assert(
    (await text(page, '#tax-evidence')).includes('Biz card · USD 40.00 expense'),
    `evidence wrong: ${await text(page, '#tax-evidence')}`
  );
  await page.fill('#tax-form [name=amount]', '12.50');
  assert(
    (await text(page, '#tax-remainder')) === 'Personal portion: USD 27.50',
    `remainder wrong: ${await text(page, '#tax-remainder')}`
  );
  await page.fill('#tax-form [name=amount]', '41');
  assert(
    (await text(page, '#tax-remainder')).includes('Enter a valid business amount'),
    'over-allocation should be flagged live'
  );
  await page.click('#tax-personal');
  assert((await page.inputValue('#tax-form [name=amount]')) === '0.00', 'All personal ≠ 0.00');
  assert((await text(page, '#tax-remainder')) === 'Personal portion: USD 40.00', 'personal rem');
  await page.click('#tax-business');
  assert((await page.inputValue('#tax-form [name=amount]')) === '40.00', 'All business ≠ 40.00');
  await page.fill('#tax-form [name=amount]', '10.00');
  await page.fill('#tax-form [name=purpose]', 'Client lunch');
  await act(page, () => page.click('#tax-form button[type=submit]'), /reviewed allocation saved/);
  const after = await text(page, '#tax-metrics');
  assert(/Reviewed business allocation\s+USD 10\.00/.test(after), `business: ${after}`);
  assert(/Reviewed personal allocation\s+USD 30\.00/.test(after), `personal: ${after}`);
  assert(/Unreviewed net\s+USD 60\.00/.test(after), `unreviewed: ${after}`);
  assert(/1 of 4 records reviewed/.test(await text(page, '#tax-progress')), 'progress stale');
  assert(
    /USD 10\.00 business · Matching record/.test(await text(page, '#tax-history')),
    `history: ${await text(page, '#tax-history')}`
  );
  const cats = await page
    .locator('#tax-categories tbody tr', { hasText: 'Food' })
    .first()
    .innerText();
  assert(/USD 40\.00\s+USD 10\.00\s+USD 30\.00\s+USD 0\.00/.test(cats), `category row: ${cats}`);

  // Refund: unlinked note, remember disabled
  await reviewButton(page, 'Store refund').click();
  assert(
    (await text(page, '#tax-evidence')).includes('Unlinked refund'),
    'unlinked refund note missing'
  );
  assert(await page.isDisabled('#tax-form [name=remember]'), 'remember must be off for refunds');

  // Persisted after reload
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  await go(page, 'tax');
  assert(/1 of 4 records reviewed/.test(await text(page, '#tax-progress')), 'not persisted');
});

await scenario('tax: remembered review suggests and bulk-accepts', async (page) => {
  await seed(page, basic);
  await reviewButton(page, `${year}-01-10`).click(); // the earlier Cloud host record
  assert((await text(page, '#tax-evidence')).includes('USD 25.00 expense'), 'wrong record');
  await page.fill('#tax-form [name=amount]', '20.00');
  await page.fill('#tax-form [name=purpose]', 'Hosting');
  await page.check('#tax-form [name=remember]');
  await act(page, () => page.click('#tax-form button[type=submit]'), /reviewed allocation saved/);
  const row = page.locator('#tax-queue tbody tr', { hasText: 'Cloud host' });
  assert((await row.count()) === 1, 'reviewed row should leave the queue');
  assert(
    (await row.innerText()).includes('USD 40.00 business · Hosting'),
    `scaled suggestion wrong: ${await row.innerText()}`
  );
  await row.getByRole('button', { name: 'Review suggestion' }).click();
  const ev = await text(page, '#tax-evidence');
  assert(ev.includes('suggest USD 40.00 business allocation (1 earlier record(s))'), ev);
  await page.click('#tax-evidence summary');
  assert(
    (await text(page, '#tax-evidence')).includes('Cloud host · USD 25.00 · ID e-host1'),
    'earlier evidence list missing'
  );
  assert(await page.isVisible('#tax-suggestion'), 'Use prior review button hidden');
  await page.click('#tax-suggestion');
  assert((await page.inputValue('#tax-form [name=amount]')) === '40.00', 'suggest amount');
  assert((await page.inputValue('#tax-form [name=purpose]')) === 'Hosting', 'suggest purpose');
  assert((await text(page, '#tax-remainder')) === 'Personal portion: USD 10.00', 'remainder');

  const accept = page.getByRole('button', { name: /Accept .*selected suggestions/ });
  assert(await accept.isDisabled(), 'accept enabled with nothing selected');
  await page.check('input[aria-label="Select suggestion for Cloud host"]');
  assert((await accept.innerText()) === 'Accept 1 selected suggestions', 'label not updated');
  await act(page, () => accept.click(), /1 allocations reviewed\. Ledger unchanged/);
  assert((await rows(page, '#tax-queue')) === 2, 'accepted suggestion still in queue');
  assert(
    /Reviewed business allocation\s+USD 60\.00/.test(await text(page, '#tax-metrics')),
    'business total after accept'
  );
  const ws = await storedWorkspace(page);
  const r = ws.tax.reviews.filter((x) => x.entryId === 'e-host2');
  assert(r.length === 1 && r[0].businessMinor === 4000 && r[0].purpose === 'Hosting', 'stored');
});

await scenario('tax: changed record makes its review out of date', async (page) => {
  await seed(page, basic);
  await reviewButton(page, 'Team lunch').click();
  await page.fill('#tax-form [name=amount]', '40.00');
  await page.fill('#tax-form [name=purpose]', 'Offsite');
  await act(page, () => page.click('#tax-form button[type=submit]'), /reviewed allocation saved/);
  await page.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('FlowFinanceV3Development', 1);
        r.onsuccess = () => {
          const tx = r.result.transaction('workspace', 'readwrite'),
            s = tx.objectStore('workspace'),
            g = s.get('current');
          g.onsuccess = () => {
            const w = g.result;
            w.entries.find((e) => e.id === 'e-lunch').deltaMinor = -6000;
            s.put(w, 'current');
          };
          tx.oncomplete = () => {
            r.result.close();
            res();
          };
        };
      })
  );
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  await go(page, 'tax');
  assert(/0 of 4 records reviewed/.test(await text(page, '#tax-progress')), 'stale counted');
  await reviewButton(page, 'Team lunch').filter({ hasText: 'Review changed record' }).click();
  const ev = await text(page, '#tax-evidence');
  assert(ev.includes('Previous allocation is no longer counted'), `stale note: ${ev}`);
  assert(
    /USD 40\.00 business · Earlier version/.test(await text(page, '#tax-history')),
    `history: ${await text(page, '#tax-history')}`
  );
});

await scenario('tax: paging and search over a long queue', async (page) => {
  await seed(page, (mk) =>
    Array.from({ length: 30 }, (_, i) =>
      mk(
        `p-${i}`,
        `03-${String(i + 1).padStart(2, '0')}`.replace('03-31', '04-01'),
        i % 2 ? 'Paper supplier' : 'Ink supplier',
        'Office',
        -(100 + i)
      )
    )
  );
  const pages = page.locator('#tax-pages');
  assert((await pages.innerText()).includes('Page 1 of 2'), 'expected 2 pages');
  assert((await rows(page, '#tax-queue')) === 25, 'page 1 holds 25');
  assert(await pages.getByRole('button', { name: 'Previous' }).isDisabled(), 'prev enabled');
  await pages.getByRole('button', { name: 'Next' }).click();
  assert((await pages.innerText()).includes('Page 2 of 2'), 'next did not page');
  assert((await rows(page, '#tax-queue')) === 5, 'page 2 holds 5');
  assert(await pages.getByRole('button', { name: 'Next' }).isDisabled(), 'next enabled at end');
  await pages.getByRole('button', { name: 'Previous' }).click();
  assert((await pages.innerText()).includes('Page 1 of 2'), 'prev did not page');
  await pages.getByRole('button', { name: 'Next' }).click();
  await page.fill('#tax-search', 'paper');
  assert((await pages.innerText()).includes('Page 1 of 1'), 'search must reset paging');
  assert(
    (await text(page, '#tax-queue-summary')).startsWith('15 matching unreviewed records'),
    await text(page, '#tax-queue-summary')
  );
  await page.click('#tax-show-all');
  assert((await text(page, '#tax-show-all')) === 'Show unreviewed', 'toggle label');
  assert((await text(page, '#tax-queue-summary')).startsWith('15 matching records'), 'all');
  await page.fill('#tax-search', 'no such merchant');
  assert((await rows(page, '#tax-queue')) === 0, 'search should empty the queue');
});

await scenario('tax: currency and account filters, JPY export', async (page, { scratch }) => {
  await seed(page, (mk) => [
    mk('u1', '05-01', 'Desk', 'Office', -20000),
    mk('j1', '05-02', 'Shinkansen', 'Travel', -12000, { accountId: 'acct-jpy', currency: 'JPY' }),
  ]);
  const opts = () => page.$$eval('#tax-account option', (o) => o.map((x) => x.textContent));
  assert(JSON.stringify(await opts()) === '["All accounts","Biz card"]', `${await opts()}`);
  await page.selectOption('#tax-currency', 'JPY');
  assert(JSON.stringify(await opts()) === '["All accounts","Tokyo wallet"]', `${await opts()}`);
  assert(/1 eligible records/.test(await text(page, '#tax-period')), 'JPY count');
  const m = await text(page, '#tax-metrics');
  assert(/Net recorded spending\s+JPY 12,000(?!\.)/.test(m), `JPY metrics: ${m}`);
  await reviewButton(page, 'Shinkansen').click();
  await page.click('#tax-business');
  assert((await page.inputValue('#tax-form [name=amount]')) === '12000', 'JPY has no decimals');
  await page.fill('#tax-form [name=amount]', '9000');
  await page.fill('#tax-form [name=purpose]', 'Client visit');
  assert((await text(page, '#tax-remainder')) === 'Personal portion: JPY 3,000', 'JPY rem');
  await act(page, () => page.click('#tax-form button[type=submit]'), /reviewed allocation saved/);
  await page.selectOption('#tax-account', 'acct-jpy');
  assert(/1 eligible records/.test(await text(page, '#tax-period')), 'account filter');
  const path = await download(
    page,
    () => page.click('#tax-export'),
    join(scratch, 'tax-jpy-detail.csv')
  );
  const csv = await readFile(path, 'utf8');
  assert(csv.includes('Shinkansen') && !csv.includes('Desk'), `wrong rows: ${csv}`);
  const lines = csv.trim().split(/\r?\n/);
  assert(lines.length === 2, `expected header + 1 row: ${csv}`);
  const head = lines[0].split(','),
    cells = lines[1].split(',');
  const col = (n) => cells[head.indexOf(n)].replace(/^"(.*)"$/, '$1');
  assert(col('Entry ID') === 'j1' && col('Currency') === 'JPY', `row: ${lines[1]}`);
  assert(col('Business allocation') === '9000', `business: ${lines[1]}`);
  assert(col('Personal allocation') === '3000', `personal: ${lines[1]}`);
  assert(col('Business purpose') === 'Client visit', `purpose: ${lines[1]}`);
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#tax-coverage-export'),
  ]);
  assert(dl.suggestedFilename() === `flowtax-${year}-JPY-coverage.csv`, dl.suggestedFilename());
  await dl.cancel();
});

await scenario('tax: invalid year shows the reason instead of a report', async (page) => {
  await seed(page, basic);
  await page.fill('#tax-year', String(Number(year) + 5));
  await page.dispatchEvent('#tax-year', 'change');
  const msg = await text(page, '#tax-period');
  assert(msg === 'Choose a valid past or current year', `period: ${msg}`);
  assert((await page.locator('#tax-metrics').innerHTML()) === '', 'metrics should be cleared');
  assert(await page.isHidden('#tax-form'), 'form should be hidden');
  await page.fill('#tax-year', year);
  await page.dispatchEvent('#tax-year', 'change');
  assert(/4 eligible records/.test(await text(page, '#tax-period')), 'recovered');
});

await scenario('tax: privacy mode hides the page and blocks exports', async (page) => {
  await seed(page, basic);
  await reviewButton(page, 'Team lunch').click();
  await page.click('#privacy');
  const masked = await text(page, '#tax-metrics');
  assert(masked.includes('Hidden by privacy mode.') && !/USD \d/.test(masked), 'not hidden');
  assert(await page.isHidden('#tax-form'), 'form visible while masked');
  for (const id of ['tax-export', 'tax-summary-export', 'tax-coverage-export'])
    assert(await page.isDisabled(`#${id}`), `${id} enabled while masked`);
  await page.click('#privacy');
  assert(/USD 100\.00/.test(await text(page, '#tax-metrics')), 'unmask failed');
});

await finish();
