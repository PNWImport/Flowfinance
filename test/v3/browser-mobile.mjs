// Phone layout and readability on every page, in light and dark: no sideways scroll, no
// zoom-on-focus fields, touch-sized controls, text at least 11px, and WCAG AA text contrast.
// Run: node test/v3/browser-mobile.mjs [name filter]
import { createSuite, assert, fakeSpeech, loadDemo } from './harness.mjs';

const { scenario, finish } = await createSuite();

async function eachPage(page, fn) {
  const pages = await page.$$eval('nav button[data-page]', (bs) => bs.map((b) => b.dataset.page));
  assert(pages.length >= 16, `expected every page in the nav, got ${pages.length}`);
  for (const p of pages) {
    await page.evaluate((n) => document.querySelector(`nav button[data-page="${n}"]`).click(), p);
    // Measure after the page has rendered and laid out, not mid-update.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    await fn(p);
  }
}

// Runs in the page: text elements whose contrast against their painted background is below AA.
function contrastFailures() {
  const parse = (c) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = (rgb) =>
    rgb
      .slice(0, 3)
      .map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * (fg[3] ?? 1) + bg[i] * (1 - (fg[3] ?? 1)));
  const background = (e) => {
    const layers = [];
    for (let n = e; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      // Text over an image or gradient cannot be measured this way: skip it.
      if (s.backgroundImage !== 'none') return null;
      const c = parse(s.backgroundColor);
      if ((c[3] ?? 1) > 0) {
        layers.push(c);
        if ((c[3] ?? 1) >= 1) break;
      }
    }
    return layers.reverse().reduce((bg, c) => over(c, bg), [255, 255, 255]);
  };
  const out = [];
  for (const e of document.querySelectorAll(
    'main *, aside *, #lock-screen *, #vault-setup-modal *'
  )) {
    if (!e.offsetParent || e.closest('[hidden], svg, :disabled')) continue;
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const s = getComputedStyle(e);
    if (s.visibility === 'hidden' || +s.opacity === 0) continue;
    const bg = background(e);
    if (!bg) continue;
    const c = parse(s.color);
    const fg = over([c[0], c[1], c[2], (c[3] ?? 1) * +s.opacity], bg);
    const [a, b] = [lum(fg), lum(bg)];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(s.fontSize);
    const need = size >= 24 || (+s.fontWeight >= 700 && size >= 18.66) ? 3 : 4.5;
    if (ratio < need)
      out.push(
        `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''} "${e.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}`
      );
  }
  return [...new Set(out)];
}

// Runs in the page: text smaller than 11px.
function tinyText() {
  return [...document.querySelectorAll('main *, aside *')]
    .filter((e) => e.offsetParent && !e.closest('svg'))
    .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
    .filter((e) => parseFloat(getComputedStyle(e).fontSize) < 11)
    .map((e) => e.textContent.trim().slice(0, 20));
}

// Runs in the page: what does not suit a phone.
function layout() {
  const shown = (e) => e.offsetParent && getComputedStyle(e).visibility !== 'hidden';
  return {
    wide: document.documentElement.scrollWidth - innerWidth,
    zoom: [...document.querySelectorAll('input, select, textarea')]
      .filter((e) => shown(e) && !['checkbox', 'radio', 'range'].includes(e.type))
      .filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16)
      .map((e) => e.id || e.name),
    small: [...document.querySelectorAll('main button, nav button, summary')]
      .filter(shown)
      .filter((e) => e.getBoundingClientRect().height < 39.5)
      .map((e) => `${e.textContent.trim().slice(0, 20)} (${e.getBoundingClientRect().height}px)`),
  };
}
const misfits = (where, { wide, zoom, small }) => [
  ...(wide > 1 ? [`${where}: scrolls sideways by ${wide}px`] : []),
  ...(zoom.length ? [`${where}: fields under 16px zoom on iOS: ${zoom}`] : []),
  ...(small.length ? [`${where}: controls under 40px tall: ${small}`] : []),
];

/** Opens every state of the Quick add card in turn. */
async function eachQuickAddState(page, fn) {
  // Without fading messages, so that what is measured is the finished page.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(fakeSpeech, { device: 'downloadable' });
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  await loadDemo(page);
  // Some browsers hold the page still while a card above closes. The app must not depend on it.
  await page.evaluate(() => (document.documentElement.style.overflowAnchor = 'none'));
  const review = async (sentence) => {
    await page.fill('#quick-text', sentence);
    await page.press('#quick-text', 'Enter');
    await page.waitForSelector('#quick-draft:not([hidden])');
  };
  await page.click('#quick-speak');
  await page.waitForSelector('#quick-consent:not([hidden])');
  await fn('question', '#quick-consent-title', '#quick-not-now');
  await page.click('#quick-service');
  await page.waitForSelector('[data-listening]');
  await fn('listening', '#quick-speak', '#quick-hint');
  await page.evaluate(() => window.__voice.open.onerror({ error: 'network' }));
  await page.waitForSelector('#quick-hint.error');
  await fn('problem', '#quick-speak', '#quick-hint');
  await review('spent 900 on groceries at Safeway');
  await fn('draft', '#quick-draft-title', '#quick-approve', '#quick-deny');
  await page.click('#quick-edit');
  await fn('edit', '#quick-draft [name=description]');
  await review('transfer 200 from checking to savings');
  await fn('transfer', '#quick-draft-title', '#quick-go', '#quick-deny');
  await review('spent twelve fifty at Starbucks');
  await fn('unclear', '#quick-draft-title', '#quick-draft [name=amount]');
  await page.click('#quick-deny'); // at the end of a card longer than the screen
  await fn('denied', '#quick-label', '#quick-speak', '#quick-hint');
}

