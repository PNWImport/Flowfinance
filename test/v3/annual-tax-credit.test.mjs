// Unit tests for v3/dist/annual.js, v3/dist/credit.js and v3/dist/tax.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  merchant,
  yearPeriods,
  annualComparison,
  suggestCategory,
  csvCell,
  annualCSV,
  annualTimeline,
  addAnnualSample,
} from '../../v3/dist/annual.js';
import {
  BUREAUS,
  emptyCredit,
  archivePDF,
  recoverPDF,
  validateCredit,
  validateCreditEnvelope,
  addReport,
  addObservation,
  addInquiry,
  removeReport,
  utilization,
  compareReports,
  refreshStatus,
  addCase,
  updateCase,
  disputeDraft,
  removeObservation,
  removeInquiry,
  newCreditSession,
  sealCredit,
  openCredit,
} from '../../v3/dist/credit.js';
import {
  taxBasis,
  validateTax,
  reviewTax,
  suggestionIndex,
  taxSuggestion,
  taxReport,
  taxCSV,
  taxSummaryCSV,
  acceptTaxSuggestions,
} from '../../v3/dist/tax.js';

let n = 0;
const ex = (o) => ({
  id: 'e' + ++n,
  accountId: 'a1',
  currency: 'USD',
  kind: 'expense',
  category: 'Dining',
  cleared: true,
  ...o,
});
const ws = (entries) => ({
  schema: 1,
  revision: 0,
  accounts: [
    { id: 'a1', name: 'Checking', currency: 'USD', archived: false },
    { id: 'a2', name: 'Euro', currency: 'EUR', archived: false },
  ],
  entries,
  budgets: [],
});

describe('annual: merchant', () => {
  test('normalizes known brand descriptors', () => {
    assert.equal(merchant("WENDY'S #123"), 'Wendy’s');
    assert.equal(merchant('sq *wendys 44'), 'Wendy’s');
    assert.equal(merchant('BK RESTAURANT 9'), 'Burger King');
    assert.equal(merchant('  STARBUCKS   STORE '), 'Starbucks');
  });
  test('does not fuzzy-merge prefixes of other words', () => {
    assert.equal(merchant('Starbucksy Cafe'), 'starbucksy cafe');
    assert.equal(merchant('  Local   Diner '), 'local diner');
  });
});

describe('annual: yearPeriods', () => {
  test('current year is YTD, prior year aligned', () => {
    assert.deepEqual(yearPeriods(2026, '2026-06-15'), {
      current: { from: '2026-01-01', to: '2026-06-15' },
      previous: { from: '2025-01-01', to: '2025-06-15' },
    });
  });
  test('past year uses full calendar year', () => {
    assert.deepEqual(yearPeriods(2024, '2026-06-15').current, {
      from: '2024-01-01',
      to: '2024-12-31',
    });
  });
  test('leap day maps to Feb 28 in a non-leap prior year', () => {
    assert.equal(yearPeriods(2024, '2024-02-29').previous.to, '2023-02-28');
    assert.equal(yearPeriods(2000, '2000-02-29').previous.to, '1999-02-28');
  });
  test('rejects future and non-integer years', () => {
    assert.throws(() => yearPeriods(2027, '2026-06-15'), /valid past or current year/);
    assert.throws(() => yearPeriods(2025.5, '2026-06-15'), /valid past or current year/);
    assert.throws(() => yearPeriods(1, '2026-06-15'), /valid past or current year/);
    assert.throws(() => yearPeriods(2026, 'garbage'));
  });
});

