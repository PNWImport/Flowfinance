// V3 interaction benchmark at scale. Run: node test/v3/bench.mjs [entries] [cpuSlowdown] [appDir]
// Seeds IndexedDB with a large deterministic workspace, then times real user interactions.
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, loadChromium } from './serve.mjs';
import { bigWorkspace } from './fixture.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const entries = Number(process.argv[2] ?? 50000),
  slowdown = Number(process.argv[3] ?? 4);
const root = resolve(process.argv[4] ?? join(here, '../../v3'));
const { base, close } = await serve(root);
const browser = await loadChromium().launch();
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 860 },
  serviceWorkers: 'block',
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(base);
await page.waitForSelector('nav button[data-page] svg');
await page.evaluate(
  (w) =>
    new Promise((res, rej) => {
      const r = indexedDB.open('FlowFinanceV3Development', 1);
      r.onsuccess = () => {
        const tx = r.result.transaction('workspace', 'readwrite');
        tx.objectStore('workspace').put(w, 'current');
        tx.oncomplete = () => {
          r.result.close();
          res();
        };
        tx.onerror = () => rej(tx.error);
      };
      r.onerror = () => rej(r.error);
    }),
  bigWorkspace(entries)
);
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });

// Interactive = the landing page shows real balances.
const ready = () =>
  page.waitForFunction(
    () =>
      document.querySelector('#overview-balances .item') && document.querySelector('#recent .item'),
    null,
    { timeout: 120000 }
  );
// Time from a synchronous trigger until the next frame is painted and the main thread is idle.
const interaction = (fn, arg) =>
  page.evaluate(
    async ([src, a]) => {
      const t = performance.now();
      new Function('a', `return (${src})(a)`)(a);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      return performance.now() - t;
    },
    [fn.toString(), arg]
  );
const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const out = {};

let t = Date.now();
await page.reload();
await ready();
out['cold start to interactive'] = Date.now() - t;

await page.evaluate(() => document.querySelector('nav button[data-page="transactions"]').click());
const typed = [];
for (const text of ['m', 'me', 'mer', 'merc', 'merch', 'merchant 1', 'merchant 12'])
  typed.push(
    await interaction((v) => {
      const s = document.getElementById('search');
      s.value = v;
      s.dispatchEvent(new Event('input', { bubbles: true }));
    }, text)
  );
out['search keystroke (median)'] = median(typed);
out['search keystroke (worst)'] = Math.max(...typed);
await interaction(() => {
  const s = document.getElementById('search');
  s.value = '';
  s.dispatchEvent(new Event('input', { bubbles: true }));
});

const paging = [];
for (let i = 0; i < 3; i++)
  paging.push(
    await interaction(() =>
      [...document.querySelectorAll('#entry-pagination button')]
        .find((b) => b.textContent === 'Next')
        .click()
    )
  );
out['next page of transactions'] = median(paging);

out['change reporting month'] = await interaction(() => {
  const m = document.getElementById('report-month');
  m.value = '2026-06';
  m.dispatchEvent(new Event('change', { bubbles: true }));
});
out['toggle privacy mode'] = await interaction(() => document.getElementById('privacy').click());
await interaction(() => document.getElementById('privacy').click());

const nav = [];
for (const p of [
  'overview',
  'budget',
  'intelligence',
  'reports',
  'annual',
  'tax',
  'imports',
  'transactions',
])
  nav.push([
    p,
    await interaction((n) => document.querySelector(`nav button[data-page="${n}"]`).click(), p),
  ]);
out['navigate (worst page)'] = Math.max(...nav.map((n) => n[1]));
out['navigate (worst page name)'] = nav.sort((a, b) => b[1] - a[1])[0][0];

await page.evaluate(() => {
  document.getElementById('entry-editor').open = true;
});
await page.fill('#entry-form [name=date]', '2026-12-01');
await page.fill('#entry-form [name=description]', 'Bench coffee');
await page.fill('#entry-form [name=amount]', '4.50');
t = Date.now();
await page.click('#entry-form button[type=submit]');
await page.waitForFunction(
  () => /Transaction saved/.test(document.getElementById('status').textContent),
  null,
  { timeout: 120000 }
);
out['save a transaction'] = Date.now() - t;

out['DOM nodes'] = await page.evaluate(() => document.querySelectorAll('*').length);
const heap = await cdp.send('Runtime.getHeapUsage');
out['JS heap (MB)'] = heap.usedSize / 1048576;

console.log(`\n${entries} entries · ${slowdown}x CPU slowdown · ${root}`);
for (const [k, v] of Object.entries(out))
  console.log(
    `  ${k.padEnd(30)} ${typeof v === 'number' ? (k.includes('MB') ? v.toFixed(1) : Math.round(v) + (k.includes('nodes') ? '' : ' ms')) : v}`
  );
if (errors.length) console.log('  page errors:', errors);
if (process.argv.includes('--json')) console.log(JSON.stringify(out));
await browser.close();
close();
