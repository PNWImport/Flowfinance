import { CURRENCIES, account, assert, currency, dateISO, int, uid } from './domain.js';
/**
 * Holdings from recorded buys and sells. Local only: there is no price feed, so a holding is valued at
 * a price the user enters or, failing that, at the price of its most recent trade. Cost basis uses the
 * average-cost method per account and symbol. This is a record for planning, not a tax-lot report.
 *
 * Quantities are integers in units of 1e-8 of a share; prices are integers in units of 1e-6 of the
 * currency's major unit; cash amounts are integer minor units like everywhere else.
 */
const QTY = 100000000n, PRICE = 1000000n;
const MAX_TRADES = 50000;
const symbolOK = (s) => typeof s === 'string' && /^[A-Z0-9][A-Z0-9.\-/]{0,14}$/.test(s);
export const symbol = (raw) => { const s = String(raw ?? '').trim().toUpperCase(); assert(symbolOK(s), 'Enter a ticker symbol such as VTI (letters, digits, dot or dash; 15 characters at most)'); return s; };
function scaled(raw, scale, digits, what) {
    assert(typeof raw === 'string' && raw.length <= 40, `Invalid ${what}`);
    const m = /^(\d+)(?:\.(\d+))?$/.exec(raw.trim().replace(/,/g, ''));
    assert(m && (m[2] ?? '').length <= digits, `${what[0].toUpperCase()}${what.slice(1)} must be a positive number with at most ${digits} decimal places`);
    const v = BigInt(m[1]) * scale + BigInt((m[2] ?? '').padEnd(digits, '0') || '0');
    assert(v > 0n && v <= BigInt(Number.MAX_SAFE_INTEGER), `${what[0].toUpperCase()}${what.slice(1)} is zero or too large`);
    return Number(v);
}
/** "1.5" → 150000000 (units of 1e-8). */
export const quantity = (raw) => scaled(raw, QTY, 8, 'quantity');
/** "101.2345" → 101234500 (units of 1e-6). */
export const price = (raw) => scaled(raw, PRICE, 6, 'price');
function text(n, scale, min) { const v = BigInt(n), whole = v / scale, frac = (v % scale).toString().padStart(scale.toString().length - 1, '0').replace(/0+$/, ''); return whole.toString() + (frac.length || min ? '.' + frac.padEnd(min, '0') : ''); }
export const quantityText = (n) => text(n, QTY, 0);
export const priceText = (n) => text(n, PRICE, 2);
const divRound = (a, b) => (a >= 0n ? (2n * a + b) / (2n * b) : -((2n * -a + b) / (2n * b)));
const safe = (v) => { assert(v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER), 'Investment value exceeds safe range'); return Number(v); };
const minorPerMajor = (code) => 10n ** BigInt(CURRENCIES[code]);
/** Market value in minor units of `qty` shares at `priceMicro`. */
export const valueOf = (qty, priceMicro, code) => safe(divRound(BigInt(qty) * BigInt(priceMicro) * minorPerMajor(code), QTY * PRICE));
/** Price per share (1e-6 units) implied by a trade's total. */
export const impliedPrice = (amountMinor, qty, code) => safe(divRound(BigInt(amountMinor) * QTY * PRICE, BigInt(qty) * minorPerMajor(code)));
const tradeKey = (t) => JSON.stringify([t.accountId, t.date, t.symbol, t.side, t.qty, t.amountMinor]);
export function validateInvestments(w) {
    const inv = w.investments;
    if (inv === undefined)
        return;
    assert(inv && typeof inv === 'object' && Array.isArray(inv.trades) && Array.isArray(inv.prices) && inv.trades.length <= MAX_TRADES && inv.prices.length <= 5000, 'Invalid investments');
    const accounts = new Map(w.accounts.map(a => [a.id, a])), ids = new Set();
    for (const t of inv.trades) {
        assert(t && typeof t.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(t.id) && !ids.has(t.id), 'Invalid trade ID');
        ids.add(t.id);
        const a = accounts.get(t.accountId);
        assert(a && a.currency === t.currency, 'Trade account or currency mismatch');
        dateISO(t.date);
        int(t.qty);
        int(t.amountMinor);
        assert(symbolOK(t.symbol) && (t.side === 'buy' || t.side === 'sell') && t.qty > 0 && t.amountMinor >= 0, 'Invalid trade');
        assert(t.batchIds === undefined || (Array.isArray(t.batchIds) && t.batchIds.length >= 1 && t.batchIds.length <= 1000 && new Set(t.batchIds).size === t.batchIds.length && t.batchIds.every(b => typeof b === 'string' && /^[\w-]{1,128}$/.test(b))), 'Invalid trade batch');
    }
    const quoted = new Set();
    for (const p of inv.prices) {
        currency(p?.currency);
        dateISO(p.date);
        int(p.priceMicro);
        const key = p.symbol + ' ' + p.currency;
        assert(symbolOK(p.symbol) && p.priceMicro > 0 && !quoted.has(key), 'Invalid price');
        quoted.add(key);
    }
    holdings(w); // rejects unsafe accumulation
}
const book = (w) => (w.investments ??= { trades: [], prices: [] });
/** Records one buy or sell. `quantity` and `total` are decimal text; `total` is the cash paid or received, fees included. */
export function addTrade(w, input, id = uid()) {
    const a = account(w, input.accountId);
    assert(!a.archived, 'Account archived');
    dateISO(input.date);
    assert(input.side === 'buy' || input.side === 'sell', 'Choose buy or sell');
    const t = { id, accountId: a.id, currency: a.currency, date: input.date, symbol: symbol(input.symbol), side: input.side, qty: quantity(input.quantity), amountMinor: input.amountMinor };
    int(t.amountMinor);
    assert(t.amountMinor >= 0, 'Total must not be negative');
    const inv = book(w);
    assert(inv.trades.length < MAX_TRADES, 'Too many trades');
    assert(!inv.trades.some(x => tradeKey(x) === tradeKey(t)), 'This trade is already recorded');
    if (t.side === 'sell') {
        // What was held on the day of the sale, not today: a sell dated before its buy is not covered by it.
        const then = { investments: { trades: inv.trades.filter(x => x.date <= t.date), prices: [] } };
        const held = holdings(then).find(h => h.accountId === t.accountId && h.symbol === t.symbol)?.qty ?? 0;
        assert(t.qty <= held, `You held ${quantityText(held)} ${t.symbol} in this account on ${t.date}; record the earlier buys first`);
    }
    const short = () => holdings(w).some(h => h.accountId === t.accountId && h.symbol === t.symbol && h.incomplete);
    const wasShort = short();
    inv.trades.push(t);
    let isShort;
    try {
        isShort = short();
    }
    catch {
        inv.trades.pop();
        assert(false, 'The quantity and total are too far apart for FlowFinance to value. Check both numbers.');
    }
    // A sale entered late can use shares that a later sale, already recorded, needs.
    if (isShort && !wasShort) {
        inv.trades.pop();
        assert(false, `With this sale, a later ${t.symbol} sale already recorded would exceed what was held. Check the date and quantity, or record the missing buys first`);
    }
    return t;
}
export function removeTrade(w, id) { const inv = book(w), i = inv.trades.findIndex(t => t.id === id); assert(i >= 0, 'Trade does not exist'); return inv.trades.splice(i, 1)[0]; }
/**
 * Trades read from a brokerage export, recorded with the import batch that carried them.
 *
 * Overlapping exports repeat trades, and one file can hold two identical fills, so trades are matched
 * by count: if the file has a trade twice and one is already recorded, one more is added. A trade
 * remembers every batch that carried it (`batchIds`) and is only removed when the last of them is
 * rolled back. A trade entered by hand counts as already recorded and is never tied to a batch.
 * Imported history may start mid-way, so a sell larger than the recorded position is accepted and
 * reported by holdings() as incomplete.
 */
