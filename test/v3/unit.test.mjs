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
  TRANSFER_MATCH_DAYS,
} from '../../v3/dist/domain.js';
import { parseCSV, previewCSV, commitPreview, rollbackImport } from '../../v3/dist/import.js';
import {
  detectMapping,
  detectProfile,
  suggestImport,
  prepareDocument,
  suggestAccount,
  fileNameKey,
  rememberedLayout,
  planImport,
  prepareStatement,
  commitStatement,
  undoStatement,
  transferCandidates,
  matchTransfer,
  unmatchTransfer,
  pairSimplefinTransfers,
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
import { parseOFX, isOFX, decodeOFX } from '../../v3/dist/ofx.js';
import { parseStatement, findPeriod, money } from '../../v3/dist/statementtext.js';
import {
  recurringCandidates,
  learnedCategories,
  suggestCategories,
  merchantKey,
  budgetAlerts,
  insights,
} from '../../v3/dist/intelligence.js';
import {
  addTrade,
  removeTrade,
  setPrice,
  holdings,
  investmentTotals,
  quantity,
  quantityText,
  price,
  valueOf,
} from '../../v3/dist/investments.js';
import { readXLSX, isXLSX, toCSV } from '../../v3/dist/xlsx.js';
import { bigWorkspace, makeXLSX } from './fixture.mjs';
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
    assert.equal(transferCandidates(w, TRANSFER_MATCH_DAYS, 1).length, 1);
    assert.throws(
      () => transferCandidates(w, TRANSFER_MATCH_DAYS + 1),
      /Invalid transfer review limit/
    );
  });
  test('transferCandidates uses the same three-day window as automatic matching', () => {
    const { w } = ws();
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-04-10',
      description: 'Out',
      amountMinor: 25000,
      category: 'Bills',
    });
    record(w, {
      accountId: 'sav',
      kind: 'income',
      date: '2024-04-13',
      description: 'Three days on',
      amountMinor: 25000,
      category: 'Income',
    });
    record(w, {
      accountId: 'sav',
      kind: 'income',
      date: '2024-04-06',
      description: 'Four days back',
      amountMinor: 25000,
      category: 'Income',
    });
    const rows = transferCandidates(w);
    assert.deepEqual(
      rows.map((r) => [r.in.description, r.daysApart]),
      [['Three days on', 3]]
    );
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
  test('merchantKey removes what changes between purchases, and refuses generic descriptions', () => {
    const same = [
      'SQ *CORNER CAFE 0423 Seattle WA',
      'Corner Cafe #12 SEATTLE WA',
      'PURCHASE AUTHORIZED ON 03/14 CORNER CAFE SEATTLE WA S584073512345678 CARD 1234',
    ];
    assert.deepEqual([...new Set(same.map(merchantKey))], ['corner cafe seattle']);
    assert.equal(merchantKey('Debit Card Purchase 03/02 SHELL OIL 5744'), 'shell oil');
    assert.equal(merchantKey('ACH Debit POWER CO'), 'power co');
    assert.equal(merchantKey('Amazon Prime*1A2B3C4D5'), 'amazon prime');
    assert.equal(merchantKey('H&M 0123'), 'h&m');
    assert.notEqual(merchantKey('UBER *TRIP'), merchantKey('UBER *EATS'));
    // Names that contain digits keep their name, so shops in one city are not merged by the city.
    const dallas = ['7-11 #1234 DALLAS TX', 'FOREVER21 #123 DALLAS TX', 'MOTEL6 #44 DALLAS TX'].map(
      merchantKey
    );
    assert.equal(new Set(dallas.filter(Boolean)).size, dallas.filter(Boolean).length);
    assert.ok(!dallas.includes('dallas') && !dallas.includes('dallas tx'));
    assert.notEqual(merchantKey('Online Pharmacy'), merchantKey('Pharmacy'));
    assert.equal(merchantKey('CARD FACTORY'), 'card factory');
    assert.notEqual(merchantKey('Zelle to Jane Doe'), merchantKey('Zelle to John Roe'));
    for (const generic of [
      'CHECK 1234',
      'Payment Thank You',
      'Purchase',
      'ATM WITHDRAWAL 0042',
      '12345',
    ])
      assert.equal(merchantKey(generic), '', generic);
  });
  test('suggestCategories recognises the same merchant under a different spelling', () => {
    const { w, add } = seeded();
    add('chk', 'expense', '2024-03-01', 'SQ *CORNER CAFE 0423 Seattle WA', 500, {
      category: 'Dining',
    });
    add('chk', 'expense', '2024-03-08', 'SQ *CORNER CAFE 0511 Seattle WA', 600, {
      category: 'Dining',
    });
    add('chk', 'expense', '2024-03-09', 'CHECK 1001', 5000, { category: 'Rent' });
    add('chk', 'expense', '2024-03-10', 'CHECK 1002', 5000, { category: 'Rent' });
    const map = {
      date: 'Date',
      description: 'Description',
      amount: 'Amount',
      dateFormat: 'iso',
      positive: 'income',
    };
    const p = previewCSV(
      w,
      'Date,Description,Amount\n2024-04-01,Corner Cafe #12 SEATTLE WA,-5.00\n2024-04-02,CHECK 1003,-80.00\n2024-04-03,Corner Cafe Portland OR,-4.00\n',
      'chk',
      map
    );
    const rows = suggestCategories(w, p.rows);
    assert.equal(rows[0].entry.category, 'Dining');
    assert.deepEqual(rows[0].learned, {
      from: 'Uncategorized',
      count: 2,
      total: 2,
      merchant: 'corner cafe seattle',
    });
    assert.equal(rows[1].learned, undefined, 'cheques are different payees, never one merchant');
    assert.equal(rows[2].learned, undefined, 'another city is not assumed to be the same place');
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

const OFX1 = [
  'OFXHEADER:100',
  'DATA:OFXSGML',
  'VERSION:102',
  'ENCODING:USASCII',
  'CHARSET:1252',
  '',
  '<OFX>',
  '<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20240402120000</SONRS></SIGNONMSGSRSV1>',
  '<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STMTRS><CURDEF>USD',
  '<BANKACCTFROM><BANKID>123<ACCTID>000111222333<ACCTTYPE>CHECKING</BANKACCTFROM>',
  '<BANKTRANLIST><DTSTART>20240301<DTEND>20240331235959.000[-5:EST]',
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20240305120000.000[-5:EST]<TRNAMT>-42.50<FITID>A1<NAME>CORNER CAFE &amp; BAKERY<MEMO>POS 1234</STMTTRN>',
  '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20240315<TRNAMT>+1,500.00<FITID>A2<NAME>PAYROLL</STMTTRN>',
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20240331<TRNAMT>-12,34<FITID>A3<NAME>EURO STYLE</STMTTRN>',
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20240230<TRNAMT>-1.00<FITID>A4<NAME>BAD DATE</STMTTRN>',
  '</BANKTRANLIST><LEDGERBAL><BALAMT>100.00<DTASOF>20240331</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1>',
  '</OFX>',
].join('\r\n');
const OFX2 = `<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><TRNUID>1</TRNUID><CCSTMTRS><CURDEF>USD</CURDEF>
<CCACCTFROM><ACCTID>4111222233334444</ACCTID></CCACCTFROM>
<BANKTRANLIST><DTSTART>20240401</DTSTART><DTEND>20240430</DTEND>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20240402</DTPOSTED><TRNAMT>-9.99</TRNAMT><FITID>C1</FITID><PAYEE><NAME>Stream Co</NAME></PAYEE></STMTTRN>
<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20240410</DTPOSTED><TRNAMT>25.00</TRNAMT><FITID>C2</FITID><NAME>Café refund</NAME></STMTTRN>
</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;

describe('OFX / QFX intake', () => {
  test('parses OFX 1.x SGML: entities, signs, decimal comma, bad dates', () => {
    assert.ok(isOFX(OFX1));
    const o = parseOFX(OFX1);
    assert.equal(o.kind, 'bank');
    assert.equal(o.currency, 'USD');
    assert.equal(o.account, '2333', 'only the last 4 digits are kept');
    assert.deepEqual(o.period, { from: '2024-03-01', to: '2024-03-31' });
    const [a, b, c, d] = o.transactions;
    assert.deepEqual(
      [a.date, a.amount, a.description, a.fitid, a.memo],
      ['2024-03-05', '-42.50', 'CORNER CAFE & BAKERY', 'A1', 'POS 1234']
    );
    assert.equal(
      b.error,
      'Invalid amount: +1,500.00',
      'ambiguous thousands separators are refused'
    );
    assert.equal(c.amount, '-12.34');
    assert.match(d.error, /Invalid posting date/);
  });
  test('parses OFX 2.x XML credit-card statements with PAYEE and UTF-8', () => {
    const o = parseOFX(decodeOFX(new TextEncoder().encode(OFX2)));
    assert.equal(o.kind, 'credit-card');
    assert.equal(o.account, '4444');
    assert.deepEqual(
      o.transactions.map((t) => [t.description, t.amount]),
      [
        ['Stream Co', '-9.99'],
        ['Café refund', '25.00'],
      ]
    );
  });
  test('decodes Windows-1252 OFX 1.x files', () => {
    const bytes = new TextEncoder().encode(OFX1.replace('EURO STYLE', 'CAF_'));
    bytes[bytes.indexOf(0x5f)] = 0xe9; // é in Windows-1252, invalid as UTF-8
    assert.ok(parseOFX(decodeOFX(bytes)).transactions.some((t) => t.description === 'CAFé'));
  });
  test('refuses investment, multi-account and non-OFX files', () => {
    assert.throws(() => parseOFX('Date,Amount\n'), /Not an OFX/);
    assert.throws(
      () => parseOFX(OFX1.replace('<STMTRS>', '<INVSTMTRS><STMTRS>')),
      /Investment statements/
    );
    const two = OFX2.replace(
      '</CCSTMTTRNRS>',
      '</CCSTMTTRNRS><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD</CURDEF><BANKTRANLIST></BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS>'
    );
    assert.throws(() => parseOFX(two), /2 account statements/);
  });
  test('prepareStatement imports OFX with FITID dedupe and currency check', async () => {
    const { w } = ws();
    const bytes = new TextEncoder().encode(OFX1);
    const p = await prepareStatement(w, bytes, 'march.qfx', 'generic', 'chk', {}, undefined);
    assert.equal(p.meta.profile, 'ofx');
    assert.deepEqual(p.ofx.period, { from: '2024-03-01', to: '2024-03-31' });
    const rows = p.preview.rows;
    assert.deepEqual(
      rows.map((r) => r.line),
      [1, 2, 3, 4]
    );
    assert.equal(rows[0].entry.deltaMinor, -4250);
    assert.equal(rows[0].entry.kind, 'expense');
    assert.equal(rows[0].entry.sourceId, 'A1');
    assert.ok(rows[1].error && rows[3].error);
    const good = rows.filter((r) => r.entry).map((r) => r.line);
    commitStatement(w, p, good);
    validate(w);
    assert.equal(w.statements.at(-1).profile, 'ofx');
    w.revision++;
    const again = await prepareStatement(w, bytes, 'march.qfx', 'generic', 'chk', {}, undefined);
    assert.ok(
      again.preview.rows.filter((r) => r.entry).every((r) => r.duplicateReason === 'source-match'),
      'FITIDs already imported are flagged'
    );
    assert.equal(again.priorFiles.length, 1);
    const eur = createAccount(
      w,
      { name: 'Euro', kind: 'checking', currency: 'EUR', openingMinor: 0 },
      'eur'
    );
    await assert.rejects(
      prepareStatement(w, bytes, 'march.ofx', 'generic', eur.id, {}, undefined),
      /in USD but Euro uses EUR/
    );
    // A file without an extension is still recognized by its header.
    const sniffed = await prepareStatement(w, bytes, 'download', 'generic', 'chk', {}, undefined);
    assert.equal(sniffed.meta.profile, 'ofx');
  });
});

describe('import auto-detection', () => {
  test('detectProfile recognises known exports by their header set', () => {
    const p = (h) => detectProfile(h).profile;
    assert.equal(
      p(['Details', 'Posting Date', 'Description', 'Amount', 'Type', 'Balance', 'Check or Slip #']),
      'chase-checking'
    );
    assert.equal(
      p(['Transaction Date', 'Post Date', 'Description', 'Category', 'Type', 'Amount', 'Memo']),
      'chase-card'
    );
    assert.equal(p(['Date', 'Description', 'Amount', 'Running Bal.']), 'bofa-checking');
    assert.equal(p(['Posted Date', 'Reference Number', 'Payee', 'Address', 'Amount']), 'bofa-card');
    assert.equal(
      p([
        'Date',
        'Description',
        'Original Description',
        'Amount',
        'Transaction Type',
        'Category',
        'Account Name',
      ]),
      'mint'
    );
    assert.equal(
      p([
        'Activity Date',
        'Process Date',
        'Settle Date',
        'Account Type',
        'Instrument',
        'Description',
        'Trans Code',
        'Quantity',
        'Price',
        'Amount',
        'Suppressed',
      ]),
      'robinhood',
      'extra columns in newer exports still match'
    );
    // New bank presets
    assert.equal(
      p(['Date', 'Amount', 'Asterisk', 'Check Number', 'Description']),
      'wellsfargo-checking'
    );
    assert.equal(p(['Date', 'Description', 'Credit', 'Debit']), 'wellsfargo-card');
    assert.equal(
      p(['Date', 'Type', 'Check #', 'Description', 'Withdrawal', 'Deposit', 'RunningBalance']),
      'schwab-checking'
    );
    assert.equal(
      p(['Date', 'Action', 'Symbol', 'Description', 'Quantity', 'Price', 'Amount']),
      'schwab-brokerage'
    );
    assert.equal(p(['Date', 'Transaction', 'Name', 'Memo', 'Amount']), 'fidelity'); // also matches US Bank export format
    assert.equal(
      p(['Transaction Date', 'Posted Date', 'Description', 'Debit', 'Credit']),
      'capitalone-checking'
    );
    assert.equal(
      p([
        'Transaction Date',
        'Posted Date',
        'Card No.',
        'Description',
        'Category',
        'Debit',
        'Credit',
      ]),
      'capitalone-card'
    );
    assert.equal(p(['Date', 'Time', 'Amount', 'Type', 'Description']), 'ally-checking');
    assert.equal(
      p(['Date', 'Description', 'Original Description', 'Category', 'Amount', 'Status']),
      'usaa'
    );
    assert.equal(p(['Status', 'Date', 'Description', 'Debit', 'Credit']), 'citibank');
    assert.equal(p(['Date', 'Description', 'Withdrawals', 'Deposits', 'Balance']), 'pnc');
    assert.equal(p(['Date', 'Description', 'Amount']), 'generic');
    assert.equal(
      p([' DATE ', 'description', 'AMOUNT', 'running  bal.']),
      'bofa-checking',
      'case and spacing ignored'
    );
  });
  test('suggestImport reads the date format from the values', () => {
    const fmt = (dates) => {
      const s = suggestImport([
        ['Date', 'Description', 'Amount'],
        ...dates.map((d) => [d, 'x', '-1']),
      ]);
      return [s.mapping.dateFormat, s.datesCertain];
    };
    assert.deepEqual(fmt(['2024-01-05', '2024-01-06']), ['iso', true]);
    assert.deepEqual(fmt(['01/05/2024', '01/25/2024']), ['mdy', true]);
    assert.deepEqual(fmt(['25/01/2024', '05/01/2024']), ['dmy', true]);
    assert.deepEqual(
      fmt(['01/05/2024', '02/06/2024']),
      ['mdy', false],
      'ambiguous dates are flagged'
    );
    assert.deepEqual(
      fmt(['2024-01-05', '01/25/2024']),
      ['mdy', false],
      'mixed formats are flagged'
    );
    const generic = suggestImport([
      ['Booking Date', 'Payee', 'Debit', 'Credit'],
      ['2024-01-05', 'x', '1.00', ''],
    ]);
    assert.deepEqual(
      [
        generic.profile,
        generic.mapping.date,
        generic.mapping.description,
        generic.mapping.debit,
        generic.mapping.credit,
      ],
      ['generic', 'Booking Date', 'Payee', 'Debit', 'Credit']
    );
  });
  test('Robinhood: readable categories, trades flagged, multi-line descriptions and footer handled', async () => {
    const { w } = ws();
    const csv = [
      '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
      '"1/16/2024","1/16/2024","1/18/2024","AAPL","Apple',
      'CUSIP: 037833100","Buy","2","$185.00","($370.00)"',
      '"1/12/2024","1/12/2024","1/12/2024","","ACH Deposit","ACH","","","$1,000.00"',
      '"1/10/2024","1/10/2024","1/10/2024","MSFT","Cash Div: R/D 2024-01-01 P/D 2024-01-10","CDIV","","","$7.50"',
      '"1/9/2024","1/9/2024","1/9/2024","","Interest Payment","INT","","","$0.42"',
      '"1/8/2024","1/8/2024","1/8/2024","TSLA","Stock split","SPL","2","",""',
      '',
      '"","","","","","","","","","The data provided is for informational purposes only."',
    ].join('\n');
    const rows = parseCSV(csv);
    const s = suggestImport(rows);
    assert.equal(s.profile, 'robinhood');
    assert.deepEqual(
      [s.mapping.date, s.mapping.category, s.mapping.dateFormat],
      ['Activity Date', 'Trans Code', 'mdy']
    );
    const p = await prepareStatement(
      w,
      new TextEncoder().encode(csv),
      'rh.csv',
      'robinhood',
      'chk',
      s.mapping,
      undefined
    );
    const r = p.preview.rows;
    assert.equal(r.length, 5, 'disclaimer footer dropped');
    assert.deepEqual(
      r
        .filter((x) => x.entry)
        .map((x) => [x.entry.description, x.entry.category, x.entry.deltaMinor, !!x.trade]),
      [
        ['Apple · CUSIP: 037833100', 'Investments', -37000, true],
        ['ACH Deposit', 'Bank transfer', 100000, false],
        ['Cash Div: R/D 2024-01-01 P/D 2024-01-10', 'Dividends', 750, false],
        ['Interest Payment', 'Interest', 42, false],
      ]
    );
    assert.match(r[4].error, /No amount on this row/);
  });
});

// Synthetic pdf.js pages: each line is [y, [x, text], [x, text], ...]; words are ~5 units per character.
const pdfPage = (...lines) => ({
  items: lines.flatMap(([y, ...cells]) =>
    cells.map(([x, str]) => ({ str, x, y, w: str.length * 5, h: 10 }))
  ),
});
const rows = (r) => r.transactions.map((t) => [t.date, t.description, t.amount, t.sign]);

describe('PDF / OCR statement text', () => {
  test('money tokens need two decimals and read signs and CR/DR markers', () => {
    assert.deepEqual(money('$1,234.56'), {
      value: '1234.56',
      negative: false,
      credit: false,
      debit: false,
    });
    assert.equal(money('(12.00)').negative, true);
    assert.equal(money('12.00-').negative, true);
    assert.equal(money('12.00CR').credit, true);
    for (const bad of ['12', '12.5', '1,23.45', '(12.00', '2024', '01/05'])
      assert.equal(money(bad), undefined, bad);
  });
  test('statement periods: numeric, named, and across a year end', () => {
    assert.deepEqual(findPeriod('Statement period 01/01/2024 - 01/31/2024'), {
      from: '2024-01-01',
      to: '2024-01-31',
    });
    assert.deepEqual(findPeriod('January 1, 2024 through January 31, 2024'), {
      from: '2024-01-01',
      to: '2024-01-31',
    });
    assert.deepEqual(findPeriod('Dec 15 - Jan 14, 2025'), { from: '2024-12-15', to: '2025-01-14' });
    assert.equal(findPeriod('no dates here'), undefined);
  });
  test('column layout: withdrawals, deposits and balance columns decide the sign', () => {
    const r = parseStatement([
      pdfPage(
        [10, [20, 'Statement period January 1, 2024 through January 31, 2024']],
        [
          40,
          [20, 'Date'],
          [80, 'Description'],
          [300, 'Withdrawals'],
          [380, 'Deposits'],
          [460, 'Balance'],
        ],
        [60, [20, '01/02'], [80, 'Beginning balance'], [460, '1,000.00']],
        [80, [20, '01/03'], [80, 'CORNER CAFE #12'], [305, '4.50'], [460, '995.50']],
        [100, [20, '01/15'], [80, 'PAYROLL ACME INC'], [385, '2,000.00'], [460, '2,995.50']],
        [120, [20, '01/31'], [80, 'Ending balance'], [460, '2,995.50']],
        [140, [20, 'Total withdrawals'], [305, '4.50']]
      ),
    ]);
    assert.deepEqual(r.period, { from: '2024-01-01', to: '2024-01-31' });
    assert.deepEqual(rows(r), [
      ['2024-01-03', 'CORNER CAFE #12', '-4.50', 'column'],
      ['2024-01-15', 'PAYROLL ACME INC', '2000.00', 'column'],
    ]);
  });
  test('running balance decides the sign when there are no column headers', () => {
    const r = parseStatement([
      pdfPage(
        [10, [20, 'Account activity 03/01/2024 - 03/31/2024']],
        [30, [20, 'Beginning balance'], [400, '500.00']],
        [50, [20, '03/04/2024'], [80, 'Grocery Mart'], [330, '45.10'], [400, '454.90']],
        [70, [20, '03/09/2024'], [80, 'Refund from Shop'], [330, '10.00'], [400, '464.90']]
      ),
    ]);
    assert.deepEqual(rows(r), [
      ['2024-03-04', 'Grocery Mart', '-45.10', 'balance'],
      ['2024-03-09', 'Refund from Shop', '10.00', 'balance'],
    ]);
  });
  test('credit card: section headings and printed positive purchases', () => {
    const r = parseStatement(
      [
        pdfPage(
          [10, [20, 'Opening/Closing Date Dec 15 - Jan 14, 2025']],
          [30, [20, 'Payments and Other Credits']],
          [50, [20, 'Dec 20'], [80, 'PAYMENT THANK YOU'], [400, '-250.00']],
          [70, [20, 'Purchases']],
          [90, [20, 'Dec 28'], [80, 'BOOK STORE'], [400, '23.99']],
          [110, [20, 'Jan 3'], [80, 'GAS STATION 55'], [400, '40.00']]
        ),
      ],
      { liability: true }
    );
    assert.deepEqual(rows(r), [
      ['2024-12-20', 'PAYMENT THANK YOU', '250.00', 'sign'],
      ['2024-12-28', 'BOOK STORE', '-23.99', 'section'],
      ['2025-01-03', 'GAS STATION 55', '-40.00', 'section'],
    ]);
  });
  test('two dates, CR markers, guesses, day-first dates and missing years', () => {
    const r = parseStatement(
      [
        pdfPage(
          [10, [20, 'Period 01/02/2024 - 29/02/2024']],
          [
            30,
            [20, '05/02/2024'],
            [80, '06/02/2024'],
            [140, 'Interest'],
            [400, '1.25'],
            [440, 'CR'],
          ],
          [50, [20, '10/02/2024'], [80, 'Mystery'], [400, '9.99']]
        ),
      ],
      { dateOrder: 'dmy' }
    );
    assert.deepEqual(rows(r), [
      ['2024-02-05', 'Interest', '1.25', 'marker'],
      ['2024-02-10', 'Mystery', '-9.99', 'guess'],
    ]);
    const noYear = parseStatement([pdfPage([10, [20, '01/05'], [80, 'Coffee'], [400, '3.00']])]);
    assert.match(noYear.transactions[0].error, /Year not shown/);
    const given = parseStatement([pdfPage([10, [20, '01/05'], [80, 'Coffee'], [400, '3.00']])], {
      period: { from: '2024-01-01', to: '2024-01-31' },
    });
    assert.equal(given.transactions[0].date, '2024-01-05');
  });
  test('OCR lines carry confidence; unrecognised layouts are refused', () => {
    const r = parseStatement([
      {
        lines: [
          { y: 5, tokens: [{ t: '01/01/2024-01/31/2024', x0: 0, x1: 100, conf: 95 }] },
          {
            y: 10,
            tokens: [
              { t: '01/05/2024', x0: 0, x1: 50, conf: 96 },
              { t: 'Bakery', x0: 60, x1: 100, conf: 90 },
              { t: '(3.20)', x0: 300, x1: 330, conf: 62 },
            ],
          },
        ],
      },
    ]);
    assert.equal(r.transactions[0].amount, '-3.20');
    assert.equal(r.transactions[0].lowConfidence, true);
    assert.throws(
      () => parseStatement([pdfPage([10, [20, 'Thank you for banking with us']])]),
      /No transactions found/
    );
  });
  test('balance tables are not transactions; card payment sections are money in', () => {
    const r = parseStatement([
      pdfPage(
        [10, [20, 'for January 1, 2024 to January 31, 2024']],
        [30, [20, 'Withdrawals and other subtractions']],
        [50, [20, '01/03/24'], [80, 'CORNER CAFE'], [400, '-4.50']],
        [70, [20, 'Daily ledger balances']],
        [90, [20, 'Date'], [80, 'Balance ($)'], [200, 'Date'], [260, 'Balance ($)']],
        [110, [20, '01/01'], [80, '1,000.00'], [200, '01/15'], [260, '2,934.25']],
        [130, [20, '01/03'], [80, 'Closing'], [260, '995.50']]
      ),
    ]);
    assert.deepEqual(rows(r), [['2024-01-03', 'CORNER CAFE', '-4.50', 'sign']]);
    assert.equal(r.skipped, 2);
    const bare = parseStatement([
      pdfPage(
        [10, [20, '01/01/2024'], [80, '1,000.00'], [200, '01/15'], [260, '2,934.25']],
        [30, [20, '01/02/2024'], [80, 'Shop'], [260, '5.00']]
      ),
    ]);
    assert.equal(
      bare.transactions.length,
      1,
      'rows without words are skipped even with no heading'
    );
    const card = parseStatement(
      [
        pdfPage(
          [10, [20, 'Opening/Closing Date 12/15/23 - 01/14/24']],
          [30, [20, 'Payments']],
          [50, [20, '12/28'], [80, 'AUTOMATIC PAYMENT'], [400, '412.10']],
          [70, [20, 'Fees charged']],
          [90, [20, '01/02'], [80, 'LATE FEE'], [400, '25.00']]
        ),
      ],
      { liability: true }
    );
    assert.deepEqual(rows(card), [
      ['2023-12-28', 'AUTOMATIC PAYMENT', '412.10', 'section'],
      ['2024-01-02', 'LATE FEE', '-25.00', 'section'],
    ]);
  });
  test('prepareDocument flags guessed signs and dedupes against the ledger', async () => {
    const { w } = ws();
    const pages = [
      pdfPage(
        [10, [20, 'Statement 01/01/2024 - 01/31/2024']],
        [30, [20, 'Date'], [80, 'Description'], [300, 'Withdrawals'], [380, 'Deposits']],
        [50, [20, '01/03'], [80, 'Cafe'], [305, '4.50']],
        [70, [20, 'Notes']],
        [90, [20, '01/09'], [80, 'Unknown'], [600, '7.00']]
      ),
    ];
    const bytes = new TextEncoder().encode('%PDF-1.7 synthetic');
    const p = await prepareDocument(w, bytes, 'jan.pdf', 'chk', { pages, method: 'text' });
    assert.equal(p.meta.profile, 'pdf');
    assert.equal(p.preview.rows[0].entry.deltaMinor, -450);
    assert.ok(p.preview.rows.every((r) => r.entry));
    commitStatement(w, p, [p.preview.rows[0].line]);
    validate(w);
    w.revision++;
    const again = await prepareDocument(w, bytes, 'jan.pdf', 'chk', { pages, method: 'text' });
    assert.equal(again.preview.rows[0].duplicate, true);
    assert.equal(again.priorFiles.length, 1);
  });
});

describe('remembered destination account', () => {
  const csv = (d) => new TextEncoder().encode(`Date,Description,Amount\n${d},Thing,-1.00\n`);
  const map = {
    date: 'Date',
    description: 'Description',
    amount: 'Amount',
    dateFormat: 'iso',
    positive: 'income',
  };
  const importCsv = async (w, name, accountId, date) => {
    const p = await prepareStatement(w, csv(date), name, 'generic', accountId, map, undefined);
    commitStatement(w, p, [2]);
    w.revision++;
  };
  test('fileNameKey ignores dates, months and copy numbers but keeps account endings', () => {
    assert.equal(fileNameKey('Chase1234_Activity_20240131.CSV'), 'chase1234-activity.csv');
    assert.notEqual(
      fileNameKey('Chase1234_Activity_20240131.CSV'),
      fileNameKey('Chase5678_Activity_20240131.CSV')
    );
    assert.equal(
      fileNameKey('SoFi Checking Jan 2024.csv'),
      fileNameKey('SoFi Checking February 2025 (2).csv')
    );
  });
  test('file-name history suggests the account; generic names and conflicts do not', async () => {
    const { w } = ws();
    assert.equal(
      suggestAccount(w, { fileName: 'SoFi Checking Jan 2024.csv' }),
      undefined,
      'no history yet'
    );
    await importCsv(w, 'SoFi Checking Jan 2024.csv', 'chk', '2024-01-05');
    assert.deepEqual(suggestAccount(w, { fileName: 'SoFi Checking Feb 2024.csv' }), {
      accountId: 'chk',
      reason: 'file-name',
    });
    assert.equal(suggestAccount(w, { fileName: 'SoFi Savings Feb 2024.csv' }), undefined);
    await importCsv(w, 'transactions.csv', 'chk', '2024-01-06');
    assert.equal(
      suggestAccount(w, { fileName: 'transactions (3).csv' }),
      undefined,
      'generic names are never trusted'
    );
    await importCsv(w, 'SoFi Checking Mar 2024.csv', 'sav', '2024-03-05');
    assert.equal(
      suggestAccount(w, { fileName: 'SoFi Checking Apr 2024.csv' }),
      undefined,
      'history disagrees'
    );
  });
  test('rolled-back imports and archived accounts are ignored', async () => {
    const { w } = ws();
    await importCsv(w, 'Credit Union Export 2024-01.csv', 'chk', '2024-01-05');
    assert.ok(suggestAccount(w, { fileName: 'Credit Union Export 2024-02.csv' }));
    undoStatement(w, w.statements[0].id);
    assert.equal(suggestAccount(w, { fileName: 'Credit Union Export 2024-02.csv' }), undefined);
    await importCsv(w, 'Credit Union Export 2024-03.csv', 'sav', '2024-03-05');
    w.accounts.find((a) => a.id === 'sav').archived = true;
    assert.equal(suggestAccount(w, { fileName: 'Credit Union Export 2024-04.csv' }), undefined);
  });
  test('a confirmed column mapping is remembered for the same header row', async () => {
    const { w } = ws();
    const text = 'Posted,Details,Money Out,Money In\n05/01/2024,Shop,3.00,\n';
    const mapping = {
      date: 'Posted',
      description: 'Details',
      debit: 'Money Out',
      credit: 'Money In',
      dateFormat: 'dmy',
      positive: 'income',
    };
    assert.equal(rememberedLayout(w, ['Posted', 'Details', 'Money Out', 'Money In']), undefined);
    assert.throws(
      () => suggestImport(parseCSV(text), w),
      /No matching column/,
      'unknown columns cannot be guessed'
    );
    const p = await prepareStatement(
      w,
      new TextEncoder().encode(text),
      'bank.csv',
      'generic',
      'chk',
      mapping,
      undefined
    );
    assert.equal(p.preview.rows[0].entry.date, '2024-01-05');
    commitStatement(w, p, [2]);
    validate(w);
    w.revision++;
    // Next month: same columns in a different letter case. The user's choices come back, day-first dates included.
    const next = suggestImport(
      parseCSV('POSTED,details,Money  Out,Money In\n06/02/2024,Cafe,4.00,\n'),
      w
    );
    assert.deepEqual(
      [
        next.remembered,
        next.datesCertain,
        next.mapping.date,
        next.mapping.debit,
        next.mapping.dateFormat,
      ],
      [true, true, 'POSTED', 'Money  Out', 'dmy']
    );
    assert.throws(
      () => suggestImport(parseCSV('Posted,Details,Amount\n06/02/2024,Cafe,4.00\n'), w),
      /No matching column/,
      'a different header row is a different layout'
    );
    undoStatement(w, w.statements[0].id);
    assert.equal(
      rememberedLayout(w, ['Posted', 'Details', 'Money Out', 'Money In']),
      undefined,
      'rolled-back imports teach nothing'
    );
    w.statements[0].layout.mapping.dateFormat = 'ymd';
    assert.throws(() => validate(w), /Invalid remembered layout/);
  });
  test('OFX files are matched by the bank account number, not the file name', async () => {
    const { w } = ws();
    const p = await prepareStatement(
      w,
      new TextEncoder().encode(OFX1),
      'download.qfx',
      'generic',
      'sav',
      {},
      undefined
    );
    assert.equal(p.meta.sourceAccount, '2333');
    commitStatement(w, p, [1]);
    validate(w);
    w.revision++;
    assert.deepEqual(
      suggestAccount(w, { fileName: 'anything.qfx', sourceAccount: '2333', currency: 'USD' }),
      {
        accountId: 'sav',
        reason: 'account-number',
      }
    );
    assert.equal(
      suggestAccount(w, { fileName: 'download.qfx', sourceAccount: '9999', currency: 'USD' }),
      undefined
    );
    assert.equal(
      suggestAccount(w, { fileName: 'anything.qfx', sourceAccount: '2333', currency: 'EUR' }),
      undefined
    );
    w.statements[0].sourceAccount = '12345';
    assert.throws(() => validate(w), /Invalid source account/);
  });
});

describe('one-button import plan', () => {
  const enc = (t) => new TextEncoder().encode(t);
  const ofx = (rows) =>
    [
      'OFXHEADER:100',
      'DATA:OFXSGML',
      '',
      '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD',
      '<BANKACCTFROM><ACCTID>000111222333</BANKACCTFROM><BANKTRANLIST>',
      ...rows.map(
        ([id, day, amt, name]) =>
          `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>202404${day}<TRNAMT>${amt}<FITID>${id}<NAME>${name}</STMTTRN>`
      ),
      '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
    ].join('\r\n');
  const commit = async (w, bytes, name, profile, accountId, mapping, lines) => {
    const p = await prepareStatement(w, bytes, name, profile, accountId, mapping, undefined);
    commitStatement(w, p, lines ?? p.preview.rows.filter((r) => r.entry).map((r) => r.line));
    validate(w);
    w.revision++;
  };
  test('OFX: ready once the bank account is known; rows already in the ledger are left out', async () => {
    const { w } = ws();
    const april = enc(
      ofx([
        ['B1', '02', '-5.00', 'CAFE'],
        ['B2', '03', '-9.00', 'BOOKS'],
      ])
    );
    const first = await planImport(w, april, 'april.qfx');
    assert.equal(first.ready, false);
    assert.match(first.reason, /destination account once/);
    await commit(w, april, 'april.qfx', 'generic', 'chk', {});
    // The next download overlaps the last one by a transaction.
    const next = enc(
      ofx([
        ['B2', '03', '-9.00', 'BOOKS'],
        ['B3', '09', '-7.25', 'LUNCH'],
        ['B4', '10', '1200.00', 'PAYROLL'],
      ])
    );
    const plan = await planImport(w, next, 'whatever (2).qfx');
    assert.deepEqual(
      [plan.ready, plan.accountId, plan.lines, plan.duplicates],
      [true, 'chk', [2, 3], 1]
    );
    const before = w.entries.length;
    commitStatement(w, plan.prepared, plan.lines);
    validate(w);
    assert.equal(w.entries.length, before + 2);
    w.revision++;
    const again = await planImport(w, next, 'whatever (2).qfx');
    assert.deepEqual(
      [again.ready, again.lines, again.duplicates],
      [true, [], 3],
      'nothing new the second time'
    );
  });
  const chase = (rows) =>
    enc(
      'Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #\n' +
        rows.map(([d, n, a]) => `DEBIT,${d},${n},${a},ACH_DEBIT,100.00,`).join('\n') +
        '\n'
    );
  const plain = (rows) =>
    enc('Date,Description,Amount\n' + rows.map((r) => r.join(',')).join('\n') + '\n');
  const signed = (dateFormat, positive) => ({
    date: 'Date',
    description: 'Description',
    amount: 'Amount',
    dateFormat,
    positive,
  });
  test('anything unclear is sent to review with the reason', async () => {
    const { w } = ws();
    await commit(w, enc(OFX1), 'bank.ofx', 'generic', 'chk', {}, [1]);
    assert.match(
      (await planImport(w, enc(OFX1), 'bank.ofx')).reason,
      /row needs a look|rows need a look/
    );
    assert.match((await planImport(w, enc('%PDF-1.7'), 'statement.pdf')).reason, /always reviewed/);
    const jan = chase([['01/15/2024', 'POWER CO', '-60.00']]);
    assert.match(
      (await planImport(w, jan, 'Chase1234_Activity_20240131.CSV')).reason,
      /destination account once/
    );
    const s = suggestImport(parseCSV(new TextDecoder().decode(jan)), w);
    await commit(w, jan, 'Chase1234_Activity_20240131.CSV', s.profile, 'sav', s.mapping);
    const feb = await planImport(
      w,
      chase([
        ['02/15/2024', 'POWER CO', '-61.00'],
        ['02/20/2024', 'WATER', '-20.00'],
      ]),
      'Chase1234_Activity_20240229.CSV'
    );
    assert.deepEqual([feb.ready, feb.accountId, feb.lines], [true, 'sav', [2, 3]]);
    // Day/month order was confirmed for this account on the first import, so it is no longer a guess.
    const later = await planImport(
      w,
      chase([['03/04/2024', 'GAS', '-30.00']]),
      'Chase1234_Activity_20240430.CSV'
    );
    assert.equal(later.ready, true);
    assert.equal(later.prepared.preview.rows[0].entry.date, '2024-03-04');
    // A known account but columns nobody confirmed for it.
    assert.match(
      (
        await planImport(
          w,
          enc('Posted,Details,Value\n01/02/2024,X,1\n'),
          'Chase1234_Activity_20240531.CSV'
        )
      ).reason,
      /Check the columns once/
    );
  });
  test('identical rows always go to a person, even when one is already in the ledger', async () => {
    const { w } = ws();
    await commit(
      w,
      plain([['2024-03-01', 'METRO FARE', '-2.75']]),
      'Harbor CU Checking Mar 2024.csv',
      'generic',
      'chk',
      signed('iso', 'income')
    );
    const twoNew = await planImport(
      w,
      plain([
        ['2024-04-02', 'COFFEE', '-4.00'],
        ['2024-04-02', 'COFFEE', '-4.00'],
      ]),
      'Harbor CU Checking Apr 2024.csv'
    );
    assert.equal(twoNew.ready, false);
    assert.match(twoNew.reason, /look identical/);
    // The ledger has one fare; the overlapping file has two. The second may be a real second ride.
    const oneKnown = await planImport(
      w,
      plain([
        ['2024-03-01', 'METRO FARE', '-2.75'],
        ['2024-03-01', 'METRO FARE', '-2.75'],
      ]),
      'Harbor CU Checking Apr 2024.csv'
    );
    assert.equal(oneKnown.ready, false);
    assert.match(oneKnown.reason, /look identical/);
  });
  test('a transaction renamed after import is not imported again by one button', async () => {
    const { w } = ws();
    await commit(
      w,
      plain([['2024-03-01', 'SQ *CORNER CAFE 0423', '-4.50']]),
      'Harbor CU Checking Mar 2024.csv',
      'generic',
      'chk',
      signed('iso', 'income')
    );
    w.entries.at(-1).description = 'Coffee with Sam';
    const plan = await planImport(
      w,
      plain([
        ['2024-03-01', 'SQ *CORNER CAFE 0423', '-4.50'],
        ['2024-04-01', 'RENT', '-900.00'],
      ]),
      'Harbor CU Checking Apr 2024.csv'
    );
    assert.equal(plan.ready, false);
    assert.match(plan.reason, /date and amount of a transaction you already have/);
  });
  test('a layout is reused only for the account it was confirmed for', async () => {
    const { w } = ws();
    // Two banks, the same header row, opposite conventions.
    await commit(
      w,
      plain([['01/15/2024', 'RENT', '-1000.00']]),
      'Harbor CU Checking Jan 2024.csv',
      'generic',
      'chk',
      signed('mdy', 'income')
    );
    await commit(
      w,
      plain([['20/01/2024', 'BOOKS', '30.00']]),
      'Island Card Jan 2024.csv',
      'generic',
      'sav',
      signed('dmy', 'expense')
    );
    const plan = await planImport(
      w,
      plain([['11/05/2024', 'RENT', '-1000.00']]),
      'Harbor CU Checking Nov 2024.csv'
    );
    assert.equal(plan.ready, true);
    const e = plan.prepared.preview.rows[0].entry;
    assert.deepEqual(
      [e.accountId, e.date, e.kind, e.deltaMinor],
      ['chk', '2024-11-05', 'expense', -100000]
    );
    const headers = ['Date', 'Description', 'Amount'];
    assert.equal(rememberedLayout(w, headers, 'sav').mapping.dateFormat, 'dmy');
    assert.equal(
      rememberedLayout(w, headers),
      undefined,
      'without an account, disagreeing history gives no layout'
    );
    assert.equal(
      rememberedLayout(w, ['Date', 'Description', 'Amount', 'AMOUNT']),
      undefined,
      'columns that differ only by case are never remembered'
    );
  });
  test('file names of different accounts do not share a key', async () => {
    assert.notEqual(
      fileNameKey('Chase2019_Activity_20240131.CSV'),
      fileNameKey('Chase2023_Activity_20240131.CSV')
    );
    assert.notEqual(fileNameKey('amex-12345.csv'), fileNameKey('amex-67890.csv'));
    assert.equal(
      fileNameKey('Chase2019_Activity_20240131.CSV'),
      fileNameKey('Chase2019_Activity_20240229 (1).CSV')
    );
    assert.equal(fileNameKey('statement-2024-01-31.csv'), fileNameKey('statement-2025-02-28.csv'));
  });
});

describe('investments', () => {
  const trade = (w, side, date, symbol, qty, amountMinor, accountId = 'chk') =>
    addTrade(w, { accountId, date, side, symbol, quantity: qty, amountMinor });
  test('quantities and prices are exact decimals', () => {
    assert.equal(quantity('1.5'), 150000000);
    assert.equal(quantity('0.00000001'), 1);
    assert.equal(quantityText(quantity('12.340')), '12.34');
    assert.equal(price('101.2345'), 101234500);
    assert.equal(valueOf(quantity('1.5'), price('100.01'), 'USD'), 15002); // 150.015 rounds half up
    assert.equal(valueOf(quantity('3'), price('1200'), 'JPY'), 3600);
    for (const bad of ['0', '-1', '1e3', '1.123456789', 'abc', ''])
      assert.throws(() => quantity(bad), /quantity/i, bad);
  });
  test('average cost, realised and unrealised gain', () => {
    const { w } = ws();
    trade(w, 'buy', '2024-01-10', 'vti', '10', 200000); // 10 @ 200.00
    trade(w, 'buy', '2024-02-10', 'VTI', '10', 240000); // 10 @ 240.00 → avg 220.00
    let [h] = holdings(w);
    assert.deepEqual(
      [h.symbol, h.qty, h.costMinor, h.realizedMinor],
      ['VTI', 2000000000, 440000, 0]
    );
    assert.deepEqual(
      [h.price.source, h.valueMinor, h.unrealizedMinor],
      ['last-trade', 480000, 40000]
    );
    trade(w, 'sell', '2024-03-10', 'VTI', '5', 125000); // 5 @ 250.00; cost out 5 × 220.00
    [h] = holdings(w);
    assert.deepEqual([h.qty, h.costMinor, h.realizedMinor], [1500000000, 330000, 15000]);
    setPrice(w, { symbol: 'vti', currency: 'USD', date: '2024-03-31', price: '260' });
    [h] = holdings(w);
    assert.deepEqual([h.price.source, h.valueMinor, h.unrealizedMinor], ['quote', 390000, 60000]);
    const t = investmentTotals(w).get('USD');
    assert.deepEqual(
      [t.costMinor, t.valueMinor, t.unrealizedMinor, t.realizedMinor, t.positions, t.quoted],
      [330000, 390000, 60000, 15000, 1, true]
    );
    validate(w);
    // Selling everything leaves no cost behind, whatever the rounding on the way.
    trade(w, 'sell', '2024-04-01', 'VTI', '15', 400000);
    [h] = holdings(w);
    assert.deepEqual([h.qty, h.costMinor, h.realizedMinor, h.valueMinor], [0, 0, 85000, 0]);
  });
  test('refuses what it cannot account for', () => {
    const { w, sav } = ws();
    trade(w, 'buy', '2024-01-10', 'ABC', '1', 1000);
    assert.throws(() => trade(w, 'buy', '2024-01-10', 'ABC', '1', 1000), /already recorded/);
    assert.throws(() => trade(w, 'sell', '2024-01-11', 'ABC', '2', 3000), /You held 1 ABC/);
    assert.throws(() => trade(w, 'sell', '2024-01-11', 'ABC', '1', 3000, sav.id), /You held 0 ABC/);
    assert.throws(() => trade(w, 'buy', '2024-01-11', 'not a symbol!', '1', 1), /ticker symbol/);
    const t = trade(w, 'buy', '2024-01-12', 'XYZ', '2', 500);
    removeTrade(w, t.id);
    assert.equal(holdings(w).length, 1);
    w.investments.trades[0].currency = 'EUR';
    assert.throws(() => validate(w), /Trade account or currency mismatch/);
  });
  test('Robinhood export: trades become holdings, overlap is not doubled, rollback removes them', async () => {
    const { w } = ws();
    const file = (rows) =>
      new TextEncoder().encode(
        'Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n' +
          rows.join('\n') +
          '\n'
      );
    const jan = file([
      '1/5/2024,1/5/2024,1/5/2024,,ACH Deposit,ACH,,,$500.00',
      '1/8/2024,1/8/2024,1/10/2024,VTI,Vanguard Total Stock Market,Buy,1.5,$200.00,($300.00)',
      '1/20/2024,1/20/2024,1/22/2024,VTI,Vanguard Total Stock Market,Sell,0.5,$220.00,$110.00',
      '1/25/2024,1/25/2024,1/25/2024,VTI,Cash Div,CDIV,,,$1.20',
    ]);
    const s = suggestImport(parseCSV(new TextDecoder().decode(jan)), w);
    assert.equal(s.profile, 'robinhood');
    const p = await prepareStatement(
      w,
      jan,
      'robinhood jan.csv',
      s.profile,
      'chk',
      s.mapping,
      undefined
    );
    const trades = p.preview.rows.filter((r) => r.trade);
    assert.deepEqual(
      trades.map((r) => [r.trade.symbol, r.trade.side, r.trade.qty, r.trade.amountMinor]),
      [
        ['VTI', 'buy', 150000000, 30000],
        ['VTI', 'sell', 50000000, 11000],
      ]
    );
    const cash = p.preview.rows.filter((r) => r.entry && !r.trade).map((r) => r.line);
    const batch = commitStatement(w, p, cash);
    assert.deepEqual([batch.trades, batch.tradesAdded], [2, 2]);
    validate(w);
    w.revision++;
    const [h] = holdings(w);
    assert.deepEqual([h.qty, h.costMinor, h.realizedMinor], [100000000, 20000, 1000]);
    // February's export repeats January's sell.
    const feb = file([
      '1/20/2024,1/20/2024,1/22/2024,VTI,Vanguard Total Stock Market,Sell,0.5,$220.00,$110.00',
      '2/2/2024,2/2/2024,2/2/2024,,Interest Payment,INT,,,$0.40',
    ]);
    const p2 = await prepareStatement(
      w,
      feb,
      'robinhood feb.csv',
      s.profile,
      'chk',
      s.mapping,
      undefined
    );
    const batch2 = commitStatement(
      w,
      p2,
      p2.preview.rows.filter((r) => r.entry && !r.trade && !r.duplicate).map((r) => r.line)
    );
    assert.deepEqual([batch2.trades, batch2.tradesAdded], [1, 0]);
    validate(w);
    undoStatement(w, batch.id);
    validate(w);
    // February still carries the sell, so it stays; January's buy is gone, and the page says so.
    const [left] = holdings(w);
    assert.deepEqual([left.qty, left.incomplete, w.investments.trades.length], [0, true, 1]);
    undoStatement(w, batch2.id);
    validate(w);
    assert.equal(
      holdings(w).length,
      0,
      'rolling back the last import that carried a trade removes it'
    );
  });
  test('identical fills are both kept; a file of only trades imports; deleted cash rows do not strand trades', async () => {
    const { w } = ws();
    const head =
      'Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n';
    const fill = '1/5/2024,1/5/2024,1/5/2024,ACME,Acme Corp,Buy,1,$100.00,($100.00)\n';
    const twice = new TextEncoder().encode(head + fill + fill);
    const s = suggestImport(parseCSV(new TextDecoder().decode(twice)), w);
    const p = await prepareStatement(w, twice, 'rh a.csv', s.profile, 'chk', s.mapping, undefined);
    const a = commitStatement(w, p, []); // nothing but trades: no cash row is needed
    assert.deepEqual([a.selected, a.trades, a.tradesAdded], [0, 2, 2]);
    validate(w);
    w.revision++;
    assert.equal(holdings(w)[0].qty, 200000000, 'two identical fills are two trades');
    // The same file again adds nothing; rolling the first import back leaves what the second carries.
    const again = new TextEncoder().encode(
      head + fill + fill + '1/9/2024,1/9/2024,1/9/2024,,Deposit,ACH,,,$50.00\n'
    );
    const p2 = await prepareStatement(w, again, 'rh b.csv', s.profile, 'chk', s.mapping, undefined);
    const b = commitStatement(w, p2, [4]);
    assert.equal(b.tradesAdded, 0);
    validate(w);
    w.revision++;
    undoStatement(w, a.id);
    validate(w);
    assert.equal(holdings(w)[0].qty, 200000000);
    // The user deletes the cash row by hand, then rolls the import back: the trades must still go.
    removeEntries(
      w,
      w.entries.filter((e) => e.batchId === b.id).map((e) => e.id)
    );
    undoStatement(w, b.id);
    validate(w);
    assert.equal(holdings(w).length, 0);
  });
  test('a sell is checked against what was held on its date; impossible numbers are refused clearly', () => {
    const { w } = ws();
    trade(w, 'buy', '2024-06-01', 'ABC', '10', 100000);
    assert.throws(
      () => trade(w, 'sell', '2024-05-01', 'ABC', '5', 60000),
      /You held 0 ABC in this account on 2024-05-01/
    );
    trade(w, 'sell', '2024-06-02', 'ABC', '5', 60000);
    assert.throws(
      () => trade(w, 'buy', '2024-06-03', 'TINY', '0.00000001', 1000000),
      /too far apart/
    );
    assert.equal(w.investments.trades.length, 2, 'a refused trade is not left behind');
    validate(w);
  });
});

describe('Excel (.xlsx) import', () => {
  const styles =
    '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00"/></numFmts>' +
    '<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>';
  const sheet =
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
    '<row r="2"><c r="A2" s="1"><v>45356</v></c><c r="B2" t="s"><v>3</v></c><c r="C2" s="3"><v>-19.989999999999998</v></c></row>' +
    '<row r="3"><c r="A3" s="2"><v>45366.75</v></c><c r="B3" t="inlineStr"><is><t>Pay &amp; "bonus"</t></is></c><c r="C3"><v>1500</v></c></row>' +
    '<row r="4"></row>' +
    '<row r="5"><c r="A5" s="1"><v>45370</v></c><c r="C5" t="str"><f>C2*2</f><v>-39.98</v></c></row>';
  const shared = ['Date', 'Description', 'Amount', 'Hardware &lt;store&gt;'];
  test('reads the first sheet: shared and inline text, dates by cell format, saved formula values', async () => {
    for (const store of [false, true]) {
      const bytes = makeXLSX(sheet, { shared, styles, store });
      assert.ok(isXLSX('March.XLSX', bytes));
      assert.deepEqual(await readXLSX(bytes), [
        ['Date', 'Description', 'Amount'],
        ['2024-03-05', 'Hardware <store>', '-19.99'],
        ['2024-03-15', 'Pay & "bonus"', '1500'],
        ['2024-03-19', '', '-39.98'],
      ]);
    }
    assert.equal(
      (
        await readXLSX(makeXLSX('<row><c s="1"><v>43894</v></c></row>', { styles, date1904: true }))
      )[0][0],
      '2024-03-05',
      'the 1904 date system is honoured'
    );
    assert.equal(toCSV([['a "b"', 'c,d']]), '"a ""b""","c,d"\n');
  });
  test('odd cells stay readable: times, early dates, accounting formats, loose XML', async () => {
    const st =
      '<styleSheet><numFmts>' +
      '<numFmt numFmtId="164" formatCode="_-* #,##0.00\\ _D_M_-"/>' +
      '<numFmt numFmtId="165" formatCode="[h]:mm"/>' +
      "<numFmt numFmtId='166' formatCode='yyyy-mm-dd'/>" +
      '</numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="20"/></cellXfs></styleSheet>';
    const one = async (cell, opts = {}) =>
      (
        await readXLSX(makeXLSX(`<row><c><v>1</v></c>${cell}</row>`, { styles: st, ...opts }))
      )[0][1];
    assert.equal(await one('<c s="1"><v>0.5</v></c>'), '0.5', 'a time of day is not a date');
    assert.equal(await one('<c s="1"><v>0</v></c>'), '0');
    assert.equal(await one('<c s="1"><v>1</v></c>'), '1900-01-01');
    assert.equal(await one('<c s="1"><v>59</v></c>'), '1900-02-28');
    assert.equal(await one('<c s="1"><v>61</v></c>'), '1900-03-01');
    assert.equal(
      await one('<c s="2"><v>1234.5</v></c>'),
      '1234.5',
      'accounting format is a number'
    );
    assert.equal(await one('<c s="3"><v>1.5</v></c>'), '1.5', 'elapsed hours are a number');
    assert.equal(await one('<c s="5"><v>0.75</v></c>'), '0.75', 'h:mm is a number');
    assert.equal(await one("<c s='4'><v>45356</v></c>"), '2024-03-05', 'single-quoted attributes');
    assert.equal(await one('<c><v>0x10</v></c>'), '0x10', 'not a plain number, kept as text');
    assert.equal(await one('<c><v>0.0000001</v></c>'), '0.0000001');
    assert.equal(await one('<c><v></v></c><c><v>7</v></c>'), '');
    // String numbers past the end of the shared table read as empty.
    const loose = makeXLSX(
      '<row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c t="s"><v>2</v></c></row>',
      {
        shared: ['a'],
      }
    );
    assert.deepEqual(await readXLSX(loose), [['a', '', '']]);
    assert.deepEqual(
      (
        await readXLSX(
          makeXLSX(
            '<col min="1"/><row><c t="inlineStr"><is><t/><t>x</t><rPh><t>y</t></rPh></is></c></row>'
          )
        )
      )[0],
      ['x']
    );
  });
  test('a crafted workbook with unclosed tags is read in linear time', async () => {
    const started = Date.now();
    const rows = await readXLSX(
      makeXLSX('<row><c><v>1</v></c></row>' + '<row><c><rPh>'.repeat(150000))
    );
    assert.deepEqual(rows, [['1']]);
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  });
  test('refuses what is not a readable workbook', async () => {
    await assert.rejects(
      readXLSX(new TextEncoder().encode('PK not really a zip')),
      /Not an Excel workbook/
    );
    await assert.rejects(
      readXLSX(makeXLSX('', { shared, styles })),
      /first sheet of the workbook is empty/
    );
    const { w } = ws();
    await assert.rejects(
      prepareStatement(w, new Uint8Array([0xd0, 0xcf]), 'old.xls', 'generic', 'chk', {}, undefined),
      /Old \.xls workbooks cannot be read/
    );
  });
  test('a workbook imports like the same CSV, and is remembered for one-button import', async () => {
    const { w } = ws();
    const bytes = makeXLSX(sheet.replace(/<row r="5">.*<\/row>/, ''), { shared, styles });
    const s = suggestImport(parseCSV(toCSV(await readXLSX(bytes))), w);
    assert.equal(s.mapping.dateFormat, 'iso');
    const p = await prepareStatement(
      w,
      bytes,
      'Harbor CU Mar 2024.xlsx',
      s.profile,
      'chk',
      s.mapping,
      undefined
    );
    assert.deepEqual(
      p.preview.rows.map((r) => [r.entry.date, r.entry.description, r.entry.deltaMinor]),
      [
        ['2024-03-05', 'Hardware <store>', -1999],
        ['2024-03-15', 'Pay & "bonus"', 150000],
      ]
    );
    commitStatement(w, p, [2, 3]);
    validate(w);
    w.revision++;
    const next = makeXLSX(
      '<row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c t="s"><v>2</v></c></row><row><c s="1"><v>45390</v></c><c t="s"><v>3</v></c><c><v>-5</v></c></row>',
      { shared, styles }
    );
    const plan = await planImport(w, next, 'Harbor CU Apr 2024.xlsx');
    assert.deepEqual([plan.ready, plan.accountId, plan.lines], [true, 'chk', [2]]);
    assert.equal(plan.prepared.preview.rows[0].entry.date, '2024-04-08');
  });
});

describe('automatic transfer matching and bank links', () => {
  // A SimpleFIN row as the planner writes it: the source id is scoped to the local account.
  const sf = (w, accountId, kind, date, deltaMinor, id, extra = {}) => {
    const e = {
      id,
      accountId,
      currency: 'USD',
      date,
      description: id,
      kind,
      deltaMinor,
      category: kind === 'income' ? 'Income' : 'Uncategorized',
      sourceId: `sf:${accountId}:${id}`,
      batchId: 'sf-test',
      ...extra,
    };
    w.entries.push(e);
    return e;
  };
  const pairsOf = (w, reviewed) => pairSimplefinTransfers(w.entries, w.accounts, reviewed);

  test('an equal and opposite pair across accounts is matched; the same account never is', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-10', 25000, 'in');
    sf(w, 'chk', 'income', '2024-04-10', 25000, 'same-account');
    const found = pairsOf(w);
    assert.equal(found.pairs.length, 1);
    assert.deepEqual(
      [found.pairs[0].outId, found.pairs[0].inId, found.pairs[0].days],
      ['out', 'in', 0]
    );
    assert.equal(found.ambiguousIds.length, 0);
  });

  test('a pair up to the window apart matches, and four days apart does not', () => {
    assert.equal(TRANSFER_MATCH_DAYS, 3);
    const near = ws();
    sf(near.w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(near.w, 'sav', 'income', '2024-04-13', 25000, 'in-three');
    assert.deepEqual(
      pairsOf(near.w).pairs.map((p) => p.days),
      [3]
    );
    const far = ws();
    sf(far.w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(far.w, 'sav', 'income', '2024-04-14', 25000, 'in-four');
    assert.equal(pairsOf(far.w).pairs.length, 0);
    assert.equal(pairsOf(far.w).ambiguousIds.length, 0);
  });

  test('a row with two possible partners pairs with neither, even when one is nearer', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-10', 25000, 'same-day');
    sf(w, 'sav', 'income', '2024-04-11', 25000, 'next-day');
    const found = pairsOf(w);
    assert.deepEqual(found.pairs, []);
    assert.deepEqual([...found.ambiguousIds].sort(), ['next-day', 'out', 'same-day']);
  });

  test('partners on both edges of the window block a pair too', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-07', 25000, 'three-before');
    sf(w, 'sav', 'income', '2024-04-13', 25000, 'three-after');
    const found = pairsOf(w);
    assert.deepEqual(found.pairs, []);
    assert.equal(found.ambiguousIds.length, 3);
  });

  test('the same rows give the same pairs and the same ambiguous rows in any order', () => {
    const rows = [
      ['chk', 'expense', '2024-04-10', -25000, 'out-a'],
      ['sav', 'income', '2024-04-10', 25000, 'in-a'],
      ['sav', 'income', '2024-04-11', 25000, 'in-b'],
      ['chk', 'expense', '2024-04-20', -5000, 'out-c'],
      ['sav', 'income', '2024-04-20', 5000, 'in-c'],
    ];
    const outcome = (order) => {
      const { w } = ws();
      for (const [accountId, kind, date, deltaMinor, id] of order)
        sf(w, accountId, kind, date, deltaMinor, id);
      const found = pairsOf(w);
      return {
        pairs: found.pairs.map((p) => [p.outId, p.inId]),
        ambiguous: [...found.ambiguousIds].sort(),
      };
    };
    const forward = outcome(rows);
    assert.deepEqual(forward, { pairs: [['out-c', 'in-c']], ambiguous: ['in-a', 'in-b', 'out-a'] });
    assert.deepEqual(outcome([...rows].reverse()), forward);
  });

  test('a row in an archived account is never paired', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-10', 25000, 'in');
    w.accounts.find((a) => a.id === 'sav').archived = true;
    assert.deepEqual(pairsOf(w).pairs, []);
  });

  test('an amount with more than one possible partner is left as income or spending', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-08', 25000, 'early');
    sf(w, 'sav', 'income', '2024-04-12', 25000, 'late');
    const found = pairsOf(w);
    assert.equal(found.pairs.length, 0);
    assert.equal(found.ambiguousIds.length, 3);
  });

  test('two identical recurring transfers pair one-to-one, not with each other', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-01', -25000, 'out-1');
    sf(w, 'chk', 'expense', '2024-05-01', -25000, 'out-2');
    sf(w, 'sav', 'income', '2024-04-01', 25000, 'in-1');
    sf(w, 'sav', 'income', '2024-05-01', 25000, 'in-2');
    const found = pairsOf(w);
    assert.deepEqual(
      found.pairs.map((p) => [p.outId, p.inId]),
      [
        ['out-1', 'in-1'],
        ['out-2', 'in-2'],
      ]
    );
  });

  test('a row in a different currency is never paired with one in another', () => {
    const { w } = ws();
    createAccount(w, { name: 'Euro', kind: 'checking', currency: 'EUR', openingMinor: 0 }, 'eur');
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'eur', 'income', '2024-04-10', 25000, 'in', { currency: 'EUR' });
    assert.equal(pairsOf(w).pairs.length, 0);
  });

  test('rows the user cleared, split, unlinked, or already paired are not paired', () => {
    const cases = {
      'cleared expense': { cleared: true },
      'split expense': {
        splits: [
          { category: 'Food', amountMinor: 10000 },
          { category: 'Home', amountMinor: 15000 },
        ],
      },
      'expense already in a transfer': { pairId: 'other-pair' },
      'expense entered by hand': { sourceId: undefined },
      'expense the user unlinked': { notTransfer: true },
    };
    for (const [name, extra] of Object.entries(cases)) {
      const { w } = ws();
      sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out', extra);
      sf(w, 'sav', 'income', '2024-04-10', 25000, 'in');
      assert.equal(pairsOf(w).pairs.length, 0, name);
    }
    for (const [name, extra] of Object.entries({
      'cleared income': { cleared: true },
      'income the user unlinked': { notTransfer: true },
    })) {
      const { w } = ws();
      sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
      sf(w, 'sav', 'income', '2024-04-10', 25000, 'in', extra);
      assert.equal(pairsOf(w).pairs.length, 0, name);
    }
  });

  test('a row with tax review, a refund against it, or an archived account is not paired', () => {
    const reviewed = ws();
    const reviewedOut = sf(reviewed.w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(reviewed.w, 'sav', 'income', '2024-04-10', 25000, 'in');
    assert.equal(pairsOf(reviewed.w, new Set([reviewedOut.id])).pairs.length, 0);

    const refunded = ws();
    sf(refunded.w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(refunded.w, 'sav', 'income', '2024-04-10', 25000, 'in');
    record(refunded.w, {
      accountId: 'chk',
      kind: 'refund',
      date: '2024-04-11',
      description: 'Refund',
      amountMinor: 1000,
      category: 'Uncategorized',
      refundOf: 'out',
    });
    assert.equal(pairsOf(refunded.w).pairs.length, 0);

    const archived = ws();
    archived.sav.archived = true;
    sf(archived.w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(archived.w, 'sav', 'income', '2024-04-10', 25000, 'in');
    assert.equal(pairsOf(archived.w).pairs.length, 0);
  });

  test('a matched pair validates; unlinking it keeps it apart from later syncs; confirming again clears that', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-12', 25000, 'in');
    const pairId = matchTransfer(w, 'out', 'in');
    validate(w);
    assert.equal(w.entries.find((e) => e.id === 'out').kind, 'transfer');
    unmatchTransfer(w, pairId);
    validate(w);
    assert.equal(w.entries.find((e) => e.id === 'out').notTransfer, true);
    assert.equal(w.entries.find((e) => e.id === 'in').notTransfer, true);
    assert.equal(pairsOf(w).pairs.length, 0);
    matchTransfer(w, 'out', 'in');
    validate(w);
    assert.equal(w.entries.find((e) => e.id === 'out').notTransfer, undefined);
  });

  test('a manual match may be up to three days apart and no further', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-14', 25000, 'in-four');
    assert.throws(() => matchTransfer(w, 'out', 'in-four'), /within three days/);
    sf(w, 'sav', 'income', '2024-04-13', 25000, 'in-three');
    matchTransfer(w, 'out', 'in-three');
    validate(w);
  });

  test('a transfer whose legs are four days apart fails validation', () => {
    const { w } = ws();
    const [from, to] = transfer(w, {
      from: 'chk',
      to: 'sav',
      amountMinor: 25000,
      date: '2024-04-10',
      description: 'Move',
    });
    w.entries.find((e) => e.id === to.id).date = '2024-04-13';
    validate(w);
    w.entries.find((e) => e.id === to.id).date = '2024-04-14';
    assert.throws(() => validate(w), /more than three days apart/);
    assert.ok(from);
  });

  test('the not-a-transfer mark applies only to income and expense rows', () => {
    const { w } = ws();
    const [from] = transfer(w, {
      from: 'chk',
      to: 'sav',
      amountMinor: 25000,
      date: '2024-04-10',
      description: 'Move',
    });
    w.entries.find((e) => e.id === from.id).notTransfer = true;
    assert.throws(() => validate(w), /Invalid not-a-transfer mark/);
  });

  test('one bank account links to one local account, and the link is non-empty text', () => {
    const { w } = ws();
    w.accounts[0].simplefinId = 'SF-1';
    w.accounts[1].simplefinId = 'SF-1';
    assert.throws(() => validate(w), /Two accounts link the same bank account/);
    w.accounts[1].simplefinId = '';
    assert.throws(() => validate(w), /Missing or oversized text/);
    w.accounts[1].simplefinId = 'SF-2';
    validate(w);
  });

  test('a bank link survives an encrypted backup and restore', async () => {
    const { w } = ws();
    w.accounts[0].simplefinId = 'SF-1';
    const text = await encryptBackup(w, 'correct horse battery');
    const restored = emptyWorkspace();
    replaceWorkspace(restored, await decryptBackup(text, 'correct horse battery'));
    assert.equal(restored.accounts[0].simplefinId, 'SF-1');
    validate(restored);
  });

  test('a row that posts later pairs with an earlier row from another batch', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out', { batchId: 'sf-first' });
    sf(w, 'sav', 'income', '2024-04-11', 25000, 'in', { batchId: 'sf-second' });
    assert.equal(pairsOf(w).pairs.length, 1);
  });

  test('transferCandidates offers a pair the user unlinked, so it can be confirmed again', () => {
    const { w } = ws();
    const out = record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-04-10',
      description: 'To savings',
      amountMinor: 25000,
      category: 'Bills',
    });
    record(w, {
      accountId: 'sav',
      kind: 'income',
      date: '2024-04-10',
      description: 'From checking',
      amountMinor: 25000,
      category: 'Income',
    });
    assert.equal(transferCandidates(w).length, 1);
    w.entries.find((e) => e.id === out.id).notTransfer = true;
    assert.equal(transferCandidates(w).length, 1);
  });

  test('transferCandidates leaves out an expense that has a refund', () => {
    const { w } = ws();
    const out = record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-04-10',
      description: 'To savings',
      amountMinor: 25000,
      category: 'Bills',
    });
    record(w, {
      accountId: 'sav',
      kind: 'income',
      date: '2024-04-10',
      description: 'From checking',
      amountMinor: 25000,
      category: 'Income',
    });
    assert.equal(transferCandidates(w).length, 1);
    record(w, {
      accountId: 'chk',
      kind: 'refund',
      date: '2024-04-11',
      description: 'Refund',
      amountMinor: 1000,
      category: 'Bills',
      refundOf: out.id,
    });
    assert.equal(transferCandidates(w).length, 0);
  });
  test('an income in another account is a possible partner whatever its state, so it blocks a pair', () => {
    // The subject is a SimpleFIN expense with one SimpleFIN income partner. The extra row is equal and opposite too
    // and cannot pair itself, so the subject has two possible partners and pairs with neither.
    const addCash = (w) =>
      createAccount(
        w,
        { name: 'Cash', kind: 'checking', currency: 'USD', openingMinor: 0 },
        'cash'
      );
    for (const [name, extra] of Object.entries({
      'cleared income': { cleared: true },
      'income the user unlinked': { notTransfer: true },
      'income entered by hand': { sourceId: undefined },
      'income from a file import': { sourceId: 'FITID-7' },
    })) {
      const { w } = ws();
      addCash(w);
      sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
      sf(w, 'sav', 'income', '2024-04-10', 25000, 'in');
      sf(w, 'cash', 'income', '2024-04-11', 25000, 'other', extra);
      const found = pairsOf(w);
      assert.deepEqual(found.pairs, [], name);
      assert.deepEqual([...found.ambiguousIds].sort(), ['in', 'out'], name);
    }
  });
  test('an expense in another account is a possible partner whatever its state, so it blocks a pair', () => {
    // The subject is a SimpleFIN income with two possible expense partners: the SimpleFIN expense and the extra row.
    for (const [name, extra] of Object.entries({
      'cleared expense': { cleared: true },
      'expense the user unlinked': { notTransfer: true },
      'expense entered by hand': { sourceId: undefined },
      'split expense': {
        splits: [
          { category: 'Food', amountMinor: 10000 },
          { category: 'Home', amountMinor: 15000 },
        ],
      },
    })) {
      const { w } = ws();
      createAccount(
        w,
        { name: 'Cash', kind: 'checking', currency: 'USD', openingMinor: 0 },
        'cash'
      );
      sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
      sf(w, 'sav', 'income', '2024-04-10', 25000, 'in');
      sf(w, 'cash', 'expense', '2024-04-11', -25000, 'other', extra);
      const found = pairsOf(w);
      assert.deepEqual(found.pairs, [], name);
      assert.deepEqual([...found.ambiguousIds].sort(), ['in', 'out'], name);
    }
    const { w } = ws();
    createAccount(w, { name: 'Cash', kind: 'checking', currency: 'USD', openingMinor: 0 }, 'cash');
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-10', 25000, 'in');
    const reviewedOther = sf(w, 'cash', 'expense', '2024-04-11', -25000, 'other');
    const reviewedFound = pairsOf(w, new Set([reviewedOther.id]));
    assert.deepEqual(reviewedFound.pairs, [], 'reviewed expense');
    assert.deepEqual([...reviewedFound.ambiguousIds].sort(), ['in', 'out'], 'reviewed expense');
    w.entries.push({
      id: 'refund-1',
      accountId: 'cash',
      currency: 'USD',
      date: '2024-04-12',
      description: 'Refund',
      kind: 'refund',
      category: 'Uncategorized',
      deltaMinor: 25000,
      refundOf: 'other',
    });
    const refundFound = pairsOf(w);
    assert.deepEqual(refundFound.pairs, [], 'refunded expense');
    assert.deepEqual([...refundFound.ambiguousIds].sort(), ['in', 'out'], 'refunded expense');
  });
  test('a partner in an archived account blocks a pair too', () => {
    const { w } = ws();
    createAccount(
      w,
      { name: 'Old card', kind: 'checking', currency: 'USD', openingMinor: 0 },
      'old'
    );
    w.accounts.find((a) => a.id === 'old').archived = true;
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-10', 25000, 'in');
    sf(w, 'old', 'income', '2024-04-10', 25000, 'archived-in');
    const found = pairsOf(w);
    assert.deepEqual(found.pairs, []);
    assert.deepEqual([...found.ambiguousIds].sort(), ['in', 'out']);
  });
  test('a transfer already matched is not a partner, so it does not block a new pair', () => {
    const { w } = ws();
    createAccount(w, { name: 'Cash', kind: 'checking', currency: 'USD', openingMinor: 0 }, 'cash');
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-10', 25000, 'in');
    w.entries.push({
      id: 'leg',
      accountId: 'cash',
      currency: 'USD',
      date: '2024-04-10',
      description: 'Matched earlier',
      kind: 'transfer',
      category: 'Transfer',
      deltaMinor: 25000,
      pairId: 'old-pair',
    });
    assert.deepEqual(
      pairsOf(w).pairs.map((p) => [p.outId, p.inId]),
      [['out', 'in']]
    );
  });
  test('an income with two expense partners is not paired, even when one of them alone would pair', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-03-10', -2500, 'out-a');
    sf(w, 'chk', 'expense', '2024-03-11', -2500, 'out-b');
    sf(w, 'sav', 'income', '2024-03-10', 2500, 'in');
    const found = pairsOf(w);
    assert.deepEqual(found.pairs, []);
    assert.deepEqual([...found.ambiguousIds].sort(), ['in', 'out-a', 'out-b']);
  });
  test('an eligible row whose only partner cannot pair stays unpaired, and is reported as ambiguous', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-04-10', -25000, 'out');
    sf(w, 'sav', 'income', '2024-04-10', 25000, 'in', { cleared: true });
    const found = pairsOf(w);
    assert.deepEqual(found.pairs, []);
    assert.deepEqual(found.ambiguousIds, ['out']);
  });
  test('only SimpleFIN rows pair: a file-imported row of the same amount is not paired', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-03-10', -2500, 'out', { sourceId: 'FITID-998' });
    sf(w, 'sav', 'income', '2024-03-10', 2500, 'in');
    const found = pairsOf(w);
    assert.deepEqual(found.pairs, []);
    assert.deepEqual(found.ambiguousIds, ['in']);
  });
  test('a pair across a month end or a year end is matched, and offered as a candidate', () => {
    const { w } = ws();
    sf(w, 'chk', 'expense', '2024-03-30', -2500, 'month-out');
    sf(w, 'sav', 'income', '2024-04-01', 2500, 'month-in');
    sf(w, 'chk', 'expense', '2024-12-31', -700, 'year-out');
    sf(w, 'sav', 'income', '2025-01-02', 700, 'year-in');
    const expected = [
      ['month-out', 'month-in', 2],
      ['year-out', 'year-in', 2],
    ];
    assert.deepEqual(
      pairsOf(w).pairs.map((p) => [p.outId, p.inId, p.days]),
      expected
    );
    assert.deepEqual(
      transferCandidates(w).map((r) => [r.out.id, r.in.id, r.daysApart]),
      expected
    );
  });
  test('transferCandidates offers an income that posts three days before the expense', () => {
    const { w } = ws();
    record(w, {
      accountId: 'sav',
      kind: 'income',
      date: '2024-04-07',
      description: 'Early',
      amountMinor: 25000,
      category: 'Income',
    });
    record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-04-10',
      description: 'Out',
      amountMinor: 25000,
      category: 'Bills',
    });
    assert.deepEqual(
      transferCandidates(w).map((r) => [r.in.description, r.daysApart]),
      [['Early', 3]]
    );
  });
  test('transferCandidates stops at its limit when more than one candidate exists', () => {
    const { w } = ws();
    for (const day of ['10', '20']) {
      record(w, {
        accountId: 'chk',
        kind: 'expense',
        date: `2024-04-${day}`,
        description: `Out ${day}`,
        amountMinor: 25000 + Number(day),
        category: 'Bills',
      });
      record(w, {
        accountId: 'sav',
        kind: 'income',
        date: `2024-04-${day}`,
        description: `In ${day}`,
        amountMinor: 25000 + Number(day),
        category: 'Income',
      });
    }
    assert.equal(transferCandidates(w).length, 2);
    assert.deepEqual(
      transferCandidates(w, TRANSFER_MATCH_DAYS, 1).map((r) => r.out.description),
      ['Out 10']
    );
  });
  test('transferCandidates leaves out a row that has a tax review', () => {
    const { w } = ws();
    const out = record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-04-10',
      description: 'Client lunch',
      amountMinor: 25000,
      category: 'Meals',
    });
    record(w, {
      accountId: 'sav',
      kind: 'income',
      date: '2024-04-10',
      description: 'Transfer in',
      amountMinor: 25000,
      category: 'Income',
    });
    assert.equal(transferCandidates(w).length, 1);
    reviewTax(w, out.id, 25000, 'Client meeting', '');
    assert.equal(transferCandidates(w).length, 0);
  });
  test('matchTransfer refuses a tax-reviewed entry, whether its review is current or stale', () => {
    const { w } = ws();
    const out = record(w, {
      accountId: 'chk',
      kind: 'expense',
      date: '2024-04-10',
      description: 'Client lunch',
      amountMinor: 25000,
      category: 'Meals',
    });
    const inn = record(w, {
      accountId: 'sav',
      kind: 'income',
      date: '2024-04-10',
      description: 'Transfer in',
      amountMinor: 25000,
      category: 'Income',
    });
    reviewTax(w, out.id, 25000, 'Client meeting', '');
    assert.throws(() => matchTransfer(w, out.id, inn.id), /tax-reviewed entry cannot be matched/);
    // Editing the entry makes its review stale. A stale review still keeps the row in the tax report, so it is refused.
    w.entries.find((e) => e.id === out.id).description = 'Client lunch, corrected';
    assert.throws(() => matchTransfer(w, out.id, inn.id), /tax-reviewed entry cannot be matched/);
    assert.equal(w.entries.find((e) => e.id === out.id).kind, 'expense');
  });
});
