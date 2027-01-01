import {
  account,
  assert,
  dateISO,
  add,
  uid,
  validate,
  liability,
  dayGap,
  dayShift,
  TRANSFER_MATCH_DAYS,
} from './domain.js';
import { parseStatement } from './statementtext.js';
import {
  parseCSV,
  previewCSV,
  previewTable,
  commitPreview,
  releaseBankRows,
  rollbackImport,
} from './import.js';
import { isOFX, decodeOFX, parseOFX } from './ofx.js';
import { isXLSX, readXLSX, toCSV } from './xlsx.js';
import { robinhoodTrades, recordImportedTrades, removeBatchTrades } from './investments.js';
const profiles = [
  'generic',
  'chase-checking',
  'chase-card',
  'bofa-checking',
  'bofa-card',
  'wellsfargo-checking',
  'wellsfargo-card',
  'schwab-checking',
  'schwab-brokerage',
  'fidelity',
  'capitalone-checking',
  'capitalone-card',
  'ally-checking',
  'sofi',
  'usaa',
  'citibank',
  'pnc',
  'mint',
  'robinhood',
  'ofx',
  'pdf',
  'image',
];
const normalized = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const MAPPING_KEYS = [
  'date',
  'description',
  'amount',
  'debit',
  'credit',
  'direction',
  'category',
  'sourceId',
  'dateFormat',
  'positive',
];
/** Identifies a CSV layout by its header row, ignoring case and spacing. */
export const headerKey = (headers) => headers.map(normalized).join('\u001f');
/**
 * The column mapping the user confirmed for files with this exact header row. Two banks can share a
 * header row and still differ in date order or sign, so a layout is only reused where it was confirmed:
 * with `accountId`, the latest layout confirmed for that account; without it, only when every import
 * with this header agrees. Column names are re-read from the current header, so letter case does not
 * matter; a header whose columns differ only by case or spacing is never remembered.
 */
export function rememberedLayout(w, headers, accountId) {
  const key = headerKey(headers);
  const current = new Map(headers.map((h) => [normalized(h), h]));
  if (current.size !== headers.length) return undefined;
  const same = (w.statements ?? []).filter(
    (b) => !b.rolledBack && b.layout?.header === key && (!accountId || b.accountId === accountId)
  );
  const b = same.at(-1);
  if (!b) return undefined;
  const signature = (x) =>
    JSON.stringify([
      x.profile,
      x.layout.delimiter,
      MAPPING_KEYS.map((k) => x.layout.mapping[k] ?? ''),
    ]);
  if (!accountId && same.some((x) => signature(x) !== signature(b))) return undefined;
  const mapping = {};
  for (const [k, v] of Object.entries(b.layout.mapping)) {
    mapping[k] = k === 'dateFormat' || k === 'positive' ? v : current.get(normalized(v));
    if (mapping[k] === undefined) return undefined;
  }
  return { profile: b.profile, mapping, delimiter: b.layout.delimiter };
}
export function validateStatements(w) {
  if (w.statements === undefined) return;
  assert(Array.isArray(w.statements) && w.statements.length <= 10000, 'Invalid statement registry');
  const ids = new Set();
  for (const b of w.statements) {
    assert(
      b && typeof b.id === 'string' && /^[\w-]{1,128}$/.test(b.id) && !ids.has(b.id),
      'Invalid statement batch ID'
    );
    ids.add(b.id);
    account(w, b.accountId);
    assert(
      /^[a-f0-9]{64}$/.test(b.sha256) &&
        typeof b.fileName === 'string' &&
        b.fileName.length <= 255 &&
        profiles.includes(b.profile),
      'Invalid source metadata'
    );
    assert(
      typeof b.importedAt === 'string' && Number.isFinite(Date.parse(b.importedAt)),
      'Invalid import timestamp'
    );
    for (const n of [b.rows, b.selected, b.errors])
      assert(Number.isSafeInteger(n) && n >= 0 && n <= 50000, 'Invalid statement counts');
    for (const n of [b.trades, b.matched])
      assert(
        n === undefined || (Number.isSafeInteger(n) && n > 0 && n <= 50000),
        'Invalid statement counts'
      );
    assert(
      (b.selected > 0 || b.trades > 0 || b.matched > 0) &&
        b.selected + b.errors <= b.rows &&
        typeof b.coverageConfirmed === 'boolean' &&
        (b.rolledBack === undefined || typeof b.rolledBack === 'boolean'),
      'Invalid statement status'
    );
    assert((b.from === undefined) === (b.to === undefined), 'Incomplete statement period');
    if (b.from !== undefined) {
      dateISO(b.from);
      dateISO(b.to);
      assert(b.from <= b.to, 'Invalid statement period');
    }
    assert(!b.coverageConfirmed || !!b.from, 'Coverage requires statement dates');
    if (b.layout !== undefined) {
      const m = b.layout?.mapping;
      assert(
        b.layout &&
          typeof b.layout === 'object' &&
          typeof b.layout.header === 'string' &&
          b.layout.header.length <= 4000 &&
          [',', '\t'].includes(b.layout.delimiter) &&
          m &&
          typeof m === 'object',
        'Invalid remembered layout'
      );
      for (const k of Object.keys(m))
        assert(
          MAPPING_KEYS.includes(k) && typeof m[k] === 'string' && m[k].length <= 200,
          'Invalid remembered layout'
        );
      assert(
        ['iso', 'mdy', 'dmy'].includes(m.dateFormat) && ['income', 'expense'].includes(m.positive),
        'Invalid remembered layout'
      );
    }
    assert(
      b.sourceAccount === undefined ||
        (typeof b.sourceAccount === 'string' &&
          b.sourceAccount.length >= 1 &&
          b.sourceAccount.length <= 4),
      'Invalid source account'
    );
  }
}
export function detectMapping(headers, profile) {
  assert(profiles.includes(profile), 'Unknown bank profile');
  const h = new Map(headers.map((v) => [normalized(v), v]));
  assert(h.size === headers.length, 'Ambiguous headers');
  const pick = (names, required = true) => {
    for (const n of names) {
      const x = h.get(n);
      if (x !== undefined) return x;
    }
    assert(!required, 'No matching column: ' + names.join(' / '));
    return '';
  };
  const date = pick(
    profile === 'chase-checking' || profile === 'wellsfargo-checking' || profile === 'pnc'
      ? ['posting date', 'date']
      : profile === 'chase-card' ||
          profile === 'capitalone-checking' ||
          profile === 'capitalone-card'
        ? ['transaction date']
        : profile === 'schwab-checking'
          ? ['date']
          : profile === 'schwab-brokerage'
            ? ['date']
            : profile === 'robinhood'
              ? ['activity date']
              : [
                  'date',
                  'transaction date',
                  'posting date',
                  'posted date',
                  'post date',
                  'activity date',
                  'booking date',
                  'trans date',
                ]
  );
  const description = pick([
    'description',
    'merchant',
    'payee',
    'name',
    'original description',
    'memo',
  ]);
  const amount = pick(['amount', 'transaction amount', 'value'], false);
  const debit = pick(
      [
        'debit',
        'withdrawal',
        'withdrawals',
        'money out',
        'charges',
        'check amount',
        'payment amount',
      ],
      false
    ),
    credit = pick(
      ['credit', 'deposit', 'deposits', 'money in', 'payments', 'deposit amount'],
      false
    );
  assert(amount || debit || credit, 'No matching amount or debit/credit column');
  const direction = profile === 'mint' ? pick(['transaction type', 'type']) : '';
  return {
    date,
    description,
    amount,
    ...(!amount ? { debit: debit || undefined, credit: credit || undefined } : {}),
    direction: direction || undefined,
    category:
      (profile === 'robinhood' ? pick(['trans code']) : pick(['category'], false)) || undefined,
    sourceId: pick(['transaction id', 'reference number', 'fitid'], false) || undefined,
    dateFormat: ['generic', 'fidelity', 'usbank'].includes(profile) ? 'iso' : 'mdy',
    positive: 'income',
  };
}
/**
 * Known export layouts, matched by their full header set (case and spacing ignored). A preset is picked
 * only when every listed header is present; the largest matching signature wins. Robinhood's layout is
 * the community-documented account activity report. The import form takes its list of presets from here.
 */
