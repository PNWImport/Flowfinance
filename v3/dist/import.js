import { byHand, matchByHand } from './handmatch.js';
import { CURRENCIES, account, assert, dateISO, minor, record, removeEntries, uid } from './domain.js';
/** Strict RFC-style CSV: embedded commas, escaped quotes, CRLF and multiline cells. */
export function parseCSV(text, delimiter = ',') {
    assert(text.length <= 5_000_000, 'CSV exceeds 5 MB text limit');
    text = text.replace(/^\uFEFF/, '');
    const rows = [];
    let row = [], cell = '', quoted = false, closed = false;
    const field = () => { row.push(cell); cell = ''; closed = false; };
    const line = () => { field(); if (row.some(v => v.trim() !== ''))
        rows.push(row); row = []; assert(rows.length <= 50001, 'CSV row limit exceeded'); };
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"') {
                if (text[i + 1] === '"') {
                    cell += '"';
                    i++;
                }
                else {
                    quoted = false;
                    closed = true;
                }
            }
            else
                cell += c;
            continue;
        }
        if (c === delimiter) {
            field();
            continue;
        }
        if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n')
                i++;
            line();
            continue;
        }
        assert(!closed, 'Unexpected character after closing quote');
        if (c === '"') {
            assert(cell === '', 'Quote in unquoted field');
            quoted = true;
        }
        else
            cell += c;
    }
    assert(!quoted, 'Unclosed CSV quote');
    if (row.length || cell || closed)
        line();
    return rows;
}
/** Some exports pad amounts with zeros the currency does not have: 12.5000 USD, 5000.00 JPY. Those are dropped.
 * "12.500" is left alone, and so refused: in many countries it means twelve thousand five hundred. */
