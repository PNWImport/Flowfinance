import { account, add, assert, balances, dateISO, int, currency, uid, validate } from './domain.js';
import { postOccurrence, upcoming } from './planning.js';
const ZERO = '0'.repeat(64);
const hex = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const ident = (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
/** Canonical JSON for JSON-only persisted state. Reject ambiguous/non-finite values. */
export function canonical(v) { if (v === null)
    return 'null'; if (typeof v === 'string' || typeof v === 'boolean')
    return JSON.stringify(v); if (typeof v === 'number') {
    assert(Number.isFinite(v), 'Nonfinite JSON');
    return JSON.stringify(v);
} if (Array.isArray(v))
    return '[' + v.map(canonical).join(',') + ']'; assert(typeof v === 'object' && v !== null, 'Non-JSON value'); const obj = v; return '{' + Object.keys(obj).sort().filter(k => obj[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}'; }
export async function digest(v) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(v))))).map(n => n.toString(16).padStart(2, '0')).join(''); }
export function financialState(w) { return { schema: w.schema, accounts: w.accounts, entries: w.entries, budgets: w.budgets, planning: w.planning }; }
function commandShape(c) { assert(c && typeof c === 'object', 'Missing command'); if (c.kind === 'budget.reallocate') {
    assert(Object.keys(c).length === 4 && ident(c.from) && ident(c.to) && c.from !== c.to, 'Invalid budget scope');
    int(c.amountMinor);
    assert(c.amountMinor > 0, 'Amount must be positive');
}
else if (c.kind === 'recurring.record') {
    assert(Object.keys(c).length === 3 && ident(c.scheduleId), 'Invalid schedule scope');
    dateISO(c.date);
}
else
    throw Error('Command is not allowlisted'); }
function proposalShape(p) { assert(p?.version === 1 && ident(p.id) && hex(p.digest) && hex(p.beforeHash) && hex(p.afterHash), 'Invalid proposal'); int(p.revision); int(p.created); int(p.expires); assert(p.revision >= 0 && p.created >= 0 && p.expires === p.created + 300000, 'Invalid proposal lifetime'); dateISO(p.asOf); commandShape(p.command); assert(Array.isArray(p.impact) && p.impact.length > 0 && p.impact.length <= 4, 'Invalid impact'); for (const i of p.impact) {
    assert(typeof i.label === 'string' && i.label.length <= 300 && typeof i.currency === 'string', 'Invalid impact label');
    currency(i.currency);
    int(i.before);
    int(i.after);
} }
export function validateReceipts(w) { if (w.receipts === undefined)
    return; assert(Array.isArray(w.receipts) && w.receipts.length <= 10000, 'Invalid receipt log'); let previous = ZERO; const ids = new Set(); for (const [i, r] of w.receipts.entries()) {
    assert(r?.version === 1 && r.seq === i + 1 && r.previous === previous && hex(r.hash) && r.status === 'completed', 'Broken receipt structure');
    proposalShape(r.proposal);
    assert(!ids.has(r.proposal.id), 'Reused proposal ID');
    ids.add(r.proposal.id);
    int(r.acceptedAt);
    int(r.preparedAt);
    assert(r.acceptedAt >= r.proposal.created && r.acceptedAt <= r.proposal.expires && r.preparedAt >= r.acceptedAt && r.preparedAt <= r.proposal.expires, 'Invalid receipt times');
    previous = r.hash;
} }
function without(obj, key) { const copy = { ...obj }; delete copy[key]; return copy; }
export async function verifyReceipts(w, expectedHead) { validateReceipts(w); for (const r of w.receipts ?? []) {
    assert(await digest(without(r.proposal, 'digest')) === r.proposal.digest, 'Proposal digest mismatch');
    assert(await digest(without(r, 'hash')) === r.hash, 'Receipt digest mismatch');
} const head = w.receipts?.at(-1)?.hash ?? ZERO; if (expectedHead !== undefined)
    assert(head === expectedHead, 'Receipt head differs from saved anchor'); return { count: w.receipts?.length ?? 0, head }; }
