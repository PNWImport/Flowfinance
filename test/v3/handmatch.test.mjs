// A purchase added by hand must count once when its bank row arrives days later, by file or by SimpleFIN, and two real
// purchases must never be merged into one.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { matchByHand, sameName } from '../../v3/dist/handmatch.js';
import {
  createAccount,
  emptyWorkspace,
  record,
  updateEntry,
  validate,
} from '../../v3/dist/domain.js';
import { commitPreview, previewTable, rollbackImport } from '../../v3/dist/import.js';
import {
  commitStatement,
  planImport,
  prepareStatement,
  undoStatement,
} from '../../v3/dist/intake.js';
import { applySimplefinPlan, planSimplefinImport } from '../../v3/dist/simplefin.js';

const HEADERS = ['Date', 'Description', 'Amount'];
const MAPPING = {
  date: 'Date',
  description: 'Description',
  amount: 'Amount',
  positive: 'income',
  dateFormat: 'iso',
};
function ledger(...hand) {
  const w = emptyWorkspace();
  const a = createAccount(w, {
    name: 'Checking',
    kind: 'checking',
    currency: 'USD',
    openingMinor: 0,
  });
  const entries = hand.map(([date, description, amountMinor, over = {}]) =>
    record(w, {
      accountId: a.id,
      kind: 'expense',
      date,
      description,
      amountMinor,
      category: 'Home',
      ...over,
    })
  );
  return { w, a, entries };
}
const preview = ({ w, a }, rows) => previewTable(w, HEADERS, rows, a.id, MAPPING);
const verdicts = (p) =>
  p.rows.map((r) => r.error ?? (r.duplicate ? r.duplicateReason : r.hand ? 'check' : 'new'));
const fresh = (p) => p.rows.filter((r) => r.entry && !r.duplicate).map((r) => r.line);
const LOWES = ['2026-12-31', "Lowe's", 15000];
const POSTED = ['2027-01-03', "LOWE'S #1234 SEATTLE WA", '-150.00'];
const OTHER = ['2027-01-03', 'CITY WATER', '-40.00'];

test('names: what people write against what banks print', () => {
  for (const [written, bank] of [
    ["Lowe's", "LOWE'S #1234 SEATTLE WA"],
    ['Lowes', "LOWE'S #1234"],
    ["Lowe's", 'LOWES #00123*'],
    ['Walmart', 'WAL-MART #12 KENT WA'],
    ['Walmart', 'WM SUPERCENTER #1234'],
    ['Amazon', 'AMZN Mktp US*2K4RT'],
    ["Trader Joe's", 'TRADER JOE S #123'],
    ["McDonald's", 'MCDONALDSF1234'],
    ['7-Eleven', '7-ELEVEN 34567'],
    ['Home Depot', 'THE HOME DEPOT #4711'],
    ['Corner Cafe', 'SQ *CORNER CAFE'],
    ['Starbucks downtown', 'STARBUCKS STORE 00123'],
    ['Netflix', 'NETFLIX.COM'],
    ['Coffee', 'Coffee'],
  ])
    assert.ok(sameName(written, bank), `${written} / ${bank}`);
  for (const [written, bank] of [
    ["Lowe's", 'TARGET T-0042'],
    ['Home Depot', 'HOME GOODS #12'],
    ['Corner Cafe', 'CORNER MARKET'],
    ['Gas', 'GASTRO PUB'],
    ['Groceries', 'SAFEWAY #1'],
    ['Coffee', 'COFFEE HOUSE RENTALS'],
    ['A', 'AMAZON'],
    ['76', 'STORE 76'],
    ['漢字', 'LOWES'],
    // names that only start alike
    ['Dollar Tree', 'DOLLAR GENERAL #123'],
    ['Apple', "APPLEBEE'S 1234"],
    ['Car insurance', 'CAR WASH EXPRESS'],
    ['Burger King', 'BURGER BARN'],
  ])
    assert.ok(!sameName(written, bank), `${written} / ${bank}`);
});