function dropZeros(s, scale) {
    const m = /^([+-]?)(\d+)\.(\d+)$/.exec(s);
    if (!m || m[3].length <= scale || /[^0]/.test(m[3].slice(scale)) || m[3].length === 3 && /^[1-9]\d{0,2}$/.test(m[2]))
        return s;
    return m[1] + m[2] + (scale ? '.' + m[3].slice(0, scale) : '');
}
function date(raw, fmt) { let s = raw.trim(); if (fmt !== 'iso') {
    const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
    assert(m, 'Date does not match selected format');
    const a = m[1].padStart(2, '0'), b = m[2].padStart(2, '0');
    s = `${m[3]}-${fmt === 'mdy' ? a : b}-${fmt === 'mdy' ? b : a}`;
} dateISO(s); return s; }
const fingerprint = (e) => JSON.stringify([e.accountId, e.currency, e.date, e.deltaMinor, e.description.trim().toLowerCase(), e.kind === 'transfer' && 'matchedCategory' in e && e.matchedCategory !== undefined ? (e.deltaMinor < 0 ? 'expense' : 'income') : e.kind]);
export function previewCSV(w, text, accountId, mapping, delimiter = ',') {
    const rows = parseCSV(text, delimiter);
    const headers = rows.shift();
    // Exports such as Robinhood's end with a one-cell disclaimer line; it is not a transaction.
    while (headers && headers.length > 1 && rows.length && rows[rows.length - 1].filter(v => v.trim()).length < 2)
        rows.pop();
    return previewTable(w, headers, rows, accountId, mapping, 2);
}
/** Shared by CSV and OFX intake. A row may be `{ error }` for a record its reader already rejected; `firstLine` numbers rows for review. */
export function previewTable(w, headers, rows, accountId, mapping, firstLine = 2) {
    const a = account(w, accountId);
    assert(!a.archived, 'Account archived');
    assert(headers && new Set(headers).size === headers.length, 'Missing or duplicate CSV headers');
    const col = (name) => { const i = headers.indexOf(name); assert(i >= 0, `Missing column: ${name}`); return i; };
    const d = col(mapping.date), desc = col(mapping.description), amt = mapping.amount ? col(mapping.amount) : undefined, debit = mapping.debit ? col(mapping.debit) : undefined, credit = mapping.credit ? col(mapping.credit) : undefined, dir = mapping.direction ? col(mapping.direction) : undefined, cat = mapping.category ? col(mapping.category) : undefined, source = mapping.sourceId ? col(mapping.sourceId) : undefined;
    assert(amt !== undefined || debit !== undefined || credit !== undefined, 'Choose amount or debit/credit columns');
    assert(amt === undefined || debit === undefined && credit === undefined, 'Choose one amount mapping');
    const inLedger = new Set(w.entries.filter(e => !(e.accountId === accountId && byHand(e))).map(fingerprint)), seen = new Set(inLedger), sources = new Map(w.entries.filter(e => e.accountId === accountId && e.sourceId).map(e => [e.sourceId, fingerprint(e)]));
    const sourceExisting = new Set(sources.keys());
    const parsed = rows.map((r, i) => {
        try {
            assert(Array.isArray(r), r?.error ?? 'Invalid record');
            // A row may end with a spare comma that the header lacks. Blank extra cells hold nothing.
            if (r.length > headers.length && r.slice(headers.length).every(v => v.trim() === ''))
                r = r.slice(0, headers.length);
            assert(r.length === headers.length, 'Column count differs from header');
            const description = r[desc].trim().replace(/\s*[\r\n]+\s*/g, ' · ');
            assert(description && description.length <= 200, 'Invalid description');
            const read = (raw) => (assert(raw.trim() !== '', 'No amount on this row (not a cash transaction)'), minor(dropZeros(raw.trim().replace(/^\(([^()]+)\)$/, '-$1').replace(/^([+-]?)\$/, '$1').replace(/^([+-]?\d{1,3}(?:,\d{3})+)(\.\d+)?$/, (_, whole, frac) => whole.replace(/,/g, '') + (frac ?? '')), CURRENCIES[a.currency]), a.currency));
            let n;
            let splitKind;
            if (amt !== undefined)
                n = read(r[amt]);
            else {
                const d = debit === undefined || !r[debit].trim() ? 0 : read(r[debit]), c = credit === undefined || !r[credit].trim() ? 0 : read(r[credit]);
                assert(!(d && c) && c >= 0, 'Invalid debit/credit columns');
                n = Math.abs(d || c);
                splitKind = d ? 'expense' : 'income';
            }
            assert(n !== 0, 'Zero amount');
            let kind;
            if (dir !== undefined) {
                const v = r[dir].trim().toLowerCase();
                assert(['income', 'credit', 'expense', 'debit'].includes(v), 'Unknown direction');
                kind = ['income', 'credit'].includes(v) ? 'income' : 'expense';
                assert(n >= 0 || kind === (mapping.positive === 'income' ? 'expense' : 'income'), 'Sign conflicts with explicit direction');
            }
            else
                kind = splitKind ?? (n > 0 ? mapping.positive : mapping.positive === 'income' ? 'expense' : 'income');
            assert(!splitKind || kind === splitKind, 'Conflicting debit/credit direction');
            const category = cat === undefined ? (kind === 'income' ? 'Income' : 'Uncategorized') : r[cat].trim() || 'Uncategorized';
            assert(category.length <= 200, 'Category too long');
            const sourceId = source === undefined ? undefined : r[source].trim() || undefined;
            assert(!sourceId || sourceId.length <= 500, 'Source ID too long');
            const entry = { accountId, currency: a.currency, date: date(r[d], mapping.dateFormat), description, kind, deltaMinor: kind === 'income' ? Math.abs(n) : -Math.abs(n), category, ...(sourceId ? { sourceId } : {}) };
            const f = fingerprint(entry);
            const previous = sourceId ? sources.get(sourceId) : undefined;
            const duplicateReason = previous !== undefined ? (previous !== f ? 'source-conflict' : sourceExisting.has(sourceId) ? 'source-match' : 'fingerprint') : seen.has(f) ? 'fingerprint' : undefined;
            seen.add(f);
            if (sourceId && !sources.has(sourceId))
                sources.set(sourceId, f);
            return { line: i + firstLine, entry, duplicate: !!duplicateReason, duplicateReason };
        }
        catch (e) {
            return { line: i + firstLine, error: e instanceof Error ? e.message : String(e), duplicate: false };
        }
    });
    const conflicts = new Set(parsed.filter(r => r.duplicateReason === 'source-conflict').map(r => r.entry?.sourceId));
    for (const row of parsed)
        if (row.entry?.sourceId && conflicts.has(row.entry.sourceId)) {
            row.duplicate = true;
            row.duplicateReason = 'source-conflict';
        }
    // A row that an earlier import added is known as it stands; the rest may be purchases added by hand.
    const open = new Map(parsed.filter(r => r.entry && !r.duplicate).map(r => [r.entry, r]));
    const claimed = new Set(parsed.filter(r => r.duplicateReason === 'fingerprint').map(r => fingerprint(r.entry)).filter(f => inLedger.has(f)));
    const entries = claimed.size ? w.entries.filter(e => !claimed.has(fingerprint(e))) : w.entries;
    for (const [e, hit] of matchByHand(entries, accountId, open.keys())) {
        const row = open.get(e);
        row.hand = { id: hit.entry.id, description: hit.entry.description, date: hit.entry.date, ...(hit.entry.bankRow?.batchId ? { tied: true } : {}) };
        if (hit.sure) {
            row.duplicate = true;
            row.duplicateReason = 'by-hand';
        }
    }
    return { revision: w.revision, accountId, rows: parsed };
}
export function commitPreview(w, p, selected, batchId = uid()) { assert(w.revision === p.revision, 'Import preview is stale'); assert(selected.length > 0 || p.rows.some(r => r.duplicateReason === 'by-hand' && !r.hand.tied), 'Select at least one row'); const set = new Set(selected); assert(set.size === selected.length, 'Duplicate row selection'); const a = account(w, p.accountId); assert(!a.archived, 'Account archived'); const rows = new Map(p.rows.map(r => [r.line, r])); const entries = []; const sources = new Set(w.entries.filter(e => e.accountId === a.id && e.sourceId).map(e => e.sourceId)); for (const line of set) {
    const row = rows.get(line);
    assert(row?.entry && !row.error && row.duplicateReason !== 'source-conflict', 'Invalid or conflicting row selection');
    assert(row.entry.accountId === a.id && row.entry.currency === a.currency && ['income', 'expense'].includes(row.entry.kind), 'Invalid preview entry');
    assert(!row.entry.sourceId || !sources.has(row.entry.sourceId), 'Source ID already exists; reconcile before importing');
    if (row.entry.sourceId)
        sources.add(row.entry.sourceId);
    entries.push({ ...row.entry, sourceRow: line });
} for (const e of entries) {
    const { deltaMinor, kind, ...rest } = e;
    record(w, { ...rest, kind: kind, amountMinor: Math.abs(deltaMinor), batchId });
}
    // Tie each hand entry to the row it stands for, so it cannot also stand for a later, equal purchase.
    for (const row of p.rows)
        if (row.duplicateReason === 'by-hand' && !set.has(row.line)) {
            const e = w.entries.find(e => e.id === row.hand.id);
            if (e && e.bankRow?.batchId === undefined)
                e.bankRow = { date: row.entry.date, description: row.entry.description, batchId };
        }
    return batchId; }
/** After an undo the entries this import recognised may be matched again, also with a corrected row. */
export function releaseBankRows(w, batchId) { for (const e of w.entries)
    if (e.bankRow?.batchId === batchId)
        delete e.bankRow.batchId; }
export function rollbackImport(w, batchId) { const ids = w.entries.filter(e => e.batchId === batchId).map(e => e.id); assert(ids.length, 'Import batch does not exist'); const pairs = new Set(w.entries.filter(e => e.batchId === batchId && e.pairId).map(e => e.pairId)); assert(!w.entries.some(e => e.pairId && pairs.has(e.pairId) && e.batchId !== batchId), 'Unlink cross-batch matched transfers before rolling back'); releaseBankRows(w, batchId); return removeEntries(w, ids); }
