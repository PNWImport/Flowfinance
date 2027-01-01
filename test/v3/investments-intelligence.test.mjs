// Tests for investments.js, intelligence.js (simulate/shift) and domain.js helpers not covered elsewhere.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  emptyWorkspace,
  createAccount,
  record,
  minor,
  decimal,
  add,
  monthISO,
  dayShift,
  dayGap,
  setBudget,
} from '../../v3/dist/domain.js';
import {
  symbol,
  quantity,
  price,
  quantityText,
  priceText,
  valueOf,
  impliedPrice,
  validateInvestments,
  addTrade,
  removeTrade,
  recordImportedTrades,
  removeBatchTrades,
  setPrice,
  clearPrice,
  holdings,
  investmentTotals,
  robinhoodTrades,
} from '../../v3/dist/investments.js';
import {
  shift,
  simulate,
  insights,
  merchantKey,
  learnedCategories,
  recurringCandidates,
} from '../../v3/dist/intelligence.js';
import { addSchedule } from '../../v3/dist/planning.js';

const SHARE = 100000000; // 1 share in 1e-8 units

function ws(code = 'USD', kind = 'brokerage') {
  const w = emptyWorkspace();
  createAccount(
    w,
    { name: 'Broker', kind, currency: code, openingMinor: 0, openingDate: '2024-01-01' },
    'acct1'
  );
  return w;
}
const buy = (w, date, qty, amountMinor, sym = 'VTI', id) =>
  addTrade(
    w,
    { accountId: 'acct1', date, symbol: sym, side: 'buy', quantity: qty, amountMinor },
    id
  );
const sell = (w, date, qty, amountMinor, sym = 'VTI', id) =>
  addTrade(
    w,
    { accountId: 'acct1', date, symbol: sym, side: 'sell', quantity: qty, amountMinor },
    id
  );

describe('symbol', () => {
  test('trims and upper-cases', () => {
    assert.equal(symbol('  vti '), 'VTI');
    assert.equal(symbol('brk.b'), 'BRK.B');
    assert.equal(symbol('BF-B'), 'BF-B');
  });
  test('rejects blank, garbage and over-long symbols', () => {
    for (const bad of ['', '   ', null, undefined, '$VTI', '.VTI', 'A B', 'ABCDEFGHIJKLMNOP']) {
      assert.throws(() => symbol(bad), /Enter a ticker symbol/);
    }
    assert.equal(symbol('ABCDEFGHIJKLMNO'), 'ABCDEFGHIJKLMNO'); // 15 chars is the limit
  });
});

describe('quantity and price parsing', () => {
  test('documented examples', () => {
    assert.equal(quantity('1.5'), 150000000);
    assert.equal(price('101.2345'), 101234500);
  });
  test('commas and whitespace are accepted', () => {
    assert.equal(quantity(' 1,000 '), 1000 * SHARE);
    assert.equal(price('1,234.5'), 1234500000);
  });
  test('smallest unit and precision limits', () => {
    assert.equal(quantity('0.00000001'), 1);
    assert.throws(
      () => quantity('0.000000001'),
      /Quantity must be a positive number with at most 8/
    );
    assert.equal(price('0.000001'), 1);
    assert.throws(() => price('1.0000001'), /Price must be a positive number with at most 6/);
  });
  test('zero, negatives, parentheses, currency symbols and garbage are rejected', () => {
    assert.throws(() => quantity('0'), /Quantity is zero or too large/);
    assert.throws(() => quantity('0.0'), /zero or too large/);
    for (const bad of ['-1', '(1)', '$5', 'abc', '', '1.', '.5', '1e3']) {
      assert.throws(() => price(bad), /Price must be a positive number/, bad);
    }
  });
  test('non-strings and over-long text are invalid', () => {
    assert.throws(() => quantity(5), /Invalid quantity/);
    assert.throws(() => price('1'.repeat(41)), /Invalid price/);
  });
  test('values above the safe range are rejected', () => {
    assert.throws(() => quantity('100000000'), /zero or too large/); // 1e16 units
    assert.equal(quantity('90000000'), 9000000000000000);
  });
});

