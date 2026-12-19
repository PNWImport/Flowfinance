// Unit tests for v3/dist/docread.js (pure helpers), evidence.js (lexical search) and inbox.js (statement inbox).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { File } from 'node:buffer';

import { isPDF, isImage, releaseOcr } from '../../v3/dist/docread.js';
import { EvidenceIndex, scanEvidence } from '../../v3/dist/evidence.js';
import {
  INBOX_EXTENSIONS,
  MAX_INBOX_FILES,
  MAX_FILE_BYTES,
  MAX_PDF_BYTES,
  folderSupported,
  folderPermission,
  listFolder,
  pickFiles,
  sha256,
  inboxStatus,
  saveFolder,
  loadFolder,
  forgetFolder,
} from '../../v3/dist/inbox.js';

describe('docread: isPDF / isImage', () => {
  const none = new Uint8Array([0, 0, 0, 0]);
  test('isPDF by extension, case-insensitive', () => {
    assert.equal(isPDF('statement.pdf', none), true);
    assert.equal(isPDF('STATEMENT.PDF', none), true);
    assert.equal(isPDF('statement.pdf.csv', none), false);
  });
  test('isPDF by %PDF magic bytes regardless of name', () => {
    assert.equal(isPDF('download', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])), true);
    assert.equal(isPDF('download', new Uint8Array([0x25, 0x50, 0x44, 0x45])), false);
    assert.equal(isPDF('download', new Uint8Array([])), false);
  });
  test('isImage by MIME type: png, jpeg, webp only', () => {
    assert.equal(isImage('x', 'image/png'), true);
    assert.equal(isImage('x', 'image/jpeg'), true);
    assert.equal(isImage('x', 'image/webp'), true);
    assert.equal(isImage('x', 'image/gif'), false);
    assert.equal(isImage('x', 'image/pngx'), false);
  });
  test('isImage by extension when no type given', () => {
    for (const n of ['a.png', 'a.JPG', 'a.jpeg', 'a.WebP']) assert.equal(isImage(n), true, n);
    for (const n of ['a.gif', 'a.pdf', 'png', 'a.png.txt']) assert.equal(isImage(n), false, n);
  });
  test('releaseOcr is a no-op when no engine was started', async () => {
    await releaseOcr();
    await releaseOcr();
  });
});

const ws = () => ({
  accounts: [
    { id: 'chk', name: 'Everyday Checking' },
    { id: 'cc', name: 'Visa Card' },
  ],
  entries: [
    {
      id: 'e1',
      date: '2026-01-05',
      accountId: 'chk',
      description: 'Rent January',
      category: 'Housing',
      kind: 'expense',
      amountMinor: -150000,
    },
    {
      id: 'e2',
      date: '2026-02-05',
      accountId: 'chk',
      description: 'Rent February',
      category: 'Housing',
      kind: 'expense',
      amountMinor: -150000,
    },
    {
      id: 'e3',
      date: '2026-02-10',
      accountId: 'cc',
      description: 'Café Crème',
      category: 'Dining',
      note: 'with Ana',
      kind: 'expense',
      amountMinor: -1250,
    },
    {
      id: 'e4',
      date: '2026-02-10',
      accountId: 'cc',
      description: 'Grocer',
      category: 'Food',
      kind: 'expense',
      amountMinor: -4599,
    },
    {
      id: 'e0',
      date: '2026-02-10',
      accountId: 'chk',
      description: 'Salary',
      category: 'Income',
      kind: 'income',
      amountMinor: 500000,
    },
  ],
});

