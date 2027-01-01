import { validateOpportunities } from './opportunities.js';
import { validateCreditEnvelope } from './credit.js';
import { validateTax } from './tax.js';
import { validateStatements } from './intake.js';
import { validateReceipts } from './decisions.js';
import { validatePlanning } from './planning.js';
import { validateInvestments } from './investments.js';
/** All persisted money is a safe integer in the currency's minor units. */
export const CURRENCIES = { USD: 2, EUR: 2, GBP: 2, CAD: 2, AUD: 2, NZD: 2, CHF: 2, CNY: 2, INR: 2, MXN: 2, BRL: 2, SEK: 2, NOK: 2, DKK: 2, JPY: 0, KRW: 0, CLP: 0, KWD: 3, BHD: 3, OMR: 3, JOD: 3, TND: 3, SGD: 2, HKD: 2, ZAR: 2, PLN: 2 };
export const emptyWorkspace = () => ({ schema: 1, revision: 0, accounts: [], entries: [], budgets: [] });
export const liability = (kind) => ['credit-card', 'mortgage', 'loan', 'liability'].includes(kind);
/** The two sides of a transfer may post this many days apart. Manual and automatic matches share the limit. */
export const TRANSFER_MATCH_DAYS = 3;
/** The calendar date `n` days after `iso` (negative goes back). Both inputs must already be checked dates. */
export const dayShift = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
/** Whole days between two checked dates. */
export const dayGap = (a, b) => Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000;
const accountKinds = new Set(['checking', 'savings', 'cash', 'brokerage', 'retirement', 'credit-card', 'mortgage', 'loan', 'asset', 'liability']);
export function assert(condition, message) { if (!condition)
    throw new Error(message); }
export function currency(value) { assert(typeof value === 'string' && Object.hasOwn(CURRENCIES, value), 'Unsupported currency'); }
export function int(value) { assert(typeof value === 'number' && Number.isSafeInteger(value), 'Unsafe monetary integer'); }
export function add(a, b) { int(a); int(b); const result = a + b; int(result); return result; }
export function minor(raw, code) {
    currency(code);
    assert(typeof raw === 'string' && raw.length <= 64, 'Amount must be decimal text within 64 characters');
    const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw.trim());
    assert(m, 'Invalid decimal amount');
    const scale = CURRENCIES[code], frac = m[3] ?? '';
    assert(frac.length <= scale, `Too many decimal places for ${code}`);
    const magnitude = BigInt(m[2]) * 10n ** BigInt(scale) + BigInt(frac.padEnd(scale, '0') || '0');
    assert(magnitude <= BigInt(Number.MAX_SAFE_INTEGER), 'Amount exceeds safe range');
    return Number(m[1] === '-' ? -magnitude : magnitude);
}
export function decimal(value, code) { int(value); currency(code); const p = CURRENCIES[code], abs = BigInt(Math.abs(value)), scale = 10n ** BigInt(p); return (value < 0 ? '-' : '') + (abs / scale).toString() + (p ? '.' + (abs % scale).toString().padStart(p, '0') : ''); }
/** Calendar validity is a pure function of the string, so accepted dates are remembered. validate()
 * checks every entry on every read and write; a ledger has few distinct dates. Bounded to stay small. */
const validDates = new Set();
export function dateISO(s) { if (validDates.has(s))
    return; assert(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s), 'Use YYYY-MM-DD'); const d = new Date(s + 'T00:00:00Z'); assert(Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s && s.slice(0, 4) !== '0000', 'Invalid calendar date'); if (validDates.size >= 50000)
    validDates.clear(); validDates.add(s); }
