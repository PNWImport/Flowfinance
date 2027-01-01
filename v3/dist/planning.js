import { account, add, assert, currency, dateISO, int, record, uid, report } from './domain.js';
export const emptyPlanning = () => ({ schedules: [], goals: [], reconciliations: [] });
export function planning(w) { return w.planning ?? (w.planning = emptyPlanning()); }
const text = (v, max = 200) => assert(typeof v === 'string' && v.trim().length > 0 && v.length <= max, 'Invalid planning text');
const id = (v) => assert(typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v), 'Invalid planning ID');
function unique(rows) { const ids = new Set(); for (const row of rows) {
    id(row.id);
    assert(!ids.has(row.id), 'Duplicate planning ID');
    ids.add(row.id);
} }
export function validatePlanning(w) {
    const p = w.planning;
    if (p === undefined)
        return;
    assert(p && Array.isArray(p.schedules) && Array.isArray(p.goals) && Array.isArray(p.reconciliations), 'Malformed planning data');
    unique(p.schedules);
    unique(p.goals);
    unique(p.reconciliations);
    for (const s of p.schedules) {
        account(w, s.accountId);
        text(s.description);
        text(s.category);
        assert(s.kind === 'income' || s.kind === 'expense', 'Invalid schedule kind');
        int(s.amountMinor);
        assert(s.amountMinor > 0, 'Invalid scheduled amount');
        dateISO(s.start);
        if (s.end !== undefined) {
            dateISO(s.end);
            assert(s.end >= s.start, 'Schedule ends before start');
        }
        assert(['weekly', 'monthly', 'yearly'].includes(s.frequency) && typeof s.active === 'boolean', 'Invalid recurrence');
    }
    for (const g of p.goals) {
        text(g.name, 100);
        currency(g.currency);
        int(g.targetMinor);
        assert(g.targetMinor > 0, 'Invalid goal target');
        dateISO(g.targetDate);
        assert(Array.isArray(g.contributions), 'Invalid goal contributions');
        unique(g.contributions);
        for (const c of g.contributions) {
            dateISO(c.date);
            int(c.amountMinor);
            assert(c.amountMinor !== 0, 'Zero contribution');
        }
        assert(goalSaved(g) >= 0, 'Goal allocation cannot be negative');
    }
    for (const r of p.reconciliations) {
        account(w, r.accountId);
        dateISO(r.date);
        int(r.statementMinor);
        int(r.recordedMinor);
        assert(r.statementMinor === r.recordedMinor, 'Unmatched reconciliation');
    }
}
export function addSchedule(w, s, id = uid()) { assert(!account(w, s.accountId).archived, 'Account archived'); const row = { ...s, id, active: true }; planning(w).schedules.push(row); return row; }
function dayAt(y, m, d) { const last = new Date(0); last.setUTCFullYear(y, m + 1, 0); const v = new Date(0); v.setUTCFullYear(y, m, Math.min(d, last.getUTCDate())); return v.toISOString().slice(0, 10); }
/** Anchor to original day; Jan 31 -> Feb 28 -> Mar 31, not Mar 28. */
export function occurrences(s, from, to) { dateISO(from); dateISO(to); dateISO(s.start); assert(from <= to, 'Invalid range'); if (!s.active || to < s.start || (s.end && from > s.end))
    return []; const stop = s.end && s.end < to ? s.end : to; const start = new Date(s.start + 'T00:00:00Z'), f = new Date(from + 'T00:00:00Z'); const result = []; const ms = 86400000; let k = s.frequency === 'weekly' ? Math.max(0, Math.ceil((+f - +start) / (7 * ms))) : Math.max(0, Math.floor(((f.getUTCFullYear() - start.getUTCFullYear()) * 12 + f.getUTCMonth() - start.getUTCMonth()) / (s.frequency === 'yearly' ? 12 : 1))); for (let i = 0; i < 10000; i++, k++) {
    const d = s.frequency === 'weekly' ? new Date(+start + k * 7 * ms).toISOString().slice(0, 10) : dayAt(start.getUTCFullYear(), start.getUTCMonth() + k * (s.frequency === 'yearly' ? 12 : 1), start.getUTCDate());
    if (d > stop)
        return result;
    if (d >= from && d >= s.start)
        result.push(d);
} throw Error('Recurrence range too large'); }
const source = (s, d) => `recurring:${s.id}:${d}`;
export function upcoming(w, from, to) { const schedules = w.planning?.schedules ?? []; if (!schedules.length)
    return []; const posted = new Set(); for (const e of w.entries)
    if (e.sourceId?.startsWith('recurring:'))
        posted.add(e.sourceId); return schedules.filter(s => !account(w, s.accountId).archived).flatMap(s => occurrences(s, from, to).filter(d => !posted.has(source(s, d))).map(date => ({ schedule: s, date, currency: account(w, s.accountId).currency, deltaMinor: s.kind === 'income' ? s.amountMinor : -s.amountMinor }))).sort((a, b) => a.date.localeCompare(b.date) || a.schedule.id.localeCompare(b.schedule.id)); }