describe('quantityText / priceText', () => {
  test('quantity text drops trailing zeros and has no forced decimals', () => {
    assert.equal(quantityText(150000000), '1.5');
    assert.equal(quantityText(2 * SHARE), '2');
    assert.equal(quantityText(1), '0.00000001');
  });
  test('price text keeps at least two decimals', () => {
    assert.equal(priceText(1000000), '1.00');
    assert.equal(priceText(101234500), '101.2345');
    assert.equal(priceText(1500000), '1.50');
  });
  test('round-trips with the parsers', () => {
    for (const s of ['0.123', '42', '7.00000001']) assert.equal(quantityText(quantity(s)), s);
    for (const s of ['0.01', '999.123456']) assert.equal(priceText(price(s)), s);
  });
});

describe('valueOf / impliedPrice', () => {
  test('values in minor units with half-up rounding', () => {
    assert.equal(valueOf(SHARE, 101234500, 'USD'), 10123); // $101.2345 -> 10123 cents
    assert.equal(valueOf(SHARE, 101235000, 'USD'), 10124); // .5 cent rounds up
    assert.equal(valueOf(SHARE / 2, 3000000, 'USD'), 150);
  });
  test('respects currency precision', () => {
    assert.equal(valueOf(2 * SHARE, 1500000000, 'JPY'), 3000);
    assert.equal(valueOf(SHARE, 1234567, 'KWD'), 1235);
  });
  test('implied price per share from a total', () => {
    assert.equal(impliedPrice(10123, SHARE, 'USD'), 101230000);
    assert.equal(impliedPrice(100000, 5 * SHARE, 'USD'), 200000000);
    assert.equal(impliedPrice(1000, 3 * SHARE, 'USD'), 3333333); // $3.333333
    assert.equal(impliedPrice(3000, 2 * SHARE, 'JPY'), 1500000000);
  });
  test('out-of-range results are rejected', () => {
    assert.throws(
      () => valueOf(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 'USD'),
      /Investment value exceeds safe range/
    );
  });
});

describe('addTrade / removeTrade', () => {
  test('records a normalized trade', () => {
    const w = ws();
    const t = buy(w, '2024-02-01', '1.5', 15000, ' vti', 't1');
    assert.deepEqual(t, {
      id: 't1',
      accountId: 'acct1',
      currency: 'USD',
      date: '2024-02-01',
      symbol: 'VTI',
      side: 'buy',
      qty: 150000000,
      amountMinor: 15000,
    });
    assert.equal(w.investments.trades.length, 1);
  });
  test('input validation messages', () => {
    const w = ws();
    assert.throws(() => buy(w, '2024-02-30', '1', 100), /Invalid calendar date/);
    assert.throws(() => buy(w, '2024/02/01', '1', 100), /Use YYYY-MM-DD/);
    assert.throws(() => buy(w, '2024-02-01', '1', -1), /Total must not be negative/);
    assert.throws(() => buy(w, '2024-02-01', '1', 1.5), /Unsafe monetary integer/);
    assert.throws(
      () =>
        addTrade(w, {
          accountId: 'acct1',
          date: '2024-02-01',
          symbol: 'VTI',
          side: 'hold',
          quantity: '1',
          amountMinor: 1,
        }),
      /Choose buy or sell/
    );
    assert.throws(
      () =>
        addTrade(w, {
          accountId: 'nope',
          date: '2024-02-01',
          symbol: 'VTI',
          side: 'buy',
          quantity: '1',
          amountMinor: 1,
        }),
      /Account does not exist/
    );
  });
  test('archived account is refused', () => {
    const w = ws();
    w.accounts[0].archived = true;
    assert.throws(() => buy(w, '2024-02-01', '1', 100), /Account archived/);
  });
  test('an exact duplicate is refused', () => {
    const w = ws();
    buy(w, '2024-02-01', '1', 100);
    assert.throws(() => buy(w, '2024-02-01', '1.0', 100), /already recorded/);
    buy(w, '2024-02-01', '1', 101); // different total is a different trade
    assert.equal(w.investments.trades.length, 2);
  });
  test('a sell cannot exceed what was held on its date', () => {
    const w = ws();
    buy(w, '2024-03-01', '2', 200);
    assert.throws(
      () => sell(w, '2024-02-01', '1', 100),
      /You held 0 VTI in this account on 2024-02-01/
    );
    assert.throws(() => sell(w, '2024-03-02', '3', 300), /You held 2 VTI/);
    sell(w, '2024-03-01', '2', 250); // same-day sell after buy is covered
    assert.equal(holdings(w)[0].qty, 0);
  });
  test('a sell entered late cannot use shares that a recorded later sell needs', () => {
    const w = ws();
    buy(w, '2024-01-01', '10', 1000);
    sell(w, '2024-03-01', '10', 1500);
    assert.throws(
      () => sell(w, '2024-02-01', '5', 600),
      /a later VTI sale already recorded would exceed/
    );
    assert.equal(w.investments.trades.length, 2);
    assert.equal(holdings(w)[0].incomplete, false);
    buy(w, '2024-01-15', '5', 500);
    sell(w, '2024-02-01', '5', 600); // covered now
    assert.equal(holdings(w)[0].incomplete, false);
  });
  test('a position with missing history still accepts a sell that is covered on its date', () => {
    const w = ws();
    buy(w, '2024-01-01', '2', 200);
    const old = { accountId: 'acct1', date: '2024-03-01', symbol: 'VTI', side: 'sell' };
    recordImportedTrades(w, [{ ...old, qty: 5 * SHARE, amountMinor: 1000 }], 'b');
    sell(w, '2024-02-01', '1', 120);
    assert.equal(w.investments.trades.length, 3);
  });
  test('removeTrade returns the trade and errors for unknown ids', () => {
    const w = ws();
    buy(w, '2024-02-01', '1', 100, 'VTI', 'a');
    assert.equal(removeTrade(w, 'a').id, 'a');
    assert.equal(w.investments.trades.length, 0);
    assert.throws(() => removeTrade(w, 'a'), /Trade does not exist/);
  });
});

