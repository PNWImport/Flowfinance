// The stylesheet may use only variables it defines: an unknown one silently drops the whole declaration,
// which once left the lock screen and the settings cards without a background.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('every CSS variable that is used is defined', async () => {
  const css = await readFile(new URL('../../v3/style.css', import.meta.url), 'utf8');
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
  assert.ok(used.size > 5);
  assert.deepEqual(
    [...used].filter((v) => !defined.has(v)),
    []
  );
});
