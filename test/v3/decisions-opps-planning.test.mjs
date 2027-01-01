// Tests for decisions.js, opportunities.js and planning.js. Run: node --test test/v3/decisions-opps-planning.test.mjs
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  emptyWorkspace,
  createAccount,
  record,
  transfer,
  setBudget,
  validate,
} from '../../v3/dist/domain.js';
import {
  canonical,
  digest,
  propose,
  prepareApproval,
  verifyReceipts,
  validateReceipts,
  decisionsAsOf,
  dueCandidates,
} from '../../v3/dist/decisions.js';
import {
  emptyOpportunities,
  validateOffer,
  validateOpportunities,
  saveOffer,
  removeOffer,
  toggleSaved,
  freshness,
  compareOffer,
  readSEC,
  readTreasury,
  loadSampleOffers,
  TREASURY_SOURCE,
} from '../../v3/dist/opportunities.js';
import {
  addSchedule,
  occurrences,
  postOccurrence,
  addGoal,
  goalSaved,
  contribute,
  goalProgress,
  balanceAt,
  markCleared,
  reconcile,
  validatePlanning,
  forecast,
} from '../../v3/dist/planning.js';

const ws = () => {
  const w = emptyWorkspace();
  createAccount(
    w,
    { name: 'Checking', kind: 'checking', currency: 'USD', openingMinor: 10000 },
    'chk'
  );
  return w;
};
const sched = (over = {}) => ({
  accountId: 'chk',
  kind: 'expense',
  description: 'Rent',
  category: 'Bills',
  amountMinor: 50000,
  frequency: 'monthly',
  start: '2024-01-31',
  active: true,
  ...over,
});

describe('planning: occurrences', () => {
  test('monthly anchors to the original day (Jan 31 -> Feb 29 -> Mar 31)', () => {
    assert.deepEqual(occurrences(sched(), '2024-01-01', '2024-04-30'), [
      '2024-01-31',
      '2024-02-29',
      '2024-03-31',
      '2024-04-30',
    ]);
  });
  test('weekly steps by 7 days and starts mid-range correctly', () => {
    const s = sched({ frequency: 'weekly', start: '2024-01-01' });
    assert.deepEqual(occurrences(s, '2024-01-10', '2024-01-31'), [
      '2024-01-15',
      '2024-01-22',
      '2024-01-29',
    ]);
  });
  test('yearly from Feb 29 clamps to Feb 28 in non-leap years', () => {
    const s = sched({ frequency: 'yearly', start: '2024-02-29' });
    assert.deepEqual(occurrences(s, '2024-01-01', '2028-12-31'), [
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ]);
  });
  test('respects end date, inactive schedules and ranges before start', () => {
    assert.deepEqual(occurrences(sched({ end: '2024-03-01' }), '2024-01-01', '2024-12-31'), [
      '2024-01-31',
      '2024-02-29',
    ]);
    assert.deepEqual(occurrences(sched({ active: false }), '2024-01-01', '2024-12-31'), []);
    assert.deepEqual(occurrences(sched(), '2023-01-01', '2023-12-31'), []);
    assert.deepEqual(occurrences(sched({ end: '2024-02-01' }), '2024-03-01', '2024-04-30'), []);
  });
  test('rejects inverted ranges and bad dates', () => {
    assert.throws(() => occurrences(sched(), '2024-02-01', '2024-01-01'), /Invalid range/);
    assert.throws(() => occurrences(sched(), 'garbage', '2024-01-01'));
    assert.throws(() => occurrences(sched({ start: '2024-13-01' }), '2024-01-01', '2024-02-01'));
  });
});