export function recordImportedTrades(w, trades, batchId) {
    if (!trades.length)
        return 0;
    const inv = book(w), existing = new Map();
    for (const t of inv.trades)
        existing.set(tradeKey(t), [...(existing.get(tradeKey(t)) ?? []), t]);
    const wanted = new Map();
    for (const x of trades) {
        const a = account(w, x.accountId);
        const t = { accountId: a.id, currency: a.currency, date: x.date, symbol: x.symbol, side: x.side, qty: x.qty, amountMinor: x.amountMinor };
        const key = tradeKey(t), g = wanted.get(key) ?? { t, n: 0 };
        g.n++;
        wanted.set(key, g);
    }
    let added = 0;
    for (const [key, { t, n }] of wanted) {
        let need = n;
        for (const old of existing.get(key) ?? []) {
            if (need <= 0)
                break;
            need--;
            if (old.batchIds && !old.batchIds.includes(batchId))
                old.batchIds.push(batchId);
        }
        for (; need > 0; need--) {
            assert(inv.trades.length < MAX_TRADES, 'Too many trades');
            inv.trades.push({ id: uid(), ...t, batchIds: [batchId] });
            added++;
        }
    }
    return added;
}
/** Rolling back an import: its trades go, except those another import still carries. */
export function removeBatchTrades(w, batchId) {
    if (!w.investments)
        return 0;
    const before = w.investments.trades.length;
    w.investments.trades = w.investments.trades.filter(t => {
        if (!t.batchIds?.includes(batchId))
            return true;
        t.batchIds = t.batchIds.filter(b => b !== batchId);
        return t.batchIds.length > 0;
    });
    return before - w.investments.trades.length;
}
/** The user's own quote for a symbol. One per symbol and currency; a newer one replaces it. */
export function setPrice(w, input) {
    currency(input.currency);
    dateISO(input.date);
    const p = { symbol: symbol(input.symbol), currency: input.currency, date: input.date, priceMicro: price(input.price) };
    const inv = book(w);
    inv.prices = [...inv.prices.filter(x => !(x.symbol === p.symbol && x.currency === p.currency)), p];
    return p;
}
export function clearPrice(w, sym, code) { const inv = book(w); inv.prices = inv.prices.filter(x => !(x.symbol === sym && x.currency === code)); }
/**
 * Positions per account and symbol, in date order, by average cost. A sell removes cost in proportion
 * to the shares sold; the difference from the proceeds is the realised gain. `incomplete` marks a
 * position where more was sold than was ever recorded as bought (earlier buys are missing), in which
 * case the excess is left out of both cost and realised gain rather than guessed.
 */
