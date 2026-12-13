// Regression: V2 must render AI insights as text. The reply is shaped by user-supplied category names,
// so markup in it is attacker-influenced. Run: node test/v2/ai-insights.mjs
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, loadBrowser, browserName } from '../v3/serve.mjs';

const { base, close } = await serve(join(dirname(fileURLToPath(import.meta.url)), '../..'));
const browser = await loadBrowser().launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// CSP is connect-src 'self', so a deployed worker must share the app's origin; stub it there.
await page.route(base + 'ai-stub', (r) =>
  r.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      success: true,
      insights: '**Save** more <img src=x onerror="window.__pwn=1"><b>x</b> 1. Cut *dining*',
    }),
  })
);
await page.goto(base + 'flowfinance-beast.html');
await page.waitForFunction(() =>
  Object.values(window).some((v) => v && typeof v.getAIInsights === 'function')
);
const r = await page.evaluate(async () => {
  const app = Object.values(window).find((v) => v && typeof v.getAIInsights === 'function');
  app.aiEndpoint = location.origin + '/ai-stub';
  app.analytics = {
    expensesByCategory: { Food: 10 },
    subscriptions: [],
    totalIncome: 100,
    totalExpenses: 50,
  };
  await app.getAIInsights();
  await new Promise((res) => setTimeout(res, 300)); // let any injected onerror fire
  const c = document.getElementById('ai-insights-content');
  return {
    pwn: window.__pwn ?? null,
    injected: c.querySelectorAll('img, b, script').length,
    strong: c.querySelectorAll('strong').length,
    em: c.querySelectorAll('em').length,
    text: c.textContent,
  };
});
await browser.close();
close();
const ok =
  r.pwn === null &&
  r.injected === 0 &&
  r.strong >= 1 &&
  r.em === 1 &&
  r.text.includes('<img src=x') &&
  !errors.length;
console.log(
  `${ok ? 'PASS' : 'FAIL'}  [${browserName}] v2 AI insights render as text${ok ? '' : ' ' + JSON.stringify({ r, errors })}`
);
process.exit(ok ? 0 : 1);