describe('evidence: EvidenceIndex and scanEvidence agree', () => {
  const both = (q) => {
    const w = ws();
    const a = new EvidenceIndex(w).search(q);
    const b = scanEvidence(w, q);
    assert.deepEqual(a.results, b.results);
    assert.equal(a.total, b.total);
    return a;
  };
  test('single term matches description case-insensitively, newest first', () => {
    const r = both({ text: 'RENT' });
    assert.deepEqual(
      r.results.map((e) => e.id),
      ['e2', 'e1']
    );
    assert.equal(r.total, 2);
    assert.equal(r.population, 5);
    assert.deepEqual(r.terms, ['rent']);
  });
  test('multiple terms intersect (AND), across description and category', () => {
    assert.deepEqual(
      both({ text: 'rent housing february' }).results.map((e) => e.id),
      ['e2']
    );
    assert.equal(both({ text: 'rent dining' }).total, 0);
  });
  test('matches account name, note and kind', () => {
    assert.deepEqual(
      both({ text: 'visa' }).results.map((e) => e.id),
      ['e3', 'e4']
    );
    assert.deepEqual(
      both({ text: 'ana' }).results.map((e) => e.id),
      ['e3']
    );
    assert.deepEqual(
      both({ text: 'income' }).results.map((e) => e.id),
      ['e0']
    );
  });
  test('same-date ties break by id ascending', () => {
    assert.deepEqual(
      both({ text: '' }).results.map((e) => e.id),
      ['e0', 'e3', 'e4', 'e2', 'e1']
    );
  });
  test('punctuation is ignored and Unicode letters kept', () => {
    assert.deepEqual(
      both({ text: 'café, crème!' }).results.map((e) => e.id),
      ['e3']
    );
    assert.equal(both({ text: 'cafe' }).total, 0); // exact lexical, no accent folding
  });
  test('whole-token match only, no prefix matching', () => {
    assert.equal(both({ text: 'ren' }).total, 0);
  });
  test('accountId filter', () => {
    assert.deepEqual(
      both({ text: '', accountId: 'cc' }).results.map((e) => e.id),
      ['e3', 'e4']
    );
    assert.equal(both({ text: 'rent', accountId: 'cc' }).total, 0);
    assert.equal(both({ text: '', accountId: 'nope' }).total, 0);
  });
  test('inclusive date range', () => {
    assert.deepEqual(
      both({ text: 'rent', from: '2026-01-05', to: '2026-01-05' }).results.map((e) => e.id),
      ['e1']
    );
    assert.deepEqual(
      both({ text: '', from: '2026-02-06' }).results.map((e) => e.id),
      ['e0', 'e3', 'e4']
    );
  });
  test('limit caps results but total counts all matches', () => {
    const r = both({ text: '', limit: 2 });
    assert.equal(r.results.length, 2);
    assert.equal(r.total, 5);
  });
  test('index examines only the smallest posting list', () => {
    const r = new EvidenceIndex(ws()).search({ text: 'expense ana' });
    assert.equal(r.examined, 1);
    assert.equal(scanEvidence(ws(), { text: 'ana' }).examined, 5);
  });
  test('index results are copies, not live references', () => {
    const w = ws();
    const idx = new EvidenceIndex(w);
    w.entries[0].description = 'changed';
    const r = idx.search({ text: 'rent january' });
    assert.equal(r.results[0].description, 'Rent January');
    r.results[0].amountMinor = 1;
    assert.equal(idx.search({ text: 'rent january' }).results[0].amountMinor, -150000);
  });
  test('unknown accountId on an entry still searchable', () => {
    const w = { accounts: [], entries: [ws().entries[0]] };
    assert.equal(new EvidenceIndex(w).search({ text: 'rent' }).total, 1);
  });
});

describe('evidence: query validation', () => {
  const idx = new EvidenceIndex(ws());
  for (const [name, fn] of [
    ['index', (q) => idx.search(q)],
    ['scan', (q) => scanEvidence(ws(), q)],
  ]) {
    test(`${name}: rejects bad input with clear messages`, () => {
      assert.throws(() => fn({ text: 'x'.repeat(301) }), /at most 300 characters/);
      assert.throws(() => fn({ text: 5 }), /at most 300 characters/);
      assert.throws(() => fn({ text: '', from: '2026-13-01' }), /Invalid calendar date/);
      assert.throws(() => fn({ text: '', to: '2026/01/01' }), /YYYY-MM-DD/);
      assert.throws(
        () => fn({ text: '', from: '2026-02-01', to: '2026-01-31' }),
        /Invalid search range/
      );
      for (const limit of [0, 1001, 1.5, '5'])
        assert.throws(() => fn({ text: '', limit }), /Invalid result limit/);
    });
    test(`${name}: accepts boundaries`, () => {
      assert.doesNotThrow(() => fn({ text: 'x'.repeat(300), limit: 1000 }));
      assert.equal(fn({ text: '', limit: 1 }).results.length, 1);
    });
  }
});

const file = (name, content = 'a', lastModified = 0) => new File([content], name, { lastModified });

describe('inbox: constants and pickFiles', () => {
  test('constants', () => {
    assert.equal(MAX_INBOX_FILES, 200);
    assert.equal(MAX_FILE_BYTES, 5_000_000);
    assert.equal(MAX_PDF_BYTES, 20_000_000);
    for (const n of ['a.csv', 'a.TSV', 'a.xlsx', 'a.ofx', 'a.QFX', 'a.pdf'])
      assert.ok(INBOX_EXTENSIONS.test(n), n);
    for (const n of ['a.xls', 'a.txt', 'a.png', 'csv', 'a.csv.bak'])
      assert.ok(!INBOX_EXTENSIONS.test(n), n);
  });
  test('filters unsupported, sorts newest first then by name', () => {
    const out = pickFiles([
      file('b.csv', 'x', 10),
      file('notes.txt', 'x', 99),
      file('a.csv', 'x', 10),
      file('c.ofx', 'x', 20),
    ]);
    assert.deepEqual(
      out.map((f) => f.name),
      ['c.ofx', 'a.csv', 'b.csv']
    );
  });
  test('caps at MAX_INBOX_FILES keeping the newest', () => {
    const many = Array.from({ length: 205 }, (_, i) => file(`f${i}.csv`, 'x', i));
    const out = pickFiles(many);
    assert.equal(out.length, 200);
    assert.equal(out[0].name, 'f204.csv');
    assert.equal(out.at(-1).name, 'f5.csv');
  });
  test('accepts any iterable and does not mutate input', () => {
    const arr = [file('a.csv', 'x', 1), file('b.csv', 'x', 2)];
    assert.deepEqual(
      pickFiles(new Set(arr)).map((f) => f.name),
      ['b.csv', 'a.csv']
    );
    assert.deepEqual(
      arr.map((f) => f.name),
      ['a.csv', 'b.csv']
    );
    assert.deepEqual(pickFiles([]), []);
  });
});

