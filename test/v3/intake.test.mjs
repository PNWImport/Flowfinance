// Tests for intake.js helpers and statementtext.js parsing not covered by unit.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { emptyWorkspace, createAccount } from '../../v3/dist/domain.js';
import {
  headerKey,
  rememberedLayout,
  validateStatements,
  detectProfile,
  sniffDateFormat,
  isOFXFile,
  readStatement,
  statementTable,
  fileNameKey,
  suggestImport,
  prepareStatement,
  commitStatement,
  planImport,
  SIGNATURES,
} from '../../v3/dist/intake.js';
import { parseCSV } from '../../v3/dist/import.js';
import { money, toLines, findPeriod, parseStatement } from '../../v3/dist/statementtext.js';

const enc = (s) => new TextEncoder().encode(s);

function ws() {
  const w = emptyWorkspace();
  createAccount(w, { name: 'Chk', kind: 'checking', currency: 'USD', openingMinor: 0 }, 'chk');
  return w;
}
const batch = (over = {}) => ({
  id: 'b1',
  accountId: 'chk',
  sha256: 'a'.repeat(64),
  fileName: 'x.csv',
  profile: 'generic',
  importedAt: '2024-01-01T00:00:00Z',
  rows: 3,
  selected: 2,
  errors: 1,
  coverageConfirmed: false,
  ...over,
});
const layout = (header, mapping = {}) => ({
  header,
  delimiter: ',',
  mapping: { date: 'Date', amount: 'Amount', dateFormat: 'mdy', positive: 'income', ...mapping },
});

// One OCR-style line: tokens laid out left to right.
const line = (y, words, conf) => ({
  y,
  tokens: words.map((t, i) => ({ t, x0: i * 100, x1: i * 100 + 50, ...(conf ? { conf } : {}) })),
});

describe('money()', () => {
  test('plain and thousands-separated amounts', () => {
    assert.deepEqual(money('12.34'), {
      value: '12.34',
      negative: false,
      credit: false,
      debit: false,
    });
    assert.equal(money('1,234,567.89').value, '1234567.89');
    assert.equal(money('$1,000.00').value, '1000.00');
  });
  test('negative forms: leading minus, trailing minus, parentheses, minus after $', () => {
    for (const t of ['-5.00', '5.00-', '(5.00)', '$-5.00', '-$5.00', '($5.00)'])
      assert.equal(money(t)?.negative, true, t);
  });
  test('CR/DR markers', () => {
    assert.equal(money('5.00CR').credit, true);
    assert.equal(money('5.00dr').debit, true);
    assert.equal(money('5.00CR').negative, false);
  });
  test('trailing comma is tolerated', () => {
    assert.equal(money('7.50,').value, '7.50');
  });
  test('rejects unbalanced parentheses, wrong decimals, bad grouping and garbage', () => {
    for (const t of ['(5.00', '5.00)', '5', '5.0', '5.000', '1,23.45', 'abc', '', '12/31', '$'])
      assert.equal(money(t), undefined, t);
  });
});

describe('toLines()', () => {
  test('groups pdf.js items by y and orders by x', () => {
    const lines = toLines({
      items: [
        { str: 'World', x: 100, y: 11, w: 50, h: 10 },
        { str: 'Hello', x: 0, y: 10, w: 50, h: 10 },
        { str: 'Next', x: 0, y: 40, w: 40, h: 10 },
        { str: '   ', x: 0, y: 60, w: 10, h: 10 },
      ],
    });
    assert.equal(lines.length, 2);
    assert.deepEqual(
      lines[0].tokens.map((t) => t.t),
      ['Hello', 'World']
    );
    assert.deepEqual(
      lines[1].tokens.map((t) => t.t),
      ['Next']
    );
  });
  test('splits an item into words with proportional x positions', () => {
    const [l] = toLines({ items: [{ str: 'ab cd', x: 0, y: 0, w: 50, h: 10 }] });
    assert.deepEqual(l.tokens, [
      { t: 'ab', x0: 0, x1: 20 },
      { t: 'cd', x0: 30, x1: 50 },
    ]);
  });
  test('rejoins touching fragments of one word', () => {
    const [l] = toLines({
      items: [
        { str: '1,234.', x: 0, y: 0, w: 30, h: 10 },
        { str: '56', x: 30, y: 0, w: 10, h: 10 },
      ],
    });
    assert.deepEqual(
      l.tokens.map((t) => t.t),
      ['1,234.56']
    );
  });
  test('OCR lines pass through with blank tokens and empty lines dropped', () => {
    const out = toLines({
      lines: [
        {
          y: 1,
          tokens: [
            { t: 'A', x0: 0, x1: 1 },
            { t: ' ', x0: 2, x1: 3 },
          ],
        },
        { y: 2, tokens: [{ t: '', x0: 0, x1: 1 }] },
      ],
    });
    assert.equal(out.length, 1);
    assert.equal(out[0].tokens.length, 1);
  });
  test('missing items yields no lines', () => {
    assert.deepEqual(toLines({}), []);
  });
});