describe('planning: schedules, goals, reconciliation', () => {
  test('addSchedule refuses archived accounts; postOccurrence guards dates and duplicates', () => {
    const w = ws();
    w.accounts[0].archived = true;
    assert.throws(() => addSchedule(w, sched()), /Account archived/);
    w.accounts[0].archived = false;
    const s = addSchedule(w, sched(), 'rent');
    assert.equal(s.active, true);
    assert.throws(() => postOccurrence(w, 'rent', '2024-02-29', '2024-02-28'), /future/);
    assert.throws(() => postOccurrence(w, 'rent', '2024-02-15', '2024-03-01'), /Not an active/);
    assert.throws(() => postOccurrence(w, 'nope', '2024-02-29', '2024-03-01'), /Not an active/);
    const e = postOccurrence(w, 'rent', '2024-02-29', '2024-03-01', 'e1');
    assert.equal(e.deltaMinor, -50000);
    assert.equal(e.sourceId, 'recurring:rent:2024-02-29');
    assert.equal(e.cleared, false);
    assert.throws(() => postOccurrence(w, 'rent', '2024-02-29', '2024-03-01'), /already posted/);
    validate(w);
  });
  test('validatePlanning rejects bad schedules', () => {
    const w = ws();
    validatePlanning(w); // undefined planning is fine
    addSchedule(w, sched(), 'a');
    validatePlanning(w);
    for (const [patch, re] of [
      [{ amountMinor: 0 }, /Invalid scheduled amount/],
      [{ amountMinor: -5 }, /Invalid scheduled amount/],
      [{ kind: 'transfer' }, /Invalid schedule kind/],
      [{ end: '2023-01-01' }, /ends before start/],
      [{ frequency: 'daily' }, /Invalid recurrence/],
      [{ description: '   ' }, /Invalid planning text/],
    ]) {
      const c = structuredClone(w);
      Object.assign(c.planning.schedules[0], patch);
      assert.throws(() => validatePlanning(c), re);
    }
    const dup = structuredClone(w);
    dup.planning.schedules.push({ ...dup.planning.schedules[0] });
    assert.throws(() => validatePlanning(dup), /Duplicate planning ID/);
  });
  test('goal contributions sum exactly and cannot go negative or be zero', () => {
    const w = ws();
    addGoal(
      w,
      { name: 'Trip', currency: 'USD', targetMinor: 120000, targetDate: '2025-01-01' },
      'g'
    );
    contribute(w, 'g', '2024-01-01', 30000, 'c1');
    contribute(w, 'g', '2024-02-01', 15001, 'c2');
    contribute(w, 'g', '2024-03-01', -5001, 'c3');
    assert.equal(goalSaved(w.planning.goals[0]), 40000);
    assert.throws(() => contribute(w, 'g', '2024-04-01', -40001), /Invalid goal allocation/);
    assert.throws(() => contribute(w, 'g', '2024-04-01', 0), /Invalid goal allocation/);
    assert.throws(() => contribute(w, 'g', '2024-04-01', 1.5));
    assert.throws(() => contribute(w, 'missing', '2024-04-01', 1), /Goal not found/);
    assert.throws(() => contribute(w, 'g', '2024-02-30', 1));
    validatePlanning(w);
  });
  test('goalProgress: remaining, days, monthly need and capped percent', () => {
    const g = {
      targetMinor: 100000,
      targetDate: '2024-03-01',
      contributions: [{ id: 'a', date: '2024-01-01', amountMinor: 25000 }],
    };
    const p = goalProgress(g, '2024-01-01');
    assert.equal(p.saved, 25000);
    assert.equal(p.remaining, 75000);
    assert.equal(p.days, 60);
    assert.equal(p.monthlyMinor, Math.ceil(75000 / (60 / 30.4375)));
    assert.equal(p.percent, 25);
    const past = goalProgress(g, '2024-06-01');
    assert.equal(past.days, 0);
    assert.equal(past.monthlyMinor, 75000);
    const over = goalProgress({ ...g, contributions: [{ amountMinor: 150000 }] }, '2024-01-01');
    assert.equal(over.remaining, 0);
    assert.equal(over.percent, 100);
    // Short horizon (< 1 month) asks for the whole remainder, not more.
    assert.equal(goalProgress(g, '2024-02-25').monthlyMinor, 75000);
  });
  test('reconcile uses cleared entries only and refuses mismatches', () => {
    const w = ws();
    record(
      w,
      {
        accountId: 'chk',
        kind: 'expense',
        date: '2024-01-05',
        description: 'A',
        category: 'X',
        amountMinor: 1234,
      },
      'e1'
    );
    record(
      w,
      {
        accountId: 'chk',
        kind: 'income',
        date: '2024-01-06',
        description: 'B',
        category: 'Income',
        amountMinor: 999,
      },
      'e2'
    );
    assert.equal(balanceAt(w, 'chk', '2024-01-31', true), 10000);
    assert.throws(() => reconcile(w, 'chk', '2024-01-31', 8766), /Statement differs/);
    markCleared(w, 'e1', true);
    const r = reconcile(w, 'chk', '2024-01-31', 8766, 'r1');
    assert.deepEqual(r, {
      id: 'r1',
      accountId: 'chk',
      date: '2024-01-31',
      statementMinor: 8766,
      recordedMinor: 8766,
    });
    assert.throws(() => reconcile(w, 'chk', '2024-01-31', 8766.5));
    assert.throws(() => markCleared(w, 'missing', true), /Entry not found/);
    validatePlanning(w);
    w.planning.reconciliations[0].statementMinor = 1;
    assert.throws(() => validatePlanning(w), /Unmatched reconciliation/);
  });
  test('forecast includes scheduled occurrences after asOf only', () => {
    const w = ws();
    addSchedule(
      w,
      sched({ kind: 'income', amountMinor: 2500, start: '2024-01-15', description: 'Pay' }),
      'pay'
    );
    const f = forecast(w, '2024-01-15', '2024-03-31');
    assert.equal(f.opening.get('USD'), 10000);
    assert.deepEqual(
      f.events.map((e) => [e.date, e.source]),
      [
        ['2024-02-15', 'Scheduled'],
        ['2024-03-15', 'Scheduled'],
      ]
    );
    assert.equal(f.ending.get('USD'), 15000);
    assert.throws(() => forecast(w, '2024-02-01', '2024-01-01'), /Invalid forecast range/);
  });
});

