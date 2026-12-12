// Unit tests for the V3 domain modules. Run: node --test v3/test/
// The dist/ modules are plain ES modules with no DOM dependency, so they run in Node directly.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  emptyWorkspace, minor, decimal, dateISO, validate, createAccount, record, transfer,
  removeEntries, balances, report, netWorth, budgetRows, setBudget
} from '../../v3/dist/domain.js';
import { parseCSV, previewCSV, commitPreview, rollbackImport } from '../../v3/dist/import.js';
import { detectMapping, prepareStatement, commitStatement, undoStatement } from '../../v3/dist/intake.js';
import { encryptBackup, decryptBackup } from '../../v3/dist/backup.js';
import { migrateLegacy } from '../../v3/dist/migration.js';
import { replaceWorkspace, resetWorkspace, isPristine } from '../../v3/dist/lifecycle.js';
import { loadDemo } from '../../v3/dist/demo.js';

const ws = () => {
  const w = emptyWorkspace();
  const chk = createAccount(w, { name: 'Checking', kind: 'checking', currency: 'USD', openingMinor: 10000 }, 'chk');
  const sav = createAccount(w, { name: 'Savings', kind: 'savings', currency: 'USD', openingMinor: 0 }, 'sav');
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
    for (const bad of ['1.234', 'abc', '1e5', '', '1,000', '9007199254740992']) assert.throws(() => minor(bad, 'USD'), bad);
    assert.throws(() => minor('1.5', 'JPY'));
    assert.throws(() => minor('1', 'XXX'), /Unsupported currency/);
  });
  test('decimal round-trips', () => {
    for (const [n, c, s] of [[1234, 'USD', '12.34'], [-5, 'USD', '-0.05'], [7, 'JPY', '7'], [1, 'KWD', '0.001']]) {
      assert.equal(decimal(n, c), s);
      assert.equal(minor(s, c), n);
    }
  });
  test('dateISO rejects impossible dates', () => {
    dateISO('2024-02-29');
    for (const bad of ['2023-02-29', '2024-13-01', '0000-01-01', '2024-1-01', '01/02/2024']) assert.throws(() => dateISO(bad), bad);
  });
});

describe('ledger', () => {
  test('record/transfer keep balances and validate', () => {
    const { w } = ws();
    record(w, { accountId: 'chk', kind: 'expense', date: '2024-03-02', description: 'Coffee', amountMinor: 450, category: 'Food' });
    record(w, { accountId: 'chk', kind: 'income', date: '2024-03-01', description: 'Pay', amountMinor: 200000, category: 'Income' });
    transfer(w, { from: 'chk', to: 'sav', date: '2024-03-03', description: 'Save', amountMinor: 50000 });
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
    const [leg] = transfer(w, { from: 'chk', to: 'sav', date: '2024-03-03', description: 'Save', amountMinor: 100 });
    assert.equal(removeEntries(w, [leg.id]).length, 2);
    assert.equal(w.entries.length, 0);
    validate(w);
  });
  test('validate rejects corrupted data', () => {
    const { w } = ws();
    record(w, { accountId: 'chk', kind: 'expense', date: '2024-03-02', description: 'X', amountMinor: 1, category: 'C' });
    const flip = structuredClone(w); flip.entries[0].deltaMinor = 1;
    assert.throws(() => validate(flip), /Expense must decrease/);
    const orphan = structuredClone(w);
    transfer(orphan, { from: 'chk', to: 'sav', date: '2024-03-03', description: 'T', amountMinor: 5 });
    orphan.entries.pop();
    assert.throws(() => validate(orphan), /Orphan/);
    const overflow = structuredClone(w);
    overflow.accounts[0].openingMinor = Number.MAX_SAFE_INTEGER;
    overflow.entries[0].kind = 'income'; overflow.entries[0].deltaMinor = 10; overflow.entries[0].category = 'Income';
    assert.throws(() => validate(overflow), /Unsafe/);
  });
  test('splits must sum to the amount', () => {
    const { w } = ws();
    record(w, { accountId: 'chk', kind: 'expense', date: '2024-03-02', description: 'Store', amountMinor: 1000, category: 'Split', splits: [{ category: 'A', amountMinor: 600 }, { category: 'B', amountMinor: 400 }] });
    validate(w);
    assert.equal(report(w).get('USD').categories.get('A'), 600);
    w.entries[0].splits[1].amountMinor = 300;
    assert.throws(() => validate(w), /Splits do not equal/);
  });
  test('budgets track month spending, including leap-year February', () => {
    const { w } = ws();
    setBudget(w, { month: '2024-02', currency: 'USD', category: 'Food', limitMinor: 1000 });
    setBudget(w, { month: '2024-02', currency: 'USD', category: 'Food', limitMinor: 2000 }); // upsert
    record(w, { accountId: 'chk', kind: 'expense', date: '2024-02-29', description: 'Last day', amountMinor: 500, category: 'Food' });
    record(w, { accountId: 'chk', kind: 'expense', date: '2024-03-01', description: 'Next month', amountMinor: 999, category: 'Food' });
    const [row] = budgetRows(w, '2024-02');
    assert.equal(w.budgets.length, 1);
    assert.equal(row.spentMinor, 500);
    assert.equal(row.remainingMinor, 1500);
  });
});

