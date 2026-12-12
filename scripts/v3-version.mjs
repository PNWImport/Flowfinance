#!/usr/bin/env node
// The V3 version lives in one place: the footer of v3/index.html.
//
//   node scripts/v3-version.mjs                 print the version
//   node scripts/v3-version.mjs set 3.0.0-rc.1  set it and regenerate the release manifests
//   node scripts/v3-version.mjs check-tag v3.0.0-rc.1 [CHANGELOG.md]
//                                               exit 1 unless the tag matches the version and the
//                                               changelog has a "## [3.0.0-rc.1]" section
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = join(repo, 'v3/index.html');
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const FOOTER = /(<footer>FlowFinance Local · )([^ <]+)( · )/;

export async function readVersion() {
  const m = FOOTER.exec(await readFile(html, 'utf8'));
  if (!m || !SEMVER.test(m[2]))
    throw new Error('v3/index.html footer has no valid semantic version');
  return m[2];
}

const [cmd, arg, changelog = join(repo, 'CHANGELOG.md')] = process.argv.slice(2);
const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

if (!cmd) console.log(await readVersion());
else if (cmd === 'set') {
  if (!SEMVER.test(arg ?? '')) fail(`Not a semantic version: ${arg}`);
  const s = await readFile(html, 'utf8');
  await writeFile(html, s.replace(FOOTER, `$1${arg}$3`));
  const r = spawnSync(process.execPath, [join(repo, 'scripts/v3-release.mjs')], {
    stdio: 'inherit',
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
  console.log(
    `Version set to ${arg}. Add a "## [${arg}]" section to CHANGELOG.md before tagging v${arg}.`
  );
} else if (cmd === 'check-tag') {
  const version = await readVersion();
  if (arg !== `v${version}`)
    fail(`Tag ${arg} does not match v3/index.html version ${version} (expected v${version})`);
  const log = await readFile(changelog, 'utf8');
  const heading = new RegExp(`^## \\[${version.replace(/[.]/g, '\\.')}\\]`, 'm');
  if (!heading.test(log)) fail(`CHANGELOG.md has no "## [${version}]" section`);
  console.log(`Tag ${arg} matches version and changelog`);
} else fail(`Unknown command: ${cmd}`);