const offer = (over = {}) => ({
  id: 'o1',
  provider: 'Bank',
  name: 'Savings',
  source: 'https://bank.example/rates',
  observed: '2024-06-01',
  expires: null,
  kind: 'savings',
  apyBps: 500,
  afterBps: null,
  promoDays: 0,
  capMinor: null,
  feeMinor: 0,
  bonusMinor: 0,
  depositMinor: 0,
  holdDays: 0,
  termDays: 0,
  penaltyMinor: null,
  notes: '',
  sample: false,
  ...over,
});
const scen = (over = {}) => ({
  balanceMinor: 1_000_000,
  reserveMinor: 0,
  eligibleDepositMinor: 0,
  currentBps: 0,
  days: 365,
  conditions: 'unknown',
  ...over,
});

describe('opportunities: offers', () => {
  test('validateOffer accepts a clean offer and rejects each bad field', () => {
    validateOffer(offer());
    for (const [patch, re] of [
      [{ source: 'http://bank.example/' }, /clean HTTPS/],
      [{ source: 'https://u:p@bank.example/' }, /clean HTTPS/],
      [{ source: 'https://bank.example:8443/' }, /clean HTTPS/],
      [{ expires: '2024-05-01' }, /Expiry precedes review/],
      [{ kind: 'stock' }, /Unsupported offer/],
      [{ apyBps: 10001 }, /out of range/],
      [{ apyBps: -1 }, /out of range/],
      [{ capMinor: 0 }, /Invalid cap/],
      [{ kind: 'cd', termDays: 0 }, /Invalid CD term/],
      [{ termDays: 30 }, /Invalid CD term/],
      [{ kind: 'cd', termDays: 365, promoDays: 30 }, /CD promotional/],
      [{ afterBps: 100 }, /Post-promotion rate without promotion/],
      [{ depositMinor: 100 }, /Bonus conditions without bonus/],
      [{ name: '' }, /Invalid opportunity text/],
      [{ notes: 'x'.repeat(2001) }, /Invalid offer notes/],
      [{ feeMinor: 1.5 }, undefined],
    ]) {
      assert.throws(() => validateOffer(offer(patch)), re);
    }
    assert.throws(() => validateOffer(offer({ source: 'not a url' })));
  });
  test('save, toggle, remove and duplicate handling', () => {
    const w = emptyWorkspace();
    assert.throws(() => removeOffer(w, 'x'), /No offers/);
    saveOffer(w, offer(), 'a');
    assert.throws(() => saveOffer(w, offer(), 'a'), /Duplicate offer/);
    assert.throws(() => toggleSaved(w, 'zzz'), /Offer not found/);
    toggleSaved(w, 'a');
    assert.deepEqual(w.opportunities.saved, ['a']);
    validateOpportunities(w.opportunities);
    toggleSaved(w, 'a');
    assert.deepEqual(w.opportunities.saved, []);
    toggleSaved(w, 'a');
    removeOffer(w, 'a');
    assert.deepEqual(w.opportunities.offers, []);
    assert.deepEqual(w.opportunities.saved, []);
  });
  test('validateOpportunities rejects dangling shortlist and foreign sources', () => {
    validateOpportunities(undefined);
    validateOpportunities(emptyOpportunities());
    assert.throws(
      () => validateOpportunities({ ...emptyOpportunities(), saved: ['ghost'] }),
      /Invalid shortlist/
    );
    const auction = {
      id: 'a',
      type: 'Bill',
      term: '4-Week',
      date: '2024-01-02',
      rate: '5.3',
      source: 'https://evil.example/',
    };
    assert.throws(
      () => validateOpportunities({ ...emptyOpportunities(), auctions: [auction] }),
      /Invalid Treasury source/
    );
    validateOpportunities({
      ...emptyOpportunities(),
      auctions: [{ ...auction, source: TREASURY_SOURCE }],
    });
    assert.throws(() => validateOpportunities({ offers: [] }), /Invalid opportunity state/);
  });
  test('freshness classifies sample, future, expired, stale and reviewed', () => {
    assert.equal(
      freshness(offer({ sample: true, observed: '2030-01-01' }), '2024-06-01'),
      'sample'
    );
    assert.equal(freshness(offer(), '2024-05-31'), 'future');
    assert.equal(freshness(offer({ expires: '2024-06-05' }), '2024-06-06'), 'expired');
    assert.equal(freshness(offer({ expires: '2024-06-05' }), '2024-06-05'), 'reviewed');
    assert.equal(freshness(offer(), '2024-06-08'), 'reviewed');
    assert.equal(freshness(offer(), '2024-06-09'), 'stale');
    assert.throws(() => freshness(offer(), '06/09/2024'));
  });
  test('loadSampleOffers produces four valid sample offers', () => {
    const w = emptyWorkspace();
    loadSampleOffers(w, '2024-06-01');
    assert.equal(w.opportunities.offers.length, 4);
    assert.ok(w.opportunities.offers.every((o) => o.sample));
    validateOpportunities(w.opportunities);
  });
});