export const SIGNATURES = [
  [
    'chase-checking',
    'Chase checking',
    ['details', 'posting date', 'description', 'amount', 'type', 'balance'],
  ],
  [
    'chase-card',
    'Chase credit card',
    ['transaction date', 'post date', 'description', 'category', 'type', 'amount'],
  ],
  ['bofa-checking', 'Bank of America checking', ['date', 'description', 'amount', 'running bal.']],
  [
    'bofa-card',
    'Bank of America credit card',
    ['posted date', 'reference number', 'payee', 'address', 'amount'],
  ],
  [
    'mint',
    'Mint',
    ['date', 'description', 'original description', 'amount', 'transaction type', 'category'],
  ],
  [
    'robinhood',
    'Robinhood account activity',
    [
      'activity date',
      'process date',
      'settle date',
      'instrument',
      'description',
      'trans code',
      'quantity',
      'price',
      'amount',
    ],
  ],
  [
    'wellsfargo-checking',
    'Wells Fargo checking',
    ['date', 'amount', 'asterisk', 'check number', 'description'],
  ],
  ['wellsfargo-card', 'Wells Fargo credit card', ['date', 'description', 'credit', 'debit']],
  [
    'schwab-checking',
    'Schwab checking',
    ['date', 'type', 'check #', 'description', 'withdrawal', 'deposit', 'runningbalance'],
  ],
  [
    'schwab-brokerage',
    'Schwab brokerage',
    ['date', 'action', 'symbol', 'description', 'quantity', 'price', 'amount'],
  ],
  ['fidelity', 'Fidelity', ['date', 'transaction', 'name', 'memo', 'amount']],
  [
    'capitalone-checking',
    'Capital One checking',
    ['transaction date', 'posted date', 'description', 'debit', 'credit'],
  ],
  [
    'capitalone-card',
    'Capital One credit card',
    ['transaction date', 'posted date', 'card no.', 'description', 'category', 'debit', 'credit'],
  ],
  ['ally-checking', 'Ally checking', ['date', 'time', 'amount', 'type', 'description']],
  ['sofi', 'SoFi', ['transaction date', 'date', 'description', 'credit', 'debit', 'balance']],
  ['usaa', 'USAA', ['date', 'description', 'original description', 'category', 'amount', 'status']],
  ['citibank', 'Citibank', ['status', 'date', 'description', 'debit', 'credit']],
  ['pnc', 'PNC', ['date', 'description', 'withdrawals', 'deposits', 'balance']],
];
export function detectProfile(headers) {
  const have = new Set(headers.map(normalized));
  let best;
  for (const [profile, label, need] of SIGNATURES)
    if (need.every((n) => have.has(n)) && (!best || need.length > best.need.length))
      best = { profile, label, need };
  return best
    ? { profile: best.profile, label: best.label }
    : { profile: 'generic', label: undefined };
}
/** Reads the date column's actual values: ISO, or day/month order when a value proves it (a part above 12). Ambiguous files keep `fallback` and say so. */
export function sniffDateFormat(rows, column, fallback = 'mdy') {
  let iso = 0,
    slash = 0,
    mdy = false,
    dmy = false;
  for (const r of rows.slice(0, 500)) {
    const v = (r[column] ?? '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) iso++;
    const m = /^(\d{1,2})[/-](\d{1,2})[/-]\d{4}$/.exec(v);
    if (m) {
      slash++;
      if (Number(m[1]) > 12) dmy = true;
      if (Number(m[2]) > 12) mdy = true;
    }
  }
  if (iso && !slash) return { dateFormat: 'iso', certain: true };
  if (slash && !iso && mdy !== dmy) return { dateFormat: mdy ? 'mdy' : 'dmy', certain: true };
  return { dateFormat: fallback, certain: false };
}
/** Header row plus sample rows → preset, column mapping and date format, for the user to check before preview. */
export function suggestImport(rows, w, accountId) {
  assert(rows[0], 'File has no header');
  const headers = rows[0];
  const known = w && rememberedLayout(w, headers, accountId);
  if (known)
    return {
      profile: known.profile,
      label: undefined,
      mapping: known.mapping,
      datesCertain: true,
      remembered: true,
    };
  const { profile, label } = detectProfile(headers);
  const mapping = detectMapping(headers, profile);
  const dates = sniffDateFormat(
    rows.slice(1),
    headers.indexOf(mapping.date),
    mapping.dateFormat === 'iso' ? 'mdy' : mapping.dateFormat
  );
  return {
    profile,
    label,
    mapping: { ...mapping, dateFormat: dates.dateFormat },
    datesCertain: dates.certain,
  };
}
const ROBINHOOD_CATEGORIES = {
  BUY: 'Investments',
  SELL: 'Investments',
  INT: 'Interest',
  ACH: 'Bank transfer',
  GOLD: 'Fees',
};
/** Robinhood: Trans Code becomes a readable category; buys and sells are flagged so they are not imported as spending or income by default. */
function robinhoodRows(rows) {
  return rows.map((row) => {
    if (!row.entry) return row;
    const code = row.entry.category.trim().toUpperCase();
    const category =
      ROBINHOOD_CATEGORIES[code] ?? (/DIV$/.test(code) ? 'Dividends' : row.entry.category);
    return {
      ...row,
      entry: { ...row.entry, category },
      ...(code === 'BUY' || code === 'SELL' ? { trade: true } : {}),
    };
  });
}
/** Schwab brokerage: a row with a quantity and a price is a buy or a sell. It is listed, and is never spending or income. */
function schwabRows(rows, raw) {
  const head = (raw[0] ?? []).map(normalized);
  const filled = (row, name) => !!raw[row.line - 1]?.[head.indexOf(name)]?.trim();
  return rows.map((row) =>
    row.entry && filled(row, 'quantity') && filled(row, 'price')
      ? { ...row, trade: true, tradeError: 'add it on the Investments page' }
      : row
  );
}
/**
 * File name with the parts that change between downloads removed: dates, month names, counters and
 * "(2)" copy numbers. Only stand-alone numbers that look like a date part are dropped (1-2 digits, a
 * year, 6 or 8 digits). Any other number, and any number joined to letters ("Chase2019"), is kept,
 * because banks put account endings there and two accounts must not share a key.
 */
export const fileNameKey = (name) => {
  const lower = name.toLowerCase().replace(/\s*\(\d+\)(?=\.[a-z0-9]+$)/, '');
  const dot = lower.lastIndexOf('.');
  const stem = dot > 0 ? lower.slice(0, dot) : lower,
    ext = dot > 0 ? lower.slice(dot) : '';
  const tokens = stem
    .replace(
      /(?<![a-z0-9])(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)(?![a-z0-9])/g,
      ' '
    )
    .split(/[\s_.,()-]+/)
    .filter((t) => t && !/^(\d{1,2}|(19|20)\d\d|\d{6}|\d{8})$/.test(t));
  return tokens.join('-') + ext;
};
/** Words many banks use in download names; on their own they say nothing about which account a file belongs to. */
const GENERIC_WORDS = new Set([
  'statement',
  'statements',
  'estatement',
  'stmt',
  'estmt',
  'download',
  'export',
  'transactions',
  'transaction',
  'activity',
  'history',
  'report',
  'data',
  'account',
  'acct',
  'document',
  'scan',
  'screenshot',
  'image',
  'img',
  'photo',
  'at',
  'my',
  'bank',
  'copy',
]);
/**
 * Which account did files like this one go to before? Answers only from the user's own import history:
 * the bank's account number (OFX, last 4 digits) first, then the file-name pattern. Any disagreement
 * in the history, an archived account or a currency mismatch means no suggestion.
 */
export function suggestAccount(w, file) {
  const open = new Map(w.accounts.filter((a) => !a.archived).map((a) => [a.id, a]));
  const history = (w.statements ?? []).filter(
    (b) =>
      !b.rolledBack &&
      open.has(b.accountId) &&
      (!file.currency || open.get(b.accountId).currency === file.currency)
  );
  const agreed = (matches) =>
    matches.length && matches.every((b) => b.accountId === matches[0].accountId)
      ? matches[0].accountId
      : undefined;
  if (file.sourceAccount) {
    const byNumber = history.filter((b) => b.sourceAccount === file.sourceAccount);
    // A different account number seen under this file name must not fall through to the name match.
    return byNumber.length
      ? agreed(byNumber)
        ? { accountId: agreed(byNumber), reason: 'account-number' }
        : undefined
      : undefined;
  }
  const key = fileNameKey(file.fileName);
  const telling = key
    .replace(/\.[a-z0-9]+$/, '')
    .split('-')
    .filter((t) => t.length >= 3 && !GENERIC_WORDS.has(t));
  if (!telling.length) return undefined;
  const id = agreed(history.filter((b) => !b.sourceAccount && fileNameKey(b.fileName) === key));
  return id ? { accountId: id, reason: 'file-name' } : undefined;
}
/**
 * PDF or image statement, already read into positioned words by docread.js (pdf.js text layer or OCR).
 * `extracted` is { pages, method }. Rows whose sign was guessed or whose OCR confidence is low are
 * flagged so they are not selected by default.
 */
export async function prepareDocument(
  w,
  bytes,
  fileName,
  accountId,
  extracted,
  period,
  confirmed = false,
  dateOrder = 'mdy'
) {
  assert(bytes.byteLength <= 20_000_000, 'Statement exceeds 20 MB');
  assert(fileName.length > 0 && fileName.length <= 255, 'Invalid file name');
  if (period) {
    dateISO(period.from);
    dateISO(period.to);
    assert(period.from <= period.to, 'Invalid statement period');
  }
  assert(!confirmed || period, 'Choose a statement period before confirming coverage');
  const a = account(w, accountId);
  const parsed = parseStatement(extracted.pages, {
    liability: liability(a.kind),
    period,
    dateOrder,
  });
  const sha256 = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))),
    (x) => x.toString(16).padStart(2, '0')
  ).join('');
  const tx = parsed.transactions;
  let preview = previewTable(
    w,
    ['Date', 'Description', 'Amount'],
    tx.map((t) => (t.error ? { error: t.error } : [t.date, t.description, t.amount])),
    accountId,
    {
      date: 'Date',
      description: 'Description',
      amount: 'Amount',
      dateFormat: 'iso',
      positive: 'income',
    },
    1
  );
  preview = {
    ...preview,
    rows: preview.rows.map((row, i) => {
      const t = tx[i];
      if (row.entry && period && (row.entry.date < period.from || row.entry.date > period.to))
        return {
          line: row.line,
          error: 'Transaction outside declared statement period',
          duplicate: false,
        };
      return {
        ...row,
        page: t.page,
        sign: t.sign,
        ...(t.sign === 'guess' ? { signGuessed: true } : {}),
        ...(t.lowConfidence ? { lowConfidence: true } : {}),
      };
    }),
  };
  const profile = extracted.method === 'ocr' && !/\.pdf$/i.test(fileName) ? 'image' : 'pdf';
  const prior = (w.statements ?? []).filter((b) => b.accountId === accountId && !b.rolledBack);
  return {
    preview,
    meta: {
      accountId,
      sha256,
      fileName,
      profile,
      importedAt: new Date().toISOString(),
      rows: preview.rows.length,
      errors: preview.rows.filter((r) => r.error).length,
      coverageConfirmed: confirmed,
      ...period,
    },
    document: { method: extracted.method, period: parsed.period, skipped: parsed.skipped },
    priorFiles: prior.filter((b) => b.sha256 === sha256).map((b) => b.id),
    overlaps: period
      ? prior.filter((b) => b.from && b.to && b.from <= period.to && b.to >= period.from)
      : [],
  };
}
/** OFX/QFX by extension, or by content for files saved without one. */
export function isOFXFile(fileName, bytes) {
  if (/\.(ofx|qfx)$/i.test(fileName)) return true;
  return isOFX(new TextDecoder('latin1').decode(bytes.slice(0, 4096)));
}
/** Bank presets are suggestions, never a silent sign or date inference. Chase and BofA card fixtures use negative purchases. */
export function readStatement(text, delimiter = ',') {
  return parseCSV(text, delimiter);
}
/**
 * Some exports (Bank of America checking) start with a few summary lines before the real header. When the first
 * line is not a known header and one of the next lines is, the table starts there, and rows are numbered from it.
 * Any other file is returned as it is.
 */