describe('holdings and totals', () => {
  test('average cost, realised and unrealised gain', () => {
    const w = ws();
    buy(w, '2024-01-10', '10', 100000);
    buy(w, '2024-01-20', '10', 200000);
    sell(w, '2024-02-01', '5', 100000);
    const [h] = holdings(w);
    assert.equal(h.qty, 15 * SHARE);
    assert.equal(h.costMinor, 225000);
    assert.equal(h.realizedMinor, 25000);
    assert.equal(h.trades, 3);
    assert.equal(h.incomplete, false);
    assert.deepEqual(h.price, { date: '2024-02-01', priceMicro: 200000000, source: 'last-trade' });
    assert.equal(h.valueMinor, 300000);
    assert.equal(h.unrealizedMinor, 75000);
  });
  test('a user quote overrides the last trade price', () => {
    const w = ws();
    buy(w, '2024-01-10', '2', 20000);
    setPrice(w, { symbol: 'vti', currency: 'USD', date: '2024-05-01', price: '150' });
    const [h] = holdings(w);
    assert.equal(h.price.source, 'quote');
    assert.equal(h.valueMinor, 30000);
    assert.equal(h.unrealizedMinor, 10000);
    const t = investmentTotals(w).get('USD');
    assert.deepEqual(t, {
      costMinor: 20000,
      valueMinor: 30000,
      unrealizedMinor: 10000,
      realizedMinor: 0,
      positions: 1,
      valued: true,
      quoted: true,
    });
    clearPrice(w, 'VTI', 'USD');
    assert.equal(holdings(w)[0].price.source, 'last-trade');
    assert.equal(investmentTotals(w).get('USD').quoted, false);
  });
  test('setPrice keeps one quote per symbol/currency', () => {
    const w = ws();
    setPrice(w, { symbol: 'VTI', currency: 'USD', date: '2024-05-01', price: '1' });
    setPrice(w, { symbol: 'VTI', currency: 'USD', date: '2024-05-02', price: '2' });
    setPrice(w, { symbol: 'VTI', currency: 'EUR', date: '2024-05-02', price: '3' });
    assert.equal(w.investments.prices.length, 2);
    assert.equal(w.investments.prices.find((p) => p.currency === 'USD').priceMicro, 2000000);
    assert.throws(
      () => setPrice(w, { symbol: 'VTI', currency: 'XYZ', date: '2024-05-02', price: '2' }),
      /Unsupported currency/
    );
  });
  test('zero-cost position (e.g. a gift) has no price and leaves totals unvalued', () => {
    const w = ws();
    buy(w, '2024-01-10', '1', 0);
    const [h] = holdings(w);
    assert.equal(h.price, undefined);
    assert.equal(h.valueMinor, undefined);
    assert.equal(h.unrealizedMinor, undefined);
    assert.equal(investmentTotals(w).get('USD').valued, false);
  });
  test('closed positions count toward realised but not positions', () => {
    const w = ws();
    buy(w, '2024-01-10', '1', 1000);
    sell(w, '2024-01-11', '1', 1500);
    const t = investmentTotals(w).get('USD');
    assert.equal(t.positions, 0);
    assert.equal(t.realizedMinor, 500);
    assert.equal(t.costMinor, 0);
    assert.equal(holdings(w)[0].valueMinor, 0);
  });
  test('empty workspace has no holdings', () => {
    assert.deepEqual(holdings(emptyWorkspace()), []);
    assert.equal(investmentTotals(emptyWorkspace()).size, 0);
  });
});

