// Minimal static server + Playwright loader shared by the V3 browser tests and benchmark.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { createRequire } from 'node:module';

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

/**
 * Parses a Cloudflare Pages style `_headers` file: a path pattern (`*` matches anything) followed by
 * indented `Name: value` lines; `! Name` removes a header set by an earlier matching rule.
 */
export function parseHeaders(text) {
  const rules = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) rules.push({ pattern: line.trim(), ops: [] });
    else if (line.trim().startsWith('!'))
      rules.at(-1).ops.push(['del', line.trim().slice(1).trim()]);
    else {
      const i = line.indexOf(':');
      rules.at(-1).ops.push(['set', line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  return (path) => {
    const out = new Map();
    for (const r of rules) {
      const re = new RegExp(
        '^' +
          r.pattern
            .split('*')
            .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
            .join('.*') +
          '$'
      );
      if (!re.test(path)) continue;
      for (const [op, name, value] of r.ops)
        if (op === 'del') out.delete(name.toLowerCase());
        else out.set(name.toLowerCase(), value);
    }
    return Object.fromEntries(out);
  };
}

/** `redirectIndex` answers /index.html with a redirect to /, as Cloudflare Pages does. */
export async function serve(root, { redirectIndex = false } = {}) {
  // Production headers from _headers, as the static host would send them: the file sits at the served
  // root when serving v3/ itself (the browser suites), or under v3/ when serving the repository.
  const own = await readFile(join(root, '_headers'), 'utf8').catch(() => undefined);
  const prefix = own !== undefined ? '' : 'v3/';
  const headersFor = parseHeaders(
    own ?? (await readFile(join(root, 'v3/_headers'), 'utf8').catch(() => ''))
  );
  const server = createServer(async (req, res) => {
    if (redirectIndex && new URL(req.url, 'http://x').pathname === '/index.html') {
      res.writeHead(308, { location: '/' });
      return res.end();
    }
    const path =
      normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') ||
      'index.html';
    try {
      const body = await readFile(join(root, path));
      const extra = path.startsWith(prefix) ? headersFor('/' + path.slice(prefix.length)) : {};
      res.writeHead(200, {
        ...extra,
        'content-type': types[extname(path)] ?? 'application/octet-stream',
      });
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
