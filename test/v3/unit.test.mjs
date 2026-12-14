// Unit tests for the V3 domain modules. Run: node --test v3/test/
// The dist/ modules are plain ES modules with no DOM dependency, so they run in Node directly.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  emptyWorkspace,
  minor,
  decimal,
  dateISO,
  validate,
  createAccount,
  record,
  updateEntry,
  transfer,
  removeEntries,
  balances,
  report,
  netWorth,
  budgetRows,
  setBudget,
} from '../../v3/dist/domain.js';
import { parseCSV, previewCSV, commitPreview, rollbackImport } from '../../v3/dist/import.js';
import {
  detectMapping,
  prepareStatement,
  commitStatement,
  undoStatement,
  transferCandidates,
  coverage,
  batchCounts,
} from '../../v3/dist/intake.js';
import {
  addSchedule,
  postOccurrence,
  upcoming,
  forecast,
  monthlyHistory,
  balanceAt,
  markCleared,
} from '../../v3/dist/planning.js';
import { reviewTax, latestReviews, taxBasis } from '../../v3/dist/tax.js';
import {
  recurringCandidates,
  learnedCategories,
  suggestCategories,
  budgetAlerts,
  insights,
} from '../../v3/dist/intelligence.js';
import { bigWorkspace } from './fixture.mjs';
import { encryptBackup, decryptBackup } from '../../v3/dist/backup.js';
import { migrateLegacy } from '../../v3/dist/migration.js';
import { replaceWorkspace, resetWorkspace, isPristine } from '../../v3/dist/lifecycle.js';
import { loadDemo } from '../../v3/dist/demo.js';

const ws = () => {
  const w = emptyWorkspace();
  const chk = createAccount(
    w,
    { name: 'Checking', kind: 'checking', currency: 'USD', openingMinor: 10000 },
    'chk'
  );
  const sav = createAccount(
    w,
    { name: 'Savings', kind: 'savings', currency: 'USD', openingMinor: 0 },
    'sav'
  );
  return { w, chk, sav };
};

describe('money', () => {
  test('minor parses decimal text exactly', () => {
    assert.equal(minor('12.34', 'USD'), 1234);
    assert.equal(minor('-0.5', 'USD'), -50);
    assert.equal(minor('100', 'JPY'), 100);
    assert.equal(minor('1.234', 'KWD'), 1234);
    assert.equal(minor('0.1', 'USD') + minor('0.2', 'USD'), 30); // no float drift
  });
  test('minor rejects bad input', () => {
    for (const bad of ['1.234', 'abc', '1e5', '', '1,000', '9007199254740992'])
      assert.throws(() => minor(bad, 'USD'), bad);
    assert.throws(() => minor('1.5', 'JPY'));
    assert.throws(() => minor('1', 'XXX'), /Unsupported currency/);
  });
  test('decimal round-trips', () => {
    for (const [n, c, s] of [
      [1234, 'USD', '12.34'],
      [-5, 'USD', '-0.05'],
      [7, 'JPY', '7'],
      [1, 'KWD', '0.001'],
    ]) {
      assert.equal(decimal(n, c), s);
      assert.equal(minor(s, c), n);
    }
  });
  test('dateISO rejects impossible dates', () => {
    dateISO('2024-02-29');
    for (const bad of ['2023-02-29', '2024-13-01', '0000-01-01', '2024-1-01', '01/02/2024'])
      assert.throws(() => dateISO(bad), bad);
  });
});