function fromKnownHeader(text, delimiter) {
  let at = 0;
  for (let i = 0; i < 20; i++) {
    const end = text.indexOf('\n', at);
    let cells = [];
    try {
      cells = parseCSV(end < 0 ? text.slice(at) : text.slice(at, end), delimiter)[0] ?? [];
    } catch {
      /* not a header line */
    }
    if (detectProfile(cells).label) return text.slice(at);
    if (end < 0) break;
    at = end + 1;
  }
  return text;
}
/** A table statement as delimited text: CSV and TSV as they are, an Excel workbook's first sheet converted to CSV. */
export async function statementTable(bytes, fileName) {
  assert(
    !/\.xls$/i.test(fileName),
    'Old .xls workbooks cannot be read. In Excel, save as .xlsx or CSV.'
  );
  if (isXLSX(fileName, bytes))
    return { text: fromKnownHeader(toCSV(await readXLSX(bytes)), ','), delimiter: ',' };
  const delimiter = fileName.toLowerCase().endsWith('.tsv') ? '\t' : ',';
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return { text: fromKnownHeader(text, delimiter), delimiter };
}
export async function prepareStatement(
  w,
  bytes,
  fileName,
  profile,
  accountId,
  mapping,
  period,
  confirmed = false,
  delimiter = ','
) {
  assert(bytes.byteLength <= 5_000_000, 'Statement exceeds 5 MB');
  assert(fileName.length > 0 && fileName.length <= 255, 'Invalid file name');
  if (period) {
    dateISO(period.from);
    dateISO(period.to);
    assert(period.from <= period.to, 'Invalid statement period');
  }
  assert(!confirmed || period, 'Choose a statement period before confirming coverage');
  const sha256 = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))),
    (x) => x.toString(16).padStart(2, '0')
  ).join('');
  const ofx = isOFXFile(fileName, bytes) ? parseOFX(decodeOFX(bytes)) : undefined;
  let preview, layout;
  if (ofx) {
    const a = account(w, accountId);
    assert(
      !ofx.currency || ofx.currency === a.currency,
      `This file is in ${ofx.currency} but ${a.name} uses ${a.currency}`
    );
    // OFX amounts are signed from the account holder's view (negative = money out) and FITID is the bank's stable transaction ID.
    preview = previewTable(
      w,
      ['Date', 'Description', 'Amount', 'FITID'],
      ofx.transactions.map((t) =>
        t.error ? { error: t.error } : [t.date, t.description, t.amount, t.fitid ?? '']
      ),
      accountId,
      {
        date: 'Date',
        description: 'Description',
        amount: 'Amount',
        sourceId: 'FITID',
        dateFormat: 'iso',
        positive: 'income',
      },
      1
    );
    profile = 'ofx';
  } else {
    assert(profile !== 'ofx', 'Not an OFX/QFX file');
    const table = await statementTable(bytes, fileName),
      text = table.text;
    if (isXLSX(fileName, bytes)) delimiter = table.delimiter;
    preview = previewCSV(w, text, accountId, mapping, delimiter);
    const header = headerKey(
      parseCSV(text.slice(0, 20000).split(/\r?\n/)[0] ?? '', delimiter)[0] ?? []
    );
    const names = parseCSV(text.slice(0, 20000).split(/\r?\n/)[0] ?? '', delimiter)[0] ?? [];
    if (header && header.length <= 4000 && new Set(names.map(normalized)).size === names.length)
      layout = {
        header,
        delimiter,
        mapping: Object.fromEntries(
          MAPPING_KEYS.filter((k) => typeof mapping[k] === 'string' && mapping[k] !== '').map(
            (k) => [k, mapping[k]]
          )
        ),
      };
    if (profile === 'robinhood')
      preview = {
        ...preview,
        rows: robinhoodTrades(robinhoodRows(preview.rows), parseCSV(text, delimiter)),
      };
    if (profile === 'schwab-brokerage')
      preview = { ...preview, rows: schwabRows(preview.rows, parseCSV(text, delimiter)) };
  }
  if (period)
    for (const [i, row] of preview.rows.entries())
      if (row.entry && (row.entry.date < period.from || row.entry.date > period.to))
        preview.rows[i] = {
          line: row.line,
          error: 'Transaction outside declared statement period',
          duplicate: false,
        };
  const prior = (w.statements ?? []).filter((b) => b.accountId === accountId && !b.rolledBack);
  return {
    preview,
    meta: {
      accountId,
      sha256,
      fileName,
      profile,
      importedAt: new Date().toISOString(),
      rows: preview.rows.length,
      errors: preview.rows.filter((r) => r.error).length,
      coverageConfirmed: confirmed,
      ...(ofx?.account ? { sourceAccount: ofx.account } : {}),
      ...(layout ? { layout } : {}),
      ...period,
    },
    ofx: ofx && {
      kind: ofx.kind,
      account: ofx.account,
      period: ofx.period,
      currency: ofx.currency,
    },
    priorFiles: prior.filter((b) => b.sha256 === sha256).map((b) => b.id),
    overlaps: period
      ? prior.filter((b) => b.from && b.to && b.from <= period.to && b.to >= period.from)
      : [],
  };
}
/**
 * Can this file be imported without the form? Only when nothing is left to ask: the destination account
 * is known from the user's own import history, the layout is OFX, a recognised bank export with
 * unambiguous dates, or a column mapping the user confirmed before, and every row reads cleanly.
 * Rows already in the ledger are left out. Anything else is sent to review, with the reason.
 */