describe('recordImportedTrades / removeBatchTrades', () => {
  const imported = (overrides = {}) => ({
    accountId: 'acct1',
    date: '2024-01-10',
    symbol: 'VTI',
    side: 'buy',
    qty: SHARE,
    amountMinor: 1000,
    ...overrides,
  });
  test('empty input adds nothing', () => {
    const w = ws();
    assert.equal(recordImportedTrades(w, [], 'b1'), 0);
    assert.equal(w.investments, undefined);
  });
  test('duplicates are matched by count across overlapping batches', () => {
    const w = ws();
    assert.equal(recordImportedTrades(w, [imported(), imported()], 'b1'), 2);
    assert.equal(recordImportedTrades(w, [imported(), imported(), imported()], 'b2'), 1);
    assert.equal(w.investments.trades.length, 3);
    // Rolling back b2 keeps the two trades b1 still carries.
    assert.equal(removeBatchTrades(w, 'b2'), 1);
    assert.equal(w.investments.trades.length, 2);
    assert.ok(w.investments.trades.every((t) => t.batchIds.length === 1 && t.batchIds[0] === 'b1'));
    assert.equal(removeBatchTrades(w, 'b1'), 2);
  });
  test('a hand-entered trade counts as recorded and is never tied to a batch', () => {
    const w = ws();
    buy(w, '2024-01-10', '1', 1000);
    assert.equal(recordImportedTrades(w, [imported()], 'b1'), 0);
    assert.equal(w.investments.trades[0].batchIds, undefined);
    assert.equal(removeBatchTrades(w, 'b1'), 0);
    assert.equal(w.investments.trades.length, 1);
  });
  test('an oversized imported sell is accepted and marked incomplete', () => {
    const w = ws();
    recordImportedTrades(w, [imported({ side: 'sell', qty: 5 * SHARE, amountMinor: 5000 })], 'b');
    recordImportedTrades(
      w,
      [imported({ date: '2024-01-01', qty: 2 * SHARE, amountMinor: 1000 })],
      'c'
    );
    const [h] = holdings(w);
    assert.equal(h.incomplete, true);
    assert.equal(h.qty, 0);
    assert.equal(h.costMinor, 0);
    // Only the 2 shares actually held count: proceeds 2/5 * 5000 = 2000, cost 1000.
    assert.equal(h.realizedMinor, 1000);
  });
  test('removeBatchTrades without investments returns 0', () => {
    assert.equal(removeBatchTrades(ws(), 'b'), 0);
  });
});

describe('validateInvestments', () => {
  const good = () => {
    const w = ws();
    buy(w, '2024-01-10', '1', 1000, 'VTI', 't1');
    setPrice(w, { symbol: 'VTI', currency: 'USD', date: '2024-01-11', price: '10' });
    return w;
  };
  test('absent or valid book passes', () => {
    assert.doesNotThrow(() => validateInvestments(ws()));
    assert.doesNotThrow(() => validateInvestments(good()));
  });
  test('structural problems are reported', () => {
    const w = good();
    w.investments.prices = null;
    assert.throws(() => validateInvestments(w), /Invalid investments/);
  });
  test('duplicate trade IDs, currency mismatch and bad sides are rejected', () => {
    let w = good();
    w.investments.trades.push({ ...w.investments.trades[0] });
    assert.throws(() => validateInvestments(w), /Invalid trade ID/);
    w = good();
    w.investments.trades[0].currency = 'EUR';
    assert.throws(() => validateInvestments(w), /Trade account or currency mismatch/);
    w = good();
    w.investments.trades[0].side = 'short';
    assert.throws(() => validateInvestments(w), /Invalid trade$/);
    w = good();
    w.investments.trades[0].batchIds = [];
    assert.throws(() => validateInvestments(w), /Invalid trade batch/);
  });
  test('duplicate or non-positive prices are rejected', () => {
    let w = good();
    w.investments.prices.push({ ...w.investments.prices[0] });
    assert.throws(() => validateInvestments(w), /Invalid price/);
    w = good();
    w.investments.prices[0].priceMicro = 0;
    assert.throws(() => validateInvestments(w), /Invalid price/);
  });
});

