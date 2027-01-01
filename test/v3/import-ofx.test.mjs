// Edge-case tests for CSV import (import.js), OFX/QFX reading (ofx.js) and the .xlsx reader (xlsx.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { emptyWorkspace, createAccount, validate } from '../../v3/dist/domain.js';
import {
  parseCSV,
  previewCSV,
  previewTable,
  commitPreview,
  rollbackImport,
} from '../../v3/dist/import.js';
import { parseOFX, isOFX, decodeOFX } from '../../v3/dist/ofx.js';
import { readXLSX, isXLSX, toCSV } from '../../v3/dist/xlsx.js';
import { makeXLSX } from './fixture.mjs';

const ws = () => {
  const w = emptyWorkspace();
  createAccount(w, { name: 'Checking', kind: 'checking', currency: 'USD', openingMinor: 0 }, 'chk');
  return w;
};
const map = {
  date: 'Date',
  description: 'Description',
  amount: 'Amount',
  dateFormat: 'iso',
  positive: 'income',
};
const one = (w, amount, m = map) =>
  previewCSV(w, `Date,Description,Amount\n2024-03-05,Shop,"${amount}"\n`, 'chk', m).rows[0];

describe('parseCSV', () => {
  test('custom delimiter, empty cells and blank lines', () => {
    assert.deepEqual(parseCSV('a;b;c\n\n1;;3\r\n;;\n', ';'), [
      ['a', 'b', 'c'],
      ['1', '', '3'],
    ]);
  });
  test('trailing row without newline and a quoted empty last cell are kept', () => {
    assert.deepEqual(parseCSV('a,b\n1,""'), [
      ['a', 'b'],
      ['1', ''],
    ]);
  });
  test('rejects malformed quoting with clear messages', () => {
    assert.throws(() => parseCSV('a,"b\n'), /Unclosed CSV quote/);
    assert.throws(() => parseCSV('a,b"c\n'), /Quote in unquoted field/);
    assert.throws(() => parseCSV('"a"x,b\n'), /Unexpected character after closing quote/);
  });
  test('size limit', () => {
    assert.throws(() => parseCSV('x'.repeat(5_000_001)), /5 MB/);
  });
});

describe('previewCSV amounts (integer minor units)', () => {
  const cases = [
    ['-12.34', -1234],
    ['(12.34)', -1234],
    ['$1,234.56', 123456],
    ['-$1,234.56', -123456],
    ['+$5', 500],
    ['1,000,000', 100000000],
    ['0.01', 1],
  ];
  for (const [raw, want] of cases)
    test(`${raw} -> ${want}`, () => {
      const r = one(ws(), raw);
      assert.equal(r.error, undefined);
      assert.equal(r.entry.deltaMinor, want);
      assert.equal(r.entry.kind, want > 0 ? 'income' : 'expense');
    });
  test('garbage, blank, zero and too-precise amounts are row errors', () => {
    const w = ws();
    assert.match(one(w, 'abc').error, /Invalid decimal amount/);
    assert.match(one(w, '').error, /No amount on this row/);
    assert.match(one(w, '0.00').error, /Zero amount/);
    assert.match(one(w, '1.234').error, /Too many decimal places/);
    assert.match(one(w, '12,34').error, /Invalid decimal amount/);
  });
  test('positive: expense flips the sign convention', () => {
    const r = one(ws(), '25.00', { ...map, positive: 'expense' });
    assert.equal(r.entry.kind, 'expense');
    assert.equal(r.entry.deltaMinor, -2500);
  });
});

