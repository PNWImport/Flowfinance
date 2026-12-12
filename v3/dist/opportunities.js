import { assert, dateISO, int, add, uid } from './domain.js';
export const emptyOpportunities = () => ({ offers: [], saved: [], filings: [], auctions: [] });
const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
function text(v, max = 200) { assert(typeof v === 'string' && v.trim().length > 0 && v.length <= max, 'Invalid opportunity text'); }
function url(v) { text(v, 1000); const u = new URL(v); assert(u.protocol === 'https:' && !u.username && !u.password && !u.port, 'Source must be a clean HTTPS URL'); }
function nonnegative(n, max = Number.MAX_SAFE_INTEGER) { int(n); assert(n >= 0 && n <= max, 'Value out of range'); }
export function validateOffer(o) { text(o.id, 128); text(o.provider); text(o.name); url(o.source); dateISO(o.observed); if (o.expires !== null) {
    dateISO(o.expires);
    assert(o.expires >= o.observed, 'Expiry precedes review');
} assert(['savings', 'cd', 'bonus'].includes(o.kind), 'Unsupported offer'); nonnegative(o.apyBps, 10000); if (o.afterBps !== null)
    nonnegative(o.afterBps, 10000); nonnegative(o.promoDays, 3660); if (o.capMinor !== null) {
    nonnegative(o.capMinor);
    assert(o.capMinor > 0, 'Invalid cap');
} for (const n of [o.feeMinor, o.bonusMinor, o.depositMinor])
    nonnegative(n); nonnegative(o.holdDays, 3660); nonnegative(o.termDays, 3660); if (o.penaltyMinor !== null)
    nonnegative(o.penaltyMinor); assert(o.kind === 'cd' ? o.termDays > 0 : o.termDays === 0, 'Invalid CD term'); assert(o.kind !== 'cd' || (!o.promoDays && o.capMinor === null), 'CD promotional/capped rates not supported'); assert(o.promoDays > 0 || o.afterBps === null, 'Post-promotion rate without promotion'); assert(o.bonusMinor > 0 || (!o.depositMinor && !o.holdDays), 'Bonus conditions without bonus'); assert(typeof o.notes === 'string' && o.notes.length <= 2000 && typeof o.sample === 'boolean', 'Invalid offer notes'); }
export function validateOpportunities(s) { if (s === undefined)
    return; assert(s && Array.isArray(s.offers) && Array.isArray(s.saved) && Array.isArray(s.filings) && Array.isArray(s.auctions), 'Invalid opportunity state'); assert(s.offers.length <= 500 && s.saved.length <= 500 && s.filings.length <= 1000 && s.auctions.length <= 1000, 'Opportunity archive limit'); const ids = new Set(); for (const o of s.offers) {
    validateOffer(o);
    assert(!ids.has(o.id), 'Duplicate offer');
    ids.add(o.id);
} assert(new Set(s.saved).size === s.saved.length && s.saved.every(id => ids.has(id)), 'Invalid shortlist'); for (const f of s.filings) {
    text(f.id, 128);
    text(f.issuer);
    text(f.form, 20);
    dateISO(f.date);
    if (f.observed !== undefined)
        dateISO(f.observed);
    url(f.source);
    assert(new URL(f.source).hostname === 'www.sec.gov' && ['registration', 'amendment', 'effective', 'prospectus', 'withdrawal'].includes(f.stage), 'Invalid filing');
} for (const a of s.auctions) {
    text(a.id, 128);
    text(a.type);
    text(a.term);
    dateISO(a.date);
    assert(a.rate === null || typeof a.rate === 'string' && /^\d{1,3}(\.\d{1,8})?$/.test(a.rate), 'Invalid auction rate');
    url(a.source);
    assert(new URL(a.source).hostname === 'fiscaldata.treasury.gov', 'Invalid Treasury source');
} if (s.filingsAsOf !== undefined)
    dateISO(s.filingsAsOf); if (s.auctionsAsOf !== undefined)
    dateISO(s.auctionsAsOf); }
export function saveOffer(w, o, id = uid()) { const row = { ...o, id }; validateOffer(row); const s = w.opportunities ??= emptyOpportunities(); assert(!s.offers.some(x => x.id === id), 'Duplicate offer'); s.offers.push(row); return row; }
export function removeOffer(w, id) { const s = w.opportunities; assert(s, 'No offers'); s.offers = s.offers.filter(o => o.id !== id); s.saved = s.saved.filter(x => x !== id); }
export function toggleSaved(w, id) { const s = w.opportunities; assert(s && s.offers.some(o => o.id === id), 'Offer not found'); if (s.saved.includes(id))
    s.saved = s.saved.filter(x => x !== id);
else
    s.saved.push(id); }
export function freshness(o, today) { dateISO(today); if (o.sample)
    return 'sample'; if (o.observed > today)
    return 'future'; if (o.expires && o.expires < today)
    return 'expired'; if (days(o.observed, today) > 7)
    return 'stale'; return 'reviewed'; }
