import { add, assert, currency, dateISO, decimal } from './domain.js';
// Conservative normalization: only explicit supported statement descriptor families.
// Unknown merchants retain their complete normalized description; no fuzzy merging.
const brands = [[/^(?:sq \*|tst\*\s*)?wendy['’]?s(?:\s|#|\d|$)/i, 'Wendy’s'], [/^(?:burger king|bk restaurant)(?:\s|#|\d|$)/i, 'Burger King'], [/^mcdonald['’]?s(?:\s|#|\d|$)/i, 'McDonald’s'], [/^starbucks(?:\s|#|\d|$)/i, 'Starbucks']];
export function merchant(text) { const s = text.normalize('NFKC').trim().replace(/\s+/g, ' '); for (const [pattern, label] of brands)
    if (pattern.test(s))
        return label; return s.toLowerCase(); }
export function yearPeriods(year, asOf) { dateISO(asOf); assert(Number.isInteger(year) && year >= 2 && year <= Number(asOf.slice(0, 4)), 'Choose a valid past or current year'); const y = String(year).padStart(4, '0'), p = String(year - 1).padStart(4, '0'); const suffix = year === Number(asOf.slice(0, 4)) ? asOf.slice(4) : '-12-31'; const prevSuffix = suffix === '-02-29' && !(year - 1 === 0 || ((year - 1) % 4 === 0 && ((year - 1) % 100 !== 0 || (year - 1) % 400 === 0))) ? '-02-28' : suffix; return { current: { from: y + '-01-01', to: y + suffix }, previous: { from: p + '-01-01', to: p + prevSuffix } }; }
export function annualComparison(w, year, asOf, code, group, accountId = '') {
    currency(code);
    assert(group === 'merchant' || group === 'category', 'Invalid grouping');
    const periods = yearPeriods(year, asOf);
    const originals = new Map(w.entries.map(e => [e.id, e]));
    const aggregate = (period) => {
        const rows = w.entries.filter(e => e.currency === code && (!accountId || e.accountId === accountId) && e.date >= period.from && e.date <= period.to);
        const dates = rows.map(e => e.date).sort();
        const coverage = { count: rows.length, first: dates[0] ?? null, last: dates.at(-1) ?? null, observedMonths: new Set(dates.map(d => d.slice(0, 7))).size, accountIds: [...new Set(rows.map(e => e.accountId))].sort() };
        const buckets = new Map();
        for (const e of rows) {
            if (e.kind !== 'expense' && e.kind !== 'refund')
                continue;
            const source = e.refundOf ? originals.get(e.refundOf) ?? e : e;
            const parts = group === 'merchant' ? [{ category: merchant(source.description), amountMinor: Math.abs(e.deltaMinor) }] : e.splits ?? [{ category: e.category, amountMinor: Math.abs(e.deltaMinor) }];
            for (const part of parts) {
                const key = part.category;
                const b = buckets.get(key) ?? { key, net: 0, gross: 0, refunds: 0, ids: [] };
                if (e.kind === 'refund')
                    b.refunds = add(b.refunds, part.amountMinor);
                else
                    b.gross = add(b.gross, part.amountMinor);
                b.net = add(b.gross, -b.refunds);
                if (b.ids.at(-1) !== e.id)
                    b.ids.push(e.id);
                buckets.set(key, b);
            }
        }
        return { coverage, buckets };
    };
    const a = aggregate(periods.current), b = aggregate(periods.previous);
    const comparable = !!a.coverage.count && !!b.coverage.count;
    const rows = [...new Set([...a.buckets.keys(), ...b.buckets.keys()])].map(key => { const current = a.buckets.get(key) ?? null, previous = b.buckets.get(key) ?? null; return { key, current, previous, delta: comparable ? add(current?.net ?? 0, -(previous?.net ?? 0)) : null }; });
    rows.sort((x, y) => Math.max(Math.abs(y.delta ?? 0), Math.abs(y.current?.net ?? 0), Math.abs(y.previous?.net ?? 0)) - Math.max(Math.abs(x.delta ?? 0), Math.abs(x.current?.net ?? 0), Math.abs(x.previous?.net ?? 0)) || x.key.localeCompare(y.key));
    return { periods, current: a.coverage, previous: b.coverage, comparable, rows };
}
export function suggestCategory(w, e) { if (e.kind !== 'expense' || e.category !== 'Uncategorized' || e.splits)
    return null; const key = merchant(e.description); const matches = w.entries.filter(x => x.kind === 'expense' && x.currency === e.currency && x.accountId === e.accountId && x.date < e.date && merchant(x.description) === key && x.category !== 'Uncategorized' && !x.splits); const cats = new Set(matches.map(x => x.category)); return matches.length >= 2 && cats.size === 1 ? { category: matches[0].category, evidenceIds: matches.map(x => x.id) } : null; }
export function csvCell(s) { const safe = /^[\s]*[=+\-@\t\r\n]/.test(s) ? "'" + s : s; return '"' + safe.replace(/"/g, '""') + '"'; }
export function annualCSV(w, year, asOf, code, group, accountId = '') { const r = annualComparison(w, year, asOf, code, group, accountId); return ['Group,Currency,Current period start,Current period end,Prior period start,Prior period end,Current recorded net,Prior recorded net,Recorded delta,Current observed rows,Prior observed rows', ...r.rows.map(row => [csvCell(row.key), code, r.periods.current.from, r.periods.current.to, r.periods.previous.from, r.periods.previous.to, row.current ? decimal(row.current.net, code) : r.current.count ? '0' : '', row.previous ? decimal(row.previous.net, code) : r.previous.count ? '0' : '', row.delta === null ? '' : decimal(row.delta, code), r.current.count, r.previous.count].join(','))].join('\r\n'); }
/** Calendar-aligned historical series, including gaps, never fabricating zero activity for absent years. */
export function annualTimeline(w, year, asOf, code, group, key, accountId = '', years = 10) {
    const { current } = yearPeriods(year, asOf);
    assert(Number.isInteger(years) && years >= 1 && years <= 20, 'History length out of range');
    const suffix = current.to.slice(4);
    const result = [];
    for (let y = Math.max(2, year - years + 1); y <= year; y++) {
        const prefix = String(y).padStart(4, '0'), leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
        const to = prefix + (suffix === '-02-29' && !leap ? '-02-28' : suffix);
        // Treat each historical year as its own YTD window so coverage and boundaries remain comparable.
        const r = annualComparison(w, y, to, code, group, accountId);
        const row = r.rows.find(r => r.key === key);
        result.push({ year: y, from: r.periods.current.from, to, net: r.current.count ? (row?.current?.net ?? 0) : null, observedMonths: r.current.observedMonths, records: r.current.count });
    }
    return result;
}
/** Synthetic-only annual history, loaded explicitly by the portable demonstration. */
export function addAnnualSample(w, asOf, accountId) {
    dateISO(asOf);
    const a = w.accounts.find(a => a.id === accountId);
    assert(a?.currency === 'USD' && a.name === 'Sample checking', 'Requires the synthetic checking account');
    assert(!w.entries.some(e => e.sourceId?.startsWith('annual-demo:')), 'Annual demo already loaded');
    const year = Number(asOf.slice(0, 4));
    assert(year >= 12, 'Unsupported sample date');
    for (let y = year - 9; y <= year; y++) {
        const offset = y - (year - 9), date = String(y).padStart(4, '0') + '-01-01';
        for (const [label, category, amount] of [["WENDY'S #123", 'Dining', 11000 + offset * 10000], ['BURGER KING 101', 'Dining', 105000 - offset * 10000], ['Sample fuel', 'Transportation', 120000 + offset * 1300]]) {
            const id = crypto.randomUUID();
            w.entries.push({ id, accountId, currency: 'USD', date, description: label, kind: 'expense', deltaMinor: -amount, category, sourceId: 'annual-demo:' + id, cleared: true });
        }
    }
}