describe('findPeriod()', () => {
  test('numeric range with two-digit years and "to"', () => {
    assert.deepEqual(findPeriod('Period 01/01/24 to 01/31/24'), {
      from: '2024-01-01',
      to: '2024-01-31',
    });
  });
  test('named range crossing year end infers the earlier year', () => {
    assert.deepEqual(findPeriod('December 15 - January 14, 2024'), {
      from: '2023-12-15',
      to: '2024-01-14',
    });
  });
  test('named range with abbreviations and "through"', () => {
    assert.deepEqual(findPeriod('Sept. 1, 2023 through Sep 30, 2023'), {
      from: '2023-09-01',
      to: '2023-09-30',
    });
  });
  test('reversed or impossible ranges are ignored', () => {
    assert.equal(findPeriod('02/01/2024 - 01/01/2024'), undefined);
    assert.equal(findPeriod('02/30/2024 - 03/01/2024'), undefined);
    assert.equal(findPeriod('no dates here'), undefined);
  });
});

describe('parseStatement()', () => {
  test('uses the period to supply missing years, rolling back across year end', () => {
    const r = parseStatement(
      [
        {
          lines: [
            line(1, ['12/30', 'Coffee', 'Shop', '4.50']),
            line(2, ['01/02', 'Grocer', '20.00']),
          ],
        },
      ],
      { period: { from: '2023-12-15', to: '2024-01-14' } }
    );
    assert.deepEqual(
      r.transactions.map((t) => [t.date, t.amount, t.sign]),
      [
        ['2023-12-30', '-4.50', 'guess'],
        ['2024-01-02', '-20.00', 'guess'],
      ]
    );
  });
  test('section headings set the sign', () => {
    const r = parseStatement([
      {
        lines: [
          line(1, ['Deposits']),
          line(2, ['2024-01-05', 'Payroll', 'ACME', '1,500.00']),
          line(3, ['Withdrawals']),
          line(4, ['2024-01-06', 'Rent', 'Co', '900.00']),
        ],
      },
    ]);
    assert.deepEqual(
      r.transactions.map((t) => [t.amount, t.sign]),
      [
        ['1500.00', 'section'],
        ['-900.00', 'section'],
      ]
    );
  });
  test('running balance decides the sign', () => {
    const r = parseStatement([
      {
        lines: [
          line(1, ['Beginning', 'Balance', '100.00']),
          line(2, ['2024-01-02', 'Refund', 'Store', '10.00', '110.00']),
          line(3, ['2024-01-03', 'Market', 'Buy', '30.00', '80.00']),
        ],
      },
    ]);
    assert.deepEqual(
      r.transactions.map((t) => [t.amount, t.sign]),
      [
        ['10.00', 'balance'],
        ['-30.00', 'balance'],
      ]
    );
  });
  test('CR marker token and negative sign; liability flips negatives to money in', () => {
    const pages = [
      {
        lines: [
          line(1, ['2024-01-02', 'Return', 'Item', '5.00', 'CR']),
          line(2, ['2024-01-03', 'Card', 'Payment', '-50.00']),
        ],
      },
    ];
    const r = parseStatement(pages);
    assert.deepEqual(
      r.transactions.map((t) => [t.amount, t.sign]),
      [
        ['5.00', 'marker'],
        ['-50.00', 'sign'],
      ]
    );
    const card = parseStatement(pages, { liability: true });
    assert.equal(card.transactions[1].amount, '50.00');
  });
  test('dmy order and low OCR confidence', () => {
    const r = parseStatement([{ lines: [line(1, ['13/02/2024', 'Cafe', 'Latte', '3.00'], 70)] }], {
      dateOrder: 'dmy',
    });
    assert.equal(r.transactions[0].date, '2024-02-13');
    assert.equal(r.transactions[0].lowConfidence, true);
  });
  test('missing year without a period yields a row error', () => {
    const r = parseStatement([{ lines: [line(1, ['01/02', 'Coffee', 'Shop', '4.50'])] }]);
    assert.match(r.transactions[0].error, /Year not shown/);
  });
  test('balance tables and number-only rows are skipped', () => {
    const r = parseStatement([
      {
        lines: [
          line(1, ['2024-01-02', 'Lunch', 'Spot', '9.00']),
          line(2, ['Daily', 'ledger', 'balances']),
          line(3, ['2024-01-02', 'Ledger', 'Row', '91.00']),
        ],
      },
    ]);
    assert.equal(r.transactions.length, 1);
    assert.equal(r.skipped, 1);
  });
  test('nothing recognisable throws a helpful error', () => {
    assert.throws(
      () => parseStatement([{ lines: [line(1, ['hello', 'world'])] }]),
      /No transactions found/
    );
  });
});

