import { add, assert, dateISO, int, report, budgetRows, currency } from './domain.js';
import { upcoming, balanceAt, goalProgress } from './planning.js';
export const shift = (date, days) => { dateISO(date); return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10); };
const liquid = (kind) => ['checking', 'savings', 'cash'].includes(kind);
function scaled(n, pct) { const magnitude = (BigInt(Math.abs(n)) * BigInt(pct) + 50n) / 100n; const result = Number(magnitude) * (n < 0 ? -1 : 1); int(result); return result; }
/** End-of-day cash-only projections. No probability claims; scenario changes only unposted schedules. */
export function simulate(w, today, s) {
    dateISO(today);
    currency(s.currency);
    assert(Number.isInteger(s.days) && s.days >= 1 && s.days <= 365, 'Choose 1–365 days');
    assert(Number.isInteger(s.incomeCutPct) && s.incomeCutPct >= 0 && s.incomeCutPct <= 100, 'Income reduction must be 0–100%');
    assert(Number.isInteger(s.expenseRisePct) && s.expenseRisePct >= 0 && s.expenseRisePct <= 200, 'Expense increase must be 0–200%');
    int(s.shockMinor);
    assert(s.shockMinor >= 0, 'Shock must be nonnegative');
    assert(Number.isInteger(s.shockDay) && s.shockDay >= 1 && s.shockDay <= s.days, 'Shock date outside horizon');
    const accounts = w.accounts.filter(a => a.currency === s.currency && liquid(a.kind) && !a.archived);
    if (s.shockMinor)
        assert(accounts.some(a => a.id === s.shockAccountId), 'Select an active cash account for the shock');
    const to = shift(today, s.days), start = shift(today, 1), events = new Map();
    function event(id, date, base, stress) { const key = JSON.stringify([id, date]), v = events.get(key) ?? { base: 0, stress: 0 }; events.set(key, { base: add(v.base, base), stress: add(v.stress, stress) }); }
    const ids = new Set(accounts.map(a => a.id));
    for (const e of w.entries)
        if (ids.has(e.accountId) && e.date > today && e.date <= to)
            event(e.accountId, e.date, e.deltaMinor, e.deltaMinor);
    for (const u of upcoming(w, start, to))
        if (ids.has(u.schedule.accountId))
            event(u.schedule.accountId, u.date, u.deltaMinor, scaled(u.deltaMinor, u.deltaMinor > 0 ? 100 - s.incomeCutPct : 100 + s.expenseRisePct));
    if (s.shockMinor && s.shockAccountId)
        event(s.shockAccountId, shift(today, s.shockDay), 0, -s.shockMinor);
    const paths = accounts.map(a => { let baseline = balanceAt(w, a.id, today), stress = baseline; const points = [{ date: today, baseline, stress }]; for (let i = 1; i <= s.days; i++) {
        const date = shift(today, i), v = events.get(JSON.stringify([a.id, date]));
        if (v) {
            baseline = add(baseline, v.base);
            stress = add(stress, v.stress);
        }
        points.push({ date, baseline, stress });
    } return { accountId: a.id, name: a.name, points, firstBelowZero: points.find(p => p.stress < 0)?.date, minimum: Math.min(...points.map(p => p.stress)), ending: stress }; });
    const points = Array.from({ length: s.days + 1 }, (_, i) => paths.reduce((p, path) => ({ date: p.date, baseline: add(p.baseline, path.points[i].baseline), stress: add(p.stress, path.points[i].stress) }), { date: shift(today, i), baseline: 0, stress: 0 }));
    const overdue = upcoming(w, shift(today, -30), today).filter(u => ids.has(u.schedule.accountId)).length;
    return { points, paths, overdue, ending: points.at(-1), minimum: Math.min(...points.map(p => p.stress)), firstBelowZero: points.find(p => p.stress < 0)?.date };
}
/** Deterministic, read-only evidence. Findings are prompts to review, never automatic edits. */
export function insights(w, today) {
    dateISO(today);
    const out = [];
    const cash = w.accounts.filter(a => !a.archived && liquid(a.kind));
    const paths = new Map([...new Set(cash.map(a => a.currency))].flatMap(c => simulate(w, today, { currency: c, days: 30, incomeCutPct: 0, expenseRisePct: 0, shockMinor: 0, shockDay: 1 }).paths.map(p => [p.accountId, p])));
    for (const a of cash) {
        const p = paths.get(a.id);
        if (p.firstBelowZero)
            out.push({ id: 'low-' + a.id, kind: 'attention', title: `${a.name}: projected cash shortfall`, explanation: `Recorded and scheduled activity brings this account below zero on ${p.firstBelowZero}. Other accounts are not assumed to fund it.`, page: 'intelligence', amount: p.minimum, currency: a.currency });
    }
    for (const b of budgetRows(w, today.slice(0, 7)))
        if (b.remainingMinor < 0)
            out.push({ id: 'budget-' + b.id, kind: 'attention', title: `${b.category}: over budget`, explanation: 'Net category spending for this month exceeds your assigned budget; refunds reduce spending and transfers are excluded.', page: 'budget', amount: -b.remainingMinor, currency: b.currency });
    for (const b of budgetAlerts(w, today))
        if (!b.over)
            out.push({ id: 'budget-near-' + b.id, kind: 'review', title: `${b.category}: ${b.percent}% of budget used`, explanation: `${b.daysLeft} day${b.daysLeft === 1 ? '' : 's'} left this month. Net category spending counts refunds and excludes transfers.`, page: 'budget', amount: b.remainingMinor, currency: b.currency });
    for (const u of upcoming(w, shift(today, -30), today))
        if (u.deltaMinor < 0)
            out.push({ id: `due-${u.schedule.id}-${u.date}`, kind: 'review', title: `${u.schedule.description}: unposted bill`, explanation: `Scheduled for ${u.date}; no matching posted occurrence was found. Review before posting to avoid duplication.`, page: 'recurring', amount: -u.deltaMinor, currency: u.currency });
    for (const g of w.planning?.goals ?? []) {
        const p = goalProgress(g, today);
        if (p.remaining === 0)
            out.push({ id: 'goal-' + g.id, kind: 'progress', title: `${g.name}: allocation target reached`, explanation: 'Recorded goal allocations meet the target. This does not verify that the money is reserved in a bank account.', page: 'goals', amount: p.saved, currency: g.currency });
        else if (g.targetDate < today)
            out.push({ id: 'goal-' + g.id, kind: 'review', title: `${g.name}: target date passed`, explanation: 'The goal has remaining allocations and its target date has passed.', page: 'goals', amount: p.remaining, currency: g.currency });
    }
    // Compare completed rolling 30-day windows, not partial calendar months.
    const recent = report(w, { from: shift(today, -29), to: today }), prior = report(w, { from: shift(today, -59), to: shift(today, -30) });
    for (const [c, r] of recent)
        for (const [cat, n] of r.categories) {
            const old = prior.get(c)?.categories.get(cat) ?? 0;
            if (old > 0 && n > old && BigInt(n) * 100n >= BigInt(old) * 150n)
                out.push({ id: `trend-${c}-${cat}`, kind: 'review', title: `${cat}: higher spending`, explanation: 'Net spending is at least 50% higher in the latest 30 days than in the preceding 30 days. This is a comparison, not a fraud diagnosis.', page: 'reports', amount: add(n, -old), currency: c });
        }
    return out.sort((a, b) => ({ attention: 0, review: 1, progress: 2 }[a.kind] - { attention: 0, review: 1, progress: 2 }[b.kind]) || a.id.localeCompare(b.id));
}
/** Conservative candidate discovery: exact normalized description, same account/currency, >=3 observations, consistent cadence. Never creates schedules. */
export function recurringCandidates(w, today) { dateISO(today); const groups = new Map(); const normalized = new Map(); const normalize = (s) => { let v = normalized.get(s); if (v === undefined) {
    v = s.normalize('NFKC').toLocaleLowerCase('en-US').trim().replace(/\s+/g, ' ');
    normalized.set(s, v);
} return v; }; const known = new Set((w.planning?.schedules ?? []).filter(s => s.kind === 'expense').map(s => JSON.stringify([s.accountId, normalize(s.description)]))); const archived = new Set(w.accounts.filter(a => a.archived).map(a => a.id)); for (const e of w.entries) {
    if (e.kind !== 'expense' || e.date > today || e.sourceId?.startsWith('recurring:') || archived.has(e.accountId))
        continue;
    const merchant = normalize(e.description);
    if (known.has(JSON.stringify([e.accountId, merchant])))
        continue;
    const k = JSON.stringify([e.accountId, e.currency, merchant, e.category]);
    const rows = groups.get(k) ?? [];
    rows.push(e);
    groups.set(k, rows);
} const out = []; for (const rows of groups.values()) {
    if (rows.length < 3)
        continue;
    rows.sort((a, b) => a.date.localeCompare(b.date));
    const observations = rows.slice(-6), last = observations.at(-1);
    const gaps = observations.slice(1).map((e, i) => (Date.parse(e.date) - Date.parse(observations[i].date)) / 86400000);
    const cadence = gaps.every(n => n >= 6 && n <= 8) ? 'weekly' : gaps.every(n => n >= 27 && n <= 33) ? 'monthly' : gaps.every(n => n >= 360 && n <= 370) ? 'yearly' : undefined;
    if (!cadence)
        continue;
    const expected = cadence === 'weekly' ? 7 : cadence === 'monthly' ? 30 : 365;
    if (Date.parse(today) - Date.parse(last.date) > expected * 2 * 86400000)
        continue;
    const historical = observations.slice(0, -1).map(e => -e.deltaMinor).sort((a, b) => a - b);
    const typical = historical[Math.floor((historical.length - 1) / 2)];
    const lastAmountMinor = -last.deltaMinor;
    out.push({ accountId: last.accountId, currency: last.currency, merchant: last.description, category: last.category, cadence, count: observations.length, dates: observations.map(e => e.date), amounts: observations.map(e => -e.deltaMinor), nextDate: shift(last.date, expected), priceChangeMinor: add(lastAmountMinor, -typical), lastAmountMinor });
} return out.sort((a, b) => a.nextDate.localeCompare(b.nextDate) || a.merchant.localeCompare(b.merchant)); }
const normalizeDescription = (s) => s.normalize('NFKC').toLocaleLowerCase('en-US').trim().replace(/\s+/g, ' ');
const isDefaultCategory = (kind, category) => category === 'Uncategorized' || (kind === 'income' && category === 'Income');
/** Learns description → category from the user's own income/expense history. Needs >=2 matching past entries and a strict majority; never guesses from other users or remote models. */
export function learnedCategories(w) {
    const counts = new Map();
    for (const e of w.entries) {
        if ((e.kind !== 'income' && e.kind !== 'expense') || isDefaultCategory(e.kind, e.category))
            continue;
        const key = JSON.stringify([e.kind, normalizeDescription(e.description)]);
        let m = counts.get(key);
        if (!m)
            counts.set(key, m = new Map());
        m.set(e.category, (m.get(e.category) ?? 0) + 1);
    }
    const out = new Map();
    for (const [key, m] of counts) {
        let total = 0, best, bestCount = 0;
        for (const [category, n] of m) {
            total += n;
            if (n > bestCount || (n === bestCount && category < best))
                [best, bestCount] = [category, n];
        }
        if (bestCount >= 2 && bestCount * 2 > total)
            out.set(key, { category: best, count: bestCount, total });
    }
    return out;
}
/** Returns preview rows with default categories filled from history. Rows are copied; `learned` explains each change. Category is not part of duplicate fingerprints. */
export function suggestCategories(w, rows, learned = learnedCategories(w)) {
    return rows.map(row => {
        const e = row.entry;
        if (!e || !isDefaultCategory(e.kind, e.category))
            return row;
        const hit = learned.get(JSON.stringify([e.kind, normalizeDescription(e.description)]));
        return hit ? { ...row, entry: { ...e, category: hit.category }, learned: { from: e.category, count: hit.count, total: hit.total } } : row;
    });
}
/** Budgets for the current month that are at least `threshold` percent used (default 80), with days left in the month. Over-budget rows are included. */
export function budgetAlerts(w, today, threshold = 80) {
    dateISO(today);
    const month = today.slice(0, 7), last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    const daysLeft = last - Number(today.slice(8, 10));
    return budgetRows(w, month).filter(b => b.limitMinor > 0 && BigInt(b.spentMinor) * 100n >= BigInt(b.limitMinor) * BigInt(threshold)).map(b => ({ ...b, percent: Number(BigInt(b.spentMinor) * 100n / BigInt(b.limitMinor)), daysLeft, over: b.remainingMinor < 0 })).sort((a, b) => b.percent - a.percent || a.category.localeCompare(b.category));
}
