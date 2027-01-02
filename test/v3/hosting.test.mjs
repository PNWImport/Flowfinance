// The app is a folder for any static host, so no file may depend on a host knowing an unusual file type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../v3/', import.meta.url));

test('hosting: no script ends in .mjs, which stock nginx serves with a type browsers refuse', () => {
  const files = readdirSync(root, { recursive: true });
  assert.ok(files.length > 30, 'v3/ was not read');
  assert.deepEqual(
    files.filter((f) => f.endsWith('.mjs')),
    []
  );
});
