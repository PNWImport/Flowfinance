// Minimal static server + Playwright loader shared by the V3 browser tests and benchmark.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { createRequire } from 'node:module';

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

export async function serve(root) {
  const server = createServer(async (req, res) => {
    const path =
      normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') ||
      'index.html';
    try {
      const body = await readFile(join(root, path));
      res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

/** Browser engine for the suites: FF_BROWSER=chromium (default) | firefox | webkit. */
export const browserName = process.env.FF_BROWSER ?? 'chromium';

export function loadBrowser(name = browserName) {
  if (!['chromium', 'firefox', 'webkit'].includes(name))
    throw new Error(`Unknown FF_BROWSER: ${name}`);
  const require = createRequire(import.meta.url);
  let type;
  try {
    type = require('playwright')[name];
  } catch {
    type = require(join(process.execPath, '../../lib/node_modules/playwright'))[name];
  }
  // FF_EXECUTABLE points at a browser binary installed outside Playwright's cache (for example a
  // preinstalled Chromium whose build differs from the pinned Playwright's expected revision).
  const executablePath = process.env.FF_EXECUTABLE;
  return executablePath
    ? { launch: (opts = {}) => type.launch({ executablePath, ...opts }) }
    : type;
}

export const loadChromium = () => loadBrowser('chromium');
