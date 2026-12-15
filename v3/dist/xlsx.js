import { assert } from './domain.js';
/**
 * Minimal reader for Excel .xlsx workbooks: the first worksheet as rows of text. No library and no
 * network: the zip container is read by hand, entries are inflated with the browser's
 * DecompressionStream, and the XML is scanned with fixed patterns (no entity expansion beyond the five
 * standard entities and numeric references, no external references). Formulas are never evaluated; the
 * value Excel last saved is used. Cells formatted as dates become YYYY-MM-DD.
 */
const MAX_UNPACKED = 40_000_000, MAX_ROWS = 50_000, MAX_COLS = 200;
const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
export const isXLSX = (fileName, bytes) => /\.xlsx$/i.test(fileName) && bytes[0] === 0x50 && bytes[1] === 0x4b;
/** Zip central directory → name → { method, packed, size, offset }. Zip64 and encrypted archives are refused. */
function directory(b) {
    let end = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--)
        if (u32(b, i) === 0x06054b50) {
            end = i;
            break;
        }
    assert(end >= 0, 'Not an Excel workbook (.xlsx)');
    const count = u16(b, end + 10);
    let p = u32(b, end + 16);
    assert(count > 0 && count < 5000 && p < b.length, 'Unsupported Excel workbook');
    const files = new Map();
    for (let n = 0; n < count; n++) {
        assert(p + 46 <= b.length && u32(b, p) === 0x02014b50, 'Damaged Excel workbook');
        const flags = u16(b, p + 8), method = u16(b, p + 10), packed = u32(b, p + 20), size = u32(b, p + 24), nameLength = u16(b, p + 28);
        assert(!(flags & 1), 'Password-protected workbooks cannot be read. Save a copy without a password.');
        assert(packed !== 0xffffffff && size !== 0xffffffff, 'Workbook is too large');
        const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLength));
        files.set(name, { method, packed, size, offset: u32(b, p + 42) });
        p += 46 + nameLength + u16(b, p + 30) + u16(b, p + 32);
    }
    return files;
}
async function entry(b, files, name, budget) {
    const f = files.get(name);
    if (!f)
        return undefined;
    assert(f.offset + 30 <= b.length && u32(b, f.offset) === 0x04034b50, 'Damaged Excel workbook');
    const start = f.offset + 30 + u16(b, f.offset + 26) + u16(b, f.offset + 28);
    const packed = b.subarray(start, start + f.packed);
    assert(f.method === 0 || f.method === 8, 'Unsupported compression in workbook');
    let out;
    if (f.method === 0)
        out = packed;
    else {
        // Count while inflating, so a small file that unpacks to something enormous is stopped early.
        const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        const chunks = [];
        let total = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            total += value.length;
            assert(total <= budget.left, 'Workbook is too large when unpacked');
            chunks.push(value);
        }
        out = new Uint8Array(total);
        let at = 0;
        for (const c of chunks) {
            out.set(c, at);
            at += c.length;
        }
    }
    budget.left -= out.length;
    assert(budget.left >= 0, 'Workbook is too large when unpacked');
    return new TextDecoder('utf-8').decode(out);
}
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, (m, e) => {
    if (e[0] !== '#')
        return ENTITIES[e];
    const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
});
const attr = (tag, name) => { const m = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`).exec(tag); return m ? (m[1] ?? m[2]) : undefined; };
/**
 * Elements named `tag` in document order, as { attrs, body }. A plain forward scan with indexOf: every
 * step moves past what it found, and an element that is never closed ends the scan, so the time is
 * linear in the size of the XML whatever a crafted file contains.
 */
function elements(xml, tag) {
    const out = [], open = '<' + tag, close = '</' + tag + '>';
    let at = 0;
    for (;;) {
        const start = xml.indexOf(open, at);
        if (start < 0)
            break;
        const after = xml[start + open.length];
        if (after !== '>' && after !== '/' && after !== ' ' && after !== '\t' && after !== '\n' && after !== '\r') {
            at = start + open.length; // a longer name that starts the same, such as <col> for <c>
            continue;
        }
        const tagEnd = xml.indexOf('>', start);
        if (tagEnd < 0)
            break;
        if (xml[tagEnd - 1] === '/') {
            out.push({ attrs: xml.slice(start + open.length, tagEnd - 1), body: '' });
            at = tagEnd + 1;
            continue;
        }
        const end = xml.indexOf(close, tagEnd + 1);
        if (end < 0)
            break;
        out.push({ attrs: xml.slice(start + open.length, tagEnd), body: xml.slice(tagEnd + 1, end) });
        at = end + close.length;
    }
    return out;
}
/** `xml` with every <tag>…</tag> cut out. */
function without(xml, tag) {
    const open = '<' + tag, close = '</' + tag + '>';
    let out = '', at = 0;
    for (;;) {
        const start = xml.indexOf(open, at);
        const end = start < 0 ? -1 : xml.indexOf(close, start);
        if (end < 0)
            return out + xml.slice(at);
        out += xml.slice(at, start);
        at = end + close.length;
    }
}
/** All <t> text inside one string item, without phonetic guides. */
const stringItem = (xml) => unescape(elements(without(xml, 'rPh'), 't').map(e => e.body).join(''));
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
/**
 * Style index → does it show a calendar date? Only formats with a day or a year count. Time-only
 * formats (h:mm, [h]:mm, mm:ss) do not, and neither do the padding and fill codes (_x, *x) that
 * accounting formats are full of, which would otherwise turn an amount into a date.
 */
function dateStyles(styles) {
    if (!styles)
        return [];
    const custom = new Map();
    for (const e of elements(/<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/.exec(styles)?.[1] ?? '', 'numFmt')) {
        const code = unescape(attr(e.attrs, 'formatCode') ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\.|_.|\*./g, '');
        custom.set(Number(attr(e.attrs, 'numFmtId')), /[dy]/i.test(code));
    }
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
    return elements(xfs, 'xf').map(e => { const id = Number(attr(e.attrs, 'numFmtId') ?? 0); return custom.get(id) ?? BUILTIN_DATE_FORMATS.has(id); });
}
/**
 * Excel day number → YYYY-MM-DD, or undefined when it is not a usable date (a time of day, zero, or
 * out of range). Time of day is dropped. In the 1900 system Excel counts a 29 February 1900 that never
 * existed (day 60), so days before it are one later than plain arithmetic gives.
 */
function serialDate(serial, date1904) {
    const days = Math.floor(serial);
    if (!Number.isFinite(days) || days < 1 || days >= 2958466 || (!date1904 && days === 60))
        return undefined;
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
    return new Date(epoch + days * 86400000).toISOString().slice(0, 10);
}
/** A stored number as plain decimal text. Excel stores decimals in binary (19.99 arrives as 19.989999999999998); 15 significant digits is what Excel itself shows. */
function numberText(n) {
    const v = parseFloat(n.toPrecision(15));
    const t = String(v);
    return /e/i.test(t) ? (Math.abs(v) < 1 ? v.toFixed(20).replace(/\.?0+$/, '') : BigInt(Math.round(v)).toString()) : t;
}
const columnIndex = (ref) => { let n = 0; for (const ch of /^[A-Z]+/.exec(ref)?.[0] ?? '')
    n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
/** First visible worksheet of an .xlsx file → rows of trimmed text, empty rows removed. */
export async function readXLSX(bytes) {
    const files = directory(bytes), budget = { left: MAX_UNPACKED };
    const workbook = await entry(bytes, files, 'xl/workbook.xml', budget);
    assert(workbook, 'Not an Excel workbook (.xlsx)');
    const rels = (await entry(bytes, files, 'xl/_rels/workbook.xml.rels', budget)) ?? '';
    const sheets = elements(workbook, 'sheet');
    const firstSheet = (sheets.find(e => !/hidden/i.test(attr(e.attrs, 'state') ?? '')) ?? sheets[0])?.attrs ?? '';
    const rid = attr(firstSheet, 'r:id');
    let target = elements(rels, 'Relationship').map(e => e.attrs).find(t => attr(t, 'Id') === rid);
    target = (target && attr(target, 'Target')) || 'worksheets/sheet1.xml';
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    assert(!path.includes('..'), 'Unsupported Excel workbook');
    const sheet = await entry(bytes, files, path, budget);
    assert(sheet, 'The workbook has no readable first sheet');
    const shared = elements((await entry(bytes, files, 'xl/sharedStrings.xml', budget)) ?? '', 'si').map(e => stringItem(e.body));
    const isDate = dateStyles(await entry(bytes, files, 'xl/styles.xml', budget));
    const date1904 = /<workbookPr\b[^>]*\bdate1904=["'](1|true)["']/.test(workbook);
    const rows = [];
    for (const r of elements(sheet, 'row')) {
        const cells = [];
        let next = 0;
        for (const c of elements(r.body, 'c')) {
            const ref = attr(c.attrs, 'r'), at = ref ? columnIndex(ref) : next;
            assert(at >= 0 && at < MAX_COLS, 'Too many columns');
            next = at + 1;
            const type = attr(c.attrs, 't') ?? 'n';
            const v = elements(c.body, 'v')[0]?.body;
            let textValue = '';
            if (type === 'inlineStr')
                textValue = stringItem(c.body);
            else if (v === undefined || type === 'e')
                textValue = '';
            else if (type === 's')
                textValue = /^\d+$/.test(v.trim()) ? (shared[Number(v)] ?? '') : '';
            else if (type === 'b')
                textValue = v.trim() === '1' ? 'TRUE' : 'FALSE';
            else if (type === 'n' && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v.trim())) {
                const n = Number(v);
                assert(Number.isFinite(n), 'Unreadable number in workbook');
                textValue = (isDate[Number(attr(c.attrs, 's') ?? 0)] && serialDate(n, date1904)) || numberText(n);
            }
            else
                textValue = unescape(v); // formula text, an ISO date, or something that is not a plain number
            while (cells.length < at)
                cells.push('');
            cells[at] = textValue.trim();
        }
        if (cells.some(x => x !== '')) {
            rows.push(cells);
            assert(rows.length <= MAX_ROWS, 'Too many rows');
        }
    }
    assert(rows.length, 'The first sheet of the workbook is empty');
    const width = Math.max(...rows.map(r => r.length));
    return rows.map(r => (r.length < width ? [...r, ...Array(width - r.length).fill('')] : r));
}
/** Rows → CSV text, so a workbook goes through the same import path as a CSV export. */
export const toCSV = (rows) => rows.map(r => r.map(c => '"' + c.replace(/"/g, '""') + '"').join(',')).join('\n') + '\n';