export function monthISO(s) { assert(typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s) && !s.startsWith('0000'), 'Invalid month'); }
function str(s, max = 200) { assert(typeof s === 'string' && s.trim().length > 0 && s.length <= max, 'Missing or oversized text'); }
function id(s) { assert(typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s), 'Invalid identifier'); }
export const uid = () => crypto.randomUUID();
export function account(w, accountId) { const a = w.accounts.find(a => a.id === accountId); assert(a, 'Account does not exist'); return a; }
export function validateEntry(e, accounts) {
    id(e.id);
    id(e.accountId);
    dateISO(e.date);
    str(e.description);
    str(e.category);
    currency(e.currency);
    int(e.deltaMinor);
    assert(e.deltaMinor !== 0, 'Zero transaction');
    const a = accounts.get(e.accountId);
    assert(a && a.currency === e.currency, 'Account/currency mismatch');
    assert(['income', 'expense', 'refund', 'transfer'].includes(e.kind), 'Unknown transaction kind');
    if (e.kind === 'income' || e.kind === 'refund')
        assert(e.deltaMinor > 0, 'Income/refund must increase signed balance');
    if (e.kind === 'expense')
        assert(e.deltaMinor < 0, 'Expense must decrease signed balance');
    if (e.kind === 'transfer') {
        id(e.pairId);
        assert(!e.splits && !e.refundOf, 'Transfer cannot be split or refund-linked');
    }
    else
        assert(e.pairId === undefined && e.matchedCategory === undefined, 'Non-transfer has pair metadata');
    if (e.matchedCategory !== undefined) {
        str(e.matchedCategory);
        assert(e.kind === 'transfer', 'Invalid matched transfer');
    }
    if (e.refundOf !== undefined) {
        id(e.refundOf);
        assert(e.kind === 'refund', 'Only refunds can reference expenses');
    }
    if (e.batchId !== undefined)
        id(e.batchId);
    if (e.sourceId !== undefined)
        str(e.sourceId, 500);
    if (e.sourceRow !== undefined)
        assert(Number.isSafeInteger(e.sourceRow) && e.sourceRow >= 1 && e.sourceRow <= 50001, 'Invalid source row');
    if (e.note !== undefined)
        assert(typeof e.note === 'string' && e.note.length <= 2000, 'Invalid note');
    if (e.cleared !== undefined)
        assert(typeof e.cleared === 'boolean', 'Invalid cleared flag');
    // The imported bank row that this hand entry stands for, so the row is not added beside it later. `batchId` is the
    // import it came with, until that import is undone.
    if (e.bankRow !== undefined) {
        assert(e.bankRow && typeof e.bankRow === 'object', 'Invalid bank row');
        dateISO(e.bankRow.date);
        str(e.bankRow.description);
        if (e.bankRow.batchId !== undefined)
            id(e.bankRow.batchId);
    }
    // Set when the user unlinks an automatic transfer match, so a later sync does not pair the two rows again.
    if (e.notTransfer !== undefined)
        assert(e.notTransfer === true && (e.kind === 'income' || e.kind === 'expense'), 'Invalid not-a-transfer mark');
    if (e.splits !== undefined) {
        assert((e.kind === 'expense' || e.kind === 'refund') && Array.isArray(e.splits) && e.splits.length >= 2, 'Only expenses/refunds can have 2+ splits');
        let sum = 0;
        for (const s of e.splits) {
            str(s.category);
            int(s.amountMinor);
            assert(s.amountMinor > 0, 'Split must be positive');
            sum = add(sum, s.amountMinor);
        }
        assert(sum === Math.abs(e.deltaMinor), 'Splits do not equal transaction amount');
    }
}
/** Full consistency check, including persisted snapshots and restores. Unknown top-level keys are not used. */
export function validate(w) {
    assert(w && w.schema === 1, 'Unsupported workspace schema');
    int(w.revision);
    assert(w.revision >= 0, 'Invalid revision');
    assert(Array.isArray(w.accounts) && Array.isArray(w.entries) && Array.isArray(w.budgets), 'Malformed workspace');
    const accounts = new Map(), entries = new Map(), pairs = new Map(), refunds = new Map();
    // A SimpleFIN bank account can be linked to one local account only. The link is the bank's own ID.
    const bankLinks = new Set();
    for (const a of w.accounts) {
        id(a.id);
        str(a.name, 100);
        currency(a.currency);
        int(a.openingMinor);
        assert(accountKinds.has(a.kind) && typeof a.archived === 'boolean', 'Invalid account');
        assert(!accounts.has(a.id), 'Duplicate account ID');
        if (a.simplefinId !== undefined) {
            str(a.simplefinId, 200);
            assert(!bankLinks.has(a.simplefinId), 'Two accounts link the same bank account');
            bankLinks.add(a.simplefinId);
        }
        accounts.set(a.id, a);
    }
    for (const e of w.entries) {
        validateEntry(e, accounts);
        assert(!entries.has(e.id), 'Duplicate entry ID');
        entries.set(e.id, e);
        if (e.pairId) {
            const pair = pairs.get(e.pairId) ?? [];
            pair.push(e);
            pairs.set(e.pairId, pair);
        }
    }
    for (const pair of pairs.values()) {
        assert(pair.length === 2, 'Orphan or repeated transfer leg');
        const [a, b] = pair;
        assert(a.accountId !== b.accountId && a.currency === b.currency && ((a.matchedCategory !== undefined && b.matchedCategory !== undefined) || (a.matchedCategory === undefined && b.matchedCategory === undefined && a.batchId === b.batchId)) && add(a.deltaMinor, b.deltaMinor) === 0, 'Unbalanced transfer');
        assert(dayGap(a.date, b.date) <= TRANSFER_MATCH_DAYS, 'Transfer sides are more than three days apart');
    }
    for (const e of w.entries) {
        if (!e.refundOf)
            continue;
        const original = entries.get(e.refundOf);
        assert(original && original.kind === 'expense' && original.currency === e.currency && original.date <= e.date, 'Invalid refund reference');
        const sum = add(refunds.get(original.id) ?? 0, e.deltaMinor);
        assert(sum <= -original.deltaMinor, 'Refunds exceed original expense');
        refunds.set(original.id, sum);
    }
    // Source ids of SimpleFIN rows the user deleted. A later sync must not import them again.
    if (w.simplefinRemoved !== undefined)
        assert(Array.isArray(w.simplefinRemoved) && w.simplefinRemoved.length <= SF_REMOVED_LIMIT && w.simplefinRemoved.every(s => typeof s === 'string' && s.startsWith('sf:') && s.length <= 500) && new Set(w.simplefinRemoved).size === w.simplefinRemoved.length, 'Invalid SimpleFIN removal list');
    const budgetKeys = new Set(), budgetIds = new Set();
    for (const b of w.budgets) {
        id(b.id);
        monthISO(b.month);
        currency(b.currency);
        str(b.category);
        int(b.limitMinor);
        assert(b.limitMinor >= 0, 'Negative budget');
        const key = JSON.stringify([b.month, b.currency, b.category]);
        assert(!budgetKeys.has(key) && !budgetIds.has(b.id), 'Duplicate budget');
        budgetKeys.add(key);
        budgetIds.add(b.id);
    }
    // Reject unsafe accumulation even when each record is independently safe.
    balances(w);
    report(w);
    netWorth(w);
    validatePlanning(w);
    validateReceipts(w);
    validateStatements(w);
    validateInvestments(w);
    validateTax(w);
    validateCreditEnvelope(w.credit);
    validateOpportunities(w.opportunities);
}
export function createAccount(w, a, newId = uid()) { const row = { ...a, id: newId, archived: false }; w.accounts.push(row); return row; }
export function record(w, input, newId = uid()) {
    const a = account(w, input.accountId);
    assert(!a.archived, 'Account archived');
    int(input.amountMinor);
    assert(input.amountMinor > 0, 'Amount must be positive');
    const { amountMinor, ...rest } = input;
    const e = { ...rest, id: newId, currency: a.currency, deltaMinor: input.kind === 'expense' ? -amountMinor : amountMinor };
    w.entries.push(e);
    return e;
}
export function transfer(w, input, ids = [uid(), uid(), uid()]) {
    const a = account(w, input.from), b = account(w, input.to);
    assert(a.id !== b.id && !a.archived && !b.archived, 'Choose distinct active accounts');
    assert(a.currency === b.currency, 'Cross-currency transfer requires explicit FX support');
    int(input.amountMinor);
    assert(input.amountMinor > 0, 'Amount must be positive');
    const [pairId, x, y] = ids;
    assert(pairId && x && y, 'Missing transfer IDs');
    const common = { currency: a.currency, date: input.date, description: input.description, kind: 'transfer', category: 'Transfer', pairId };
    const rows = [{ ...common, id: x, accountId: a.id, deltaMinor: -input.amountMinor }, { ...common, id: y, accountId: b.id, deltaMinor: input.amountMinor }];
    w.entries.push(...rows);
    return rows;
}
/** Edit one income, expense or refund in place, keeping its ID so tax reviews, refunds and import batches
 * still point at it. Transfers are edited by deleting and re-entering both legs. A cleared entry keeps its
 * account, date and amount (they are part of a reconciled balance) until it is marked pending again.
 * The store re-validates the whole workspace, so refunds above the original, broken splits and similar
 * inconsistencies are rejected before anything is written. */
