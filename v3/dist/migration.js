import { add, assert, balances, createAccount, currency, dateISO, emptyWorkspace, minor, validate } from './domain.js';
function obj(x) { assert(x !== null && typeof x === 'object' && !Array.isArray(x), 'Malformed legacy record'); return x; }
function key(x) { assert(typeof x === 'string' && x.trim() !== '' && x.length <= 128 || typeof x === 'number' && Number.isSafeInteger(x), 'Invalid or missing legacy ID'); return String(x); }
/** V2 stores text with these characters HTML-escaped ("AT&amp;T"). V3 stores plain text and escapes nothing twice. */
const ENTITY = { amp: '&', lt: '<', gt: '>', nbsp: ' ' };
function text(x, max) { assert(typeof x === 'string', 'Invalid legacy text'); const plain = x.replace(/&(amp|lt|gt|nbsp);/g, (_, name) => ENTITY[name]); assert(plain.trim() !== '' && plain.length <= max, 'Invalid legacy text'); return plain; }
function amount(x, c) { assert(typeof x === 'number' && Number.isFinite(x) || typeof x === 'string', 'Missing legacy amount'); return minor(String(x), c); }
function kind(a) { assert(a.type === 'asset' || a.type === 'liability', 'Unknown legacy account type'); const t = String(a.subtype ?? ''); if (a.type === 'liability') {
    if (['credit_card', 'credit-card', 'creditcard'].includes(t))
        return 'credit-card';
    if (t === 'mortgage' || t === 'loan')
        return t;
    return 'liability';
} if (['checking', 'savings', 'cash', 'brokerage', 'retirement'].includes(t))
    return t; if (t === 'investment')
    return 'brokerage'; return 'asset'; }
export function migrateLegacy(textJSON, opt) {
    assert(textJSON.length <= 20_000_000, 'Legacy export exceeds size limit');
    currency(opt.currency);
    assert(['current-snapshot', 'opening-balance'].includes(opt.balanceMode), 'Select a balance interpretation');
    const raw = obj(JSON.parse(textJSON));
    assert(raw.version === 1 && Array.isArray(raw.accounts) && Array.isArray(raw.transactions), 'Expected the V2 version-1 JSON export with accounts and transactions');
    assert(raw.accounts.length <= 10000 && raw.transactions.length <= 50000, 'Legacy export exceeds development limits');
    const w = emptyWorkspace(), accounts = new Map(), pairs = new Map(), entryIds = new Set();
    const warnings = ['Original export is unchanged. Keep it: legacy settings, receipts, tax flags, goals, investments, category rules, and other metadata are not migrated by this core-only preview.', 'Legacy income/expense classifications are preserved; old misclassified refunds or transfers are not guessed.', 'Currency is taken from each explicit record when present; otherwise the user-selected currency is used.'];
    raw.accounts.forEach((item, i) => { const a = obj(item), k = key(a.id); assert(!accounts.has(k), 'Duplicate legacy account ID'); const c = a.currency ?? opt.currency; currency(c); const accountKind = kind(a); let openingMinor = amount(a.balance, c); if (a.type === 'liability')
        openingMinor = -openingMinor; const id = `legacy-account-${i}`; const row = createAccount(w, { name: text(a.name, 100), currency: c, kind: accountKind, openingMinor }, id); accounts.set(k, row); });
    raw.transactions.forEach((item, i) => {
        const t = obj(item), oldId = key(t.id);
        assert(!entryIds.has(oldId), 'Duplicate legacy transaction ID');
        entryIds.add(oldId);
        const a = accounts.get(key(t.accountId));
        assert(a, `Transaction ${i + 1} has no mapped account; assign it in V2 before exporting again`);
        const aid = a.id;
        if (t.currency !== undefined)
            assert(t.currency === a.currency, `Transaction ${i + 1} currency differs from account`);
        const n = amount(t.amount, a.currency);
        assert(n > 0, 'Legacy transaction amount must be positive');
        assert(t.type === 'income' || t.type === 'expense', 'Unsupported legacy direction');
        dateISO(t.date);
        if (t.month !== undefined)
            assert(t.month === t.date.slice(0, 7), 'Legacy date/month mismatch');
        const transfer = Boolean(t.isTransfer || t.transferPairId);
        let pairId;
        if (transfer) {
            const p = key(t.transferPairId);
            pairId = pairs.get(p);
            if (!pairId) {
                pairId = `legacy-pair-${pairs.size}`;
                pairs.set(p, pairId);
            }
        }
        let splits;
        if (t.splits !== null && t.splits !== undefined) {
            assert(Array.isArray(t.splits), 'Invalid legacy splits');
            assert(!transfer, 'Transfer with legacy splits requires manual repair');
            splits = t.splits.map(item => { const s = obj(item); return { category: text(s.category, 200), amountMinor: amount(s.amount, a.currency) }; });
        }
        const e = { id: `legacy-entry-${i}`, accountId: aid, currency: a.currency, date: t.date, description: text(t.description, 200), kind: transfer ? 'transfer' : t.type, deltaMinor: t.type === 'expense' ? -n : n, category: transfer ? 'Transfer' : text(t.category, 200), sourceId: `legacy:${oldId}`, ...(pairId ? { pairId } : {}), ...(splits ? { splits } : {}) };
        w.entries.push(e);
    });
    // Preserve a manually recorded current balance without counting existing transactions twice.
    if (opt.balanceMode === 'current-snapshot') {
        const deltas = balances({ ...w, accounts: w.accounts.map(a => ({ ...a, openingMinor: 0 })) });
        for (const a of w.accounts)
            a.openingMinor = add(a.openingMinor, -deltas.get(a.id));
        warnings.push('Opening balances were derived so final balances equal the exported current snapshots. Verify against your statements.');
    }
    else
        warnings.push('Exported balances are treated as opening balances; imported transactions change the final balances. Verify against your statements.');
    validate(w);
    return { snapshot: w, warnings, accountCount: w.accounts.length, entryCount: w.entries.length };
}