export async function planImport(w, bytes, fileName) {
  const review = (reason) => ({ ready: false, reason });
  if (
    /\.(pdf|png|jpe?g|webp)$/i.test(fileName) ||
    (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)
  )
    return review('PDFs and images are always reviewed row by row');
  if (bytes.byteLength > 5_000_000) return review('File is over 5 MB');
  let prepared, accountId;
  if (isOFXFile(fileName, bytes)) {
    const ofx = parseOFX(decodeOFX(bytes));
    accountId = suggestAccount(w, {
      fileName,
      sourceAccount: ofx.account,
      currency: ofx.currency,
    })?.accountId;
    if (!accountId)
      return review('Choose the destination account once; it is remembered after that');
    prepared = await prepareStatement(w, bytes, fileName, 'ofx', accountId, {});
  } else {
    const { text, delimiter } = await statementTable(bytes, fileName);
    accountId = suggestAccount(w, { fileName })?.accountId;
    if (!accountId)
      return review('Choose the destination account once; it is remembered after that');
    let s;
    try {
      s = suggestImport(parseCSV(text, delimiter), w, accountId); // only a layout confirmed for this account
    } catch {
      return review('Check the columns once; they are remembered after that');
    }
    if (!s.remembered && !(s.label && s.datesCertain))
      return review(
        s.label
          ? 'Dates could be month-first or day-first'
          : 'Check the columns once; they are remembered after that'
      );
    prepared = await prepareStatement(
      w,
      bytes,
      fileName,
      s.profile,
      accountId,
      s.mapping,
      undefined,
      false,
      delimiter
    );
  }
  const rows = prepared.preview.rows;
  const errors = rows.filter((r) => r.error).length;
  if (errors) return review(`${errors} ${errors === 1 ? 'row needs' : 'rows need'} a look`);
  if (rows.some((r) => r.trade))
    return review('Contains buys or sells, which are not spending or income');
  if (rows.some((r) => r.duplicateReason === 'source-conflict'))
    return review('A transaction the bank already sent has changed');
  // Two identical rows in one file may be two real purchases, whether or not one of them is already
  // in the ledger; only a person can tell, so they are never dropped or merged silently.
  const key = (e) =>
    [e.date, e.deltaMinor, e.description.trim().toLowerCase(), e.kind].join('\u001f');
  const seen = new Map();
  for (const r of rows) if (r.entry) seen.set(key(r.entry), [...(seen.get(key(r.entry)) ?? []), r]);
  if (
    [...seen.values()].some(
      (group) => group.length > 1 && !group.every((r) => r.duplicateReason === 'source-match')
    )
  )
    return review('Two rows in this file look identical; check whether both are real');
  if (rows.some((r) => r.entry && !r.duplicate && r.hand))
    return review(
      'A row has the amount of a transaction you added by hand around that day; check it is not the same one'
    );
  // A new row with the date and amount of something already in this account may be a transaction
  // that was renamed after an earlier import. Importing it again would double it.
  const existing = new Set(
    w.entries.filter((e) => e.accountId === accountId).map((e) => `${e.date}\u001f${e.deltaMinor}`)
  );
  if (
    rows.some(
      (r) => r.entry && !r.duplicate && existing.has(`${r.entry.date}\u001f${r.entry.deltaMinor}`)
    )
  )
    return review(
      'A row has the date and amount of a transaction you already have; check it is not the same one'
    );
  const lines = rows.filter((r) => r.entry && !r.duplicate).map((r) => r.line);
  return {
    ready: true,
    prepared,
    accountId,
    lines,
    duplicates: rows.length - lines.length,
    // Purchases added by hand that this file recognises for the first time.
    matched: rows.filter((r) => r.duplicateReason === 'by-hand' && !r.hand.tied).length,
  };
}
export function commitStatement(w, p, selected, batchId = uid()) {
  assert(!(w.statements ?? []).some((b) => b.id === batchId), 'Statement batch already exists');
  const clone = structuredClone(w);
  // Buys and sells in the file become holdings, whether or not their rows were also selected as cash
  // movements. Rows that failed (for example outside the declared period) carry no trade.
  const tradeRows = p.preview.rows
    .filter((r) => r.entry && r.trade && typeof r.trade === 'object')
    .map((r) => r.trade);
  const selectedSet = new Set(selected);
  const matched = p.preview.rows.filter(
    (r) => r.duplicateReason === 'by-hand' && !r.hand.tied && !selectedSet.has(r.line)
  ).length;
  if (selected.length || matched || !tradeRows.length)
    commitPreview(clone, p.preview, selected, batchId);
  else {
    // A file of nothing but trades: no cash rows to import, but the same checks apply.
    assert(clone.revision === p.preview.revision, 'Import preview is stale');
    assert(!account(clone, p.preview.accountId).archived, 'Account archived');
  }
  const complete = p.preview.rows.every(
    (r) => selectedSet.has(r.line) || r.duplicateReason === 'by-hand'
  );
  const trades = recordImportedTrades(clone, tradeRows, batchId);
  const batch = {
    ...p.meta,
    id: batchId,
    selected: selected.length,
    coverageConfirmed: p.meta.coverageConfirmed && complete,
    ...(tradeRows.length ? { trades: tradeRows.length } : {}),
    ...(matched ? { matched } : {}), // purchases added by hand, which stay as they are
  };
  clone.statements = [...(clone.statements ?? []), batch];
  validate(clone);
  w.entries = clone.entries;
  w.statements = clone.statements;
  if (clone.investments) w.investments = clone.investments;
  return { ...batch, tradesAdded: trades };
}
export function undoStatement(w, id) {
  const clone = structuredClone(w);
  const batch = clone.statements?.find((b) => b.id === id);
  // The batch's cash rows may all have been deleted one by one already; its trades must still be removable.
  const removed =
    clone.entries.some((e) => e.batchId === id) || !batch ? rollbackImport(clone, id) : [];
  releaseBankRows(clone, id); // also when the file held nothing but purchases added by hand
  if (batch) {
    batch.rolledBack = true;
    batch.coverageConfirmed = false;
  }
  removeBatchTrades(clone, id);
  validate(clone);
  w.entries = clone.entries;
  w.statements = clone.statements;
  if (clone.investments) w.investments = clone.investments;
  return removed;
}
export function batchCounts(w) {
  const counts = new Map();
  for (const e of w.entries) if (e.batchId) counts.set(e.batchId, (counts.get(e.batchId) ?? 0) + 1);
  return counts;
}
/** `counts` may be supplied by callers evaluating several accounts, to scan the ledger once instead of once per account. */
export function coverage(w, accountId, from, to, counts = batchCounts(w)) {
  account(w, accountId);
  dateISO(from);
  dateISO(to);
  assert(from <= to, 'Invalid coverage range');
  const spans = (w.statements ?? [])
    .filter(
      (b) =>
        b.accountId === accountId &&
        !b.rolledBack &&
        b.coverageConfirmed &&
        b.from &&
        b.to &&
        (counts.get(b.id) ?? 0) === b.selected
    )
    .map((b) => [b.from, b.to])
    .sort((a, b) => a[0].localeCompare(b[0]));
  const days = (s) => Date.parse(s + 'T00:00:00Z') / 86400000;
  const start = days(from),
    end = days(to);
  const merged = [];
  for (const [a, b] of spans) {
    const x = Math.max(start, days(a)),
      y = Math.min(end, days(b));
    if (x > y) continue;
    const last = merged.at(-1);
    if (last && x <= last[1] + 1) last[1] = Math.max(last[1], y);
    else merged.push([x, y]);
  }
  const covered = merged.reduce((n, [a, b]) => n + b - a + 1, 0);
  return {
    coveredDays: covered,
    totalDays: end - start + 1,
    complete: covered === end - start + 1,
  };
}
/** Review-only candidates: do not assume equal and opposite transactions are transfers. */
export function transferCandidates(w, days = TRANSFER_MATCH_DAYS, limit = 100) {
  assert(
    Number.isInteger(days) &&
      days >= 0 &&
      days <= TRANSFER_MATCH_DAYS &&
      Number.isInteger(limit) &&
      limit > 0 &&
      limit <= 500,
    'Invalid transfer review limit'
  );
  // Index income by amount, then by date. Most expenses have no equal-and-opposite income at all,
  // so they are rejected with a single lookup instead of one per day in the window. An expense that
  // has a refund against it is not offered, and neither is a row with a tax review or a split: matching
  // either would take it out of the tax report or break its split. A pair the user unlinked is offered
  // again: confirming it is a deliberate choice, and automatic matching skips it.
  const refunded = new Set(
    w.entries.filter((e) => e.refundOf !== undefined).map((e) => e.refundOf)
  );
  const reviewed = new Set((w.tax?.reviews ?? []).map((r) => r.entryId));
  const byAmount = new Map();
  for (const e of w.entries)
    if (e.kind === 'income' && !e.splits && !reviewed.has(e.id)) {
      const key = `${e.currency}:${e.deltaMinor}`;
      let byDate = byAmount.get(key);
      if (!byDate) byAmount.set(key, (byDate = new Map()));
      const list = byDate.get(e.date);
      if (list) list.push(e);
      else byDate.set(e.date, [e]);
    }
  const rows = [];
  if (!byAmount.size) return rows;
  const near = new Map();
  const window = (date) => {
    let list = near.get(date);
    if (!list) {
      const t = Date.parse(date + 'T00:00:00Z');
      list = [];
      for (let d = -days; d <= days; d++)
        list.push(new Date(t + d * 86400000).toISOString().slice(0, 10));
      near.set(date, list);
    }
    return list;
  };
  for (const e of w.entries) {
    if (e.kind !== 'expense' || e.splits || refunded.has(e.id) || reviewed.has(e.id)) continue;
    const byDate = byAmount.get(`${e.currency}:${-e.deltaMinor}`);
    if (!byDate) continue;
    const dates = window(e.date);
    for (let i = 0; i < dates.length; i++)
      for (const x of byDate.get(dates[i]) ?? []) {
        if (x.accountId === e.accountId) continue;
        rows.push({ out: e, in: x, daysApart: Math.abs(i - days) });
        if (rows.length >= limit) return rows;
      }
  }
  return rows;
}
/** Convert reviewed equal and opposite entries, up to the transfer window apart, into an internal transfer without changing balances or source references. */
export function matchTransfer(w, outId, inId, pairId = uid()) {
  const clone = structuredClone(w);
  const out = clone.entries.find((e) => e.id === outId),
    inn = clone.entries.find((e) => e.id === inId);
  assert(
    out &&
      inn &&
      out.kind === 'expense' &&
      inn.kind === 'income' &&
      out.accountId !== inn.accountId &&
      out.currency === inn.currency &&
      dayGap(out.date, inn.date) <= TRANSFER_MATCH_DAYS &&
      add(out.deltaMinor, inn.deltaMinor) === 0 &&
      !out.splits &&
      !inn.splits,
    'Only equal and opposite unsplit entries within three days can be linked'
  );
  assert(
    !clone.entries.some((e) => e.refundOf === outId || e.refundOf === inId || e.pairId === pairId),
    'Entry has a dependent refund or reused pair ID'
  );
  // A tax review's basis includes the kind, so matching a reviewed entry would make its review stale and take it out
  // of the tax report. Refuse that, whether the review is current or stale.
  const reviewed = new Set((clone.tax?.reviews ?? []).map((r) => r.entryId));
  assert(
    !reviewed.has(outId) && !reviewed.has(inId),
    'A tax-reviewed entry cannot be matched as a transfer, because it would leave the tax report'
  );
  for (const e of [out, inn]) {
    e.matchedCategory = e.category;
    e.kind = 'transfer';
    e.category = 'Transfer';
    e.pairId = pairId;
    // A deliberate match overrides an earlier unlink.
    delete e.notTransfer;
  }
  validate(clone);
  w.entries = clone.entries;
  return pairId;
}
export function unmatchTransfer(w, pairId) {
  const clone = structuredClone(w);
  const rows = clone.entries.filter((e) => e.pairId === pairId);
  assert(
    rows.length === 2 &&
      rows.every((e) => e.kind === 'transfer' && e.matchedCategory !== undefined),
    'Not a reviewed transfer match'
  );
  for (const e of rows) {
    e.kind = e.deltaMinor < 0 ? 'expense' : 'income';
    e.category = e.matchedCategory;
    delete e.matchedCategory;
    delete e.pairId;
    // The user said these are not a transfer, so a later sync must not pair them again.
    e.notTransfer = true;
  }
  validate(clone);
  w.entries = clone.entries;
}
/**
 * Automatic transfer matching for SimpleFIN rows, run on the whole ledger after each sync. A row can pair only when it
 * is a SimpleFIN row that is not split, cleared, reviewed for tax, unlinked by the user, refunded or in an archived
 * account. Its possible partners are the other income and expense rows, in other accounts of the same currency, equal
 * and opposite to it and at most TRANSFER_MATCH_DAYS apart, whatever their state. Two rows pair only when each has
 * exactly one possible partner, and that partner can pair with it: a row with two possible partners pairs with neither.
 * Transfers already matched are not partners. The result depends only on the rows in the ledger now, so a sync that
 * adds no rows can still pair two rows that are stored unpaired, for example after one of them is edited.
 * Returns `pairs`, each with a new pair id, and `ambiguousIds`: the rows that can pair but are not paired and have at
 * least one possible partner. Nothing is changed here.
 */
