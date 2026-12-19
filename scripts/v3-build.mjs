#!/usr/bin/env node
/**
 * Production build: minifies and mangles v3/dist/*.js → v3-prod/dist/*.js.
 * Static assets (HTML, CSS, icons, manifest) are copied unchanged.
 * The service worker digests are regenerated for the minified tree so the
 * SW cache-verification chain stays intact.
 *
 * Usage:
 *   node scripts/v3-build.mjs            build to v3-prod/
 *   node scripts/v3-build.mjs --dry-run  report sizes, write nothing
 *
 * Terser options chosen for financial-app safety:
 *   - unsafe_math: false     — never reorder/fuse arithmetic (BigInt, minor-unit money)
 *   - passes: 3              — extra dead-code / constant-folding passes
 *   - mangle.module: true    — mangle internal names; exports are kept as-is
 *   - keep_classnames: false — class names are mangled (not part of storage format)
 *   - format.comments: false — strip all comments from output
 */

import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { minify } from 'terser';
import JavaScriptObfuscator from 'javascript-obfuscator';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(repo, 'v3');
const out = join(repo, 'v3-prod');
const dry = process.argv.includes('--dry-run');

const TERSER_OPTS = {
  module: true,
  ecma: 2020,
  compress: {
    passes: 3,
    pure_getters: true,
    unsafe_math: false, // financial calculations — never reorder arithmetic
    unsafe_arrows: false,
    drop_console: false, // preserve console.error and status messages
    keep_classnames: false,
    keep_fnames: false,
  },
  mangle: {
    module: true, // mangle internal symbols; honours exports
    keep_classnames: false,
    keep_fnames: false,
  },
  format: {
    comments: false,
    ascii_only: true,
  },
};

// Security-critical modules receive full obfuscation; others get a lighter pass.
const SECURITY_MODULES = new Set(['vault.js', 'simplefin.js']);

const OBF_BASE = {
  compact: true,
  selfDefending: false,
  disableConsoleOutput: false,
  renameGlobals: false,
  renameProperties: false,
  sourceType: 'module',
  target: 'browser',
  identifierNamesGenerator: 'hexadecimal',
  stringArray: true,
  stringArrayEncoding: ['rc4'],
};

// vault.js, simplefin.js: control-flow flattening + dead code injection
const OBF_SECURITY = {
  ...OBF_BASE,
  stringArrayThreshold: 1,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.9,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.4,
};

// All other modules: string-array RC4 + hex identifiers, no structural transforms
const OBF_STANDARD = {
  ...OBF_BASE,
  stringArrayThreshold: 0.75,
  controlFlowFlattening: false,
  deadCodeInjection: false,
};

// Files to copy verbatim (non-JS assets).
const STATIC = ['index.html', 'style.css', 'manifest.webmanifest', 'icon.svg', '_headers'];

async function walk(dir, root = dir) {
  const files = [];
  for (const d of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, d.name);
    if (d.isDirectory()) files.push(...(await walk(p, root)));
    else files.push(relative(root, p).split('\\').join('/'));
  }
  return files;
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function ensureDir(p) {
  if (!dry) await mkdir(p, { recursive: true });
}

// ── 1. Wipe and recreate output directory ─────────────────────────────────────
if (!dry) {
  await rm(out, { recursive: true, force: true });
  await ensureDir(join(out, 'dist'));
  await ensureDir(join(out, 'vendor'));
}

// ── 2. Copy static assets ─────────────────────────────────────────────────────
let staticBytes = 0;
for (const f of STATIC) {
  const srcPath = join(src, f);
  try {
    const bytes = await readFile(srcPath);
    staticBytes += bytes.length;
    if (!dry) await writeFile(join(out, f), bytes);
  } catch {
    // Optional file — skip if missing.
  }
}

// ── 3. Copy vendor directory verbatim ─────────────────────────────────────────
const vendorFiles = await walk(join(src, 'vendor'));
for (const f of vendorFiles) {
  const srcPath = join(src, 'vendor', f);
  const dstPath = join(out, 'vendor', f);
  if (!dry) {
    await mkdir(dirname(dstPath), { recursive: true });
    const bytes = await readFile(srcPath);
    await writeFile(dstPath, bytes);
  }
}

// ── 4. Minify dist/*.js files ─────────────────────────────────────────────────
const jsFiles = (await readdir(join(src, 'dist'))).filter((f) => f.endsWith('.js')).sort();