describe('opportunities: compareOffer', () => {
  test('plain savings: 5% APY over 365 days on 10,000.00 yields exactly 500.00', () => {
    const r = compareOffer(offer(), scen(), '2024-06-01');
    assert.equal(r.available, 1_000_000);
    assert.equal(r.base, 0);
    assert.equal(r.interest, 50000);
    assert.equal(r.net, 50000);
    assert.equal(r.incremental, 50000);
    assert.equal(r.completeEstimate, true);
  });
  test('reserve is held back and fees subtract', () => {
    const r = compareOffer(
      offer({ feeMinor: 1000 }),
      scen({ reserveMinor: 600_000, currentBps: 100 }),
      '2024-06-01'
    );
    assert.equal(r.available, 400_000);
    assert.equal(r.base, 4000);
    assert.equal(r.interest, 20000);
    assert.equal(r.net, 19000);
    assert.equal(r.incremental, 15000);
    assert.equal(
      compareOffer(offer(), scen({ reserveMinor: 2_000_000 }), '2024-06-01').available,
      0
    );
  });
  test('cap: overflow earns the current rate', () => {
    const r = compareOffer(offer({ capMinor: 400_000 }), scen({ currentBps: 100 }), '2024-06-01');
    assert.equal(r.interest, 20000 + 6000);
  });
  test('CD horizon and penalty rules', () => {
    const cd = offer({ kind: 'cd', termDays: 365, apyBps: 400 });
    const long = compareOffer(cd, scen({ days: 400 }), '2024-06-01');
    assert.equal(long.interest, null);
    assert.equal(long.net, null);
    assert.match(long.reason, /maturity/);
    assert.match(compareOffer(cd, scen({ days: 100 }), '2024-06-01').reason, /penalty unknown/);
    const r = compareOffer({ ...cd, penaltyMinor: 5000 }, scen({ days: 365 }), '2024-06-01');
    assert.equal(r.penalty, 0);
    assert.equal(r.interest, 40000);
    const early = compareOffer({ ...cd, penaltyMinor: 5000 }, scen({ days: 100 }), '2024-06-01');
    assert.equal(early.penalty, 5000);
    assert.equal(early.net, early.interest - 5000);
  });
  test('promotion without after-rate is incomplete; with after-rate compounds', () => {
    const p = offer({ promoDays: 100 });
    assert.match(compareOffer(p, scen(), '2024-06-01').reason, /Post-promotion/);
    assert.equal(compareOffer(p, scen({ days: 100 }), '2024-06-01').reason, null);
    const r = compareOffer({ ...p, afterBps: 0 }, scen(), '2024-06-01');
    assert.equal(r.interest, Math.round(1_000_000 * Math.expm1((Math.log1p(0.05) * 100) / 365)));
  });
  test('bonus only counts when conditions confirmed; possibleBonus when unknown', () => {
    const b = offer({
      kind: 'bonus',
      apyBps: 0,
      bonusMinor: 30000,
      depositMinor: 500_000,
      holdDays: 90,
    });
    const unknown = compareOffer(b, scen({ eligibleDepositMinor: 500_000 }), '2024-06-01');
    assert.equal(unknown.bonus, 0);
    assert.equal(unknown.possibleBonus, 30000);
    assert.equal(unknown.conditionalIncremental, 30000);
    assert.equal(
      compareOffer(b, scen({ eligibleDepositMinor: 500_000, conditions: 'yes' }), '2024-06-01').net,
      30000
    );
    assert.equal(
      compareOffer(b, scen({ eligibleDepositMinor: 500_000, conditions: 'no' }), '2024-06-01')
        .possibleBonus,
      0
    );
    assert.equal(
      compareOffer(b, scen({ eligibleDepositMinor: 499_999, conditions: 'yes' }), '2024-06-01')
        .bonus,
      0
    );
    assert.equal(
      compareOffer(
        b,
        scen({ eligibleDepositMinor: 500_000, conditions: 'yes', days: 89 }),
        '2024-06-01'
      ).bonus,
      0
    );
  });
  test('invalid scenarios are refused', () => {
    assert.throws(() => compareOffer(offer(), scen({ days: 0 }), '2024-06-01'), /Invalid scenario/);
    assert.throws(
      () => compareOffer(offer(), scen({ conditions: 'maybe' }), '2024-06-01'),
      /Invalid scenario/
    );
    assert.throws(
      () => compareOffer(offer(), scen({ balanceMinor: -1 }), '2024-06-01'),
      /out of range/
    );
  });
});