describe('ledger', () => {
  test('record/transfer keep balances and validate', () => {
    const { w } = ws();
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-02',
      description: 'Coffee',
      amountMinor: 450,
      category: 'Food',
    });
    record(w, {
      accountId: 'chk',
      kind: 'income',
      date: '2024-03-01',
      description: 'Pay',
      amountMinor: 200000,
      category: 'Income',
    });
    transfer(w, {
      from: 'chk',
      to: 'sav',
      date: '2024-03-03',
      description: 'Save',
      amountMinor: 50000,
    });
    validate(w);
    const b = balances(w);
    assert.equal(b.get('chk'), 10000 - 450 + 200000 - 50000);
    assert.equal(b.get('sav'), 50000);
    const r = report(w).get('USD');
    assert.equal(r.income, 200000);
    assert.equal(r.expense, 450); // transfers are not spending
    assert.equal(netWorth(w).get('USD').net, 10000 - 450 + 200000);
  });
  test('removing one transfer leg removes both', () => {
    const { w } = ws();
    const [leg] = transfer(w, {
      from: 'chk',
      to: 'sav',
      date: '2024-03-03',
      description: 'Save',
      amountMinor: 100,
    });
    assert.equal(removeEntries(w, [leg.id]).length, 2);
    assert.equal(w.entries.length, 0);
    validate(w);
  });
  test('validate rejects corrupted data', () => {
    const { w } = ws();
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-02',
      description: 'X',
      amountMinor: 1,
      category: 'C',
    });
    const flip = structuredClone(w);
    flip.entries[0].deltaMinor = 1;
    assert.throws(() => validate(flip), /Expense must decrease/);
    const orphan = structuredClone(w);
    transfer(orphan, {
      from: 'chk',
      to: 'sav',
      date: '2024-03-03',
      description: 'T',
      amountMinor: 5,
    });
    orphan.entries.pop();
    assert.throws(() => validate(orphan), /Orphan/);
    const overflow = structuredClone(w);
    overflow.accounts[0].openingMinor = Number.MAX_SAFE_INTEGER;
    overflow.entries[0].kind = 'income';
    overflow.entries[0].deltaMinor = 10;
    overflow.entries[0].category = 'Income';
    assert.throws(() => validate(overflow), /Unsafe/);
  });
  test('updateEntry edits in place and keeps the id', () => {
    const { w } = ws();
    const e = record(
      w,
      {
        accountId: 'chk',
        kind: 'expense',
        date: '2024-03-02',
        description: 'Coffe',
        amountMinor: 450,
        category: 'Food',
        note: '',
      },
      'e1'
    );
    const base = {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-02',
      description: 'Coffee',
      amountMinor: 525,
      category: 'Dining',
      note: 'fixed typo',
    };
    updateEntry(w, 'e1', base);
    validate(w);
    assert.equal(w.entries.length, 1);
    assert.equal(w.entries[0], e);
    assert.deepEqual(
      {
        id: e.id,
        description: e.description,
        deltaMinor: e.deltaMinor,
        category: e.category,
        note: e.note,
      },
      { id: 'e1', description: 'Coffee', deltaMinor: -525, category: 'Dining', note: 'fixed typo' }
    );
    updateEntry(w, 'e1', { ...base, kind: 'income' }); // a mis-typed expense can become income
    assert.equal(w.entries[0].deltaMinor, 525);
    updateEntry(w, 'e1', { ...base, accountId: 'sav' });
    validate(w);
    assert.equal(balances(w).get('sav'), -525);
    updateEntry(w, 'e1', {
      ...base,
      splits: [
        { category: 'A', amountMinor: 500 },
        { category: 'B', amountMinor: 25 },
      ],
    });
    validate(w);
    updateEntry(w, 'e1', base);
    assert.equal(w.entries[0].splits, undefined);
  });
  test('updateEntry guards transfers, refunds, currency and cleared entries', () => {
    const { w } = ws();
    createAccount(w, { name: 'Euro', kind: 'checking', currency: 'EUR', openingMinor: 0 }, 'eur');
    const [t] = transfer(w, {
      from: 'chk',
      to: 'sav',
      date: '2024-03-03',
      description: 'Save',
      amountMinor: 100,
    });
    record(
      w,
      {
        accountId: 'chk',
        kind: 'expense',
        date: '2024-03-02',
        description: 'Shop',
        amountMinor: 1000,
        category: 'Shop',
        note: '',
      },
      'x'
    );
    const base = {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-02',
      description: 'Shop',
      amountMinor: 1000,
      category: 'Shop',
      note: '',
    };
    assert.throws(() => updateEntry(w, t.id, base), /Transfers cannot be edited/);
    assert.throws(() => updateEntry(w, 'missing', base), /not found/);
    assert.throws(() => updateEntry(w, 'x', { ...base, accountId: 'eur' }), /same currency/);
    assert.throws(() => updateEntry(w, 'x', { ...base, kind: 'refund' }), /refund stays linked/);
    assert.throws(() => updateEntry(w, 'x', { ...base, amountMinor: 0 }), /positive/);
    markCleared(w, 'x', true);
    updateEntry(w, 'x', { ...base, description: 'Shop (receipt)', category: 'Household' }); // labels stay editable
    assert.equal(w.entries.find((e) => e.id === 'x').category, 'Household');
    for (const change of [{ amountMinor: 999 }, { date: '2024-03-01' }, { accountId: 'sav' }])
      assert.throws(() => updateEntry(w, 'x', { ...base, ...change }), /Mark it pending first/);
    validate(w);
  });
  test('editing a tax-reviewed entry makes the review stale, not invalid', () => {
    const { w } = ws();
    record(
      w,
      {
        accountId: 'chk',
        kind: 'expense',
        date: '2024-03-02',
        description: 'Laptop',
        amountMinor: 1000,
        category: 'Office',
        note: '',
      },
      'lap'
    );
    reviewTax(w, 'lap', 1000, 'Work laptop', '');
    const before = latestReviews(w).get('lap').basis;
    updateEntry(w, 'lap', {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-02',
      description: 'Laptop',
      amountMinor: 1200,
      category: 'Office',
      note: '',
    });
    validate(w);
    assert.notEqual(taxBasis(w.entries[0]), before);
  });
  test('splits must sum to the amount', () => {
    const { w } = ws();
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-02',
      description: 'Store',
      amountMinor: 1000,
      category: 'Split',
      splits: [
        { category: 'A', amountMinor: 600 },
        { category: 'B', amountMinor: 400 },
      ],
    });
    validate(w);
    assert.equal(report(w).get('USD').categories.get('A'), 600);
    w.entries[0].splits[1].amountMinor = 300;
    assert.throws(() => validate(w), /Splits do not equal/);
  });
  test('budgets track month spending, including leap-year February', () => {
    const { w } = ws();
    setBudget(w, { month: '2024-02', currency: 'USD', category: 'Food', limitMinor: 1000 });
    setBudget(w, { month: '2024-02', currency: 'USD', category: 'Food', limitMinor: 2000 }); // upsert
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-02-29',
      description: 'Last day',
      amountMinor: 500,
      category: 'Food',
    });
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-01',
      description: 'Next month',
      amountMinor: 999,
      category: 'Food',
    });
    const [row] = budgetRows(w, '2024-02');
    assert.equal(w.budgets.length, 1);
    assert.equal(row.spentMinor, 500);
    assert.equal(row.remainingMinor, 1500);
  });
});