test('file import: a hand entry that the bank posts days later is not added again', () => {
  const book = ledger(LOWES);
  const p = preview(book, [POSTED, OTHER]);
  assert.deepEqual(verdicts(p), ['by-hand', 'new']);
  assert.deepEqual(p.rows[0].hand, {
    id: book.entries[0].id,
    description: "Lowe's",
    date: '2026-12-31',
  });
  const batchId = commitPreview(book.w, p, fresh(p));
  validate(book.w);
  assert.equal(book.w.entries.length, 2);
  const [kept] = book.w.entries;
  assert.deepEqual(
    [kept.date, kept.description, kept.category, kept.bankRow],
    [
      '2026-12-31',
      "Lowe's",
      'Home',
      { date: '2027-01-03', description: "LOWE'S #1234 SEATTLE WA", batchId },
    ],
    'the user’s own words stay, and the entry knows its bank row'
  );
});

test('file import: how far apart the dates may be', () => {
  const verdict = (bankDate) => verdicts(preview(ledger(LOWES), [[bankDate, ...POSTED.slice(1)]]));
  for (const near of ['2026-12-29', '2026-12-31', '2027-01-05'])
    assert.deepEqual(verdict(near), ['by-hand'], near);
  for (const far of ['2026-12-28', '2027-01-06']) assert.deepEqual(verdict(far), ['new'], far);
});

test('file import: the same amount without the merchant is pointed out, not decided', () => {
  const p = preview(ledger(['2026-12-31', 'Groceries', 15000]), [POSTED]);
  assert.deepEqual(verdicts(p), ['check']);
  assert.equal(p.rows[0].hand.description, 'Groceries');
});

test('file import: another amount, account or direction is another transaction', () => {
  assert.deepEqual(verdicts(preview(ledger(LOWES), [['2026-12-31', "LOWE'S", '-150.01']])), [
    'new',
  ]);
  assert.deepEqual(verdicts(preview(ledger(LOWES), [['2026-12-31', "LOWE'S", '150.00']])), ['new']);
  const book = ledger(LOWES);
  const b = createAccount(book.w, {
    name: 'B',
    kind: 'checking',
    currency: 'USD',
    openingMinor: 0,
  });
  assert.deepEqual(verdicts(preview({ w: book.w, a: b }, [POSTED])), ['new']);
});

test('file import: a refund added by hand is matched with the money coming back', () => {
  const book = ledger(['2026-12-31', "Lowe's", 2000, { kind: 'refund' }]);
  assert.deepEqual(verdicts(preview(book, [['2027-01-02', "LOWE'S #1234", '20.00']])), ['by-hand']);
});

test('file import: equal purchases on nearby days pair one to one, the closest first', () => {
  const coffee = (date) => [date, 'Corner Cafe', 450];
  const row = (date) => [date, 'CORNER CAFE 0423', '-4.50'];
  const three = [row('2027-01-02'), row('2027-01-03'), row('2027-01-04')];
  assert.deepEqual(
    verdicts(preview(ledger(coffee('2027-01-02'), coffee('2027-01-03')), three)),
    ['by-hand', 'by-hand', 'new'],
    'the third coffee was not added by hand'
  );
  assert.deepEqual(verdicts(preview(ledger(coffee('2027-01-03')), three)), [
    'new',
    'by-hand',
    'new',
  ]);
});

test('file import: a later, equal purchase is not taken for one that already has its row', () => {
  const book = ledger(['2027-01-02', 'Corner Cafe', 450]);
  const first = preview(book, [['2027-01-03', 'CORNER CAFE 0423', '-4.50'], OTHER]);
  commitPreview(book.w, first, fresh(first));
  const second = preview(book, [
    ['2027-01-03', 'CORNER CAFE 0423', '-4.50'],
    OTHER,
    ['2027-01-05', 'CORNER CAFE 0423', '-4.50'],
  ]);
  assert.deepEqual(verdicts(second), ['by-hand', 'fingerprint', 'new']);
});

test('file import: ticking the row anyway adds it, and leaves the hand entry alone', () => {
  const book = ledger(LOWES);
  const p = preview(book, [POSTED]);
  commitPreview(book.w, p, [p.rows[0].line]);
  validate(book.w);
  assert.equal(book.w.entries.length, 2);
  assert.equal(book.w.entries[0].bankRow, undefined);
  // The row itself is in the ledger now, so it is known as such and no longer compared with the hand entry.
  assert.deepEqual(verdicts(preview(book, [POSTED])), ['fingerprint']);
});