function yieldFactor(bps, d) { return Math.expm1(Math.log1p(bps / 10000) * d / 365); }
function round(n) { const r = Math.round(n); int(r); return r; }
/** Conditional estimate: APY converted to a 365-day effective factor; rounded once at output. */
export function compareOffer(o, s, today) {
    validateOffer(o);
    for (const n of [s.balanceMinor, s.reserveMinor, s.eligibleDepositMinor])
        nonnegative(n);
    nonnegative(s.currentBps, 10000);
    nonnegative(s.days, 3660);
    assert(s.days > 0 && ['unknown', 'yes', 'no'].includes(s.conditions), 'Invalid scenario');
    const available = Math.max(0, s.balanceMinor - s.reserveMinor), base = round(available * yieldFactor(s.currentBps, s.days)), state = freshness(o, today);
    let reason = null;
    if (o.kind === 'cd' && s.days > o.termDays)
        reason = 'Horizon exceeds CD maturity; reinvestment rate unknown';
    else if (o.kind === 'cd' && s.days < o.termDays && o.penaltyMinor === null)
        reason = 'Early withdrawal penalty unknown';
    else if (o.promoDays && s.days > o.promoDays && o.afterBps === null)
        reason = 'Post-promotion APY unknown';
    const covered = o.capMinor === null ? available : Math.min(available, o.capMinor), overflow = available - covered;
    const promo = Math.min(s.days, o.promoDays || s.days), rest = s.days - promo;
    const factor = (1 + yieldFactor(o.apyBps, promo)) * (1 + yieldFactor(o.afterBps ?? 0, rest)) - 1;
    const interest = reason === null ? round(covered * factor + overflow * yieldFactor(s.currentBps, s.days)) : null;
    const fee = o.feeMinor;
    const penalty = o.kind === 'cd' && s.days < o.termDays ? o.penaltyMinor ?? 0 : 0;
    const bonusEligible = s.eligibleDepositMinor >= o.depositMinor && s.days >= o.holdDays && available > 0;
    const bonus = s.conditions === 'yes' && bonusEligible ? o.bonusMinor : 0;
    const possibleBonus = s.conditions !== 'no' && bonusEligible ? o.bonusMinor : 0;
    const net = interest === null ? null : add(add(add(interest, -fee), -penalty), bonus);
    return { state, available, base, interest, fee, penalty, bonus, possibleBonus, net, incremental: net === null ? null : add(net, -base), conditionalIncremental: net === null ? null : add(add(net, -base), possibleBonus - bonus), reason, liquidity: o.kind === 'cd' ? 'Fixed term; early access may be restricted' : 'Variable terms; check withdrawal conditions', completeEstimate: reason === null };
}
const forms = { 'S-1': 'registration', 'F-1': 'registration', 'S-1/A': 'amendment', 'F-1/A': 'amendment', 'EFFECT': 'effective', '424B4': 'prospectus', 'RW': 'withdrawal' };
/** Parse SEC submissions JSON. A registration/prospectus is evidence, never a listing confirmation. */
export function readSEC(raw) { assert(raw && typeof raw === 'object', 'Invalid SEC JSON'); const x = raw; text(x.name); const cik = String(x.cik); assert(/^\d{1,10}$/.test(cik), 'Invalid CIK'); const r = x.filings?.recent; assert(r && ['form', 'filingDate', 'accessionNumber', 'primaryDocument'].every(k => Array.isArray(r[k]) && r[k].length === r.form.length) && r.form.length <= 10000, 'Invalid SEC recent filings'); const out = []; for (let i = 0; i < r.form.length; i++) {
    const form = r.form[i];
    if (typeof form !== 'string' || !Object.hasOwn(forms, form))
        continue;
    const acc = r.accessionNumber[i], doc = r.primaryDocument[i], date = r.filingDate[i];
    assert(typeof acc === 'string' && /^\d{10}-\d{2}-\d{6}$/.test(acc) && typeof doc === 'string' && /^[\w.-]{1,200}$/.test(doc) && doc !== '.' && doc !== '..', 'Invalid SEC document reference');
    dateISO(date);
    out.push({ id: acc, issuer: x.name, form, date, stage: forms[form], source: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc.replaceAll('-', '')}/${doc}` });
} return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 1000); }
export const TREASURY_SOURCE = 'https://fiscaldata.treasury.gov/datasets/treasury-securities-auctions-data/';
export function readTreasury(raw) { assert(raw && typeof raw === 'object', 'Invalid Treasury JSON'); const rows = raw.data; assert(Array.isArray(rows) && rows.length <= 1000, 'Invalid Treasury rows'); return rows.map((r) => { const type = r.security_type, term = r.security_term, date = r.auction_date, cusip = r.cusip; text(type); text(term); dateISO(date); assert(typeof cusip === 'string' && /^[A-Z0-9]{9}$/.test(cusip), 'Invalid CUSIP'); const rate = r.high_investment_rate == null || r.high_investment_rate === 'null' || r.high_investment_rate === '' ? null : String(r.high_investment_rate); assert(rate === null || /^\d{1,3}(\.\d{1,8})?$/.test(rate), 'Invalid investment rate'); return { id: `${cusip}-${date}`, type, term, date, rate, source: TREASURY_SOURCE }; }); }
export function loadSampleOffers(w, today) { const base = { provider: 'Synthetic bank', source: 'https://example.com/', observed: today, expires: null, afterBps: null, promoDays: 0, capMinor: null, feeMinor: 0, bonusMinor: 0, depositMinor: 0, holdDays: 0, termDays: 0, penaltyMinor: null, notes: 'Illustration only; not a real offer.', sample: true }; saveOffer(w, { ...base, name: 'Variable savings 4%', kind: 'savings', apyBps: 400 }); saveOffer(w, { ...base, name: '6-month boost then 3%', kind: 'savings', apyBps: 500, afterBps: 300, promoDays: 182, capMinor: 1_000_000 }); saveOffer(w, { ...base, name: '12-month CD', kind: 'cd', apyBps: 450, termDays: 365, penaltyMinor: 10000 }); saveOffer(w, { ...base, name: 'Deposit bonus', kind: 'bonus', apyBps: 100, bonusMinor: 40000, depositMinor: 500000, holdDays: 90 }); }
