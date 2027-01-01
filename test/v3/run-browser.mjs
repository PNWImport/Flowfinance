// Runs every V3 browser suite even when an earlier one fails, then exits non-zero if any failed.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
let failed = 0;
for (const suite of [
  'browser.mjs',
  'browser-features.mjs',
  'browser-vault.mjs',
  'browser-tax.mjs',
  'browser-credit.mjs',
  'browser-settings.mjs',
  'browser-annual.mjs',
  'browser-mobile.mjs',
  'browser-quickadd.mjs',
]) {
  const r = spawnSync(process.execPath, [join(here, suite), ...process.argv.slice(2)], {
    stdio: 'inherit',
  });
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