describe('amounts padded with zeros', () => {
  const read = (amount, code = 'USD') => {
    const w = emptyWorkspace();
    createAccount(w, { name: 'A', currency: code, kind: 'checking', openingMinor: 0 }, 'a');
    const map = {
      date: 'd',
      description: 't',
      amount: 'n',
      dateFormat: 'iso',
      positive: 'income',
    };
    const row = previewTable(w, ['d', 't', 'n'], [['2024-01-02', 'x', amount]], 'a', map).rows[0];
    return row.error ?? row.entry?.deltaMinor ?? row;
  };
  test('zeros beyond the currency are dropped', () => {
    assert.equal(read('-12.5000'), -1250);
    assert.equal(read('0.500'), 50);
    assert.equal(read('$1,234.500'), 123450);
    assert.equal(read('5000.00', 'JPY'), 5000);
  });
  test('a real extra decimal, or a possible thousands separator, is still refused', () => {
    for (const [v, code] of [['12.505'], ['12.5001'], ['12.500'], ['-123.000'], ['12.000', 'JPY']])
      assert.match(String(read(v, code)), /Too many decimal places/, v);
  });
});

describe('previewCSV dates and rows', () => {
  const at = (date, fmt) =>
    previewCSV(ws(), `Date,Description,Amount\n${date},X,1\n`, 'chk', { ...map, dateFormat: fmt })
      .rows[0];
  test('mdy and dmy reorder day and month with padding', () => {
    assert.equal(at('3/5/2024', 'mdy').entry.date, '2024-03-05');
    assert.equal(at('3/5/2024', 'dmy').entry.date, '2024-05-03');
    assert.equal(at('12-31-2024', 'mdy').entry.date, '2024-12-31');
  });
  test('wrong format and impossible dates are errors', () => {
    assert.match(at('2024-03-05', 'mdy').error, /Date does not match/);
    assert.match(at('31/12/2024', 'mdy').error, /date/i);
    assert.match(at('2023-02-29', 'iso').error, /date/i);
  });
  test('blank cells past the header are ignored; a filled one is still an error', () => {
    const p = previewCSV(
      ws(),
      'Date,Description,Amount\n2024-01-01,A,1,\n2024-01-01,B,1,, \n2024-01-01,C,1,9\n',
      'chk',
      map
    );
    assert.deepEqual(
      p.rows.map((r) => r.entry?.description ?? r.error),
      ['A', 'B', 'Column count differs from header']
    );
  });
  test('column count mismatch, missing description, multiline description', () => {
    const p = previewCSV(
      ws(),
      'Date,Description,Amount\n2024-01-01,A\n2024-01-01,,1\n2024-01-01,"a\nb",1\n',
      'chk',
      map
    );
    assert.match(p.rows[0].error, /Column count/);
    assert.match(p.rows[1].error, /Invalid description/);
    assert.equal(p.rows[2].entry.description, 'a · b');
    assert.deepEqual(
      p.rows.map((r) => r.line),
      [2, 3, 4]
    );
  });
  test('trailing one-cell disclaimer line is dropped', () => {
    const p = previewCSV(
      ws(),
      'Date,Description,Amount\n2024-01-01,A,1\n"Disclaimer text"\n',
      'chk',
      map
    );
    assert.equal(p.rows.length, 1);
  });
  test('header problems throw', () => {
    assert.throws(
      () => previewCSV(ws(), 'Date,Date,Amount\n', 'chk', map),
      /duplicate CSV headers/
    );
    assert.throws(
      () => previewCSV(ws(), 'Date,Desc,Amount\n', 'chk', map),
      /Missing column: Description/
    );
    assert.throws(() => previewCSV(ws(), '', 'chk', map), /Missing or duplicate/);
  });
  test('mapping validation', () => {
    const h = 'Date,Description,Amount,Debit\n';
    assert.throws(
      () => previewCSV(ws(), h, 'chk', { ...map, amount: undefined }),
      /Choose amount or debit\/credit/
    );
    assert.throws(
      () => previewCSV(ws(), h, 'chk', { ...map, debit: 'Debit' }),
      /Choose one amount mapping/
    );
  });
  test('archived account refused', () => {
    const w = ws();
    w.accounts[0].archived = true;
    assert.throws(() => previewCSV(w, 'Date,Description,Amount\n', 'chk', map), /Account archived/);
  });
});