let totalSrcBytes = 0;
let totalOutBytes = 0;
const rows = [];

for (const f of jsFiles) {
  const code = await readFile(join(src, 'dist', f), 'utf8');
  totalSrcBytes += Buffer.byteLength(code, 'utf8');

  let result;
  try {
    result = await minify({ [f]: code }, TERSER_OPTS);
  } catch (err) {
    console.error(`✗ ${f}: ${err.message}`);
    process.exit(1);
  }

  const afterTerser = result.code ?? '';
  let obfuscated;
  try {
    const obfOpts = SECURITY_MODULES.has(f) ? OBF_SECURITY : OBF_STANDARD;
    obfuscated = JavaScriptObfuscator.obfuscate(afterTerser, obfOpts).getObfuscatedCode();
  } catch (err) {
    console.error(`✗ obfuscate ${f}: ${err.message}`);
    process.exit(1);
  }
  const minified = obfuscated;
  const outBytes = Buffer.byteLength(minified, 'utf8');
  totalOutBytes += outBytes;
  const pct = Math.round((1 - outBytes / Buffer.byteLength(code, 'utf8')) * 100);
  rows.push({ f, src: Buffer.byteLength(code, 'utf8'), out: outBytes, pct });

  if (!dry) await writeFile(join(out, 'dist', f), minified, 'utf8');
}

// ── 5. Copy sw.js from v3/ then regenerate digests for v3-prod/ ───────────────
// The SW is not minified (it needs to run before modules load) but its asset
// digest list must reflect the minified files.
const swSrc = await readFile(join(src, 'sw.js'), 'utf8');

if (!dry) {
  // Compute digests over the minified tree (same logic as v3-release.mjs).
  const distMinified = (await readdir(join(out, 'dist')))
    .filter((f) => f.endsWith('.js'))
    .sort()
    .map((f) => `./dist/${f}`);
  const assets = [
    './',
    './index.html',
    './style.css',
    './manifest.webmanifest',
    './icon.svg',
    ...distMinified,
  ];
  const digests = {};
  for (const a of assets)
    digests[a] = sha256(await readFile(join(out, a === './' ? 'index.html' : a)));
  const cacheId = sha256(assets.map((a) => `${digests[a]}  ${a}`).join('\n')).slice(0, 24);

  const swOut = swSrc
    .replace(
      /^const ASSETS=\[.*\];$/m,
      `const ASSETS=${JSON.stringify(assets).replaceAll('"', "'")};`
    )
    .replace(/^const DIGESTS=\{.*\};$/m, `const DIGESTS=${JSON.stringify(digests)};`)
    .replace(
      /^const CACHE='flowfinance-v3-[0-9a-f]+';$/m,
      `const CACHE='flowfinance-v3-${cacheId}';`
    );

  await writeFile(join(out, 'sw.js'), swOut, 'utf8');

  // SHA256SUMS for the production tree.
  const allFiles = (await walk(out)).filter((f) => f !== 'SHA256SUMS').sort();
  const sums = await Promise.all(
    allFiles.map(async (f) => {
      const bytes = await readFile(join(out, f));
      return `${sha256(bytes)}  ${f}`;
    })
  );
  await writeFile(join(out, 'SHA256SUMS'), sums.join('\n') + '\n', 'utf8');
}

// ── 6. Report ─────────────────────────────────────────────────────────────────
const pad = (s, n) => String(s).padStart(n);
const kb = (n) => (n / 1024).toFixed(1) + ' KB';

console.log('\n  JS minification report\n');
console.log(
  `  ${'File'.padEnd(26)} ${'Source'.padStart(8)} ${'Minified'.padStart(10)} ${'Saved'.padStart(6)}`
);
console.log('  ' + '─'.repeat(55));
for (const { f, src: s, out: o, pct } of rows)
  console.log(`  ${f.padEnd(26)} ${pad(kb(s), 8)} ${pad(kb(o), 10)} ${pad(pct + '%', 6)}`);
console.log('  ' + '─'.repeat(55));
const totalPct = Math.round((1 - totalOutBytes / totalSrcBytes) * 100);
console.log(
  `  ${'TOTAL JS'.padEnd(26)} ${pad(kb(totalSrcBytes), 8)} ${pad(kb(totalOutBytes), 10)} ${pad(totalPct + '%', 6)}`
);
console.log(`  Static assets: ${kb(staticBytes)}`);
console.log(`\n  Output: ${dry ? '(dry run — nothing written)' : out}\n`);