describe('CSV import', () => {
  test('parseCSV handles quotes, CRLF, BOM and multiline cells', () => {
    const rows = parseCSV('﻿a,b\r\n"x, y","he said ""hi"""\n"multi\nline",2\n\n');
    assert.deepEqual(rows, [['a', 'b'], ['x, y', 'he said "hi"'], ['multi\nline', '2']]);
    assert.throws(() => parseCSV('a\n"open'), /Unclosed/);
    assert.throws(() => parseCSV('a\nx"y'), /Quote in unquoted/);
  });
  const csv = 'Date,Description,Amount\n2024-01-05,Grocer,"-1,234.50"\n2024-01-06,Salary,$2000\n2024-01-07,Refund?,(15.00)\n2024-13-01,Bad date,1\n';
  const map = { date: 'Date', description: 'Description', amount: 'Amount', dateFormat: 'iso', positive: 'income' };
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
    const lines = p.rows.filter(r => r.entry).map(r => r.line);
    const batch = commitPreview(w, p, lines);
    validate(w);
    assert.equal(w.entries.length, 3);
    w.revision++;
    const again = previewCSV(w, csv, 'chk', map);
    assert.ok(again.rows.filter(r => r.entry).every(r => r.duplicate), 'second import flags every row as duplicate');
    assert.throws(() => commitPreview(w, p, lines), /stale/);
    assert.equal(rollbackImport(w, batch).length, 3);
    assert.equal(w.entries.length, 0);
  });
  test('formula-looking cells are stored as inert text', () => {
    const { w } = ws();
    const p = previewCSV(w, 'Date,Description,Amount\n2024-01-05,"=HYPERLINK(""http://x"")",-1\n', 'chk', map);
    assert.equal(p.rows[0].entry.description, '=HYPERLINK("http://x")');
  });
  test('bank presets map Chase/BofA/Mint headers', () => {
    assert.deepEqual(
      [detectMapping(['Details', 'Posting Date', 'Description', 'Amount', 'Type', 'Balance'], 'chase-checking').date, detectMapping(['Transaction Date', 'Post Date', 'Description', 'Category', 'Type', 'Amount'], 'chase-card').date],
      ['Posting Date', 'Transaction Date']);
    const mint = detectMapping(['Date', 'Description', 'Original Description', 'Amount', 'Transaction Type', 'Category'], 'mint');
    assert.equal(mint.direction, 'Transaction Type');
    assert.throws(() => detectMapping(['Foo'], 'generic'));
  });
  test('statement batches record coverage and undo cleanly', async () => {
    const { w } = ws();
    const text = 'Date,Description,Amount\n2024-01-05,A,-1\n2024-01-06,B,-2\n';
    const p = await prepareStatement(w, new TextEncoder().encode(text), 'jan.csv', 'generic', 'chk', map, { from: '2024-01-01', to: '2024-01-31' }, true);
    const batch = commitStatement(w, p, p.preview.rows.map(r => r.line));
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
    record(w, { accountId: 'chk', kind: 'expense', date: '2024-03-02', description: 'Secret purchase', amountMinor: 999, category: 'X' });
    const text = await encryptBackup(w, 'correct horse battery');
    assert.ok(!text.includes('Secret purchase'), 'ciphertext must not leak plaintext');
    assert.deepEqual(await decryptBackup(text, 'correct horse battery'), JSON.parse(JSON.stringify(w)));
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
    accounts: [{ id: 1, name: 'Old checking', type: 'asset', subtype: 'checking', balance: 900 }, { id: 'cc', name: 'Visa', type: 'liability', subtype: 'credit_card', balance: '50.25' }],
    transactions: [
      { id: 't1', accountId: 1, date: '2024-01-01', description: 'Pay', amount: 1000, type: 'income', category: 'Salary' },
      { id: 't2', accountId: 1, date: '2024-01-02', description: 'Rent', amount: 100, type: 'expense', category: 'Housing' },
      { id: 't3', accountId: 1, date: '2024-01-03', description: 'Pay card', amount: 20, type: 'expense', category: 'x', isTransfer: true, transferPairId: 'p' },
      { id: 't4', accountId: 'cc', date: '2024-01-03', description: 'Pay card', amount: 20, type: 'income', category: 'x', isTransfer: true, transferPairId: 'p' }
    ]
  };
  test('current-snapshot keeps exported balances as final balances', () => {
    const { snapshot } = migrateLegacy(JSON.stringify(v2), { currency: 'USD', balanceMode: 'current-snapshot' });
    const b = balances(snapshot);
    assert.equal(b.get('legacy-account-0'), 90000);
    assert.equal(b.get('legacy-account-1'), -5025);
    assert.equal(snapshot.entries.filter(e => e.kind === 'transfer').length, 2);
  });
  test('opening-balance applies transactions on top', () => {
    const { snapshot } = migrateLegacy(JSON.stringify(v2), { currency: 'USD', balanceMode: 'opening-balance' });
    assert.equal(balances(snapshot).get('legacy-account-0'), 90000 + 100000 - 10000 - 2000);
  });
  test('rejects unmapped accounts and ambiguous balance mode', () => {
    assert.throws(() => migrateLegacy(JSON.stringify(v2), { currency: 'USD', balanceMode: '' }), /balance interpretation/);
    const bad = structuredClone(v2); bad.transactions[0].accountId = 404;
    assert.throws(() => migrateLegacy(JSON.stringify(bad), { currency: 'USD', balanceMode: 'opening-balance' }), /no mapped account/);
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
    const w = emptyWorkspace(); w.junk = 1;
    replaceWorkspace(w, emptyWorkspace());
    assert.equal(w.junk, undefined);
    assert.throws(() => replaceWorkspace(w, { schema: 2 }), /schema/);
  });
});