describe('robinhoodTrades', () => {
  const raw = [
    ['Activity Date', 'Instrument', 'Trans Code', 'Quantity'],
    ['1/2/2024', 'aapl', 'Buy', '1,000.5'],
    ['1/3/2024', 'AAPL', 'Sell', '2'],
    ['1/4/2024', '', 'Buy', '1'],
    ['1/5/2024', 'AAPL', 'Buy', '1'],
  ];
  const row = (line, deltaMinor) => ({
    line,
    trade: true,
    entry: { accountId: 'acct1', date: '2024-01-0' + line, deltaMinor },
  });
  test('parses buys and sells with absolute amounts', () => {
    const out = robinhoodTrades([row(2, -50000), row(3, 4000)], raw);
    assert.deepEqual(out[0].trade, {
      accountId: 'acct1',
      date: '2024-01-02',
      symbol: 'AAPL',
      side: 'buy',
      qty: 100050000000,
      amountMinor: 50000,
    });
    assert.equal(out[1].trade.side, 'sell');
    assert.equal(out[1].trade.amountMinor, 4000);
  });
  test('bad symbol or mismatched sign becomes a tradeError', () => {
    const out = robinhoodTrades([row(4, -100), row(5, 100)], raw);
    assert.equal(out[0].trade, true);
    assert.match(out[0].tradeError, /Enter a ticker symbol/);
    assert.equal(out[1].tradeError, 'Amount sign does not fit a buy');
  });
  test('rows without entry or trade flag pass through unchanged', () => {
    const r = { line: 2, entry: { accountId: 'a', date: '2024-01-01', deltaMinor: -1 } };
    assert.equal(robinhoodTrades([r], raw)[0], r);
  });
  test('missing columns are reported', () => {
    const out = robinhoodTrades(
      [row(2, -1)],
      [
        ['Date', 'Amount'],
        ['x', 'y'],
      ]
    );
    assert.equal(out[0].tradeError, 'No Instrument or Quantity column');
  });
});

describe('domain helpers', () => {
  test('minor parses signed decimals per currency precision', () => {
    assert.equal(minor('12.34', 'USD'), 1234);
    assert.equal(minor('-0.5', 'USD'), -50);
    assert.equal(minor('+7', 'USD'), 700);
    assert.equal(minor('1500', 'JPY'), 1500);
    assert.equal(minor('1.234', 'KWD'), 1234);
    assert.throws(() => minor('1.5', 'JPY'), /Too many decimal places for JPY/);
    assert.throws(() => minor('1,000', 'USD'), /Invalid decimal amount/);
    assert.throws(() => minor('$5', 'USD'), /Invalid decimal amount/);
    assert.throws(() => minor('(5)', 'USD'), /Invalid decimal amount/);
    assert.throws(() => minor('', 'USD'), /Invalid decimal amount/);
    assert.throws(() => minor('1', 'XXX'), /Unsupported currency/);
    assert.throws(() => minor('99999999999999999', 'USD'), /exceeds safe range/);
  });
  test('decimal formats minor units', () => {
    assert.equal(decimal(-5, 'USD'), '-0.05');
    assert.equal(decimal(1500, 'JPY'), '1500');
    assert.equal(decimal(1001, 'KWD'), '1.001');
  });
  test('add guards safe integers', () => {
    assert.equal(add(2, -5), -3);
    assert.throws(() => add(Number.MAX_SAFE_INTEGER, 1), /Unsafe monetary integer/);
  });
  test('monthISO', () => {
    assert.doesNotThrow(() => monthISO('2024-12'));
    for (const bad of ['2024-13', '2024-00', '0000-01', '2024-1']) {
      assert.throws(() => monthISO(bad), /Invalid month/);
    }
  });
  test('dayShift and dayGap across month, leap day and year', () => {
    assert.equal(dayShift('2024-02-28', 1), '2024-02-29');
    assert.equal(dayShift('2024-12-31', 1), '2025-01-01');
    assert.equal(dayShift('2024-03-01', -1), '2024-02-29');
    assert.equal(dayGap('2024-03-01', '2024-02-28'), 2);
    assert.equal(dayGap('2024-02-28', '2024-03-01'), 2);
  });
});

