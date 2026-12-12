import { assert, dateISO } from './domain.js';
const tokens = (s) => [...new Set(s.normalize('NFKC').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) ?? [])];
const entryTokens = (e, accountName) => tokens([e.description, e.category, e.note ?? '', accountName, e.kind].join(' '));
function queryShape(q) { assert(typeof q.text === 'string' && q.text.length <= 300, 'Search must be at most 300 characters'); if (q.from)
    dateISO(q.from); if (q.to)
    dateISO(q.to); assert(!q.from || !q.to || q.from <= q.to, 'Invalid search range'); const limit = q.limit ?? 50; assert(Number.isInteger(limit) && limit >= 1 && limit <= 1000, 'Invalid result limit'); return { terms: tokens(q.text), limit }; }
function contains(a, v) { let l = 0, r = a.length; while (l < r) {
    const m = (l + r) >>> 1;
    if (a[m] < v)
        l = m + 1;
    else
        r = m;
} return a[l] === v; }
const ordered = (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id);
const matchesRange = (e, q) => (!q.accountId || e.accountId === q.accountId) && (!q.from || e.date >= q.from) && (!q.to || e.date <= q.to);
/** Exact lexical intersection, not semantic matching or a reproduction of SPD. Index is ephemeral. */
export class EvidenceIndex {
    rows;
    terms = new Map();
    accounts = new Map();
    constructor(w) { const names = new Map(w.accounts.map(a => [a.id, a.name])); this.rows = structuredClone(w.entries).sort(ordered); for (const [i, e] of this.rows.entries()) {
        for (const term of entryTokens(e, names.get(e.accountId) ?? '')) {
            const list = this.terms.get(term) ?? [];
            list.push(i);
            this.terms.set(term, list);
        }
        const a = this.accounts.get(e.accountId) ?? [];
        a.push(i);
        this.accounts.set(e.accountId, a);
    } }
    search(q) { const { terms, limit } = queryShape(q); const lists = terms.map(t => this.terms.get(t) ?? []); if (q.accountId)
        lists.push(this.accounts.get(q.accountId) ?? []); lists.sort((a, b) => a.length - b.length); const candidates = lists[0] ?? this.rows.map((_, i) => i); const others = lists.slice(1); let examined = 0, total = 0; const results = []; for (const i of candidates) {
        examined++;
        const e = this.rows[i];
        if (!others.every(s => contains(s, i)) || !matchesRange(e, q))
            continue;
        total++;
        if (results.length < limit)
            results.push(structuredClone(e));
    } return { results, total, examined, population: this.rows.length, terms }; }
}
export function scanEvidence(w, q) { const { terms, limit } = queryShape(q), names = new Map(w.accounts.map(a => [a.id, a.name])); const rows = w.entries.filter(e => matchesRange(e, q) && terms.every(t => entryTokens(e, names.get(e.accountId) ?? '').includes(t))).sort(ordered); return { results: rows.slice(0, limit), total: rows.length, examined: w.entries.length }; }