describe('CSV import', () => {
  test('parseCSV handles quotes, CRLF, BOM and multiline cells', () => {
    const rows = parseCSV('﻿a,b\r\n"x, y","he said ""hi"""\n"multi\nline",2\n\n');
    assert.deepEqual(rows, [
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
      ['multi\nline', '2'],
    ]);
    assert.throws(() => parseCSV('a\n"open'), /Unclosed/);
    assert.throws(() => parseCSV('a\nx"y'), /Quote in unquoted/);
  });
  const csv =
    'Date,Description,Amount\n2024-01-05,Grocer,"-1,234.50"\n2024-01-06,Salary,$2000\n2024-01-07,Refund?,(15.00)\n2024-13-01,Bad date,1\n';
  const map = {
    date: 'Date',
    description: 'Description',
    amount: 'Amount',
    dateFormat: 'iso',
    positive: 'income',
  };
  test('previewCSV normalizes amounts and flags bad rows', () => {
    const { w } = ws();
    const p = previewCSV(w, csv, 'chk', map);
    const [a, b, c, d] = p.rows;
    assert.equal(a.entry.deltaMinor, -123450);
    assert.equal(a.entry.kind, 'expense');
    assert.equal(b.entry.deltaMinor, 200000);
    assert.equal(c.entry.deltaMinor, -1500);
    assert.match(d.error, /Invalid calendar date/);
  });
  test('commit, dedupe on re-import, and rollback', () => {
    const { w } = ws();
    const p = previewCSV(w, csv, 'chk', map);
    const lines = p.rows.filter((r) => r.entry).map((r) => r.line);
    const batch = commitPreview(w, p, lines);
    validate(w);
    assert.equal(w.entries.length, 3);
    w.revision++;
    const again = previewCSV(w, csv, 'chk', map);
    assert.ok(
      again.rows.filter((r) => r.entry).every((r) => r.duplicate),
      'second import flags every row as duplicate'
    );
    assert.throws(() => commitPreview(w, p, lines), /stale/);
    assert.equal(rollbackImport(w, batch).length, 3);
    assert.equal(w.entries.length, 0);
  });
  test('formula-looking cells are stored as inert text', () => {
    const { w } = ws();
    const p = previewCSV(
      w,
      'Date,Description,Amount\n2024-01-05,"=HYPERLINK(""http://x"")",-1\n',
      'chk',
      map
    );
    assert.equal(p.rows[0].entry.description, '=HYPERLINK("http://x")');
  });
  test('bank presets map Chase/BofA/Mint headers', () => {
    assert.deepEqual(
      [
        detectMapping(
          ['Details', 'Posting Date', 'Description', 'Amount', 'Type', 'Balance'],
          'chase-checking'
        ).date,
        detectMapping(
          ['Transaction Date', 'Post Date', 'Description', 'Category', 'Type', 'Amount'],
          'chase-card'
        ).date,
      ],
      ['Posting Date', 'Transaction Date']
    );
    const mint = detectMapping(
      ['Date', 'Description', 'Original Description', 'Amount', 'Transaction Type', 'Category'],
      'mint'
    );
    assert.equal(mint.direction, 'Transaction Type');
    assert.throws(() => detectMapping(['Foo'], 'generic'));
  });
  test('statement batches record coverage and undo cleanly', async () => {
    const { w } = ws();
    const text = 'Date,Description,Amount\n2024-01-05,A,-1\n2024-01-06,B,-2\n';
    const p = await prepareStatement(
      w,
      new TextEncoder().encode(text),
      'jan.csv',
      'generic',
      'chk',
      map,
      { from: '2024-01-01', to: '2024-01-31' },
      true
    );
    const batch = commitStatement(
      w,
      p,
      p.preview.rows.map((r) => r.line)
    );
    assert.equal(batch.coverageConfirmed, true);
    validate(w);
    undoStatement(w, batch.id);
    assert.equal(w.entries.length, 0);
    assert.equal(w.statements[0].rolledBack, true);
    validate(w);
  });
});

