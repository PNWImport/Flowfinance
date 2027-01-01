// Regenerate the README screenshots in docs/screenshots/ from synthetic data only.
// Run: npm run docs:screenshots   (FF_EXECUTABLE=... if the pinned Playwright's browser is not installed)
import { mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, loadBrowser } from '../test/v3/serve.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs/screenshots');
await mkdir(out, { recursive: true });
const { base, close } = await serve(root);
const browser = await loadBrowser('chromium').launch();
const desktop = {
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
};
const mobile = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  colorScheme: 'dark',
};
const shots = [];

async function context(opts) {
  const ctx = await browser.newContext({
    ...opts,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  await ctx.route(
    (url) => !url.href.startsWith(base),
    (r) => r.abort()
  ); // never reach the network
  // A fixed day late in a month: the samples follow the calendar, and the first days of a month look empty.
  await ctx.clock.setFixedTime(new Date('2026-06-24T12:00:00'));
  return ctx;
}
async function shot(page, name) {
  await page.evaluate(() => {
    const s = document.getElementById('status'); // transient "x saved" banners do not belong in docs
    if (s) {
      s.textContent = '';
      s.className = '';
    }
    return document.fonts.ready;
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(out, `${name}.png`) });
  shots.push(name);
}

// ── V3: the built-in synthetic sample workspace ──
// V3 follows the system theme; the main set is shown light, plus one dark overview.
async function v3Page(opts, colorScheme = 'light') {
  const ctx = await context({ ...opts, colorScheme });
  const page = await ctx.newPage();
  await page.goto(base + 'v3/index.html');
  await page.waitForSelector('nav button[data-page] svg');
  await page.click('#demo');
  await page.waitForFunction(() =>
    /sample workspace loaded/i.test(document.getElementById('status').textContent)
  );
  await page.evaluate(() => {
    const s = document.getElementById('status');
    s.textContent = '';
    s.className = '';
  });
  return { ctx, page };
}
// The statement inbox with made-up files in each state: one imported, one ready for one-button
// import, one that needs a first review and a PDF.
async function fillInbox(page) {
  const csv = (month, n) =>
    'Date,Description,Amount\n' +
    Array.from(
      { length: n },
      (_, i) => `2024-${month}-${String(i * 3 + 2).padStart(2, '0')},Corner Cafe,-${i + 4}.50`
    ).join('\n') +
    '\n';
  const file = (name, body, mimeType = 'text/csv') => ({
    name,
    mimeType,
    buffer: Buffer.from(body),
  });
  const march = file('Harbor CU Checking Mar 2024.csv', csv('03', 6));
  await page.setInputFiles('#import-form [name=file]', [march]);
  await page.click('#import-form button[type=submit]');
  await page.waitForFunction(() =>
    /rows reviewed/.test(document.getElementById('status').textContent)
  );
  await page.click('#commit-import');
  await page.waitForFunction(() =>
    /rows imported/.test(document.getElementById('status').textContent)
  );
  await page.setInputFiles('#inbox-files', [
    march,
    file('Harbor CU Checking Apr 2024.csv', csv('04', 8)),
    file('Card export.csv', 'Posted,Details,Value\n01/02/2024,Bookshop,12.00\n'),
    file('Statement May 2024.pdf', '%PDF-1.7', 'application/pdf'),
  ]);
  await page.waitForFunction(() => /Ready/.test(document.getElementById('inbox-list').textContent));
}
{
  const { ctx, page } = await v3Page(desktop);
  const pages = [
    'overview',
    'transactions',
    'budget',
    'intelligence',
    'decisions',
    'reports',
    'annual',
    'tax',
    'credit',
    'opportunities',
    'investments',
    'data',
    'imports',
  ];
  for (const p of pages) {
    await page.click(`nav button[data-page="${p}"]`);
    if (p === 'opportunities' && (await page.locator('#market-sample').isEnabled())) {
      await page.click('#market-sample');
      await page.waitForSelector('#market-results > *');
    }
    if (p === 'imports') await fillInbox(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `v3-${p}`);
  }
  await ctx.close();
}
{
  const { ctx, page } = await v3Page(desktop, 'dark');
  await shot(page, 'v3-overview-dark');
  await ctx.close();
}
{
  const { ctx, page } = await v3Page(mobile);
  for (const p of ['overview', 'transactions']) {
    await page.evaluate((n) => document.querySelector(`nav button[data-page="${n}"]`).click(), p);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `v3-mobile-${p}`);
  }
  await ctx.close();
}

{
  // One sentence, spoken or typed, waiting for Approve, Edit or Deny.
  const { ctx, page } = await v3Page(mobile);
  await page.fill('#quick-text', 'I spent $45 on groceries at Safeway');
  await page.press('#quick-text', 'Enter');
  await page.waitForSelector('#quick-draft:not([hidden])');
  await shot(page, 'v3-mobile-quick-add');
  await ctx.close();
}

// ── V2: seeded with three months of made-up transactions ──
async function v2Page(opts) {
  const ctx = await context(opts);
  const page = await ctx.newPage();
  await page.goto(base + 'flowfinance-beast.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.app?.db?.db);
  await page.evaluate(async () => {
    const now = new Date();
    const day = (monthsAgo, d) => {
      const x = new Date(now.getFullYear(), now.getMonth() - monthsAgo, Math.min(d, 28));
      return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    };
    const rows = [
      ['Paycheck', 2850, 'income', 'Salary', 1],
      ['Paycheck', 2850, 'income', 'Salary', 15],
      ['Rent', 1650, 'expense', 'Housing', 1],
      ['Grocery run', 142.36, 'expense', 'Food', 4],
      ['Grocery run', 96.18, 'expense', 'Food', 18],
      ['Electric bill', 88.4, 'expense', 'Utilities', 9],
      ['Streaming service', 15.99, 'expense', 'Subscriptions', 12],
      ['Music service', 10.99, 'expense', 'Subscriptions', 12],
      ['Gym membership', 39, 'expense', 'Healthcare', 5],
      ['Movie night', 32, 'expense', 'Entertainment', 24],
      ['Coffee', 6.75, 'expense', 'Food', 7],
      ['Dinner out', 64.2, 'expense', 'Food', 21],
      ['Fuel', 48.9, 'expense', 'Transportation', 11],
      ['Phone plan', 45, 'expense', 'Utilities', 16],
      ['Pharmacy', 23.5, 'expense', 'Healthcare', 19],
    ];
    const txs = [];
    for (const m of [2, 1, 0])
      for (const [description, amount, type, category, d] of rows) {
        if (m === 0 && d > now.getDate()) continue;
        const date = day(m, d);
        txs.push({
          description,
          amount: Math.round(amount * (1 + ((m * 7 + d) % 5) / 50) * 100) / 100,
          type,
          category,
          date,
          month: date.slice(0, 7),
          accountId: null,
          createdAt: new Date().toISOString(),
        });
      }
    await window.app.db.addTransactions(txs);
    await window.app.loadData();
    window.app.renderAll();
  });
  return { ctx, page };
}
{
  const { ctx, page } = await v2Page(desktop);
  for (const p of ['dashboard', 'flow', 'subs', 'transactions']) {
    await page.evaluate((n) => window.app.switchPage(n), p);
    await shot(page, `v2-${p}`);
  }
  await ctx.close();
}
{
  const { ctx, page } = await v2Page(mobile);
  await shot(page, 'v2-mobile-dashboard');
  await ctx.close();
}

await browser.close();
close();
console.log(`${shots.length} screenshots written to docs/screenshots/: ${shots.join(', ')}`);