test('file import: editing the entry keeps its bank row; rolling back and importing again counts once', () => {
  const book = ledger(LOWES);
  const p = preview(book, [POSTED, OTHER]);
  const batch = commitPreview(book.w, p, fresh(p));
  updateEntry(book.w, book.entries[0].id, {
    accountId: book.a.id,
    kind: 'expense',
    date: '2026-12-30',
    description: 'Paint and brushes',
    amountMinor: 15000,
    category: 'Repairs',
  });
  validate(book.w);
  assert.deepEqual(verdicts(preview(book, [POSTED, OTHER])), ['by-hand', 'fingerprint']);
  rollbackImport(book.w, batch);
  assert.deepEqual(
    book.w.entries.map((e) => e.description),
    ['Paint and brushes'],
    'a rollback never removes what the user typed'
  );
  const again = preview(book, [POSTED, OTHER]);
  assert.deepEqual(verdicts(again), ['by-hand', 'new']);
});

test('file import: imported, scheduled and transferred entries are never taken for hand entries', () => {
  for (const over of [{ sourceId: 'schedule:1' }, { batchId: 'b1', sourceRow: 2 }]) {
    const { w, a } = ledger([...LOWES, over]);
    assert.equal(
      matchByHand(w.entries, a.id, [
        { date: '2027-01-03', deltaMinor: -15000, description: "LOWE'S #1234" },
      ]).size,
      0,
      JSON.stringify(over)
    );
  }
});

test('file import: the same purchase every day for a week is counted once a day', () => {
  const day = (n) => `2027-01-${String(n).padStart(2, '0')}`;
  const ride = (n) => [day(n), 'Subway ride', 290];
  const row = (n) => [day(n), 'SUBWAY RIDE 0001', '-2.90'];
  for (const late of [0, 1, 2, 5]) {
    const book = ledger(...[4, 5, 6, 7, 8].map(ride));
    const p = preview(
      book,
      [4, 5, 6, 7, 8].map((n) => row(n + late))
    );
    assert.deepEqual(verdicts(p), Array(5).fill('by-hand'), `posted ${late} days later`);
    assert.equal(new Set(p.rows.map((r) => r.hand.id)).size, 5, 'each has its own');
  }
  // Friday's coffee posts on Monday and Monday's on Thursday: Monday's row is not Monday's coffee.
  const coffee = ledger(['2027-01-01', 'Corner Cafe', 450], ['2027-01-04', 'Corner Cafe', 450]);
  const posted = ['2027-01-04', '2027-01-07'].map((d) => [d, 'CORNER CAFE 0423', '-4.50']);
  assert.deepEqual(verdicts(preview(coffee, posted)), ['by-hand', 'by-hand']);
});

test('file import: another shop with the same amount on the bank date is a purchase of its own', () => {
  const book = ledger(LOWES);
  const first = preview(book, [POSTED, OTHER]);
  commitPreview(book.w, first, fresh(first));
  const target = ['2027-01-03', 'TARGET T-123', '-150.00'];
  assert.deepEqual(verdicts(preview(book, [target, POSTED])), ['new', 'by-hand']);
  assert.deepEqual(
    verdicts(preview(book, [target])),
    ['new'],
    'also without the row it stands for'
  );
});

test('file import: after an undo a corrected row may take the place of the first one', () => {
  const book = ledger(LOWES);
  const first = preview(book, [POSTED, OTHER]);
  rollbackImport(book.w, commitPreview(book.w, first, fresh(first)));
  validate(book.w);
  assert.equal(book.w.entries[0].bankRow.batchId, undefined);
  const moved = ['2027-01-04', ...POSTED.slice(1)];
  assert.deepEqual(verdicts(preview(book, [moved])), ['by-hand']);
  assert.deepEqual(
    verdicts(preview(book, [moved, POSTED])),
    ['new', 'by-hand'],
    'the first one wins'
  );
});

const csv = (...rows) =>
  new TextEncoder().encode(['Date,Description,Amount', ...rows.map((r) => r.join(','))].join('\n'));

/** A ledger with one import done by hand, so the columns are remembered and the next file needs no form. */
async function openBook(...hand) {
  const book = ledger(...hand);
  const bytes = csv(['2026-11-02', 'OLD ROW', '-1.00']);
  const p = await prepareStatement(
    book.w,
    bytes,
    'Acme4321_Activity.csv',
    'generic',
    book.a.id,
    MAPPING
  );
  commitStatement(book.w, p, [2]);
  book.w.revision++;
  return book;
}
const planned = (book, ...rows) => planImport(book.w, csv(...rows), 'Acme4321_Activity.csv');

