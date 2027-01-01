// Shared scaffolding for the V3 Chromium suites: one served copy of v3/, one fresh context per scenario.
// A scenario fails on any thrown error, console error, page error, CSP violation or off-origin request.
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { serve, loadBrowser, browserName } from './serve.mjs';

export const assert = (c, m) => {
  if (!c) throw new Error(m);
};

/** `now` fixes the page's date (timers keep running), for suites whose fixtures sit at set points in the year. */
export async function createSuite({ now } = {}) {
  // FF_ROOT=v3-prod runs the same suites against the production build.
  const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
  const root = join(repo, process.env.FF_ROOT ?? 'v3');
  const { base, close } = await serve(root);
  // FF_ARTIFACTS lets CI collect failure screenshots from a known directory.
  const scratch = process.env.FF_ARTIFACTS ?? (await mkdtemp(join(tmpdir(), 'ff-v3-')));
  await mkdir(scratch, { recursive: true });
  const browser = await loadBrowser().launch();
  const results = [];
  const only = process.argv[2];

  function watch(page, errors, external) {
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('request', (r) => {
      if (!r.url().startsWith(base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:'))
        external.push(r.url());
    });
    // Name the URL behind any failed load; the console message alone ("status of 404") does not.
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`);
    });
    page.on('dialog', (d) => d.accept());
  }

  /** opts: { viewport, serviceWorkers, allowErrors: RegExp, allowExternal: RegExp, bypassCSP: boolean } */
  async function scenario(name, fn, opts = {}) {
    if (only && !name.includes(only)) return;
    const ctx = await browser.newContext({
      viewport: opts.viewport ?? { width: 1280, height: 860 },
      acceptDownloads: true,
      serviceWorkers: opts.serviceWorkers ?? 'block',
      colorScheme: opts.colorScheme ?? 'light',
      // Off by default: the app runs under its real CSP. Kept for one-off debugging only.
      bypassCSP: opts.bypassCSP ?? false,
    });
    if (now) await ctx.clock.setFixedTime(now);
    const page = await ctx.newPage();
    // FF_COVERAGE=<dir> (Chromium only) writes V8 JS coverage per scenario for scripts/v3-coverage.mjs.
    const cover = process.env.FF_COVERAGE && browserName === 'chromium';
    // V8 drops a page's coverage detail on reload, so take a snapshot before each one.
    const snaps = [];
    if (cover) {
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      for (const m of ['reload', 'goto']) {
        const orig = page[m].bind(page);
        page[m] = async (...a) => {
          snaps.push(...(await page.coverage.stopJSCoverage()));
          await page.coverage.startJSCoverage({ resetOnNavigation: false });
          return orig(...a);
        };
      }
    }
    const errors = [],
      external = [];
    watch(page, errors, external);
    try {
      await page.goto(base);
      await page.waitForSelector('nav button[data-page] svg');
      await fn(page, { ctx, base, root, scratch, watch: (p) => watch(p, errors, external) });
      const real = opts.allowErrors ? errors.filter((e) => !opts.allowErrors.test(e)) : errors;
      if (real.length) throw new Error('console/page errors: ' + real.join(' | '));
      const unexpected = external.filter((u) => !opts.allowExternal?.test(u));
      if (unexpected.length) throw new Error('external requests: ' + unexpected.join(', '));
      results.push([name, true]);
    } catch (e) {
      results.push([name, false, e.message.split('\n').slice(0, 6).join(' / ')]);
      await page
        .screenshot({ path: join(scratch, name.replace(/\W+/g, '_') + '.png'), fullPage: true })
        .catch(() => {});
    }
    if (cover) {
      const entries = [...snaps, ...(await page.coverage.stopJSCoverage().catch(() => []))];
      await mkdir(process.env.FF_COVERAGE, { recursive: true });
      await writeFile(
        join(process.env.FF_COVERAGE, name.replace(/\W+/g, '_') + '.json'),
        JSON.stringify(entries.filter((e) => /\/dist\/[\w-]+\.js$/.test(e.url)))
      );
    }
    await ctx.close();
  }

  async function finish() {
    await browser.close();
    close();
    let failed = 0;
    for (const [name, ok, msg] of results) {
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '\n      ' + msg}`);
      if (!ok) failed++;
    }
    console.log(
      `\n[${browserName}] ${results.length - failed}/${results.length} scenarios passed${failed ? `; screenshots in ${scratch}` : ''}`
    );
    process.exit(failed ? 1 : 0);
  }

  return { scenario, finish, scratch };
}

