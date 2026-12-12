import { assert, add, int, decimal, currency, dateISO, account, uid } from './domain.js';
import { merchant, csvCell, yearPeriods } from './annual.js';
import { coverage } from './intake.js';
const eligible = (e) => e.kind === 'expense' || e.kind === 'refund';
// Exclude clearing status and annotations unrelated to allocation; bind all financial classification inputs.
export const taxBasis = (e) => JSON.stringify([e.id, e.accountId, e.currency, e.date, e.description, e.kind, e.deltaMinor, e.category, e.splits ?? null, e.refundOf ?? null, e.batchId ?? null, e.sourceRow ?? null, e.sourceId ?? null]);
export function validateTax(w) { if (w.tax === undefined)
    return; assert(w.tax && Array.isArray(w.tax.reviews) && w.tax.reviews.length <= 200000, 'Invalid tax review archive'); const ids = new Set(); for (const r of w.tax.reviews) {
    assert(r && typeof r.id === 'string' && /^[\w-]{1,128}$/.test(r.id) && !ids.has(r.id), 'Invalid or duplicate tax review ID');
    ids.add(r.id);
    assert(typeof r.entryId === 'string' && /^[\w-]{1,128}$/.test(r.entryId), 'Invalid tax entry ID');
    assert(typeof r.basis === 'string' && r.basis.length <= 20000, 'Invalid tax review basis');
    const b = JSON.parse(r.basis);
    assert(Array.isArray(b) && b.length === 13 && b[0] === r.entryId && ['expense', 'refund'].includes(b[5]), 'Invalid reviewed entry snapshot');
    currency(b[2]);
    dateISO(b[3]);
    int(b[6]);
    assert(b[5] === 'expense' ? b[6] < 0 : b[6] > 0, 'Invalid reviewed amount');
    int(r.businessMinor);
    assert(r.businessMinor >= 0 && r.businessMinor <= Math.abs(b[6]), 'Invalid business allocation');
    assert(typeof r.purpose === 'string' && r.purpose.length <= 500 && (!r.businessMinor || r.purpose.trim().length > 0), 'Business purpose required');
    assert(typeof r.reference === 'string' && r.reference.length <= 500, 'Invalid evidence reference');
    assert(typeof r.reviewedAt === 'string' && Number.isFinite(Date.parse(r.reviewedAt)) && new Date(r.reviewedAt).toISOString() === r.reviewedAt, 'Invalid review time');
    assert(typeof r.remember === 'boolean' && (!r.remember || (b[5] === 'expense' && b[8] === null)), 'Invalid rule flag');
} }
export function latestReviews(w) { const m = new Map(); for (const r of w.tax?.reviews ?? [])
    m.set(r.entryId, r); return m; }
export function reviewTax(w, entryId, businessMinor, purpose, reference, remember = false, expectedBasis, reviewId = uid(), reviewedAt = new Date().toISOString()) { const e = w.entries.find(e => e.id === entryId); assert(e && eligible(e), 'Review only expense or refund records'); const basis = taxBasis(e); assert(expectedBasis === undefined || expectedBasis === basis, 'Transaction changed; review again'); int(businessMinor); assert(businessMinor >= 0 && businessMinor <= Math.abs(e.deltaMinor), 'Allocation outside transaction amount'); assert(typeof purpose === 'string' && purpose.length <= 500 && (!businessMinor || purpose.trim()), 'Business purpose required'); assert(typeof reference === 'string' && reference.length <= 500, 'Evidence reference too long'); assert(!remember || (e.kind === 'expense' && !e.splits), 'Only unsplit expenses can create suggestions'); const r = { id: reviewId, entryId, basis, businessMinor, purpose: purpose.trim(), reference: reference.trim(), reviewedAt, remember }; const candidate = { reviews: [...(w.tax?.reviews ?? []), r] }; validateTax({ ...w, tax: candidate }); w.tax = candidate; return r; }
export function suggestionIndex(w, latest = latestReviews(w)) { const index = new Map(); for (const e of w.entries) {
    const r = latest.get(e.id);
    if (e.kind !== 'expense' || !r || r.basis !== taxBasis(e) || e.splits)
        continue;
    const key = JSON.stringify([e.accountId, e.currency, merchant(e.description), e.category]);
    const rows = index.get(key) ?? [];
    rows.push({ e, r });
    index.set(key, rows);
} return index; }
export function taxSuggestion(e, index) { if (e.kind !== 'expense' || e.splits)
    return null; const rows = (index.get(JSON.stringify([e.accountId, e.currency, merchant(e.description), e.category])) ?? []).filter(x => x.e.date < e.date && !x.e.splits); if (!rows.some(x => x.r.remember))
    return null; const first = rows[0]; if (!rows.every(x => BigInt(x.r.businessMinor) * BigInt(-first.e.deltaMinor) === BigInt(first.r.businessMinor) * BigInt(-x.e.deltaMinor) && x.r.purpose === first.r.purpose))
    return null; const amount = Number((BigInt(-e.deltaMinor) * BigInt(first.r.businessMinor) + BigInt(-first.e.deltaMinor) / 2n) / BigInt(-first.e.deltaMinor)); return { businessMinor: amount, purpose: first.r.purpose, evidenceIds: rows.map(x => x.e.id) }; }