for (const width of [320, 375]) {
  await scenario(
    `mobile ${width}px: every page fits, fields do not zoom, controls are touch-sized`,
    async (page) => {
      await loadDemo(page);
      const problems = [];
      await eachPage(page, async (p) => {
        problems.push(...misfits(p, await page.evaluate(layout)));
      });
      assert(!problems.length, problems.join('; '));
    },
    { viewport: { width, height: 760 } }
  );
}

for (const scheme of ['light', 'dark']) {
  await scenario(
    `readability (${scheme}): every page meets WCAG AA contrast and an 11px text floor`,
    async (page) => {
      await loadDemo(page);
      const theme = await page.evaluate(() => document.documentElement.dataset.theme);
      assert(theme === scheme, `expected the ${scheme} theme, got ${theme}`);
      const problems = [];
      await eachPage(page, async (p) => {
        const low = await page.evaluate(contrastFailures);
        if (low.length) problems.push(`${p}: ${low.join(', ')}`);
        const tiny = await page.evaluate(tinyText);
        if (tiny.length) problems.push(`${p}: text under 11px: ${tiny.join(', ')}`);
      });
      assert(!problems.length, problems.join('; '));
    },
    { colorScheme: scheme, viewport: { width: 375, height: 760 } }
  );
  await scenario(
    `readability (${scheme}): the passphrase window and the lock screen are solid cards with AA contrast`,
    async (page) => {
      const check = async (id) => {
        const r = await page.evaluate((x) => {
          const alpha = (c) => +(c.match(/[\d.]+/g)[3] ?? 1);
          const card = document.querySelector(`#${x} .lock-card`);
          return alpha(getComputedStyle(card).backgroundColor);
        }, id);
        assert(r === 1, `${id}: the page behind shows through the card`);
        const low = await page.evaluate(contrastFailures);
        assert(!low.length, `${id}: ${low.join(', ')}`);
      };
      await page.evaluate(() => document.querySelector('nav button[data-page="data"]').click());
      await page.click('#vault-enable-btn');
      await page.waitForSelector('#vault-setup-modal:not([hidden])');
      await check('vault-setup-modal');
      await page.fill('#vault-pass-new', 'synthetic-Passphrase-42');
      await page.fill('#vault-pass-confirm', 'synthetic-Passphrase-42');
      await page.click('#vault-setup-form button[type=submit]');
      await page.waitForSelector('#vault-setup-modal', { state: 'hidden' });
      await page.reload();
      await page.waitForSelector('#lock-screen:not([hidden])');
      await page.evaluate(
        () => (document.getElementById('lock-destroy').closest('details').open = true)
      );
      await check('lock-screen');
    },
    { colorScheme: scheme, viewport: { width: 375, height: 760 } }
  );
}

await scenario(
  'mobile: the tab of the open page is scrolled into view',
  async (page) => {
    await eachPage(page, async (p) => {
      const r = await page.evaluate(() => {
        const b = document.querySelector('nav button[aria-current]').getBoundingClientRect();
        return [Math.round(b.left), Math.round(b.right), innerWidth];
      });
      assert(r[0] >= 0 && r[1] <= r[2], `${p}: its tab spans ${r[0]} to ${r[1]} of ${r[2]}px`);
    });
  },
  { viewport: { width: 375, height: 760 } }
);

for (const width of [320, 375]) {
  await scenario(
    `mobile ${width}px: quick add fits in every state, and what matters is on the screen`,
    async (page) => {
      const problems = [];
      await eachQuickAddState(page, async (state, ...parts) => {
        problems.push(...misfits(state, await page.evaluate(layout)));
        for (const part of parts) {
          // Seen at its middle: not scrolled off, and not under the header or a message.
          const seen = await page.$eval(part, (e) => {
            const b = e.getBoundingClientRect();
            return e.contains(
              document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
            );
          });
          if (!seen) problems.push(`${state}: ${part} is off the screen or covered`);
        }
      });
      assert(!problems.length, problems.join('; '));
    },
    { viewport: { width, height: 760 } }
  );
}
for (const scheme of ['light', 'dark']) {
  await scenario(
    `readability (${scheme}): quick add meets WCAG AA contrast and the text floor in every state`,
    async (page) => {
      const problems = [];
      await eachQuickAddState(page, async (state) => {
        for (const found of [
          ...(await page.evaluate(contrastFailures)),
          ...(await page.evaluate(tinyText)),
        ])
          problems.push(`${state}: ${found}`);
      });
      assert(!problems.length, problems.join('; '));
    },
    { colorScheme: scheme, viewport: { width: 375, height: 760 } }
  );
}

await finish();