export function updateEntry(w, entryId, input) {
    const e = w.entries.find(e => e.id === entryId);
    assert(e, 'Transaction not found');
    assert(e.kind !== 'transfer', 'Transfers cannot be edited; delete and re-enter both sides');
    const a = account(w, input.accountId);
    assert(!a.archived || a.id === e.accountId, 'Account archived');
    assert(a.currency === e.currency, 'Move a transaction only between accounts with the same currency');
    assert(['income', 'expense', 'refund'].includes(input.kind), 'Unknown transaction kind');
    assert(e.kind === 'refund' ? input.kind === 'refund' : input.kind !== 'refund', 'A refund stays linked to its original expense; delete and re-enter to change it');
    int(input.amountMinor);
    assert(input.amountMinor > 0, 'Amount must be positive');
    const deltaMinor = input.kind === 'expense' ? -input.amountMinor : input.amountMinor;
    if (e.cleared)
        assert(a.id === e.accountId && input.date === e.date && deltaMinor === e.deltaMinor, 'Cleared transactions keep their account, date and amount. Mark it pending first.');
    Object.assign(e, { accountId: a.id, kind: input.kind, date: input.date, description: input.description, category: input.category, note: input.note, deltaMinor });
    if (input.splits)
        e.splits = input.splits;
    else
        delete e.splits;
    return e;
}
/** Removing either transfer leg removes both; linked refunds protect original expenses. */
export function removeEntries(w, ids) { const selected = new Set(ids); const pairIds = new Set(w.entries.filter(e => selected.has(e.id) && e.pairId).map(e => e.pairId)); const removed = w.entries.filter(e => selected.has(e.id) || (e.pairId && pairIds.has(e.pairId))); const allIds = new Set(removed.map(e => e.id)); assert(!w.entries.some(e => e.refundOf && allIds.has(e.refundOf) && !allIds.has(e.id)), 'Remove linked refunds before deleting their original expense'); w.entries = w.entries.filter(e => !allIds.has(e.id)); return removed; }
/** Most SimpleFIN deletions remembered. Past that, the oldest are forgotten first. */
export const SF_REMOVED_LIMIT = 50_000;
/** Undo of a deletion. A copy whose id is already in the ledger is refused, and so is a copy whose source id is already
 * in its account. A restored SimpleFIN row is no longer remembered as deleted. Source ids are unique per account, not
 * across accounts. */