describe('opportunities: SEC and Treasury parsers', () => {
  const sec = (recent) => ({ name: 'Acme Inc', cik: '0000320193', filings: { recent } });
  test('readSEC keeps known forms, builds sec.gov links, sorts newest first', () => {
    const rows = readSEC(
      sec({
        form: ['S-1', '10-K', 'S-1/A', 'RW'],
        filingDate: ['2024-01-01', '2024-02-01', '2024-03-01', '2023-12-01'],
        accessionNumber: [
          '0000320193-24-000001',
          'x',
          '0000320193-24-000002',
          '0000320193-23-000009',
        ],
        primaryDocument: ['s1.htm', 'k.htm', 's1a.htm', 'rw.htm'],
      })
    );
    assert.deepEqual(
      rows.map((r) => [r.form, r.stage, r.date]),
      [
        ['S-1/A', 'amendment', '2024-03-01'],
        ['S-1', 'registration', '2024-01-01'],
        ['RW', 'withdrawal', '2023-12-01'],
      ]
    );
    assert.equal(
      rows[1].source,
      'https://www.sec.gov/Archives/edgar/data/320193/000032019324000001/s1.htm'
    );
    validateOpportunities({ ...emptyOpportunities(), filings: rows });
  });
  test('readSEC rejects path traversal, bad CIK and ragged arrays', () => {
    const one = (doc) =>
      sec({
        form: ['S-1'],
        filingDate: ['2024-01-01'],
        accessionNumber: ['0000320193-24-000001'],
        primaryDocument: [doc],
      });
    assert.throws(() => readSEC(one('..')), /Invalid SEC document reference/);
    assert.throws(() => readSEC(one('a/b.htm')), /Invalid SEC document reference/);
    assert.throws(() => readSEC({ ...one('a.htm'), cik: 'abc' }), /Invalid CIK/);
    assert.throws(
      () =>
        readSEC(sec({ form: ['S-1'], filingDate: [], accessionNumber: [], primaryDocument: [] })),
      /Invalid SEC recent/
    );
    assert.throws(() => readSEC(null), /Invalid SEC JSON/);
  });
  test('readTreasury normalises null rates and validates CUSIP/rate', () => {
    const row = {
      security_type: 'Bill',
      security_term: '4-Week',
      auction_date: '2024-01-02',
      cusip: '912797GK7',
      high_investment_rate: '5.123',
    };
    const out = readTreasury({
      data: [
        row,
        { ...row, cusip: '912797GL5', high_investment_rate: 'null' },
        { ...row, cusip: '912797GM3', high_investment_rate: '' },
      ],
    });
    assert.deepEqual(out[0], {
      id: '912797GK7-2024-01-02',
      type: 'Bill',
      term: '4-Week',
      date: '2024-01-02',
      rate: '5.123',
      source: TREASURY_SOURCE,
    });
    assert.equal(out[1].rate, null);
    assert.equal(out[2].rate, null);
    assert.throws(() => readTreasury({ data: [{ ...row, cusip: '912797gk7' }] }), /Invalid CUSIP/);
    assert.throws(
      () => readTreasury({ data: [{ ...row, high_investment_rate: '-1' }] }),
      /Invalid investment rate/
    );
    assert.throws(
      () => readTreasury({ data: [{ ...row, high_investment_rate: '1e3' }] }),
      /Invalid investment rate/
    );
    assert.throws(() => readTreasury({}), /Invalid Treasury rows/);
  });
});