export function pairSimplefinTransfers(entries, accounts, reviewedIds = new Set(), newId = uid) {
  const archived = new Set(accounts.filter((a) => a.archived).map((a) => a.id));
  const refunded = new Set(entries.filter((e) => e.refundOf !== undefined).map((e) => e.refundOf));
  // Only these rows can pair. Every other income or expense still counts as a possible partner, so it can block a pair.
  const eligible = (e) =>
    typeof e.sourceId === 'string' &&
    e.sourceId.startsWith('sf:') &&
    e.pairId === undefined &&
    !e.splits &&
    !e.cleared &&
    !e.notTransfer &&
    !refunded.has(e.id) &&
    !reviewedIds.has(e.id) &&
    !archived.has(e.accountId);
  // Income and expense rows indexed by kind, then currency and amount, then date, so a partner is looked up rather than
  // searched for.
  const indexes = { income: new Map(), expense: new Map() };
  const ins = [];
  const outs = [];
  for (const e of entries) {
    if (e.kind !== 'income' && e.kind !== 'expense') continue;
    const index = indexes[e.kind];
    const key = `${e.currency}:${e.deltaMinor}`;
    let byDate = index.get(key);
    if (!byDate) index.set(key, (byDate = new Map()));
    const list = byDate.get(e.date);
    if (list) list.push(e);
    else byDate.set(e.date, [e]);
    if (!eligible(e)) continue;
    if (e.kind === 'income') ins.push(e);
    else outs.push(e);
  }
  // The partners of a row: opposite rows of the same amount, in another account, within the window. The search stops
  // at two, because two or more is ambiguous whatever they are. That keeps a large ledger cheap.
  const partnersOf = (row, index) => {
    const byDate = index.get(`${row.currency}:${-row.deltaMinor}`);
    const found = [];
    if (!byDate) return found;
    for (let gap = -TRANSFER_MATCH_DAYS; gap <= TRANSFER_MATCH_DAYS; gap++)
      for (const other of byDate.get(dayShift(row.date, gap)) ?? [])
        if (other.accountId !== row.accountId) {
          found.push(other);
          if (found.length === 2) return found;
        }
    return found;
  };
  const outPartners = new Map(outs.map((o) => [o.id, partnersOf(o, indexes.income)]));
  const inPartners = new Map(ins.map((i) => [i.id, partnersOf(i, indexes.expense)]));
  const pairs = [];
  const paired = new Set();
  for (const out of outs) {
    const found = outPartners.get(out.id);
    if (found.length !== 1) continue;
    const [inn] = found;
    // The partner must be a row that can pair itself, and this row must be its only partner.
    const back = inPartners.get(inn.id);
    if (!back || back.length !== 1 || back[0].id !== out.id) continue;
    pairs.push({ outId: out.id, inId: inn.id, pairId: newId(), days: dayGap(out.date, inn.date) });
    paired.add(out.id);
    paired.add(inn.id);
  }
  const ambiguousIds = [...outs, ...ins]
    .filter(
      (row) =>
        !paired.has(row.id) &&
        (row.kind === 'expense' ? outPartners : inPartners).get(row.id).length > 0
    )
    .map((row) => row.id);
  return { pairs, ambiguousIds };
}