export function restoreEntries(w, rows) {
    const copies = structuredClone(rows);
    const sourceKey = (accountId, sourceId) => `${accountId}\u0000${sourceId}`;
    const present = new Set(w.entries.filter(e => typeof e.sourceId === 'string').map(e => sourceKey(e.accountId, e.sourceId)));
    const ids = new Set(w.entries.map(e => e.id));
    for (const r of copies) {
        assert(!ids.has(r.id), 'That transaction is already in the ledger again, so it cannot be restored');
        ids.add(r.id);
        if (typeof r.sourceId !== 'string') continue;
        const key = sourceKey(r.accountId, r.sourceId);
        assert(!present.has(key), 'That transaction is already in the ledger again, so it cannot be restored');
        present.add(key);
    }
    w.entries.push(...copies);
    if (w.simplefinRemoved) {
        const back = new Set(copies.map(r => r.sourceId));
        w.simplefinRemoved = w.simplefinRemoved.filter(s => !back.has(s));
        if (!w.simplefinRemoved.length) delete w.simplefinRemoved;
    }
}
/** A user deletion of SimpleFIN rows. The source ids are remembered so a later sync does not import them
 * again. Only deletions call this: rolling back a whole import does not, so a corrected sync can bring its
 * rows back. */
export function rememberRemoved(w, rows) {
    const ids = rows.map(r => r.sourceId).filter(s => typeof s === 'string' && s.startsWith('sf:'));
    if (!ids.length) return;
    w.simplefinRemoved = [...new Set([...(w.simplefinRemoved ?? []), ...ids])].slice(-SF_REMOVED_LIMIT);
}
export function balances(w) { const b = new Map(w.accounts.map(a => [a.id, a.openingMinor])); for (const e of w.entries) {
    const previous = b.get(e.accountId);
    assert(previous !== undefined, 'Unknown account');
    b.set(e.accountId, add(previous, e.deltaMinor));
} return b; }
export function report(w, period) {
    if (period) {
        dateISO(period.from);
        dateISO(period.to);
        assert(period.from <= period.to, 'Invalid date range');
    }
    const result = new Map();
    for (const e of w.entries) {
        if (e.kind === 'transfer' || (period && (e.date < period.from || e.date > period.to)))
            continue;
        const t = result.get(e.currency) ?? { income: 0, grossExpense: 0, refunds: 0, expense: 0, net: 0, categories: new Map() };
        if (e.kind === 'income')
            t.income = add(t.income, e.deltaMinor);
        else {
            const spend = -e.deltaMinor;
            if (e.kind === 'expense')
                t.grossExpense = add(t.grossExpense, spend);
            else
                t.refunds = add(t.refunds, e.deltaMinor);
            for (const s of e.splits ?? [{ category: e.category, amountMinor: Math.abs(e.deltaMinor) }])
                t.categories.set(s.category, add(t.categories.get(s.category) ?? 0, e.kind === 'refund' ? -s.amountMinor : s.amountMinor));
        }
        t.expense = add(t.grossExpense, -t.refunds);
        t.net = add(t.income, -t.expense);
        result.set(e.currency, t);
    }
    return result;
}
export function netWorth(w) { const result = new Map(); const b = balances(w); for (const a of w.accounts) {
    const value = b.get(a.id);
    const t = result.get(a.currency) ?? { assets: 0, liabilities: 0, net: 0 };
    if (value >= 0)
        t.assets = add(t.assets, value);
    else
        t.liabilities = add(t.liabilities, -value);
    t.net = add(t.assets, -t.liabilities);
    result.set(a.currency, t);
} return result; }
export function budgetRows(w, month) { monthISO(month); const d = new Date(0); d.setUTCFullYear(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0); const end = d.toISOString().slice(0, 10); const r = report(w, { from: month + '-01', to: end }); return w.budgets.filter(b => b.month === month).map(b => { const spent = r.get(b.currency)?.categories.get(b.category) ?? 0; return { ...b, spentMinor: spent, remainingMinor: add(b.limitMinor, -spent) }; }); }
export function setBudget(w, input) { const b = w.budgets.find(b => b.month === input.month && b.currency === input.currency && b.category === input.category); if (b)
    b.limitMinor = input.limitMinor;
else
    w.budgets.push({ ...input, id: uid() }); }