describe('intelligence: shift / simulate', () => {
  test('shift validates its date', () => {
    assert.equal(shift('2023-02-28', 1), '2023-03-01');
    assert.throws(() => shift('2023-02-29', 1), /Invalid calendar date/);
  });
  const cashWs = () => {
    const w = emptyWorkspace();
    createAccount(
      w,
      {
        name: 'Chk',
        kind: 'checking',
        currency: 'USD',
        openingMinor: 10000,
        openingDate: '2024-01-01',
      },
      'chk'
    );
    return w;
  };
  const base = {
    currency: 'USD',
    days: 5,
    incomeCutPct: 0,
    expenseRisePct: 0,
    shockMinor: 0,
    shockDay: 1,
  };
  test('future entries move both paths; shock moves only stress', () => {
    const w = cashWs();
    record(
      w,
      {
        accountId: 'chk',
        date: '2024-06-03',
        kind: 'expense',
        amountMinor: 4000,
        description: 'Rent',
        category: 'Housing',
      },
      'e1'
    );
    const r = simulate(w, '2024-06-01', {
      ...base,
      shockMinor: 7000,
      shockDay: 3,
      shockAccountId: 'chk',
    });
    assert.equal(r.points.length, 6);
    assert.deepEqual(r.points[0], { date: '2024-06-01', baseline: 10000, stress: 10000 });
    assert.deepEqual(r.ending, { date: '2024-06-06', baseline: 6000, stress: -1000 });
    assert.equal(r.minimum, -1000);
    assert.equal(r.firstBelowZero, '2024-06-04');
    assert.equal(r.paths[0].firstBelowZero, '2024-06-04');
  });
  test('parameter validation', () => {
    const w = cashWs();
    assert.throws(() => simulate(w, '2024-06-01', { ...base, days: 0 }), /Choose 1–365 days/);
    assert.throws(() => simulate(w, '2024-06-01', { ...base, days: 366 }), /Choose 1–365 days/);
    assert.throws(
      () => simulate(w, '2024-06-01', { ...base, incomeCutPct: 101 }),
      /Income reduction/
    );
    assert.throws(
      () => simulate(w, '2024-06-01', { ...base, expenseRisePct: 201 }),
      /Expense increase/
    );
    assert.throws(() => simulate(w, '2024-06-01', { ...base, shockMinor: -1 }), /nonnegative/);
    assert.throws(() => simulate(w, '2024-06-01', { ...base, shockDay: 6 }), /outside horizon/);
    assert.throws(
      () => simulate(w, '2024-06-01', { ...base, shockMinor: 1, shockAccountId: 'zzz' }),
      /Select an active cash account/
    );
  });
});

describe('intelligence: merchantKey / learnedCategories extras', () => {
  test('documented normalization example', () => {
    assert.equal(merchantKey('SQ *CORNER CAFE 0423 Seattle WA'), 'corner cafe seattle');
    assert.equal(merchantKey('Corner Cafe #12 SEATTLE WA'), 'corner cafe seattle');
  });
  test('generic or numeric-only descriptions give an empty key', () => {
    assert.equal(merchantKey('CHECK 1234'), '');
    assert.equal(merchantKey('Online Transfer'), '');
    assert.equal(merchantKey('12345'), '');
  });
  test('learned category needs two matches and a strict majority', () => {
    const w = cashWs2();
    const add1 = (d, cat, id) =>
      record(
        w,
        {
          accountId: 'c',
          date: d,
          kind: 'expense',
          amountMinor: 100,
          description: 'Blue Bottle',
          category: cat,
        },
        id
      );
    add1('2024-01-01', 'Coffee', 'a');
    assert.equal(learnedCategories(w).size, 0);
    add1('2024-01-02', 'Coffee', 'b');
    assert.equal(
      learnedCategories(w).get(JSON.stringify(['expense', 'blue bottle'])).category,
      'Coffee'
    );
    add1('2024-01-03', 'Dining', 'c');
    add1('2024-01-04', 'Dining', 'd');
    assert.equal(learnedCategories(w).has(JSON.stringify(['expense', 'blue bottle'])), false); // tie
  });
});