describe('backup', () => {
  test('encrypt/decrypt round-trip; wrong pass and tampering fail', async () => {
    const { w } = ws();
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-03-02',
      description: 'Secret purchase',
      amountMinor: 999,
      category: 'X',
    });
    const text = await encryptBackup(w, 'correct horse battery');
    assert.ok(!text.includes('Secret purchase'), 'ciphertext must not leak plaintext');
    assert.deepEqual(
      await decryptBackup(text, 'correct horse battery'),
      JSON.parse(JSON.stringify(w))
    );
    await assert.rejects(decryptBackup(text, 'wrong passphrase!!'));
    const b = JSON.parse(text);
    b.data = (b.data[0] === 'A' ? 'B' : 'A') + b.data.slice(1);
    await assert.rejects(decryptBackup(JSON.stringify(b), 'correct horse battery'));
    await assert.rejects(encryptBackup(w, 'short'), /12/);
  });
});

describe('V2 migration', () => {
  const v2 = {
    version: 1,
    accounts: [
      { id: 1, name: 'Old checking', type: 'asset', subtype: 'checking', balance: 900 },
      { id: 'cc', name: 'Visa', type: 'liability', subtype: 'credit_card', balance: '50.25' },
    ],
    transactions: [
      {
        id: 't1',
        accountId: 1,
        date: '2024-01-01',
        description: 'Pay',
        amount: 1000,
        type: 'income',
        category: 'Salary',
      },
      {
        id: 't2',
        accountId: 1,
        date: '2024-01-02',
        description: 'Rent',
        amount: 100,
        type: 'expense',
        category: 'Housing',
      },
      {
        id: 't3',
        accountId: 1,
        date: '2024-01-03',
        description: 'Pay card',
        amount: 20,
        type: 'expense',
        category: 'x',
        isTransfer: true,
        transferPairId: 'p',
      },
      {
        id: 't4',
        accountId: 'cc',
        date: '2024-01-03',
        description: 'Pay card',
        amount: 20,
        type: 'income',
        category: 'x',
        isTransfer: true,
        transferPairId: 'p',
      },
    ],
  };
  test('current-snapshot keeps exported balances as final balances', () => {
    const { snapshot } = migrateLegacy(JSON.stringify(v2), {
      currency: 'USD',
      balanceMode: 'current-snapshot',
    });
    const b = balances(snapshot);
    assert.equal(b.get('legacy-account-0'), 90000);
    assert.equal(b.get('legacy-account-1'), -5025);
    assert.equal(snapshot.entries.filter((e) => e.kind === 'transfer').length, 2);
  });
  test('opening-balance applies transactions on top', () => {
    const { snapshot } = migrateLegacy(JSON.stringify(v2), {
      currency: 'USD',
      balanceMode: 'opening-balance',
    });
    assert.equal(balances(snapshot).get('legacy-account-0'), 90000 + 100000 - 10000 - 2000);
  });
  test('rejects unmapped accounts and ambiguous balance mode', () => {
    assert.throws(
      () => migrateLegacy(JSON.stringify(v2), { currency: 'USD', balanceMode: '' }),
      /balance interpretation/
    );
    const bad = structuredClone(v2);
    bad.transactions[0].accountId = 404;
    assert.throws(
      () => migrateLegacy(JSON.stringify(bad), { currency: 'USD', balanceMode: 'opening-balance' }),
      /no mapped account/
    );
  });
});