export function holdings(w) {
    const inv = w.investments;
    if (!inv)
        return [];
    const quotes = new Map(inv.prices.map(p => [p.symbol + ' ' + p.currency, p]));
    const positions = new Map();
    const ordered = inv.trades.map((t, i) => [t, i]).sort(([a, i], [b, j]) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.side === b.side ? i - j : a.side === 'buy' ? -1 : 1));
    for (const [t] of ordered) {
        const key = t.accountId + ' ' + t.symbol;
        let p = positions.get(key);
        if (!p)
            positions.set(key, p = { accountId: t.accountId, symbol: t.symbol, currency: t.currency, qty: 0n, cost: 0n, realized: 0n, incomplete: false, trades: 0, last: undefined });
        p.trades++;
        const q = BigInt(t.qty), amount = BigInt(t.amountMinor);
        if (t.side === 'buy') {
            p.qty += q;
            p.cost += amount;
        }
        else {
            const sold = q < p.qty ? q : p.qty;
            if (sold < q)
                p.incomplete = true;
            if (sold > 0n) {
                const costOut = sold === p.qty ? p.cost : divRound(p.cost * sold, p.qty);
                p.realized += divRound(amount * sold, q) - costOut;
                p.cost -= costOut;
                p.qty -= sold;
            }
        }
        if (t.amountMinor > 0)
            p.last = { date: t.date, priceMicro: impliedPrice(t.amountMinor, t.qty, t.currency) };
    }
    return [...positions.values()].map(p => {
        const quote = quotes.get(p.symbol + ' ' + p.currency);
        const priced = quote ? { date: quote.date, priceMicro: quote.priceMicro, source: 'quote' } : p.last ? { ...p.last, source: 'last-trade' } : undefined;
        const qty = safe(p.qty), costMinor = safe(p.cost);
        const valueMinor = priced && qty > 0 ? valueOf(qty, priced.priceMicro, p.currency) : qty > 0 ? undefined : 0;
        return { accountId: p.accountId, symbol: p.symbol, currency: p.currency, qty, costMinor, realizedMinor: safe(p.realized), incomplete: p.incomplete, trades: p.trades, price: priced, valueMinor, unrealizedMinor: valueMinor === undefined ? undefined : safe(BigInt(valueMinor) - p.cost) };
    }).sort((a, b) => a.symbol.localeCompare(b.symbol) || a.accountId.localeCompare(b.accountId));
}
/** Totals per currency across open and closed positions. `valued` is false when some open position has no price at all. */
export function investmentTotals(w) {
    const out = new Map();
    for (const h of holdings(w)) {
        const t = out.get(h.currency) ?? { costMinor: 0, valueMinor: 0, unrealizedMinor: 0, realizedMinor: 0, positions: 0, valued: true, quoted: true };
        t.costMinor = safe(BigInt(t.costMinor) + BigInt(h.costMinor));
        t.realizedMinor = safe(BigInt(t.realizedMinor) + BigInt(h.realizedMinor));
        if (h.qty > 0) {
            t.positions++;
            if (h.valueMinor === undefined)
                t.valued = false;
            else {
                t.valueMinor = safe(BigInt(t.valueMinor) + BigInt(h.valueMinor));
                t.unrealizedMinor = safe(BigInt(t.unrealizedMinor) + BigInt(h.unrealizedMinor));
            }
            if (h.price?.source !== 'quote')
                t.quoted = false;
        }
        out.set(h.currency, t);
    }
    return out;
}
/**
 * Robinhood activity rows → trades. `raw` is the parsed CSV (header first); `rows` are the preview rows
 * for the same file. Returns preview rows with `trade` replaced by the parsed trade, or by `true` plus
 * `tradeError` when the quantity or symbol cannot be read (the row is then only listed, as before).
 */
export function robinhoodTrades(rows, raw, firstLine = 2) {
    const head = (raw[0] ?? []).map(h => h.trim().toLowerCase());
    const col = (name) => head.indexOf(name);
    const iSym = col('instrument'), iQty = col('quantity'), iCode = col('trans code');
    return rows.map(row => {
        if (!row.entry || !row.trade)
            return row;
        const cells = raw[row.line - firstLine + 1] ?? [];
        try {
            assert(iSym >= 0 && iQty >= 0 && iCode >= 0, 'No Instrument or Quantity column');
            const code = (cells[iCode] ?? '').trim().toUpperCase();
            const t = { accountId: row.entry.accountId, date: row.entry.date, symbol: symbol(cells[iSym]), side: code === 'BUY' ? 'buy' : 'sell', qty: quantity((cells[iQty] ?? '').trim()), amountMinor: Math.abs(row.entry.deltaMinor) };
            assert((t.side === 'buy') === (row.entry.deltaMinor < 0), 'Amount sign does not fit a ' + t.side);
            return { ...row, trade: t };
        }
        catch (e) {
            return { ...row, trade: true, tradeError: e instanceof Error ? e.message : String(e) };
        }
    });
}