describe('headerKey() / detectProfile()', () => {
  test('headerKey ignores case and spacing but keeps order', () => {
    assert.equal(headerKey([' Date ', 'Amount']), headerKey(['date', 'AMOUNT']));
    assert.notEqual(headerKey(['Date', 'Amount']), headerKey(['Amount', 'Date']));
  });
  test('detectProfile picks the most specific match, generic otherwise', () => {
    assert.equal(
      detectProfile(['Date', 'Description', 'Withdrawals', 'Deposits', 'Balance']).profile,
      'pnc'
    );
    assert.deepEqual(detectProfile(['foo', 'bar']), { profile: 'generic', label: undefined });
  });
  test('every bank layout the app recognises imports to the end', async () => {
    const out = {
      amount: '-12.50',
      debit: '12.50',
      withdrawal: '12.50',
      withdrawals: '12.50',
      'transaction type': 'debit',
    };
    for (const [profile, label, need] of SIGNATURES) {
      const cells = need.map(
        (h) =>
          out[h] ??
          (/date$/.test(h) ? '01/15/2027' : /^(description|payee|name)$/.test(h) ? 'Cafe' : '')
      );
      const w = ws(),
        id = 'chk';
      const text = `${need.join(',')}\n${cells.join(',')}\n`;
      const s = suggestImport(parseCSV(text), w, id);
      assert.equal(s.profile, profile, label);
      const p = await prepareStatement(
        w,
        new TextEncoder().encode(text),
        'a.csv',
        s.profile,
        id,
        s.mapping
      );
      assert.equal(p.preview.rows[0].error, undefined, label);
      assert.equal(commitStatement(w, p, [2]).profile, profile, label);
      const [e] = w.entries;
      assert.deepEqual([e.date, e.deltaMinor, e.description], ['2027-01-15', -1250, 'Cafe'], label);
    }
  });
  test('Schwab brokerage: buys and sells are listed, never selected as spending or income', async () => {
    const w = ws(),
      id = 'chk';
    const file = (...rows) =>
      ['Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount', ...rows].join('\n');
    const text = file(
      '01/15/2027,Buy,VTI,TOTAL MARKET ETF,10,$250.00,,"-$2,500.00"',
      '01/14/2027,Sell,AAPL,APPLE INC,5,$200.00,$0.02,$999.98',
      '01/13/2027,Qualified Dividend,VTI,TOTAL MARKET ETF,,,,$12.34'
    );
    const s = suggestImport(parseCSV(text), w, id);
    assert.equal(s.profile, 'schwab-brokerage');
    const p = await prepareStatement(w, enc(text), 'Individual_77.csv', s.profile, id, s.mapping);
    assert.deepEqual(
      p.preview.rows.map((r) => !!r.trade),
      [true, true, false]
    );
    // The next file of this account could be a one-button import, which takes every row: it asks instead.
    commitStatement(w, p, [4]);
    const later = enc(file('01/20/2027,Buy,VTI,TOTAL MARKET ETF,1,$251.00,,-$251.00'));
    assert.match((await planImport(w, later, 'Individual_77.csv')).reason, /buys or sells/);
  });
});