describe('decisions', () => {
  const budgetWs = () => {
    const w = ws();
    setBudget(w, { month: '2024-06', currency: 'USD', category: 'Food', limitMinor: 30000 });
    setBudget(w, { month: '2024-06', currency: 'USD', category: 'Fun', limitMinor: 5000 });
    w.budgets[0].id = 'food';
    w.budgets[1].id = 'fun';
    return w;
  };
  const cmd = (amountMinor = 7500) => ({
    kind: 'budget.reallocate',
    from: 'food',
    to: 'fun',
    amountMinor,
  });
  const NOW = 1_700_000_000_000;

  test('canonical sorts keys, drops undefined and rejects non-finite', () => {
    assert.equal(
      canonical({ b: 1, a: [true, null, 'x'], c: undefined }),
      '{"a":[true,null,"x"],"b":1}'
    );
    assert.throws(() => canonical({ a: NaN }), /Nonfinite/);
    assert.throws(() => canonical(Infinity), /Nonfinite/);
    assert.throws(() => canonical(() => 1), /Non-JSON/);
  });
  test('digest is key-order independent 64-hex', async () => {
    const a = await digest({ x: 1, y: 2 });
    assert.match(a, /^[a-f0-9]{64}$/);
    assert.equal(a, await digest({ y: 2, x: 1 }));
    assert.notEqual(a, await digest({ x: 1, y: 3 }));
  });
  test('propose does not mutate and reports exact impact', async () => {
    const w = budgetWs();
    const before = canonical(w);
    const p = await propose(w, cmd(), '2024-06-10', NOW);
    assert.equal(canonical(w), before);
    assert.equal(p.expires, NOW + 300000);
    assert.deepEqual(
      p.impact.map((i) => [i.label, i.before, i.after]),
      [
        ['Food allocation', 30000, 22500],
        ['Fun allocation', 5000, 12500],
      ]
    );
  });
  test('propose rejects non-allowlisted or malformed commands', async () => {
    const w = budgetWs();
    await assert.rejects(
      propose(w, { kind: 'entry.delete' }, '2024-06-10', NOW),
      /not allowlisted/
    );
    await assert.rejects(propose(w, cmd(0), '2024-06-10', NOW), /positive/);
    await assert.rejects(propose(w, cmd(30001), '2024-06-10', NOW), /exceeds source budget/);
    await assert.rejects(
      propose(w, { ...cmd(), to: 'food' }, '2024-06-10', NOW),
      /Invalid budget scope/
    );
    await assert.rejects(
      propose(w, { ...cmd(), extra: 1 }, '2024-06-10', NOW),
      /Invalid budget scope/
    );
  });
  test('approval commits once, builds a verifiable chain, and guards tampering/expiry', async () => {
    const w = budgetWs();
    const p = await propose(w, cmd(), '2024-06-10', NOW);
    await assert.rejects(prepareApproval(w, p, '0'.repeat(64), NOW), /not bound/);
    await assert.rejects(prepareApproval(w, p, p.digest, NOW + 300001), /expired/);
    const tampered = { ...p, impact: [{ ...p.impact[0], after: 1 }, p.impact[1]] };
    await assert.rejects(prepareApproval(w, tampered, p.digest, NOW), /not bound/);
    const prep = await prepareApproval(w, p, p.digest, NOW + 1000);
    assert.throws(() => prep.applyTo(w, NOW + 400000), /expired before commit/);
    const other = structuredClone(w);
    other.revision = 5;
    assert.throws(() => prep.applyTo(other, NOW + 2000), /Workspace changed/);
    prep.applyTo(w, NOW + 2000);
    assert.equal(w.budgets[0].limitMinor, 22500);
    assert.equal(w.budgets[1].limitMinor, 12500);
    assert.equal(w.receipts.length, 1);
    validateReceipts(w);
    const v = await verifyReceipts(w, prep.receipt.hash);
    assert.equal(v.count, 1);
    await assert.rejects(verifyReceipts(w, '0'.repeat(64)), /saved anchor/);
    await assert.rejects(
      prepareApproval(w, p, p.digest, NOW + 3000),
      /Workspace changed; regenerate/
    );
    assert.equal(decisionsAsOf(w, NOW).length, 0);
    assert.equal(decisionsAsOf(w, NOW + 1000).length, 1);
    const bad = structuredClone(w);
    bad.receipts[0].proposal.command.amountMinor = 7501;
    await assert.rejects(verifyReceipts(bad), /Proposal digest mismatch/);
    const broken = structuredClone(w);
    broken.receipts[0].seq = 2;
    assert.throws(() => validateReceipts(broken), /Broken receipt structure/);
  });
  test('recurring.record posts a due schedule occurrence; dueCandidates covers 30 days', async () => {
    const w = ws();
    addSchedule(w, sched({ start: '2024-05-20', amountMinor: 1234 }), 'rent');
    assert.deepEqual(
      dueCandidates(w, '2024-06-25').map((u) => u.date),
      ['2024-06-20']
    );
    assert.deepEqual(
      dueCandidates(w, '2024-06-19').map((u) => u.date),
      ['2024-05-20']
    );
    const p = await propose(
      w,
      { kind: 'recurring.record', scheduleId: 'rent', date: '2024-05-20' },
      '2024-06-19',
      NOW
    );
    assert.deepEqual([p.impact[0].before, p.impact[0].after], [10000, 8766]);
    await assert.rejects(
      propose(
        w,
        { kind: 'recurring.record', scheduleId: 'rent', date: '2024-06-20' },
        '2024-06-19',
        NOW
      ),
      /future/
    );
    await assert.rejects(
      propose(
        w,
        { kind: 'recurring.record', scheduleId: 'ghost', date: '2024-05-20' },
        '2024-06-19',
        NOW
      ),
      /Schedule does not exist/
    );
  });
});