export const go = (page, name) => page.click(`nav button[data-page="${name}"]`);

export async function expectStatus(page, re, { error = false, timeout = 20000 } = {}) {
  await page
    .waitForFunction(
      ([r, err]) => {
        const s = document.getElementById('status');
        return new RegExp(r, 'i').test(s.textContent) && (s.className === 'error') === err;
      },
      [re.source, error],
      { timeout }
    )
    .catch(async () => {
      const s = page.locator('#status');
      // A submit blocked by native constraint validation never reaches the app: name the culprits.
      const invalid = await page
        .evaluate(() =>
          [...document.querySelectorAll('form :invalid')]
            .filter((c) => c.closest('details')?.open !== false && c.offsetParent !== null)
            .map(
              (c) =>
                `${c.form?.id}[${c.name}]="${c.type === 'file' ? c.files.length + ' file(s)' : c.value}": ${c.validationMessage}`
            )
        )
        .catch(() => []);
      throw new Error(
        `status never matched ${re}${error ? ' (as error)' : ''}; was "${await s.textContent()}" [${await s.getAttribute('class')}]` +
          (invalid.length ? `; invalid visible fields: ${invalid.join('; ')}` : '')
      );
    });
}

/** Run an action and wait for a fresh status message (clears the previous one first, so a repeat
 * of the same message cannot satisfy the wait early). */
export async function act(page, fn, re, opts) {
  await page.evaluate(() => {
    const s = document.getElementById('status');
    s.textContent = '';
    s.className = '';
  });
  await fn();
  await expectStatus(page, re, opts);
}

export const today = (page, offsetDays = 0) =>
  page.evaluate((n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, offsetDays);

export async function loadDemo(page) {
  await page.click('#demo');
  await expectStatus(page, /sample workspace loaded/);
}

/** Open a <details> editor if present and closed. */
export const open = (page, id) =>
  page.evaluate((i) => {
    document.getElementById(i).open = true;
  }, id);

export async function download(page, trigger, path) {
  const [dl] = await Promise.all([page.waitForEvent('download'), trigger()]);
  await dl.saveAs(path);
  return path;
}

/** The raw persisted workspace record, as stored in IndexedDB. */
export const storedWorkspace = (page) =>
  page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('FlowFinanceV3Development', 1);
        r.onsuccess = () => {
          const g = r.result.transaction('workspace').objectStore('workspace').get('current');
          g.onsuccess = () => {
            r.result.close();
            res(g.result);
          };
          g.onerror = () => rej(g.error);
        };
        r.onerror = () => rej(r.error);
      })
  );

/** Waits until fakeSpeech is open and the app shows that it listens. Only then can window.__voice.open be answered through. */
export const listening = (page) =>
  page.waitForFunction(() => window.__voice.open && document.querySelector('[data-listening]'));

/**
 * Plays the browser's speech recognition: add it with page.addInitScript(fakeSpeech, options) and load the page again.
 * window.__voice then has a log of what the app asked for, and the open recognition to answer through.
 * options.device is what the browser says about doing it on the device; without it, it knows only the service.
 */
export function fakeSpeech({ device, install = true } = {}) {
  const voice = { log: [], device };
  class SpeechRecognition {
    start() {
      voice.log.push(`${this.processLocally ? 'device' : 'service'} ${this.lang}`);
      setTimeout(() => {
        voice.open = this; // not before it has started, so a test that waits for it cannot be early
        this.onstart?.();
      });
    }
    stop() {
      voice.log.push('stop');
      setTimeout(() => this.onend?.());
    }
    abort() {
      voice.log.push('abort');
      voice.open = undefined;
    }
  }
  if (device) {
    Object.defineProperty(SpeechRecognition.prototype, 'processLocally', {
      value: false,
      writable: true,
    });
    SpeechRecognition.available = async () => voice.device;
    SpeechRecognition.install = async () => {
      if (install) voice.device = 'available';
      return install;
    };
  }
  window.__voice = voice;
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
    Object.defineProperty(window, name, { value: SpeechRecognition, configurable: true });
}