describe('lifecycle + demo', () => {
  test('demo loads a valid workspace and only into a pristine one', () => {
    const w = emptyWorkspace();
    assert.ok(isPristine(w));
    loadDemo(w, '2024-06-15');
    validate(w);
    assert.ok(!isPristine(w));
    assert.throws(() => loadDemo(w, '2024-06-15'));
  });
  test('reset requires exact confirmation and preserves revision', () => {
    const w = emptyWorkspace();
    loadDemo(w, '2024-06-15');
    w.revision = 7;
    assert.throws(() => resetWorkspace(w, 'delete all'));
    resetWorkspace(w, 'DELETE ALL');
    assert.equal(w.revision, 7);
    assert.ok(isPristine(w));
  });
  test('replaceWorkspace drops stray keys and validates source', () => {
    const w = emptyWorkspace();
    w.junk = 1;
    replaceWorkspace(w, emptyWorkspace());
    assert.equal(w.junk, undefined);
    assert.throws(() => replaceWorkspace(w, { schema: 2 }), /schema/);
  });
});

describe('planning + review queries', () => {
  const seeded = () => {
    const { w } = ws();
    const add = (accountId, kind, date, description, amountMinor, extra = {}) =>
      record(w, {
        accountId,
        kind,
        date,
        description,
        amountMinor,
        category: kind === 'income' ? 'Income' : 'Bills',
        ...extra,
      });
    add('chk', 'income', '2024-01-31', 'Pay', 100000);
    add('chk', 'expense', '2024-02-01', 'Rent', 40000);
    add('chk', 'expense', '2024-02-29', 'Power', 5000, { cleared: true });
    add('chk', 'expense', '2024-03-01', 'Rent', 40000);
    return { w, add };
  };
  test('monthlyHistory buckets by calendar month, oldest first', () => {
    const { w } = seeded();
    const h = monthlyHistory(w, '2024-03', 3);
    assert.deepEqual(
      h.map((r) => r.month),
      ['2024-01', '2024-02', '2024-03']
    );
    assert.equal(h[0].totals.get('USD').income, 100000);
    assert.equal(h[1].totals.get('USD').expense, 45000);
    assert.equal(h[2].totals.get('USD').expense, 40000);
    assert.equal(monthlyHistory(w, '2023-12', 2)[1].totals.size, 0);
    assert.throws(() => monthlyHistory(w, '2024-13', 3));
  });
  test('balanceAt and forecast agree with the ledger', () => {
    const { w } = seeded();
    assert.equal(balanceAt(w, 'chk', '2024-02-01'), 10000 + 100000 - 40000);
    assert.equal(balanceAt(w, 'chk', '2024-12-31', true), 10000 - 5000);
    const f = forecast(w, '2024-02-01', '2024-03-31');
    assert.equal(f.opening.get('USD'), 70000);
    assert.equal(f.ending.get('USD'), 70000 - 5000 - 40000);
    assert.deepEqual(
      f.events.map((e) => e.description),
      ['Power', 'Rent']
    );
  });
  test('upcoming hides posted occurrences only', () => {
    const { w } = seeded();
    const s = addSchedule(
      w,
      {
        accountId: 'chk',
        kind: 'expense',
        description: 'Gym',
        category: 'Health',
        amountMinor: 3000,
        frequency: 'monthly',
        start: '2024-01-15',
      },
      'gym'
    );
    assert.deepEqual(
      upcoming(w, '2024-01-01', '2024-03-31').map((u) => u.date),
      ['2024-01-15', '2024-02-15', '2024-03-15']
    );
    postOccurrence(w, s.id, '2024-02-15', '2024-03-01');
    assert.deepEqual(
      upcoming(w, '2024-01-01', '2024-03-31').map((u) => u.date),
      ['2024-01-15', '2024-03-15']
    );
    assert.deepEqual(upcoming(emptyWorkspace(), '2024-01-01', '2024-03-31'), []);
  });
  test('transferCandidates pairs equal-and-opposite rows across accounts within the window', () => {
    const { w, add } = seeded();
    add('chk', 'expense', '2024-04-10', 'To savings', 25000);
    add('sav', 'income', '2024-04-12', 'From checking', 25000);
    add('chk', 'income', '2024-04-10', 'Same account', 25000); // same account: never a candidate
    add('sav', 'income', '2024-04-20', 'Too late', 25000);
    const rows = transferCandidates(w);
    assert.equal(rows.length, 1);
    assert.deepEqual(
      [rows[0].out.description, rows[0].in.description, rows[0].daysApart],
      ['To savings', 'From checking', 2]
    );
    assert.equal(transferCandidates(w, 0).length, 0);
    assert.equal(transferCandidates(w, 7, 1).length, 1);
    assert.throws(() => transferCandidates(w, 8));
  });
  test('recurringCandidates groups by normalized description', () => {
    const { w, add } = seeded();
    for (const [d, name] of [
      ['2024-04-05', 'StreamCo  Plus'],
      ['2024-05-05', 'streamco plus'],
      ['2024-06-05', 'STREAMCO PLUS'],
      ['2024-07-05', 'streamco plus'],
    ])
      add('chk', 'expense', d, name, 1599);
    const c = recurringCandidates(w, '2024-07-20');
    assert.equal(c.length, 1);
    assert.equal(c[0].cadence, 'monthly');
  });
  test('suggestCategories fills defaults from a clear majority of own history', () => {
    const { w, add } = seeded();
    add('chk', 'expense', '2024-03-01', 'Corner Cafe', 500, { category: 'Dining' });
    add('chk', 'expense', '2024-03-08', 'corner  cafe', 600, { category: 'Dining' });
    add('chk', 'expense', '2024-03-09', 'Corner Cafe', 700, { category: 'Groceries' });
    add('chk', 'expense', '2024-03-10', 'Once Shop', 700, { category: 'Gifts' });
    add('chk', 'expense', '2024-03-11', 'Tie Shop', 700, { category: 'A' });
    add('chk', 'expense', '2024-03-12', 'Tie Shop', 700, { category: 'B' });
    const learned = learnedCategories(w);
    assert.equal(learned.get(JSON.stringify(['expense', 'corner cafe'])).category, 'Dining');
    assert.equal(
      learned.has(JSON.stringify(['expense', 'once shop'])),
      false,
      'one observation is not enough'
    );
    assert.equal(
      learned.has(JSON.stringify(['expense', 'tie shop'])),
      false,
      'a tie is not a majority'
    );
    const csv =
      'Date,Description,Amount,Category\n2024-04-01,CORNER CAFE,-5.00,\n2024-04-02,Corner Cafe,-6.00,Travel\n2024-04-03,Once Shop,-1.00,\n2024-04-04,Corner Cafe,7.00,\n';
    const map = {
      date: 'Date',
      description: 'Description',
      amount: 'Amount',
      category: 'Category',
      dateFormat: 'iso',
      positive: 'income',
    };
    const p = previewCSV(w, csv, 'chk', map);
    const rows = suggestCategories(w, p.rows);
    assert.equal(rows[0].entry.category, 'Dining');
    assert.deepEqual(rows[0].learned, { from: 'Uncategorized', count: 2, total: 3 });
    assert.equal(p.rows[0].entry.category, 'Uncategorized', 'original preview untouched');
    assert.equal(rows[1].entry.category, 'Travel', 'explicit file category wins');
    assert.equal(rows[2].learned, undefined);
    assert.equal(rows[3].entry.kind, 'income');
    assert.equal(rows[3].learned, undefined, 'expense history never categorizes income');
    const batch = commitPreview(w, { ...p, rows }, [rows[0].line]);
    assert.ok(batch);
    assert.equal(w.entries.at(-1).category, 'Dining');
    validate(w);
  });
  test('budgetAlerts flags budgets at 80% or more with days left', () => {
    const { w, add } = seeded();
    setBudget(w, { month: '2024-03', currency: 'USD', category: 'Dining', limitMinor: 10000 });
    setBudget(w, { month: '2024-03', currency: 'USD', category: 'Fuel', limitMinor: 10000 });
    setBudget(w, { month: '2024-03', currency: 'USD', category: 'Fun', limitMinor: 10000 });
    setBudget(w, { month: '2024-03', currency: 'USD', category: 'Zero', limitMinor: 0 });
    add('chk', 'expense', '2024-03-02', 'Cafe', 8000, { category: 'Dining' });
    add('chk', 'expense', '2024-03-03', 'Pump', 12000, { category: 'Fuel' });
    add('chk', 'expense', '2024-03-04', 'Show', 7999, { category: 'Fun' });
    add('chk', 'expense', '2024-03-05', 'Thing', 100, { category: 'Zero' });
    const a = budgetAlerts(w, '2024-03-19');
    assert.deepEqual(
      a.map((b) => [b.category, b.percent, b.daysLeft, b.over]),
      [
        ['Fuel', 120, 12, true],
        ['Dining', 80, 12, false],
      ]
    );
    assert.equal(budgetAlerts(w, '2024-03-19', 79).length, 3);
    const signals = insights(w, '2024-03-19');
    assert.ok(
      signals.some(
        (s) => s.id.startsWith('budget-near-') && s.title === 'Dining: 80% of budget used'
      )
    );
    assert.ok(
      !signals.some((s) => s.id.startsWith('budget-near-') && s.title.startsWith('Fuel')),
      'over-budget is reported once'
    );
  });
  test('coverage accepts shared batch counts', async () => {
    const { w } = ws();
    const text = 'Date,Description,Amount\n2024-01-05,A,-1\n';
    const map = {
      date: 'Date',
      description: 'Description',
      amount: 'Amount',
      dateFormat: 'iso',
      positive: 'income',
    };
    const p = await prepareStatement(
      w,
      new TextEncoder().encode(text),
      'jan.csv',
      'generic',
      'chk',
      map,
      { from: '2024-01-01', to: '2024-01-31' },
      true
    );
    commitStatement(w, p, [2]);
    const direct = coverage(w, 'chk', '2024-01-01', '2024-12-31');
    assert.deepEqual(coverage(w, 'chk', '2024-01-01', '2024-12-31', batchCounts(w)), direct);
    assert.equal(direct.coveredDays, 31);
  });
});

describe('scale', () => {
  // Generous ceilings: these catch accidental O(n²) regressions, not micro-variations between machines.
  test('50k-entry ledger stays within budget', () => {
    const w = bigWorkspace(50000);
    const timed = (limit, name, fn) => {
      const t = performance.now();
      fn();
      const ms = performance.now() - t;
      assert.ok(ms < limit, `${name} took ${ms.toFixed(0)}ms (budget ${limit}ms)`);
    };
    timed(1500, 'validate', () => validate(w));
    timed(1500, 'validate (warm)', () => validate(w));
    timed(500, 'transferCandidates', () => transferCandidates(w));
    timed(1500, 'recurringCandidates', () => recurringCandidates(w, '2026-12-12'));
    timed(500, 'monthlyHistory x36', () => monthlyHistory(w, '2026-12', 36));
    timed(500, 'forecast', () => forecast(w, '2026-12-12', '2027-12-12'));
  });
});