describe('mutation-hardening: planning and compareOffer boundaries', () => {
  test('validatePlanning allows a one-day schedule where end equals start', () => {
    const w = ws();
    addSchedule(w, sched({ start: '2024-03-01', end: '2024-03-01' }), 'one');
    assert.doesNotThrow(() => validatePlanning(w));
    assert.deepEqual(occurrences(w.planning.schedules[0], '2024-01-01', '2024-12-31'), [
      '2024-03-01',
    ]);
  });
  test('forecast opening includes entries dated exactly asOf; later ones become events', () => {
    const w = ws();
    record(
      w,
      {
        accountId: 'chk',
        kind: 'expense',
        date: '2024-01-15',
        description: 'Same day',
        category: 'Food',
        amountMinor: 1234,
      },
      'e1'
    );
    record(
      w,
      {
        accountId: 'chk',
        kind: 'income',
        date: '2024-01-16',
        description: 'Next day',
        category: 'Pay',
        amountMinor: 500,
      },
      'e2'
    );
    const f = forecast(w, '2024-01-15', '2024-01-31');
    assert.equal(f.opening.get('USD'), 10000 - 1234);
    assert.deepEqual(
      f.events.map((e) => [e.date, e.deltaMinor, e.source]),
      [['2024-01-16', 500, 'Recorded']]
    );
    assert.equal(f.ending.get('USD'), 10000 - 1234 + 500);
  });
  test('forecast does not list future transfer legs as cash-flow events', () => {
    const w = ws();
    createAccount(w, { name: 'Savings', kind: 'savings', currency: 'USD', openingMinor: 0 }, 'sav');
    transfer(
      w,
      { from: 'chk', to: 'sav', amountMinor: 3000, date: '2024-01-20', description: 'Move' },
      ['p', 't1', 't2']
    );
    const f = forecast(w, '2024-01-15', '2024-01-31');
    assert.deepEqual(f.events, []);
    assert.equal(f.ending.get('USD'), 10000);
  });
  test('forecast counts a transfer side whose other side is outside the window', () => {
    const w = ws();
    createAccount(w, { name: 'Savings', kind: 'savings', currency: 'USD', openingMinor: 0 }, 'sav');
    transfer(
      w,
      { from: 'chk', to: 'sav', amountMinor: 3000, date: '2024-01-14', description: 'Move' },
      ['p', 't1', 't2']
    );
    // A matched bank transfer can land a day or two after it leaves.
    w.entries.find((e) => e.deltaMinor === 3000).date = '2024-01-17';
    const landed = forecast(w, '2024-01-15', '2024-01-31');
    assert.equal(landed.opening.get('USD'), 7000);
    assert.equal(landed.ending.get('USD'), 10000);
    const inFlight = forecast(w, '2024-01-10', '2024-01-15');
    assert.equal(inFlight.ending.get('USD'), 7000);
  });
  test('bonus is not eligible when nothing is available after the reserve', () => {
    const b = offer({ kind: 'bonus', apyBps: 0, bonusMinor: 30000, depositMinor: 0, holdDays: 0 });
    const r = compareOffer(b, scen({ reserveMinor: 1_000_000, conditions: 'yes' }), '2024-06-01');
    assert.equal(r.available, 0);
    assert.equal(r.bonus, 0);
    assert.equal(r.possibleBonus, 0);
  });
});