describe('inbox: sha256 and inboxStatus', () => {
  const hex = (s) => createHash('sha256').update(s).digest('hex');
  test('sha256 matches node crypto, lowercase hex', async () => {
    assert.equal(await sha256(file('a.csv', 'hello')), hex('hello'));
    assert.equal(
      await sha256(file('a.csv', '')),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
  });
  test('new, imported, rolled back and empty', async () => {
    const statements = [
      { id: 'b1', sha256: hex('one') },
      { id: 'b2', sha256: hex('two'), rolledBack: true },
    ];
    const out = await inboxStatus(
      [file('1.csv', 'one'), file('2.csv', 'two'), file('3.csv', 'three'), file('e.csv', '')],
      statements
    );
    assert.deepEqual(
      out.map((r) => r.status),
      ['imported', 'new', 'new', 'empty']
    );
    assert.equal(out[0].batch.id, 'b1');
    assert.equal(out[0].hash, hex('one'));
    assert.equal(out[1].batch, undefined);
    assert.equal(out[3].hash, undefined);
  });
  test('null/default statements treated as none', async () => {
    assert.equal((await inboxStatus([file('1.csv', 'one')], null))[0].status, 'new');
    assert.equal((await inboxStatus([file('1.csv', 'one')]))[0].status, 'new');
  });
  test('size limits: 5 MB for data files, 20 MB for PDFs, inclusive', async () => {
    const fake = (name, size) => ({ name, size, arrayBuffer: async () => new ArrayBuffer(0) });
    const out = await inboxStatus([
      fake('a.csv', MAX_FILE_BYTES),
      fake('a.csv', MAX_FILE_BYTES + 1),
      fake('a.PDF', MAX_FILE_BYTES + 1),
      fake('a.pdf', MAX_PDF_BYTES),
      fake('a.pdf', MAX_PDF_BYTES + 1),
    ]);
    assert.deepEqual(
      out.map((r) => r.status),
      ['new', 'too-large', 'new', 'new', 'too-large']
    );
  });
});

describe('inbox: folder helpers', () => {
  test('folderSupported reflects showDirectoryPicker', () => {
    assert.equal(folderSupported(), false);
    globalThis.showDirectoryPicker = () => {};
    try {
      assert.equal(folderSupported(), true);
    } finally {
      delete globalThis.showDirectoryPicker;
    }
  });
  test('folderPermission: granted without query API, read mode, request only when asked', async () => {
    assert.equal(await folderPermission({}), 'granted');
    const calls = [];
    const h = {
      queryPermission: async (o) => (calls.push(['q', o.mode]), 'prompt'),
      requestPermission: async (o) => (calls.push(['r', o.mode]), 'granted'),
    };
    assert.equal(await folderPermission(h), 'prompt');
    assert.equal(await folderPermission(h, true), 'granted');
    assert.deepEqual(calls, [
      ['q', 'read'],
      ['q', 'read'],
      ['r', 'read'],
    ]);
    assert.equal(
      await folderPermission(
        { queryPermission: async () => 'denied', requestPermission: async () => 'granted' },
        true
      ),
      'denied'
    );
    assert.equal(await folderPermission({ queryPermission: async () => 'prompt' }, true), 'prompt');
  });
  test('listFolder reads top-level statement files only', async () => {
    const entry = (name, kind = 'file', t = 0) => ({
      name,
      kind,
      getFile: async () => file(name, 'x', t),
    });
    const handle = {
      async *values() {
        yield entry('old.csv', 'file', 1);
        yield entry('sub.csv', 'directory');
        yield entry('pic.png');
        yield entry('new.pdf', 'file', 5);
      },
    };
    assert.deepEqual(
      (await listFolder(handle)).map((f) => f.name),
      ['new.pdf', 'old.csv']
    );
  });
  test('storage is best effort without IndexedDB', async () => {
    assert.equal(typeof globalThis.indexedDB, 'undefined');
    assert.equal(await saveFolder({}), false);
    assert.equal(await loadFolder(), undefined);
    await forgetFolder();
  });
});

describe('evidence: default result limit', () => {
  test('without a limit both search paths return at most 50 rows but count every match', () => {
    const w = {
      accounts: [{ id: 'chk', name: 'Checking' }],
      entries: Array.from({ length: 60 }, (_, i) => ({
        id: `e${String(i).padStart(2, '0')}`,
        date: '2026-02-01',
        accountId: 'chk',
        description: 'Coffee',
        category: 'Food',
        kind: 'expense',
        amountMinor: -350,
      })),
    };
    const a = new EvidenceIndex(w).search({ text: 'coffee' });
    const b = scanEvidence(w, { text: 'coffee' });
    assert.equal(a.results.length, 50);
    assert.equal(a.total, 60);
    assert.equal(b.results.length, 50);
    assert.equal(b.total, 60);
    assert.equal(a.results[49].id, 'e49');
  });
});