describe('annual: annualComparison / CSV / timeline', () => {
  const build = () =>
    ws([
      ex({ id: 'c1', date: '2026-02-01', description: "WENDY'S #1", deltaMinor: -1500 }),
      ex({ id: 'c2', date: '2026-03-01', description: 'WENDYS 2', deltaMinor: -500 }),
      ex({
        id: 'c3',
        date: '2026-03-05',
        description: 'refund',
        kind: 'refund',
        refundOf: 'c1',
        deltaMinor: 200,
      }),
      ex({ id: 'p1', date: '2025-02-01', description: "WENDY'S 9", deltaMinor: -1000 }),
      ex({ id: 'p2', date: '2025-07-01', description: "WENDY'S 9", deltaMinor: -9999 }),
      ex({ id: 'i1', date: '2026-02-02', description: 'pay', kind: 'income', deltaMinor: 50000 }),
      ex({ id: 'x1', date: '2026-02-02', description: 'Euro', currency: 'EUR', deltaMinor: -77 }),
    ]);
  test('groups by merchant with refunds attributed to the original', () => {
    const r = annualComparison(build(), 2026, '2026-06-30', 'USD', 'merchant');
    assert.equal(r.comparable, true);
    assert.equal(r.current.count, 4); // income counts toward coverage, EUR excluded
    assert.equal(r.previous.count, 1); // July excluded by YTD alignment
    assert.equal(r.rows.length, 1);
    const row = r.rows[0];
    assert.equal(row.key, 'Wendy’s');
    assert.equal(row.current.gross, 2000);
    assert.equal(row.current.refunds, 200);
    assert.equal(row.current.net, 1800);
    assert.equal(row.previous.net, 1000);
    assert.equal(row.delta, 800);
    assert.deepEqual(row.current.ids, ['c1', 'c2', 'c3']);
  });
  test('category grouping uses splits', () => {
    const w = ws([
      ex({
        id: 's1',
        date: '2026-01-05',
        description: 'Store',
        deltaMinor: -1000,
        category: 'Split',
        splits: [
          { category: 'Food', amountMinor: 700 },
          { category: 'Home', amountMinor: 300 },
        ],
      }),
    ]);
    const r = annualComparison(w, 2026, '2026-06-30', 'USD', 'category');
    assert.equal(r.comparable, false);
    assert.deepEqual(
      r.rows.map((x) => [x.key, x.current.net, x.delta]),
      [
        ['Food', 700, null],
        ['Home', 300, null],
      ]
    );
  });
  test('validates grouping and currency', () => {
    assert.throws(
      () => annualComparison(build(), 2026, '2026-06-30', 'USD', 'x'),
      /Invalid grouping/
    );
    assert.throws(() => annualComparison(build(), 2026, '2026-06-30', 'ZZZ', 'merchant'));
  });
  test('CSV writes decimals and blank delta when not comparable', () => {
    const csv = annualCSV(build(), 2026, '2026-06-30', 'USD', 'merchant').split('\r\n');
    assert.equal(csv.length, 2);
    assert.equal(
      csv[1],
      '"Wendy’s",USD,2026-01-01,2026-06-30,2025-01-01,2025-06-30,18.00,10.00,8.00,4,1'
    );
    const only = ws([ex({ date: '2026-01-02', description: 'A', deltaMinor: -5 })]);
    const line = annualCSV(only, 2026, '2026-06-30', 'USD', 'merchant').split('\r\n')[1];
    assert.ok(line.endsWith(',0.05,,,1,0'));
  });
  test('csvCell neutralizes formula injection and quotes', () => {
    assert.equal(csvCell('=SUM(A1)'), '"\'=SUM(A1)"');
    assert.equal(csvCell('  -1'), '"\'  -1"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  });
  test('timeline yields null for years without records', () => {
    const t = annualTimeline(build(), 2026, '2026-06-30', 'USD', 'merchant', 'Wendy’s', '', 3);
    assert.deepEqual(
      t.map((x) => [x.year, x.to, x.net, x.records]),
      [
        [2024, '2024-06-30', null, 0],
        [2025, '2025-06-30', 1000, 1],
        [2026, '2026-06-30', 1800, 4],
      ]
    );
    assert.throws(
      () => annualTimeline(build(), 2026, '2026-06-30', 'USD', 'merchant', 'x', '', 21),
      /History length/
    );
  });
  test('suggestCategory requires two consistent prior matches', () => {
    const prior = [
      ex({
        id: 'q1',
        date: '2026-01-01',
        description: 'STARBUCKS 1',
        category: 'Coffee',
        deltaMinor: -1,
      }),
      ex({
        id: 'q2',
        date: '2026-01-02',
        description: 'Starbucks 2',
        category: 'Coffee',
        deltaMinor: -1,
      }),
    ];
    const target = ex({
      date: '2026-01-03',
      description: 'STARBUCKS 3',
      category: 'Uncategorized',
      deltaMinor: -1,
    });
    assert.deepEqual(suggestCategory(ws(prior), target), {
      category: 'Coffee',
      evidenceIds: ['q1', 'q2'],
    });
    assert.equal(suggestCategory(ws(prior.slice(0, 1)), target), null);
    const mixed = [
      ...prior,
      ex({ date: '2026-01-02', description: 'starbucks', category: 'Food', deltaMinor: -1 }),
    ];
    assert.equal(suggestCategory(ws(mixed), target), null);
    assert.equal(suggestCategory(ws(prior), { ...target, category: 'Dining' }), null);
  });
  test('addAnnualSample requires synthetic account and loads once', () => {
    const w = ws([]);
    assert.throws(() => addAnnualSample(w, '2026-01-01', 'a1'), /synthetic checking/);
    w.accounts.push({ id: 's', name: 'Sample checking', currency: 'USD' });
    addAnnualSample(w, '2026-06-01', 's');
    assert.equal(w.entries.length, 30);
    assert.ok(w.entries.every((e) => Number.isInteger(e.deltaMinor) && e.deltaMinor < 0));
    assert.throws(() => addAnnualSample(w, '2026-06-01', 's'), /already loaded/);
  });
});

// ---- credit ----
const PDF = new TextEncoder().encode('%PDF-1.4\n%fake\n');
const fresh = () => {
  const d = emptyCredit();
  addReport(d, { bureau: 'Experian', date: '2026-01-10', importedAt: '2026-01-11' }, 'r1');
  addReport(d, { bureau: 'Experian', date: '2026-03-10', importedAt: '2026-03-10' }, 'r2');
  return d;
};
const obs = (o) => ({
  alias: 'Card ...1234',
  kind: 'revolving',
  balanceMinor: 25000,
  limitMinor: 100000,
  status: 'current',
  page: 2,
  asOf: '2026-01-01',
  ...o,
});

describe('credit', () => {
  test('bureaus and defaults', () => {
    assert.deepEqual(BUREAUS, ['Experian', 'Equifax', 'TransUnion']);
    assert.deepEqual(emptyCredit(), { version: 1, reports: [], cases: [], refreshDays: 7 });
    validateCredit(emptyCredit());
  });
  test('validateCredit rejects bad structure', () => {
    assert.throws(
      () => validateCredit({ ...emptyCredit(), extra: 1 }),
      /Unknown credit data fields/
    );
    assert.throws(() => validateCredit({ ...emptyCredit(), refreshDays: 6 }), /7–365/);
    assert.throws(() => validateCredit({ ...emptyCredit(), refreshDays: 366 }), /7–365/);
  });
  test('addReport validates bureau, dates, duplicates and leaves data untouched on failure', () => {
    const d = fresh();
    assert.throws(
      () => addReport(d, { bureau: 'Acme', date: '2026-01-01', importedAt: '2026-01-01' }),
      /Unknown bureau/
    );
    assert.throws(
      () => addReport(d, { bureau: 'Equifax', date: '2026-02-02', importedAt: '2026-02-01' }),
      /Report date after import/
    );
    assert.throws(
      () => addReport(d, { bureau: 'Equifax', date: '2026-01-01', importedAt: '2026-01-01' }, 'r1'),
      /Duplicate report/
    );
    assert.throws(
      () =>
        addReport(
          d,
          { bureau: 'Equifax', date: '2026-01-01', importedAt: '2026-01-01' },
          'bad id!'
        ),
      /identifier/
    );
    assert.equal(d.reports.length, 2);
  });
  test('observations reject full identifiers, negatives, duplicates, late dates', () => {
    const d = fresh();
    addObservation(d, 'r1', obs());
    assert.throws(
      () => addObservation(d, 'r1', obs({ alias: 'card ...1234' })),
      /Duplicate account alias/
    );
    assert.throws(() => addObservation(d, 'r1', obs({ alias: 'Acct 123456' })), /masked suffix/);
    assert.throws(
      () => addObservation(d, 'r1', obs({ alias: 'SSN 123-45-6789' })),
      /masked suffix/
    );
    assert.throws(
      () => addObservation(d, 'r1', obs({ alias: 'B', balanceMinor: -1 })),
      /must not be negative/
    );
    assert.throws(() => addObservation(d, 'r1', obs({ alias: 'B', balanceMinor: 1.5 })));
    assert.throws(() => addObservation(d, 'r1', obs({ alias: 'B', page: 0 })), /evidence page/);
    assert.throws(
      () => addObservation(d, 'r1', obs({ alias: 'B', asOf: '2026-02-01' })),
      /after report/
    );
    assert.throws(() => addObservation(d, 'r1', obs({ alias: ' B' })), /Invalid credit text/);
    assert.throws(() => addObservation(d, 'nope', obs()), /Report missing/);
    assert.equal(d.reports[0].observations.length, 1);
  });
  test('inquiries reject duplicates (case-insensitive) and future dates', () => {
    const d = fresh();
    addInquiry(d, 'r1', { alias: 'Bank', date: '2026-01-05', page: 3 });
    assert.throws(
      () => addInquiry(d, 'r1', { alias: 'BANK', date: '2026-01-05', page: 4 }),
      /Duplicate inquiry/
    );
    assert.throws(
      () => addInquiry(d, 'r1', { alias: 'Other', date: '2026-01-11', page: 1 }),
      /Inquiry after report/
    );
    addInquiry(d, 'r1', { alias: 'Bank', date: '2026-01-06', page: 3 });
    removeInquiry(d, 'r1', 'Bank', '2026-01-05');
    assert.deepEqual(
      d.reports[0].inquiries.map((i) => i.date),
      ['2026-01-06']
    );
    assert.throws(() => removeInquiry(d, 'r1', 'Bank', '2026-01-05'), /missing/);
  });
  test('utilization sums only open revolving accounts with known limits', () => {
    const r = {
      observations: [
        obs({ alias: 'A', balanceMinor: 30000, limitMinor: 100000 }),
        obs({ alias: 'B', balanceMinor: 20000, limitMinor: 100000 }),
        obs({ alias: 'C', balanceMinor: null }),
        obs({ alias: 'D', limitMinor: 0 }),
        obs({ alias: 'E', status: 'closed' }),
        obs({ alias: 'F', kind: 'installment' }),
      ],
    };
    assert.deepEqual(utilization(r), {
      balance: 50000,
      limit: 200000,
      known: 2,
      unknown: 2,
      percent: 25,
    });
    assert.deepEqual(utilization({ observations: [] }), {
      balance: 0,
      limit: 0,
      known: 0,
      unknown: 0,
      percent: null,
    });
  });
  test('compareReports reports presence, field and inquiry changes', () => {
    const d = fresh();
    addObservation(d, 'r1', obs({ alias: 'Card', balanceMinor: 1000 }));
    addObservation(d, 'r1', obs({ alias: 'Gone' }));
    addObservation(d, 'r2', obs({ alias: 'CARD', balanceMinor: null }));
    addInquiry(d, 'r2', { alias: 'Lender', date: '2026-02-01', page: 5 });
    const out = compareReports(d.reports[0], d.reports[1]);
    assert.deepEqual(out, [
      {
        alias: 'CARD',
        field: 'balanceMinor',
        before: 'USD 10.00',
        after: 'Unknown',
        beforePage: 2,
        afterPage: 2,
      },
      {
        alias: 'Gone',
        field: 'Presence',
        before: 'Observed',
        after: 'Not observed',
        beforePage: 2,
        afterPage: null,
      },
      {
        alias: 'Lender',
        field: 'Inquiry 2026-02-01',
        before: 'Not observed',
        after: 'Observed',
        beforePage: null,
        afterPage: 5,
      },
    ]);
    assert.throws(() => compareReports(d.reports[0], d.reports[0]), /two different/);
  });
  test('refreshStatus uses latest report per bureau', () => {
    const d = fresh();
    const s = refreshStatus(d, '2026-03-16');
    assert.deepEqual(s[0], {
      bureau: 'Experian',
      last: '2026-03-10',
      due: '2026-03-17',
      reminder: false,
    });
    assert.equal(refreshStatus(d, '2026-03-17')[0].reminder, true);
    assert.deepEqual(s[1], { bureau: 'Equifax', last: null, due: null, reminder: true });
    assert.throws(() => refreshStatus(d, '03/17/2026'));
  });
  test('dispute lifecycle: draft -> sent -> resolved, with date rules', () => {
    const d = fresh();
    assert.throws(() => addCase(d, 'missing', 1, 'x', 'y'), /orphan/);
    assert.throws(() => addCase(d, 'r1', 1, '', 'y'), /Invalid credit text/);
    addCase(d, 'r1', 4, 'Balance wrong', 'Correct it', 'k1');
    assert.throws(
      () => updateCase(d, 'k1', 'resolved', '2026-02-01'),
      /Invalid dispute transition/
    );
    assert.throws(() => updateCase(d, 'k1', 'sent', undefined), /Submission date required/);
    assert.throws(
      () => updateCase(d, 'k1', 'sent', '2026-02-10', '2026-02-01'),
      /Reminder before submission/
    );
    assert.equal(d.cases[0].state, 'draft');
    updateCase(d, 'k1', 'sent', '2026-02-10', '2026-03-12');
    assert.throws(() => updateCase(d, 'k1', 'resolved', '2026-02-11'), /Submission date changed/);
    updateCase(d, 'k1', 'resolved', '2026-02-10');
    assert.equal(d.cases[0].state, 'resolved');
    const text = disputeDraft(d, 'k1');
    assert.match(text, /^DRAFT/);
    assert.match(text, /Experian/);
    assert.match(text, /dated 2026-01-10, page 4\./);
    assert.match(text, /No PDF archived/);
    removeReport(d, 'r1');
    assert.equal(d.cases.length, 0);
    assert.throws(() => removeReport(d, 'r1'), /Report missing/);
  });
  test('removeObservation matches exact alias', () => {
    const d = fresh();
    addObservation(d, 'r1', obs({ alias: 'Card' }));
    assert.throws(() => removeObservation(d, 'r1', 'card'), /missing/);
    removeObservation(d, 'r1', 'Card');
    assert.equal(d.reports[0].observations.length, 0);
  });
  test('PDF archive round-trips and detects tampering', async () => {
    const pdf = await archivePDF(PDF);
    assert.match(pdf.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(await recoverPDF(pdf), PDF);
    await assert.rejects(archivePDF(new TextEncoder().encode('hello world')), /valid PDF header/);
    const other = await archivePDF(new TextEncoder().encode('%PDF-1.7\nother'));
    await assert.rejects(
      recoverPDF({ sha256: pdf.sha256, data: other.data }),
      /fingerprint mismatch/
    );
    await assert.rejects(
      recoverPDF({ sha256: pdf.sha256, data: 'not base64!' }),
      /Invalid encoded/
    );
  });
  test('duplicate PDF fingerprints are rejected', async () => {
    const pdf = await archivePDF(PDF);
    const d = emptyCredit();
    addReport(d, { bureau: 'Equifax', date: '2026-01-01', importedAt: '2026-01-01', pdf }, 'a');
    assert.throws(
      () =>
        addReport(
          d,
          { bureau: 'TransUnion', date: '2026-01-01', importedAt: '2026-01-01', pdf },
          'b'
        ),
      /Duplicate or invalid PDF fingerprint/
    );
  });
  test('envelope validation', () => {
    validateCreditEnvelope(undefined);
    assert.throws(
      () => validateCreditEnvelope({ version: 2, salt: '', iv: '', ciphertext: '' }),
      /Unsupported/
    );
    assert.throws(
      () => validateCreditEnvelope({ version: 1, salt: 'AA==', iv: 'AA==', ciphertext: 'AA==' }),
      /Invalid credit vault/
    );
  });
  test('seal and open with passphrase; wrong passphrase fails', async () => {
    await assert.rejects(newCreditSession('short'), /12–1024/);
    const pass = 'correct horse battery';
    const s = await newCreditSession(pass);
    const d = fresh();
    addObservation(d, 'r1', obs());
    const env = await sealCredit(d, s);
    validateCreditEnvelope(env);
    const opened = await openCredit(env, pass);
    assert.deepEqual(opened.data, JSON.parse(JSON.stringify(d)));
    await assert.rejects(openCredit(env, 'wrong passphrase!!'));
  });
});

// ---- tax ----
const taxWs = () =>
  ws([
    ex({
      id: 't1',
      date: '2026-01-10',
      description: 'OFFICE DEPOT 1',
      category: 'Office',
      deltaMinor: -10000,
    }),
    ex({
      id: 't2',
      date: '2026-02-10',
      description: 'OFFICE DEPOT 1',
      category: 'Office',
      deltaMinor: -20000,
    }),
    ex({
      id: 't3',
      date: '2026-03-10',
      description: 'OFFICE DEPOT 1',
      category: 'Office',
      deltaMinor: -3333,
    }),
    ex({
      id: 't4',
      date: '2026-03-11',
      description: 'refund',
      kind: 'refund',
      refundOf: 't1',
      category: 'Office',
      deltaMinor: 2000,
    }),
    ex({ id: 't5', date: '2026-03-12', description: 'Salary', kind: 'income', deltaMinor: 99999 }),
  ]);
const T = '2026-04-01T00:00:00.000Z';

describe('tax', () => {
  test('taxBasis ignores cleared status but binds amount', () => {
    const e = taxWs().entries[0];
    assert.equal(taxBasis({ ...e, cleared: false }), taxBasis(e));
    assert.notEqual(taxBasis({ ...e, deltaMinor: -10001 }), taxBasis(e));
  });
  test('reviewTax enforces bounds and purpose', () => {
    const w = taxWs();
    assert.throws(() => reviewTax(w, 't5', 0, '', ''), /expense or refund/);
    assert.throws(() => reviewTax(w, 't1', 10001, 'x', ''), /Allocation outside/);
    assert.throws(() => reviewTax(w, 't1', -1, 'x', ''), /Allocation outside/);
    assert.throws(() => reviewTax(w, 't1', 1.5, 'x', ''));
    assert.throws(() => reviewTax(w, 't1', 100, '   ', ''), /purpose required/);
    assert.throws(() => reviewTax(w, 't1', 0, '', '', false, 'stale'), /Transaction changed/);
    assert.throws(() => reviewTax(w, 't4', 100, 'x', '', true), /unsplit expenses/);
    const r = reviewTax(w, 't1', 0, '', '', false, undefined, 'rv0', T);
    assert.equal(r.businessMinor, 0);
    assert.equal(w.tax.reviews.length, 1);
  });
  test('validateTax rejects corrupt archives', () => {
    const w = taxWs();
    reviewTax(w, 't1', 5000, ' Supplies ', ' rcpt ', true, undefined, 'rv1', T);
    assert.equal(w.tax.reviews[0].purpose, 'Supplies');
    validateTax(w);
    const bad = (patch) => ({ ...w, tax: { reviews: [{ ...w.tax.reviews[0], ...patch }] } });
    assert.throws(() => validateTax(bad({ businessMinor: 10001 })), /Invalid business allocation/);
    assert.throws(() => validateTax(bad({ reviewedAt: '2026-04-01' })), /review time/);
    assert.throws(() => validateTax(bad({ id: 'bad id' })), /tax review ID/);
    assert.throws(
      () => validateTax({ ...w, tax: { reviews: [w.tax.reviews[0], w.tax.reviews[0]] } }),
      /duplicate tax review ID/
    );
  });
  test('suggestion scales proportionally with half-up rounding', () => {
    const w = taxWs();
    reviewTax(w, 't1', 5000, 'Supplies', '', true, undefined, 'rv1', T);
    reviewTax(w, 't2', 10000, 'Supplies', '', false, undefined, 'rv2', T);
    const idx = suggestionIndex(w);
    const s = taxSuggestion(w.entries[2], idx);
    // 3333 * 0.5 = 1666.5 -> 1667
    assert.deepEqual(s, { businessMinor: 1667, purpose: 'Supplies', evidenceIds: ['t1', 't2'] });
    assert.equal(taxSuggestion(w.entries[0], idx), null); // no earlier evidence
  });
  test('inconsistent ratios or purposes produce no suggestion', () => {
    const w = taxWs();
    reviewTax(w, 't1', 5000, 'Supplies', '', true, undefined, 'rv1', T);
    reviewTax(w, 't2', 5000, 'Supplies', '', false, undefined, 'rv2', T);
    assert.equal(taxSuggestion(w.entries[2], suggestionIndex(w)), null);
  });
  test('taxReport totals, refunds and stale reviews', () => {
    const w = taxWs();
    reviewTax(w, 't1', 5000, 'Supplies', '', true, undefined, 'rv1', T);
    reviewTax(w, 't4', 2000, 'Supplies', '', false, undefined, 'rv4', T);
    w.entries[0].deltaMinor = -10000; // unchanged
    const r = taxReport(w, 2026, '2026-06-30', 'USD');
    assert.deepEqual(
      r.rows.map((x) => x.entry.id),
      ['t4', 't3', 't2', 't1']
    );
    const { summary } = r;
    assert.equal(summary.gross, 33333);
    assert.equal(summary.refunds, 2000);
    assert.equal(summary.net, 31333);
    assert.equal(summary.business, 3000);
    assert.equal(summary.personal, 5000); // t1: 10000-5000; t4 fully business
    assert.equal(summary.unreviewed, 23333);
    assert.equal(summary.reviewed, 2);
    assert.equal(summary.count, 4);
    assert.equal(summary.business + summary.personal + summary.unreviewed, summary.net);
    assert.equal(r.merchants.get('office depot 1').count, 4); // refund attributed to original merchant
    w.entries[0].description = 'Changed';
    const r2 = taxReport(w, 2026, '2026-06-30', 'USD');
    const t1 = r2.rows.find((x) => x.entry.id === 't1');
    assert.equal(t1.stale, true);
    assert.equal(t1.unreviewed, 10000);
    assert.throws(() => taxReport(w, 2026, '2026-06-30', 'USD', 'a2'), /currency mismatch/);
  });
  test('CSV exports use decimals and neutralize formulas', () => {
    const w = taxWs();
    reviewTax(w, 't1', 5000, '=HYPERLINK()', '', false, undefined, 'rv1', T);
    const lines = taxCSV(w, 2026, '2026-06-30', 'USD').split('\r\n');
    assert.equal(lines.length, 5);
    const t1 = lines.find((l) => l.startsWith('"t1"'));
    assert.ok(t1.includes(',100.00,0.00,100.00,50.00,50.00,0.00,Reviewed,"\'=HYPERLINK()",'));
    const sum = taxSummaryCSV(w, 2026, '2026-06-30', 'USD').split('\r\n');
    assert.equal(
      sum[1],
      'Total,"All expenses and refunds",USD,2026-01-01,2026-06-30,333.33,20.00,313.33,50.00,50.00,213.33,1,4'
    );
  });
  test('acceptTaxSuggestions applies only matching displayed suggestions', () => {
    const w = taxWs();
    reviewTax(w, 't1', 5000, 'Supplies', '', true, undefined, 'rv1', T);
    const e2 = w.entries[1];
    const s = taxSuggestion(e2, suggestionIndex(w));
    assert.equal(s.businessMinor, 10000);
    assert.throws(() => acceptTaxSuggestions(w, []), /Select 1–25/);
    const pick = { entryId: 't2', basis: taxBasis(e2), businessMinor: 10000, purpose: 'Supplies' };
    assert.throws(() => acceptTaxSuggestions(w, [pick, pick]), /Duplicate selected/);
    assert.throws(
      () => acceptTaxSuggestions(w, [{ ...pick, businessMinor: 9999 }]),
      /Suggestion changed/
    );
    assert.equal(w.tax.reviews.length, 1);
    assert.equal(acceptTaxSuggestions(w, [pick]), 1);
    assert.equal(w.tax.reviews.at(-1).businessMinor, 10000);
    assert.throws(() => acceptTaxSuggestions(w, [pick]), /Already reviewed/);
  });
});

describe('mutation-driven boundary checks', () => {
  test('annualComparison includes entries dated exactly on the period end (asOf)', () => {
    const w = ws([
      ex({ id: 'b1', date: '2026-06-30', description: 'STARBUCKS 1', deltaMinor: -450 }),
      ex({ id: 'b2', date: '2026-07-01', description: 'STARBUCKS 1', deltaMinor: -999 }),
    ]);
    const r = annualComparison(w, 2026, '2026-06-30', 'USD', 'merchant');
    assert.equal(r.current.count, 1);
    assert.equal(r.rows[0].current.gross, 450);
  });
  test('validateTax rejects a zero-amount expense snapshot', () => {
    const w = taxWs();
    reviewTax(w, 't1', 0, '', '', false, undefined, 'rv1', T);
    const b = JSON.parse(w.tax.reviews[0].basis);
    b[6] = 0;
    const bad = { ...w, tax: { reviews: [{ ...w.tax.reviews[0], basis: JSON.stringify(b) }] } };
    assert.throws(() => validateTax(bad), /Invalid reviewed amount/);
  });
  test('no suggestion when no earlier review opted in to remember', () => {
    const w = taxWs();
    reviewTax(w, 't1', 5000, 'Supplies', '', false, undefined, 'rv1', T);
    assert.equal(taxSuggestion(w.entries[1], suggestionIndex(w)), null);
  });
  test('acceptTaxSuggestions rejects more than 25 selections up front', () => {
    const w = taxWs();
    const picks = Array.from({ length: 26 }, (_, i) => ({
      entryId: 'z' + i,
      basis: 'x',
      businessMinor: 0,
      purpose: '',
    }));
    assert.throws(() => acceptTaxSuggestions(w, picks), /Select 1–25/);
  });
  test('dispute reminder may fall on the submission date itself', () => {
    const d = fresh();
    addCase(d, 'r1', 1, 'Wrong', 'Fix', 'k1');
    updateCase(d, 'k1', 'sent', '2026-02-10', '2026-02-10');
    assert.equal(d.cases[0].dueOn, '2026-02-10');
  });
});