function cashWs2() {
  const w = emptyWorkspace();
  createAccount(
    w,
    { name: 'C', kind: 'checking', currency: 'USD', openingMinor: 0, openingDate: '2024-01-01' },
    'c'
  );
  return w;
}

describe('mutation-hardening', () => {
  const chkWs = () => {
    const w = emptyWorkspace();
    createAccount(
      w,
      {
        name: 'Chk',
        kind: 'checking',
        currency: 'USD',
        openingMinor: 0,
        openingDate: '2024-01-01',
      },
      'chk'
    );
    return w;
  };
  const sim = { currency: 'USD', days: 5, shockMinor: 0, shockDay: 1 };
  const sched = (kind, amountMinor) => ({
    accountId: 'chk',
    kind,
    description: kind,
    category: kind === 'income' ? 'Income' : 'Bills',
    amountMinor,
    frequency: 'monthly',
    start: '2024-06-03',
  });

  test('stress scales income down and expenses up, rounding half away from zero', () => {
    const w = chkWs();
    addSchedule(w, sched('income', 1001), 'inc');
    let r = simulate(w, '2024-06-01', { ...sim, incomeCutPct: 50, expenseRisePct: 0 });
    // 1001 * 50% = 500.5 -> 501
    assert.deepEqual(r.ending, { date: '2024-06-06', baseline: 1001, stress: 501 });

    const w2 = chkWs();
    addSchedule(w2, sched('expense', 1001), 'exp');
    r = simulate(w2, '2024-06-01', { ...sim, incomeCutPct: 0, expenseRisePct: 50 });
    // -1001 * 150% = -1501.5 -> -1502
    assert.deepEqual(r.ending, { date: '2024-06-06', baseline: -1001, stress: -1502 });
  });

  test('re-importing one of two duplicates tags only one existing trade with the new batch', () => {
    const w = ws();
    const t = {
      accountId: 'acct1',
      date: '2024-01-02',
      symbol: 'VTI',
      side: 'buy',
      qty: SHARE,
      amountMinor: 1000,
    };
    assert.equal(recordImportedTrades(w, [t, { ...t }], 'b1'), 2);
    assert.equal(recordImportedTrades(w, [{ ...t }], 'b2'), 0);
    assert.equal(w.investments.trades.filter((x) => x.batchIds.includes('b2')).length, 1);
    removeBatchTrades(w, 'b1');
    assert.equal(w.investments.trades.length, 1);
  });

  test('a budget spent exactly to its limit is not reported as over budget', () => {
    const w = chkWs();
    setBudget(w, { month: '2024-06', currency: 'USD', category: 'Food', limitMinor: 5000 });
    record(
      w,
      {
        accountId: 'chk',
        date: '2024-06-02',
        kind: 'expense',
        amountMinor: 5000,
        description: 'Groceries',
        category: 'Food',
      },
      'e1'
    );
    const ids = insights(w, '2024-06-10').map((i) => i.id);
    assert.ok(!ids.some((id) => id.startsWith('budget-') && !id.startsWith('budget-near-')));
  });
});

describe('recurringCandidates: next expected date', () => {
  const next = (dates) => {
    const w = emptyWorkspace();
    createAccount(w, { name: 'C', kind: 'checking', currency: 'USD', openingMinor: 0 }, 'chk');
    for (const date of dates)
      record(w, {
        accountId: 'chk',
        kind: 'expense',
        date,
        description: 'Rent',
        category: 'Home',
        amountMinor: 1000,
      });
    return recurringCandidates(w, dates.at(-1))[0]?.nextDate;
  };
  test('monthly and yearly keep the calendar day', () => {
    assert.equal(next(['2024-05-01', '2024-06-01', '2024-07-01']), '2024-08-01');
    assert.equal(next(['2024-10-15', '2024-11-15', '2024-12-15']), '2025-01-15');
    assert.equal(next(['2022-03-01', '2023-03-01', '2024-03-01']), '2025-03-01');
  });
  test('a month-end charge is clamped to short months and returns to its day', () => {
    assert.equal(next(['2024-01-31', '2024-02-29', '2024-03-31']), '2024-04-30');
    assert.equal(next(['2023-12-31', '2024-01-31', '2024-02-29']), '2024-03-31');
  });
  test('weekly is seven days on', () => {
    assert.equal(next(['2024-03-01', '2024-03-08', '2024-03-15']), '2024-03-22');
  });
});