test('one-button import: a sure match imports the rest; an unsure one goes to review', async () => {
  const sure = await openBook(LOWES);
  const plan = await planImport(sure.w, csv(POSTED, OTHER), 'Acme4321_Activity.csv');
  assert.deepEqual([plan.ready, plan.lines, plan.duplicates], [true, [3], 1]);
  commitStatement(sure.w, plan.prepared, plan.lines);
  validate(sure.w);
  assert.deepEqual(
    sure.w.entries.map((e) => e.description),
    ["Lowe's", 'OLD ROW', 'CITY WATER']
  );
  assert.equal(sure.w.entries[0].bankRow.date, '2027-01-03');

  const unsure = await openBook(['2026-12-31', 'Groceries', 15000]);
  const ask = await planImport(unsure.w, csv(POSTED, OTHER), 'Acme4321_Activity.csv');
  assert.equal(ask.ready, false);
  assert.match(ask.reason, /you added by hand around that day/);

  // A file that holds nothing but purchases added by hand has nothing to import.
  const all = await openBook(LOWES);
  const nothing = await planImport(all.w, csv(POSTED), 'Acme4321_Activity.csv');
  assert.deepEqual([nothing.ready, nothing.lines, nothing.duplicates], [true, [], 1]);
  assert.equal(nothing.matched, 1, 'but it can be marked as imported');
});

test('a file with nothing but hand entries can be recorded, so the next equal purchase is not hidden', async () => {
  const book = await openBook(['2027-01-02', 'Corner Cafe', 450]);
  const row = (date) => [date, 'CORNER CAFE 0423', '-4.50'];
  const plan = await planned(book, row('2027-01-03'));
  const batch = commitStatement(book.w, plan.prepared, []);
  book.w.revision++;
  validate(book.w);
  assert.deepEqual([batch.selected, batch.matched, book.w.entries.length], [0, 1, 2]);
  const next = await planned(book, row('2027-01-03'), row('2027-01-05'));
  assert.deepEqual([next.ready, next.lines, next.matched], [true, [3], 0]);
  // Only the later purchase, in a file that starts after the first one.
  const later = await planned(book, row('2027-01-05'));
  assert.deepEqual([later.ready, later.lines], [true, [2]]);
  // Undone, the file is new again and nothing the user typed is gone.
  undoStatement(book.w, batch.id);
  book.w.revision++;
  validate(book.w);
  assert.equal(book.w.entries.length, 2);
  assert.equal((await planned(book, row('2027-01-03'))).matched, 1);
  const again = await planned(book, row('2027-01-03'));
  assert.throws(
    () =>
      commitStatement(
        book.w,
        { ...again.prepared, preview: { ...again.prepared.preview, rows: [] } },
        []
      ),
    /Select at least one row/
  );
});

test('a hand match outside the statement dates does not stop the import', async () => {
  const book = ledger(LOWES);
  const p = await prepareStatement(
    book.w,
    csv(['2026-12-31', "LOWE'S", '-150.00'], OTHER),
    'x.csv',
    'generic',
    book.a.id,
    MAPPING,
    { from: '2027-01-01', to: '2027-01-31' },
    true
  );
  assert.deepEqual(verdicts(p.preview), ['Transaction outside declared statement period', 'new']);
  commitStatement(book.w, p, [3]);
  validate(book.w);
  assert.deepEqual(
    book.w.entries.map((e) => e.description),
    ["Lowe's", 'CITY WATER']
  );
  assert.equal(book.w.entries[0].bankRow, undefined);
});

const sync = (...transactions) => ({
  accounts: [{ id: 'SF-1', name: 'Checking', currency: 'USD', org: '', transactions }],
  errors: [],
});
const txn = (over = {}) => ({
  id: 'T1',
  posted: '2027-01-03',
  amount: '-150.00',
  pending: false,
  description: "LOWE'S #1234 SEATTLE WA",
  memo: '',
  ...over,
});