describe('previewCSV debit/credit, direction, category, duplicates', () => {
  const dc = {
    date: 'Date',
    description: 'D',
    debit: 'Debit',
    credit: 'Credit',
    dateFormat: 'iso',
    positive: 'income',
  };
  test('debit/credit columns', () => {
    const p = previewCSV(
      ws(),
      'Date,D,Debit,Credit\n2024-01-01,a,12.50,\n2024-01-01,b,,3\n2024-01-01,c,1,2\n2024-01-01,d,,-3\n2024-01-01,e,-4.00,\n',
      'chk',
      dc
    );
    assert.equal(p.rows[0].entry.deltaMinor, -1250);
    assert.equal(p.rows[1].entry.deltaMinor, 300);
    assert.match(p.rows[2].error, /Invalid debit\/credit/);
    assert.match(p.rows[3].error, /Invalid debit\/credit/);
    assert.equal(p.rows[4].entry.deltaMinor, -400);
  });
  test('direction column', () => {
    const m = { ...map, direction: 'Dir' };
    const p = previewCSV(
      ws(),
      'Date,Description,Amount,Dir\n2024-01-01,a,5,Debit\n2024-01-01,b,5,CREDIT\n2024-01-01,c,5,maybe\n2024-01-01,d,-5,credit\n',
      'chk',
      m
    );
    assert.equal(p.rows[0].entry.deltaMinor, -500);
    assert.equal(p.rows[1].entry.deltaMinor, 500);
    assert.match(p.rows[2].error, /Unknown direction/);
    assert.match(p.rows[3].error, /Sign conflicts/);
  });
  test('default categories and blank category', () => {
    const p = previewCSV(
      ws(),
      'Date,Description,Amount,Cat\n2024-01-01,a,5,\n2024-01-01,b,-5,Food\n',
      'chk',
      {
        ...map,
        category: 'Cat',
      }
    );
    assert.equal(p.rows[0].entry.category, 'Uncategorized');
    assert.equal(p.rows[1].entry.category, 'Food');
    const q = previewCSV(
      ws(),
      'Date,Description,Amount\n2024-01-01,a,5\n2024-01-01,b,-5\n',
      'chk',
      map
    );
    assert.deepEqual(
      q.rows.map((r) => r.entry.category),
      ['Income', 'Uncategorized']
    );
  });
  test('duplicate within file by fingerprint, case-insensitive description', () => {
    const p = previewCSV(
      ws(),
      'Date,Description,Amount\n2024-01-01,Shop,-5\n2024-01-01,SHOP ,-5\n',
      'chk',
      map
    );
    assert.equal(p.rows[0].duplicate, false);
    assert.equal(p.rows[1].duplicateReason, 'fingerprint');
  });
  test('sourceId conflicts mark every row with that id', () => {
    const m = { ...map, sourceId: 'Id' };
    const p = previewCSV(
      ws(),
      'Date,Description,Amount,Id\n2024-01-01,a,-5,T1\n2024-01-01,a,-6,T1\n',
      'chk',
      m
    );
    assert.ok(p.rows.every((r) => r.duplicateReason === 'source-conflict'));
    assert.throws(() => commitPreview(ws(), p, [2]), /conflicting/);
  });
  test('source-match after commit', () => {
    const w = ws();
    const m = { ...map, sourceId: 'Id' };
    const csv = 'Date,Description,Amount,Id\n2024-01-01,a,-5,T1\n';
    commitPreview(w, previewCSV(w, csv, 'chk', m), [2]);
    assert.equal(w.entries[0].sourceId, 'T1');
    assert.equal(previewCSV(w, csv, 'chk', m).rows[0].duplicateReason, 'source-match');
  });
});