describe('sniffDateFormat()', () => {
  const rows = (vals) => vals.map((v) => ({ d: v }));
  test('ISO dates are certain', () => {
    assert.deepEqual(sniffDateFormat(rows(['2024-01-02']), 'd'), {
      dateFormat: 'iso',
      certain: true,
    });
  });
  test('a day above 12 proves the order', () => {
    assert.deepEqual(sniffDateFormat(rows(['01/02/2024', '01/25/2024']), 'd'), {
      dateFormat: 'mdy',
      certain: true,
    });
    assert.deepEqual(sniffDateFormat(rows(['25-01-2024']), 'd'), {
      dateFormat: 'dmy',
      certain: true,
    });
  });
  test('ambiguous, mixed, blank or contradictory input keeps the fallback', () => {
    assert.deepEqual(sniffDateFormat(rows(['01/02/2024']), 'd', 'dmy'), {
      dateFormat: 'dmy',
      certain: false,
    });
    assert.deepEqual(sniffDateFormat(rows(['2024-01-02', '01/25/2024']), 'd'), {
      dateFormat: 'mdy',
      certain: false,
    });
    assert.deepEqual(sniffDateFormat(rows(['13/01/2024', '01/13/2024']), 'd'), {
      dateFormat: 'mdy',
      certain: false,
    });
    assert.deepEqual(sniffDateFormat([{}], 'd'), { dateFormat: 'mdy', certain: false });
  });
});

describe('isOFXFile / readStatement / statementTable', () => {
  test('isOFXFile by extension or content', () => {
    assert.equal(isOFXFile('a.QFX', enc('')), true);
    assert.equal(isOFXFile('download', enc('OFXHEADER:100\nDATA:OFXSGML\n<OFX>')), true);
    assert.equal(isOFXFile('a.csv', enc('Date,Amount\n')), false);
  });
  test('readStatement parses quoted commas and tabs', () => {
    assert.deepEqual(readStatement('a,"b,c"\n1,2'), [
      ['a', 'b,c'],
      ['1', '2'],
    ]);
    assert.deepEqual(readStatement('a\tb', '\t'), [['a', 'b']]);
  });
  test('statementTable picks delimiter by extension and rejects .xls and bad UTF-8', async () => {
    assert.deepEqual(await statementTable(enc('a\tb'), 'x.TSV'), { text: 'a\tb', delimiter: '\t' });
    assert.equal((await statementTable(enc('a,b'), 'x.csv')).delimiter, ',');
    await assert.rejects(statementTable(enc('x'), 'old.xls'), /Old \.xls/);
    await assert.rejects(statementTable(new Uint8Array([0xff, 0xfe, 0x41]), 'x.csv'));
  });
});

describe('validateStatements()', () => {
  test('accepts absent and valid registries', () => {
    const w = ws();
    validateStatements(w);
    w.statements = [
      batch({ from: '2024-01-01', to: '2024-01-31', layout: layout('date\u001famount') }),
    ];
    validateStatements(w);
  });
  const bad = [
    [{ id: 'bad id!' }, /Invalid statement batch ID/],
    [{ sha256: 'xyz' }, /Invalid source metadata/],
    [{ profile: 'nope' }, /Invalid source metadata/],
    [{ importedAt: 'never' }, /Invalid import timestamp/],
    [{ rows: -1 }, /Invalid statement counts/],
    [{ rows: 1.5 }, /Invalid statement counts/],
    [{ trades: 0 }, /Invalid statement counts/],
    [{ selected: 0 }, /Invalid statement status/],
    [{ rows: 2 }, /Invalid statement status/],
    [{ from: '2024-01-01' }, /Incomplete statement period/],
    [{ from: '2024-02-01', to: '2024-01-01' }, /Invalid statement period/],
    [{ coverageConfirmed: true }, /Coverage requires statement dates/],
    [{ layout: { header: 'h', delimiter: ';', mapping: {} } }, /Invalid remembered layout/],
    [{ layout: layout('h', { bogus: 'x' }) }, /Invalid remembered layout/],
    [{ layout: layout('h', { dateFormat: 'ymd' }) }, /Invalid remembered layout/],
    [{ sourceAccount: '12345' }, /Invalid source account/],
  ];
  for (const [over, re] of bad)
    test(`rejects ${JSON.stringify(over)}`, () => {
      const w = ws();
      w.statements = [batch(over)];
      assert.throws(() => validateStatements(w), re);
    });
  test('rejects duplicate ids and unknown accounts', () => {
    const w = ws();
    w.statements = [batch(), batch()];
    assert.throws(() => validateStatements(w), /Invalid statement batch ID/);
    w.statements = [batch({ accountId: 'ghost' })];
    assert.throws(() => validateStatements(w));
  });
});