test('SimpleFIN: a hand entry that posts days later is linked, and a second sync adds nothing', () => {
  const book = ledger(LOWES);
  const plan = planSimplefinImport(book.w, sync(txn()));
  assert.deepEqual([plan.entries.length, plan.matched, plan.lookalikes.length], [0, 1, 0]);
  applySimplefinPlan(book.w, plan);
  validate(book.w);
  assert.equal(book.w.entries.length, 1);
  assert.equal(book.w.entries[0].description, "Lowe's");
  assert.ok(book.w.entries[0].sourceId);
  const again = planSimplefinImport(book.w, sync(txn()));
  assert.deepEqual([again.entries.length, again.matched, again.duplicate], [0, 0, 1]);
});

test('SimpleFIN: without the merchant the row is added, and the pair is reported', () => {
  const book = ledger(['2026-12-31', 'Groceries', 15000]);
  const plan = planSimplefinImport(book.w, sync(txn()));
  assert.equal(plan.entries.length, 1);
  assert.deepEqual(plan.lookalikes, [{ bank: "LOWE'S #1234 SEATTLE WA", hand: 'Groceries' }]);
});

test('SimpleFIN: each hand entry stands for one bank row', () => {
  const book = ledger(LOWES);
  const plan = planSimplefinImport(book.w, sync(txn(), txn({ id: 'T2', posted: '2027-01-04' })));
  assert.deepEqual([plan.entries.length, plan.matched], [1, 1]);
  assert.equal(plan.entries[0].date, '2027-01-04', 'the closest in date is the one linked');
});

test('SimpleFIN after a file import: the entry tied to the file’s row is the one linked', () => {
  const book = ledger(LOWES);
  const p = preview(book, [POSTED, OTHER]);
  commitPreview(book.w, p, fresh(p));
  const plan = planSimplefinImport(book.w, sync(txn()));
  assert.equal(plan.matched, 1);
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.adopt[0].entryId, book.entries[0].id);
});

test('SimpleFIN and files: a purchase added by hand counts once, whichever comes first', () => {
  const syncFirst = ledger(LOWES);
  applySimplefinPlan(syncFirst.w, planSimplefinImport(syncFirst.w, sync(txn())));
  const p = preview(syncFirst, [POSTED, OTHER]);
  assert.deepEqual(verdicts(p), ['by-hand', 'new']);
  commitPreview(syncFirst.w, p, fresh(p));
  validate(syncFirst.w);
  // The file had the day of the purchase, the sync has the day it was posted.
  const fileFirst = ledger(LOWES);
  const f = preview(fileFirst, [['2026-12-31', ...POSTED.slice(1)], OTHER]);
  commitPreview(fileFirst.w, f, fresh(f));
  const plan = planSimplefinImport(fileFirst.w, sync(txn()));
  assert.deepEqual([plan.entries.length, plan.matched], [0, 1]);
});

test('SimpleFIN: the same lunch five days running, synced every day, is counted five times', () => {
  const day = (n) => `2027-01-${String(n).padStart(2, '0')}`;
  const book = ledger();
  for (let today = 4; today <= 10; today++) {
    if (today <= 8)
      record(book.w, {
        accountId: book.a.id,
        kind: 'expense',
        date: day(today),
        description: 'Corner Cafe',
        amountMinor: 450,
        category: 'Food',
      });
    const posted = [4, 5, 6, 7, 8]
      .filter((n) => n + 2 <= today)
      .map((n) =>
        txn({ id: `L${n}`, posted: day(n + 2), amount: '-4.50', description: 'CORNER CAFE' })
      );
    applySimplefinPlan(book.w, planSimplefinImport(book.w, sync(...posted)));
  }
  validate(book.w);
  assert.equal(book.w.entries.length, 5);
});

test('SimpleFIN: a row that a file brought in keeps its entry, and the other one is the hand entry', () => {
  const book = ledger(['2027-01-01', "Lowe's", 15000]);
  const p = preview(book, [POSTED]);
  commitPreview(book.w, p, [p.rows[0].line]); // ticked: a second, real purchase
  const plan = planSimplefinImport(book.w, sync(txn(), txn({ id: 'T2', posted: '2027-01-04' })));
  assert.deepEqual([plan.entries.length, plan.matched], [0, 2]);
});

test('a damaged bank row is refused, as any damaged file is', () => {
  for (const bankRow of [
    null,
    'x',
    { date: '2027-02-30', description: 'X' },
    { date: '2027-02-03' },
    { date: '2027-02-03', description: 'X', batchId: '' },
  ])
    assert.throws(() => validate(ledger([...LOWES, { bankRow }]).w), JSON.stringify(bankRow));
});