/** Apply only a scoped command; operates on an isolated clone when evaluating a proposal. */
function apply(w, c, id, asOf) {
    commandShape(c);
    if (c.kind === 'budget.reallocate') {
        const a = w.budgets.find(b => b.id === c.from), b = w.budgets.find(b => b.id === c.to);
        assert(a && b && a.month === b.month && a.currency === b.currency, 'Budgets must share month and currency');
        assert(a.limitMinor >= c.amountMinor, 'Reallocation exceeds source budget');
        const beforeA = a.limitMinor, beforeB = b.limitMinor;
        a.limitMinor = add(a.limitMinor, -c.amountMinor);
        b.limitMinor = add(b.limitMinor, c.amountMinor);
        return [{ label: a.category + ' allocation', currency: a.currency, before: beforeA, after: a.limitMinor }, { label: b.category + ' allocation', currency: b.currency, before: beforeB, after: b.limitMinor }];
    }
    const s = w.planning?.schedules.find(s => s.id === c.scheduleId);
    assert(s, 'Schedule does not exist');
    const a = account(w, s.accountId);
    const before = balances(w).get(a.id);
    postOccurrence(w, s.id, c.date, asOf, id);
    return [{ label: a.name + ' ledger balance', currency: a.currency, before, after: balances(w).get(a.id) }];
}
/** No writes, no network. Proposal has a five-minute review window. */
export async function propose(w, c, asOf, now = Date.now()) { w = structuredClone(w); validate(w); await verifyReceipts(w); dateISO(asOf); int(now); const branch = structuredClone(w), id = uid(), command = structuredClone(c); const impact = apply(branch, command, id, asOf); validate(branch); const body = { version: 1, id, revision: w.revision, created: now, expires: now + 300000, asOf, beforeHash: await digest(financialState(w)), afterHash: await digest(financialState(branch)), command, impact }; return { ...body, digest: await digest(body) }; }
/** Prepare outside IDB; store commits synchronously with a revision and canonical-state CAS. */
export async function prepareApproval(w, p, approvedDigest, now = Date.now()) {
    w = structuredClone(w);
    p = structuredClone(p);
    validate(w);
    proposalShape(p);
    assert(approvedDigest === p.digest && await digest(without(p, 'digest')) === p.digest, 'Approval is not bound to this proposal');
    assert(now >= p.created && now <= p.expires, 'Proposal expired');
    assert(w.revision === p.revision && await digest(financialState(w)) === p.beforeHash, 'Workspace changed; regenerate proposal');
    const anchor = await verifyReceipts(w);
    assert(!(w.receipts ?? []).some(r => r.proposal.id === p.id), 'Proposal already completed');
    const branch = structuredClone(w);
    const impact = apply(branch, p.command, p.id, p.asOf);
    validate(branch);
    assert(canonical(impact) === canonical(p.impact) && await digest(financialState(branch)) === p.afterHash, 'Proposal impact differs from branch');
    const body = { version: 1, seq: anchor.count + 1, previous: anchor.head, proposal: structuredClone(p), acceptedAt: now, preparedAt: now, status: 'completed' };
    const receipt = { ...body, hash: await digest(body) };
    const expected = canonical(w), next = structuredClone(branch);
    next.receipts = [...(next.receipts ?? []), receipt];
    validate(next);
    return { receipt, applyTo(current, commitTime = Date.now()) { assert(commitTime >= now && commitTime <= p.expires, 'Proposal expired before commit'); assert(canonical(current) === expected, 'Workspace changed before commit'); current.accounts = structuredClone(next.accounts); current.entries = structuredClone(next.entries); current.budgets = structuredClone(next.budgets); current.planning = structuredClone(next.planning); current.receipts = structuredClone(next.receipts); } };
}
/** Temporal query over the governed action history, not a complete ledger replay. */
export function decisionsAsOf(w, at) { int(at); return (w.receipts ?? []).filter(r => r.preparedAt <= at).map(r => structuredClone(r)); }
export function dueCandidates(w, today) { dateISO(today); const from = new Date(Date.parse(today + 'T00:00:00Z') - 30 * 86400000).toISOString().slice(0, 10); return upcoming(w, from, today); }