describe('rememberedLayout()', () => {
  const headers = ['Date', 'Amount'];
  test('reuses mapping re-read with current header case', () => {
    const w = ws();
    w.statements = [batch({ layout: layout(headerKey(headers)) })];
    assert.deepEqual(rememberedLayout(w, ['DATE', 'amount']), {
      profile: 'generic',
      delimiter: ',',
      mapping: { date: 'DATE', amount: 'amount', dateFormat: 'mdy', positive: 'income' },
    });
  });
  test('disagreeing imports are not reused without an account; rolled back ignored', () => {
    const w = ws();
    w.statements = [
      batch({ id: 'a', layout: layout(headerKey(headers)) }),
      batch({ id: 'b', layout: layout(headerKey(headers), { dateFormat: 'dmy' }) }),
    ];
    assert.equal(rememberedLayout(w, headers), undefined);
    assert.equal(rememberedLayout(w, headers, 'chk').mapping.dateFormat, 'dmy');
    w.statements[1].rolledBack = true;
    assert.equal(rememberedLayout(w, headers).mapping.dateFormat, 'mdy');
  });
  test('headers differing only by case are never remembered', () => {
    const w = ws();
    const h = ['Date', 'date'];
    w.statements = [batch({ layout: layout(headerKey(h)) })];
    assert.equal(rememberedLayout(w, h), undefined);
  });
});

describe('mutation-hardening', () => {
  test('toLines: items 6pt apart at h=10 are separate lines; a 2pt gap keeps words apart', () => {
    const lines = toLines({
      items: [
        { str: 'A', x: 0, y: 100, w: 5, h: 10 },
        { str: 'B', x: 0, y: 106, w: 5, h: 10 },
      ],
    });
    assert.deepEqual(
      lines.map((l) => l.tokens.map((t) => t.t)),
      [['A'], ['B']]
    );
    const gap = toLines({
      items: [
        { str: '12', x: 0, y: 0, w: 10, h: 10 },
        { str: '34', x: 12, y: 0, w: 10, h: 10 },
      ],
    });
    assert.deepEqual(
      gap[0].tokens.map((t) => t.t),
      ['12', '34']
    );
  });
  test('findPeriod: same-month named range stays in one year; single-day ranges are valid', () => {
    assert.deepEqual(findPeriod('Jan 1 - Jan 31, 2024'), { from: '2024-01-01', to: '2024-01-31' });
    assert.deepEqual(findPeriod('01/05/2024 - 01/05/2024'), {
      from: '2024-01-05',
      to: '2024-01-05',
    });
  });
  test('sniffDateFormat: 12 is a valid month so it proves nothing; looks past the first rows', () => {
    assert.deepEqual(sniffDateFormat(rows12(['12/01/2024']), 'd', 'mdy'), {
      dateFormat: 'mdy',
      certain: false,
    });
    const many = rows12([...Array(20).fill('01/02/2024'), '01/25/2024']);
    assert.deepEqual(sniffDateFormat(many, 'd'), { dateFormat: 'mdy', certain: true });
  });
  test('fileNameKey drops dates, copy suffixes and long digit runs but keeps account endings', () => {
    assert.equal(fileNameKey('Chase1234_Activity_20240131.CSV'), 'chase1234-activity.csv');
    assert.equal(fileNameKey('statement (2).csv'), 'statement.csv');
    assert.equal(fileNameKey('a (123) b.csv'), 'a-123-b.csv');
    assert.equal(fileNameKey('checking-123456.ofx'), 'checking.ofx');
    assert.equal(fileNameKey('Stmt 12345678 acct 99887766.csv'), 'stmt-acct.csv');
    assert.equal(fileNameKey('.hidden'), 'hidden');
  });
});

function rows12(vals) {
  return vals.map((v) => ({ d: v }));
}

describe('statementTable: summary lines before the header', () => {
  const HEADER = 'Date,Description,Amount,Running Bal.';
  const SUMMARY =
    'Description,,Summary Amt.\nBeginning balance as of 03/01/2024,,"1,000.00"\nTotal credits,,"10.00"\n\n';
  const ROWS = '\n03/14/2024,"COFFEE","-4.50","995.50"\n';
  test('a Bank of America checking export starts at its real header', async () => {
    const { text, delimiter } = await statementTable(enc(SUMMARY + HEADER + ROWS), 'stmt.csv');
    assert.equal(text, HEADER + ROWS);
    assert.equal(delimiter, ',');
    const crlf = (SUMMARY + HEADER + ROWS).replace(/\n/g, '\r\n');
    assert.ok((await statementTable(enc(crlf), 'stmt.csv')).text.startsWith(HEADER));
  });
  test('a file that starts with its header, or has no known header, is left as it is', async () => {
    for (const s of [HEADER + ROWS, 'When,What,How much\n2024-01-01,A,1\n', 'one line', ''])
      assert.equal((await statementTable(enc(s), 'stmt.csv')).text, s);
  });
});