describe('previewTable / commitPreview / rollbackImport', () => {
  test('reader-rejected rows surface their error and firstLine numbering', () => {
    const p = previewTable(
      ws(),
      ['Date', 'Description', 'Amount'],
      [{ error: 'bad OFX' }, ['2024-01-01', 'x', '1']],
      'chk',
      map,
      10
    );
    assert.deepEqual(p.rows[0], { line: 10, error: 'bad OFX', duplicate: false });
    assert.equal(p.rows[1].line, 11);
  });
  test('commit guards', () => {
    const w = ws();
    const p = previewCSV(
      w,
      'Date,Description,Amount\n2024-01-01,a,-5\n2024-01-01,b,zz\n',
      'chk',
      map
    );
    assert.throws(() => commitPreview(w, p, []), /Select at least one row/);
    assert.throws(() => commitPreview(w, p, [2, 2]), /Duplicate row selection/);
    assert.throws(() => commitPreview(w, p, [3]), /Invalid or conflicting/);
    assert.throws(() => commitPreview(w, p, [99]), /Invalid or conflicting/);
  });
  test('commit records exact amounts and sourceRow, rollback removes batch', () => {
    const w = ws();
    const p = previewCSV(
      w,
      'Date,Description,Amount\n2024-01-01,a,"(1,234.56)"\n2024-01-02,b,7\n',
      'chk',
      map
    );
    const batch = commitPreview(w, p, [2, 3], 'B1');
    assert.equal(batch, 'B1');
    validate(w);
    const a = w.entries.find((e) => e.description === 'a');
    assert.equal(a.deltaMinor, -123456);
    assert.equal(a.sourceRow, 2);
    assert.throws(() => rollbackImport(w, 'nope'), /does not exist/);
    rollbackImport(w, 'B1');
    assert.equal(w.entries.length, 0);
  });
});

