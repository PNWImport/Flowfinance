// Content-Security-Policy tests. The app sends its policy twice: as a response header (v3/_headers) and as a
// meta tag (v3/index.html). The browser enforces each copy on its own, so both must allow the SimpleFIN bridge,
// and neither may allow anything wider. Run: node --test test/v3/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../v3/', import.meta.url));
const BRIDGE_ORIGINS = ['https://bridge.simplefin.org', 'https://beta-bridge.simplefin.org'];

/** Parse a policy into a map of directive name to its list of sources. */
function parsePolicy(policy) {
  const out = new Map();
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) out.set(name.toLowerCase(), sources);
  }
  return out;
}

/** The policy each path rule in v3/_headers sets, keyed by the rule's path. */
function headerPolicies() {
  const rules = new Map();
  let path = null;
  for (const line of readFileSync(root + '_headers', 'utf8').split('\n')) {
    if (/^\S/.test(line) && !line.startsWith('#')) path = line.trim();
    const m = line.match(/^\s+Content-Security-Policy:\s*(.+)$/);
    if (m && path) rules.set(path, parsePolicy(m[1]));
  }
  return rules;
}

function metaPolicy() {
  const html = readFileSync(root + 'index.html', 'utf8');
  const m = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  assert.ok(m, 'index.html has no Content-Security-Policy meta tag');
  return parsePolicy(m[1]);
}

test('csp: both copies of the page policy allow exactly self and the SimpleFIN bridge origins', () => {
  const header = headerPolicies().get('/*');
  assert.ok(header, 'v3/_headers has no site-wide policy');
  for (const [where, policy] of [
    ['v3/_headers', header],
    ['v3/index.html', metaPolicy()],
  ]) {
    assert.deepEqual(
      policy.get('connect-src'),
      ["'self'", ...BRIDGE_ORIGINS],
      `${where}: connect-src must allow the bridge, and nothing wider`
    );
  }
});

test('csp: the header and meta policies agree, apart from what only a header can carry', () => {
  const header = headerPolicies().get('/*');
  const meta = metaPolicy();
  // Browsers ignore frame-ancestors in a meta policy, so the header alone carries it.
  const headerOnly = new Set(['frame-ancestors']);
  for (const [name, sources] of header) {
    if (headerOnly.has(name)) continue;
    assert.deepEqual(
      meta.get(name),
      sources,
      `${name} differs between v3/_headers and v3/index.html`
    );
  }
  for (const name of meta.keys()) assert.ok(header.has(name), `${name} is in the meta policy only`);
});

test('csp: no policy allows a wildcard, a bare scheme or inline script', () => {
  const policies = [...headerPolicies().values(), metaPolicy()];
  for (const policy of policies)
    for (const [name, sources] of policy)
      for (const s of sources) {
        assert.ok(!s.includes('*'), `${name} allows a wildcard: ${s}`);
        assert.ok(!/^[a-z]+:$/i.test(s) || s === 'data:', `${name} allows a whole scheme: ${s}`);
        assert.notEqual(s, "'unsafe-inline'", `${name} allows inline code`);
        assert.notEqual(s, "'unsafe-eval'", `${name} allows eval`);
      }
});

test('csp: the OCR worker files keep their own strict policy, with no bridge access', () => {
  const ocr = headerPolicies().get('/vendor/tesseract/*');
  assert.ok(ocr, 'v3/_headers has no policy for the OCR worker files');
  assert.deepEqual(ocr.get('connect-src'), ["'self'"]);
  assert.deepEqual(ocr.get('default-src'), ["'none'"]);
});

test('permissions: the microphone is for this app only, and other device features stay off', () => {
  const headers = readFileSync(root + '_headers', 'utf8').match(/Permissions-Policy:\s*(.+)/g);
  assert.equal(headers.length, 1, 'one policy for the whole site');
  const policy = Object.fromEntries(
    headers[0]
      .replace(/^Permissions-Policy:\s*/, '')
      .split(',')
      .map((part) => part.trim().split('='))
  );
  assert.deepEqual(policy, {
    camera: '()',
    microphone: '(self)', // Speak on the Overview; an embedded page still gets nothing
    geolocation: '()',
    payment: '()',
  });
});