export function postOccurrence(w, scheduleId, date, today, entryId = uid()) { dateISO(today); assert(date <= today, 'Cannot post a future occurrence'); const s = w.planning?.schedules.find(s => s.id === scheduleId); assert(s && occurrences(s, date, date).length === 1, 'Not an active occurrence'); assert(!w.entries.some(e => e.sourceId === source(s, date)), 'Occurrence already posted'); return record(w, { accountId: s.accountId, kind: s.kind, date, description: s.description, category: s.category, amountMinor: s.amountMinor, sourceId: source(s, date), cleared: false }, entryId); }
export function addGoal(w, g, id = uid()) { const row = { ...g, id, contributions: [] }; planning(w).goals.push(row); return row; }
export function goalSaved(g) { return g.contributions.reduce((n, c) => add(n, c.amountMinor), 0); }
export function contribute(w, goalId, date, amountMinor, id = uid()) { const g = w.planning?.goals.find(g => g.id === goalId); assert(g, 'Goal not found'); int(amountMinor); assert(amountMinor !== 0 && add(goalSaved(g), amountMinor) >= 0, 'Invalid goal allocation'); dateISO(date); g.contributions.push({ id, date, amountMinor }); }
export function goalProgress(g, today) { dateISO(today); const saved = goalSaved(g), remaining = Math.max(0, add(g.targetMinor, -saved)); const days = Math.max(0, Math.ceil((Date.parse(g.targetDate) - Date.parse(today)) / 86400000)); return { saved, remaining, days, monthlyMinor: days ? Math.ceil(remaining / Math.max(1, days / 30.4375)) : remaining, percent: Math.min(100, saved / g.targetMinor * 100) }; }
export function balanceAt(w, accountId, date, clearedOnly = false) { dateISO(date); let n = account(w, accountId).openingMinor; for (const e of w.entries)
    if (e.accountId === accountId && e.date <= date && (!clearedOnly || e.cleared === true))
        n = add(n, e.deltaMinor); return n; }
export function markCleared(w, entryId, cleared) { const e = w.entries.find(e => e.id === entryId); assert(e, 'Entry not found'); e.cleared = cleared; }
export function reconcile(w, accountId, date, statementMinor, id = uid()) { int(statementMinor); const recordedMinor = balanceAt(w, accountId, date, true); assert(recordedMinor === statementMinor, 'Statement differs from cleared ledger; review transactions'); const row = { id, accountId, date, statementMinor, recordedMinor }; planning(w).reconciliations.push(row); return row; }
/** Forecast starts from ledger balance as of date, and includes only planned future entries and explicit future-dated ledger rows. */
export function forecast(w, asOf, to) { dateISO(asOf); dateISO(to); assert(asOf <= to, 'Invalid forecast range'); const opening = new Map(), ending = new Map(), byAccount = new Map(w.accounts.map(a => [a.id, a.openingMinor])); for (const e of w.entries)
    if (e.date <= asOf && byAccount.has(e.accountId))
        byAccount.set(e.accountId, add(byAccount.get(e.accountId), e.deltaMinor)); for (const a of w.accounts)
    opening.set(a.currency, add(opening.get(a.currency) ?? 0, byAccount.get(a.id))); for (const [c, n] of opening)
    ending.set(c, n); const future = w.entries.filter(e => e.date > asOf && e.date <= to), legs = new Map(); for (const e of future)
    if (e.kind === 'transfer')
        legs.set(e.pairId, (legs.get(e.pairId) ?? 0) + 1);
    // Two sides in the window cancel out. One side alone (the other posted by asOf, or after `to`) moves the total.
    const events = future.filter(e => e.kind !== 'transfer' || legs.get(e.pairId) === 1).map(e => ({ date: e.date, currency: e.currency, deltaMinor: e.deltaMinor, description: e.description, source: 'Recorded' })); if (asOf < to) {
    const next = new Date(Date.parse(asOf) + 86400000).toISOString().slice(0, 10);
    for (const u of upcoming(w, next, to))
        events.push({ date: u.date, currency: u.currency, deltaMinor: u.deltaMinor, description: u.schedule.description, source: 'Scheduled' });
} events.sort((a, b) => a.date.localeCompare(b.date)); for (const e of events)
    ending.set(e.currency, add(ending.get(e.currency) ?? 0, e.deltaMinor)); return { opening, ending, events }; }
export function monthlyHistory(w, endMonth, count = 6) { assert(/^\d{4}-(0[1-9]|1[0-2])$/.test(endMonth) && count >= 1 && count <= 36 && Number.isInteger(count), 'Invalid history window'); const [y, m] = endMonth.split('-').map(Number); const months = Array.from({ length: count }, (_, i) => ({ month: dayAt(y, m - 1 - (count - 1 - i), 1).slice(0, 7), end: dayAt(y, m - 1 - (count - 1 - i), 31) })); const buckets = new Map(months.map(x => [x.month, []])); for (const e of w.entries)
    buckets.get(e.date.slice(0, 7))?.push(e); return months.map(({ month, end }) => ({ month, totals: report({ entries: buckets.get(month) }, { from: month + '-01', to: end }) })); }