const ofx = (trns, extra = '') =>
  `OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>usd<BANKACCTFROM><ACCTID>123456789</BANKACCTFROM>${extra}<BANKTRANLIST><DTSTART>20240101<DTEND>20240131${trns}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const trn = (body) => `<STMTTRN>${body}</STMTTRN>`;

describe('OFX', () => {
  test('isOFX', () => {
    assert.equal(isOFX('OFXHEADER:100\n'), true);
    assert.equal(isOFX('\uFEFF<OFX>'), true);
    assert.equal(isOFX('<?xml?><?OFX OFXHEADER="200"?><OFX></OFX>'), true);
    assert.equal(isOFX('Date,Amount\n'), false);
  });
  test('parses SGML statement: amounts, dates, account tail, currency, period', () => {
    const r = parseOFX(
      ofx(
        trn(
          '<TRNTYPE>debit<DTPOSTED>20240115120000[-5:EST]<TRNAMT>-12.5<FITID>F1<NAME>Coffee &amp; Co<MEMO>card 1'
        ) + trn('<DTPOSTED>20240116<TRNAMT>+.5<MEMO>Interest')
      )
    );
    assert.equal(r.kind, 'bank');
    assert.equal(r.currency, 'USD');
    assert.equal(r.account, '6789');
    assert.deepEqual(r.period, { from: '2024-01-01', to: '2024-01-31' });
    assert.deepEqual(r.transactions[0], {
      index: 0,
      date: '2024-01-15',
      amount: '-12.5',
      description: 'Coffee & Co',
      memo: 'card 1',
      fitid: 'F1',
      type: 'DEBIT',
    });
    assert.equal(r.transactions[1].amount, '0.5');
    assert.equal(r.transactions[1].description, 'Interest');
    assert.equal(r.transactions[1].memo, undefined);
  });
  test('amount formats: decimal comma, trailing dot, -.x; garbage rejected', () => {
    const amt = (a) => parseOFX(ofx(trn(`<DTPOSTED>20240101<TRNAMT>${a}<NAME>x`))).transactions[0];
    assert.equal(amt('-1,25').amount, '-1.25');
    assert.equal(amt('10.').amount, '10');
    assert.equal(amt('-.75').amount, '-0.75');
    assert.match(amt('1,234.00').error, /Invalid amount/);
    assert.match(amt('').error, /Missing amount/);
  });
  test('per-transaction errors do not abort the file', () => {
    const r = parseOFX(
      ofx(
        trn('<DTPOSTED>20240230<TRNAMT>1<NAME>x') +
          trn('<TRNAMT>1<NAME>x') +
          trn('<DTPOSTED>20240101<TRNAMT>1') +
          trn('<DTPOSTED>20240101<TRNAMT>1<NAME>x<CURRENCY>EUR')
      )
    );
    assert.match(r.transactions[0].error, /Invalid posting date/);
    assert.match(r.transactions[1].error, /Missing or invalid posting date/);
    assert.match(r.transactions[2].error, /no NAME or MEMO/);
    assert.match(r.transactions[3].error, /Foreign-currency/);
  });
  test('a currency element naming another currency is refused, in SGML and XML form', () => {
    const read = (c) =>
      parseOFX(ofx(trn(`<DTPOSTED>20240101<TRNAMT>-5000<NAME>Hotel${c}`))).transactions[0];
    for (const tag of ['CURRENCY', 'ORIGCURRENCY'])
      for (const c of [
        `<${tag}><CURRATE>0.0067<CURSYM>JPY</${tag}>`,
        `<${tag}>\n<CURRATE>0.0067\n<CURSYM>JPY\n</${tag}>`,
        `<${tag}><CURRATE>0.0067</CURRATE><CURSYM>JPY</CURSYM></${tag}>`,
        `<${tag}><CURRATE>0.0067</${tag}>`,
      ])
        assert.match(read(c).error ?? 'accepted', /Foreign-currency/, c);
    assert.equal(read('<CURRENCY><CURRATE>1<CURSYM>USD</CURRENCY>').amount, '-5000');
  });
  test('XML payee NAME is used when there is no top-level NAME', () => {
    const r = parseOFX(
      ofx(
        trn('<DTPOSTED>20240101</DTPOSTED><TRNAMT>1</TRNAMT><PAYEE><NAME>Payee Inc</NAME></PAYEE>')
      )
    );
    assert.equal(r.transactions[0].description, 'Payee Inc');
  });
  test('credit card statement', () => {
    const t = ofx(trn('<DTPOSTED>20240101<TRNAMT>1<NAME>x')).replace(/STMTRS>/g, 'CCSTMTRS>');
    assert.equal(parseOFX(t).kind, 'credit-card');
  });
  test('invalid period becomes undefined', () => {
    const t = ofx(trn('<DTPOSTED>20240101<TRNAMT>1<NAME>x')).replace('20240131', '20241399');
    assert.equal(parseOFX(t).period, undefined);
  });
  test('file-level refusals', () => {
    assert.throws(() => parseOFX('hello'), /Not an OFX/);
    assert.throws(() => parseOFX('<OFX><INVSTMTRS></INVSTMTRS></OFX>'), /Investment statements/);
    assert.throws(() => parseOFX('<OFX></OFX>'), /No bank or credit-card statement/);
    const two = '<OFX><STMTRS></STMTRS><STMTRS></STMTRS></OFX>';
    assert.throws(() => parseOFX(two), /holds 2 account statements/);
    assert.throws(() => parseOFX(ofx('')), /no transactions/);
  });
  test('decodeOFX honours CHARSET:1252 and falls back from invalid UTF-8', () => {
    const body = (h) => new Uint8Array([...Buffer.from(h), 0xe9]);
    assert.equal(decodeOFX(body('CHARSET:1252\n')).slice(-1), 'é');
    assert.equal(decodeOFX(body('OFXHEADER:100\n')).slice(-1), 'é');
    assert.equal(decodeOFX(new Uint8Array(Buffer.from('caf\u00e9'))), 'caf\u00e9');
  });
});

describe('XLSX', () => {
  test('isXLSX requires extension and zip magic', () => {
    assert.equal(isXLSX('a.XLSX', [0x50, 0x4b]), true);
    assert.equal(isXLSX('a.xls', [0x50, 0x4b]), false);
    assert.equal(isXLSX('a.xlsx', [0x00, 0x4b]), false);
  });
  test('toCSV quotes and escapes, and round-trips through parseCSV', () => {
    const rows = [
      ['a', 'b"c'],
      ['1,2', 'x\ny'],
    ];
    assert.equal(toCSV(rows), '"a","b""c"\n"1,2","x\ny"\n');
    assert.deepEqual(parseCSV(toCSV(rows)), rows);
  });
  test('shared strings, booleans, gaps, padding and float cleanup', async () => {
    const sheet =
      '<row><c r="A1" t="s"><v>0</v></c><c r="C1" t="b"><v>1</v></c></row>' +
      '<row><c r="B2"><v>19.989999999999998</v></c></row><row><c r="A3" t="e"><v>#N/A</v></c></row>';
    const rows = await readXLSX(makeXLSX(sheet, { shared: ['Tom &amp; Jerry'] }));
    assert.deepEqual(rows, [
      ['Tom & Jerry', '', 'TRUE'],
      ['', '19.99', ''],
    ]);
  });
  test('date-styled serials become ISO dates (1900 and 1904 systems)', async () => {
    const styles =
      '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>';
    const sheet = '<row><c r="A1" s="1"><v>45292</v></c><c r="B1" s="0"><v>45292</v></c></row>';
    assert.deepEqual(await readXLSX(makeXLSX(sheet, { styles })), [['2024-01-01', '45292']]);
    assert.deepEqual(await readXLSX(makeXLSX(sheet, { styles, date1904: true, store: true })), [
      ['2028-01-02', '45292'],
    ]);
  });
  test('accounting custom format is not mistaken for a date', async () => {
    const styles =
      '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="_(&quot;$&quot;* #,##0.00_)"/></numFmts><cellXfs><xf numFmtId="164"/></cellXfs></styleSheet>';
    assert.deepEqual(
      await readXLSX(makeXLSX('<row><c r="A1" s="0"><v>12.5</v></c></row>', { styles })),
      [['12.5']]
    );
  });
  test('errors: empty sheet, not a zip', async () => {
    await assert.rejects(readXLSX(makeXLSX('')), /first sheet of the workbook is empty/);
    await assert.rejects(readXLSX(new Uint8Array(100)), /Not an Excel workbook/);
  });
});

describe('boundaries (mutation-check additions)', () => {
  test('CSV description of exactly 200 chars is accepted, 201 is rejected', () => {
    const csv = (n) => `Date,Description,Amount\n2024-03-05,${'d'.repeat(n)},1.00\n`;
    const ok = previewCSV(ws(), csv(200), 'chk', map).rows[0];
    assert.equal(ok.error, undefined);
    assert.equal(ok.entry.description.length, 200);
    assert.match(previewCSV(ws(), csv(201), 'chk', map).rows[0].error, /Invalid description/);
  });
  test('CSV text of exactly 5,000,000 chars is allowed; one more is refused', () => {
    const head = 'a,b\n';
    const s = head + 'x'.repeat(5_000_000 - head.length);
    assert.equal(s.length, 5_000_000);
    assert.equal(parseCSV(s).length, 2);
    assert.throws(() => parseCSV(s + 'x'), /CSV exceeds 5 MB text limit/);
  });
  test('OFX description is cut to exactly 200 chars', () => {
    const r = parseOFX(ofx(trn(`<DTPOSTED>20240105<TRNAMT>-1.00<NAME>${'n'.repeat(250)}`)));
    assert.equal(r.transactions[0].description.length, 200);
  });
  test('OFX numeric entity &#0; is left literal; &#65; decodes', () => {
    const r = parseOFX(ofx(trn('<DTPOSTED>20240105<TRNAMT>-1.00<NAME>A&#0;B&#65;')));
    assert.equal(r.transactions[0].description, 'A&#0;BA');
  });
});