const totals = () => ({ gross: 0, refunds: 0, net: 0, business: 0, personal: 0, unreviewed: 0, reviewed: 0, count: 0 });
export function taxReport(w, year, asOf, code, accountId = '') { currency(code); if (accountId)
    assert(account(w, accountId).currency === code, 'Account currency mismatch'); const period = yearPeriods(year, asOf).current; const latest = latestReviews(w), index = suggestionIndex(w, latest), summary = totals(), categories = new Map(), merchants = new Map(); const entryMap = new Map(w.entries.map(e => [e.id, e])); const rows = w.entries.filter(e => eligible(e) && e.currency === code && (!accountId || e.accountId === accountId) && e.date >= period.from && e.date <= period.to).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).map(e => { const prior = latest.get(e.id), review = prior?.basis === taxBasis(e) ? prior : undefined; const sign = e.kind === 'expense' ? 1 : -1, net = -e.deltaMinor, business = review ? sign * review.businessMinor : 0, personal = review ? net - business : 0, unreviewed = review ? 0 : net; const row = { entry: e, review, stale: !!prior && !review, business, personal, unreviewed, net, suggestion: review ? null : taxSuggestion(e, index) }; const accumulate = (t) => { t.gross = add(t.gross, Math.max(0, net)); t.refunds = add(t.refunds, Math.max(0, -net)); t.net = add(t.net, net); t.business = add(t.business, business); t.personal = add(t.personal, personal); t.unreviewed = add(t.unreviewed, unreviewed); t.reviewed += review ? 1 : 0; t.count++; }; accumulate(summary); for (const [map, key] of [[categories, e.splits ? 'Split transaction (review as a whole)' : e.category], [merchants, merchant((e.refundOf ? entryMap.get(e.refundOf) : undefined)?.description ?? e.description)]]) {
    const t = map.get(key) ?? totals();
    accumulate(t);
    map.set(key, t);
} return row; }); const accounts = w.accounts.filter(a => a.currency === code && (!accountId || a.id === accountId)).map(a => ({ id: a.id, name: a.name, ...coverage(w, a.id, period.from, period.to) })); return { period, rows, summary, categories, merchants, accounts }; }
export function taxCSV(w, year, asOf, code, accountId = '') { const r = taxReport(w, year, asOf, code, accountId); const header = 'Entry ID,Date,Account,Currency,Description,Category,Kind,Gross expense,Refund,Net expense,Business allocation,Personal allocation,Unreviewed,Review status,Business purpose,Evidence reference,Source batch,Source row,Source ID,Refund of,Review ID,Reviewed at'; const lines = r.rows.map(x => { const e = x.entry; return [csvCell(e.id), e.date, csvCell(account(w, e.accountId).name), e.currency, csvCell(e.description), csvCell(e.category), e.kind, decimal(Math.max(0, x.net), code), decimal(Math.max(0, -x.net), code), decimal(x.net, code), decimal(x.business, code), decimal(x.personal, code), decimal(x.unreviewed, code), x.review ? 'Reviewed' : x.stale ? 'Stale' : 'Unreviewed', csvCell(x.review?.purpose ?? ''), csvCell(x.review?.reference ?? ''), csvCell(e.batchId ?? ''), e.sourceRow ?? '', csvCell(e.sourceId ?? ''), csvCell(e.refundOf ?? ''), csvCell(x.review?.id ?? ''), x.review?.reviewedAt ?? ''].join(','); }); return [header, ...lines].join('\r\n'); }
export function taxSummaryCSV(w, year, asOf, code, accountId = '') { const r = taxReport(w, year, asOf, code, accountId); const values = (t) => [t.gross, t.refunds, t.net, t.business, t.personal, t.unreviewed].map(n => decimal(n, code)).concat([String(t.reviewed), String(t.count)]); return ['Group,Name,Currency,Period start,Period end,Gross expenses,Refunds,Net expense,Business allocation,Personal allocation,Unreviewed,Reviewed count,Record count', ...[['Total', 'All expenses and refunds', r.summary], ...[...r.categories].map(([k, t]) => ['Category', k, t]), ...[...r.merchants].map(([k, t]) => ['Merchant', k, t])].map(([g, k, t]) => [g, csvCell(k), code, r.period.from, r.period.to, ...values(t)].join(','))].join('\r\n'); }
export function taxCoverageCSV(w, year, asOf, code, accountId = '') { const r = taxReport(w, year, asOf, code, accountId); return ['Account ID,Account,Currency,Period start,Period end,User-confirmed days,Total days,Status', ...r.accounts.map(a => [csvCell(a.id), csvCell(a.name), code, r.period.from, r.period.to, a.coveredDays, a.totalDays, a.complete ? 'Confirmed coverage' : 'Incomplete or unconfirmed'].join(','))].join('\r\n'); }
/** Apply only the individually displayed, selected suggestions. Reject any stale or changed row. */
export function acceptTaxSuggestions(w, selected) { assert(Array.isArray(selected) && selected.length > 0 && selected.length <= 25, 'Select 1–25 displayed suggestions'); assert(new Set(selected.map(x => x.entryId)).size === selected.length, 'Duplicate selected row'); const draft = { ...w, tax: w.tax ? structuredClone(w.tax) : undefined }; const latest = latestReviews(w), index = suggestionIndex(w, latest); for (const x of selected) {
    const e = w.entries.find(e => e.id === x.entryId);
    assert(e && taxBasis(e) === x.basis, 'Transaction changed; review again');
    assert(latest.get(e.id)?.basis !== x.basis, 'Already reviewed');
    const s = taxSuggestion(e, index);
    assert(s && s.businessMinor === x.businessMinor && s.purpose === x.purpose, 'Suggestion changed; review again');
    reviewTax(draft, e.id, s.businessMinor, s.purpose, '', false, x.basis);
} w.tax = draft.tax; return selected.length; }
