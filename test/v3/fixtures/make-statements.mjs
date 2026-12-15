// Regenerates the synthetic statement fixtures used by the PDF/OCR browser test (Chromium only,
// because page.pdf() is Chromium-only). The committed outputs are used by every browser in CI.
// Run: FF_EXECUTABLE=... node test/v3/fixtures/make-statements.mjs
import { writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBrowser } from '../serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rows = [
  ['01/02', 'Beginning balance', '', '', '1,000.00'],
  ['01/03', 'CORNER CAFE 1042', '4.50', '', '995.50'],
  ['01/09', 'CITY WATER UTILITY', '61.25', '', '934.25'],
  ['01/15', 'PAYROLL ACME INC', '', '2,000.00', '2,934.25'],
  ['01/22', 'HARDWARE STORE 7', '19.99', '', '2,914.26'],
  ['01/31', 'Ending balance', '', '', '2,914.26'],
];
const html = `<!doctype html><meta charset="utf-8"><style>
body{font:16px/1.4 Arial,Helvetica,sans-serif;margin:48px;color:#000;background:#fff;width:820px}
h1{font-size:22px;margin:0 0 6px}table{border-collapse:collapse;width:100%;margin-top:18px}
th,td{padding:8px 10px;text-align:left}td.n,th.n{text-align:right}th{border-bottom:2px solid #000}
</style><h1>Sample Community Bank</h1><div>Everyday Checking (synthetic test data)</div>
<div>Statement period: January 1, 2024 through January 31, 2024</div>
<table><tr><th>Date</th><th>Description</th><th class="n">Withdrawals</th><th class="n">Deposits</th><th class="n">Balance</th></tr>
${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td class="n">${r[2]}</td><td class="n">${r[3]}</td><td class="n">${r[4]}</td></tr>`).join('')}
</table>`;

const browser = await loadBrowser('chromium').launch();
const page = await browser.newPage({ viewport: { width: 920, height: 640 }, deviceScaleFactor: 2 });
await page.setContent(html);
await writeFile(join(here, 'statement-text.pdf'), await page.pdf({ format: 'Letter' }));
const png = await page.screenshot({ fullPage: true });
await writeFile(join(here, 'statement-screenshot.png'), png);
// A "scanned" statement: the same page as a picture only, with no text layer.
await page.setContent(
  `<!doctype html><style>body{margin:0}img{width:100%}</style><img src="data:image/png;base64,${png.toString('base64')}">`
);
await writeFile(join(here, 'statement-scan.pdf'), await page.pdf({ format: 'Letter' }));
await browser.close();
console.log('wrote statement-text.pdf, statement-screenshot.png, statement-scan.pdf');
