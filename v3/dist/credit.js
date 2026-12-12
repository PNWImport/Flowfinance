import { assert, dateISO, int, add, uid, decimal } from './domain.js';
export const BUREAUS = ['Experian', 'Equifax', 'TransUnion'];
const MAX_PDF = 2_000_000, MAX_PLAIN = 8_000_000, ITER = 600000, enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });
const aad = enc.encode('FlowFinance:credit:1:PBKDF2-SHA256:600000:AES-256-GCM');
export const emptyCredit = () => ({ version: 1, reports: [], cases: [], refreshDays: 7 });
const b64 = (x) => { let s = ''; for (let i = 0; i < x.length; i += 8192)
    s += String.fromCharCode(...x.subarray(i, i + 8192)); return btoa(s); };
function decode(s, max) { assert(typeof s === 'string' && s.length <= Math.ceil(max / 3) * 4 && /^[A-Za-z0-9+/]*={0,2}$/.test(s), 'Invalid encoded credit field'); const a = Uint8Array.from(atob(s), x => x.charCodeAt(0)); assert(a.length <= max && b64(a) === s, 'Invalid encoded credit field'); return a; }
const hex = (b) => Array.from(new Uint8Array(b), v => v.toString(16).padStart(2, '0')).join('');
function text(s, max) { assert(typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= max && !/[\x00-\x1f\x7f]/.test(s), 'Invalid credit text'); }
function alias(s) { text(s, 100); assert(!/\d{5,}|\d{3}-\d{2}-\d{4}/.test(s), 'Use a nickname or masked suffix, not full identifiers'); }
function page(n) { int(n); assert(n >= 1 && n <= 10000, 'Invalid evidence page'); }
function money(n) { if (n !== null) {
    int(n);
    assert(n >= 0, 'Credit amount must not be negative');
} }
function identifier(s) { assert(typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s), 'Invalid credit identifier'); }
function keys(o, allowed) { assert(o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every(k => allowed.includes(k)), 'Unknown credit data fields'); }
function pdfHeader(bytes) { assert(bytes.length >= 8 && bytes.length <= MAX_PDF && /^%PDF-[12]\.\d/.test(new TextDecoder().decode(bytes.slice(0, 8))), 'Choose a PDF under 2 MB with a valid PDF header'); }
export async function archivePDF(bytes) { pdfHeader(bytes); return { sha256: hex(await crypto.subtle.digest('SHA-256', bytes)), data: b64(bytes) }; }
export async function recoverPDF(pdf) { const bytes = decode(pdf.data, MAX_PDF); pdfHeader(bytes); assert(hex(await crypto.subtle.digest('SHA-256', bytes)) === pdf.sha256, 'PDF fingerprint mismatch'); return bytes; }
export function validateCreditEnvelope(e) { if (e === undefined)
    return; keys(e, ['version', 'salt', 'iv', 'ciphertext']); assert(e.version === 1, 'Unsupported credit vault'); assert(decode(e.salt, 16).length === 16 && decode(e.iv, 12).length === 12 && decode(e.ciphertext, MAX_PLAIN + 16).length >= 16, 'Invalid credit vault'); }
export function validateCredit(d) {
    keys(d, ['version', 'reports', 'cases', 'refreshDays']);
    assert(d.version === 1 && Array.isArray(d.reports) && d.reports.length <= 500 && Array.isArray(d.cases) && d.cases.length <= 1000, 'Invalid credit archive');
    int(d.refreshDays);
    assert(d.refreshDays >= 7 && d.refreshDays <= 365, 'Refresh interval must be 7–365 days');
    const ids = new Set(), digests = new Set(), cases = new Set();
    for (const r of d.reports) {
        keys(r, ['id', 'bureau', 'date', 'importedAt', 'pdf', 'observations', 'inquiries']);
        identifier(r.id);
        assert(!ids.has(r.id), 'Duplicate report');
        ids.add(r.id);
        assert(BUREAUS.includes(r.bureau), 'Unknown bureau');
        dateISO(r.date);
        dateISO(r.importedAt);
        assert(r.date <= r.importedAt, 'Report date after import');
        assert(Array.isArray(r.observations) && r.observations.length <= 1000 && Array.isArray(r.inquiries) && r.inquiries.length <= 1000, 'Invalid report observations');
        if (r.pdf) {
            keys(r.pdf, ['sha256', 'data']);
            assert(/^[a-f0-9]{64}$/.test(r.pdf.sha256) && !digests.has(r.pdf.sha256), 'Duplicate or invalid PDF fingerprint');
            digests.add(r.pdf.sha256);
            pdfHeader(decode(r.pdf.data, MAX_PDF));
        }
        const seen = new Set();
        for (const o of r.observations) {
            keys(o, ['alias', 'kind', 'balanceMinor', 'limitMinor', 'status', 'page', 'asOf']);
            alias(o.alias);
            assert(!seen.has(o.alias.toLowerCase()), 'Duplicate account alias in report');
            seen.add(o.alias.toLowerCase());
            assert(['revolving', 'installment', 'other'].includes(o.kind) && ['current', 'late', 'closed', 'unknown'].includes(o.status), 'Invalid credit account status');
            money(o.balanceMinor);
            money(o.limitMinor);
            page(o.page);
            dateISO(o.asOf);
            assert(o.asOf <= r.date, 'Account observation after report');
        }
        const inquiries = new Set();
        for (const i of r.inquiries) {
            keys(i, ['alias', 'date', 'page']);
            alias(i.alias);
            dateISO(i.date);
            assert(i.date <= r.date, 'Inquiry after report');
            page(i.page);
            const k = JSON.stringify([i.alias.toLowerCase(), i.date]);
            assert(!inquiries.has(k), 'Duplicate inquiry');
            inquiries.add(k);
        }
    }
    for (const c of d.cases) {
        keys(c, ['id', 'reportId', 'page', 'issue', 'requested', 'state', 'sentOn', 'dueOn']);
        identifier(c.id);
        assert(!cases.has(c.id) && ids.has(c.reportId), 'Duplicate or orphan dispute');
        cases.add(c.id);
        page(c.page);
        text(c.issue, 1000);
        text(c.requested, 1000);
        assert(['draft', 'sent', 'resolved'].includes(c.state), 'Invalid dispute state');
        if (c.sentOn !== undefined)
            dateISO(c.sentOn);
        if (c.dueOn !== undefined)
            dateISO(c.dueOn);
        if (c.state !== 'draft')
            assert(c.sentOn, 'Submission date required');
        if (c.dueOn)
            assert(c.sentOn && c.dueOn >= c.sentOn, 'Reminder before submission');
    }
}
async function derive(pass, salt) { assert(typeof pass === 'string' && pass.length >= 12 && pass.length <= 1024, 'Use a separate passphrase of 12–1024 characters'); const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']); return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
export async function newCreditSession(pass) { const salt = crypto.getRandomValues(new Uint8Array(16)); return { key: await derive(pass, salt), salt: b64(salt) }; }
export async function sealCredit(d, s) { validateCredit(d); const plain = enc.encode(JSON.stringify(d)); assert(plain.length <= MAX_PLAIN, 'Credit vault exceeds 8 MB plaintext limit; export and remove older reports'); const iv = crypto.getRandomValues(new Uint8Array(12)); return { version: 1, salt: s.salt, iv: b64(iv), ciphertext: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, s.key, plain))) }; }
export async function openCredit(e, pass) { validateCreditEnvelope(e); const s = { salt: e.salt, key: await derive(pass, decode(e.salt, 16)) }; const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(e.iv, 12), additionalData: aad }, s.key, decode(e.ciphertext, MAX_PLAIN + 16)); const data = JSON.parse(dec.decode(raw)); validateCredit(data); for (const r of data.reports)
    if (r.pdf)
        await recoverPDF(r.pdf); return { session: s, data }; }
export function addReport(d, input, id = uid()) { const r = { ...input, id, observations: [], inquiries: [] }; const next = { ...d, reports: [...d.reports, r] }; validateCredit(next); d.reports = next.reports; return r; }
export function addObservation(d, id, o) { const r = d.reports.find(r => r.id === id); assert(r, 'Report missing'); const next = { ...d, reports: d.reports.map(x => x.id === id ? { ...x, observations: [...x.observations, o] } : x) }; validateCredit(next); d.reports = next.reports; }
export function addInquiry(d, id, o) { assert(d.reports.some(r => r.id === id), 'Report missing'); const next = { ...d, reports: d.reports.map(x => x.id === id ? { ...x, inquiries: [...x.inquiries, o] } : x) }; validateCredit(next); d.reports = next.reports; }
export function removeReport(d, id) { assert(d.reports.some(r => r.id === id), 'Report missing'); d.reports = d.reports.filter(r => r.id !== id); d.cases = d.cases.filter(c => c.reportId !== id); }
export function utilization(r) { let balance = 0, limit = 0, known = 0, unknown = 0; for (const o of r.observations) {
    if (o.kind !== 'revolving' || o.status === 'closed')
        continue;
    if (o.balanceMinor === null || o.limitMinor === null || o.limitMinor === 0) {
        unknown++;
        continue;
    }
    balance = add(balance, o.balanceMinor);
    limit = add(limit, o.limitMinor);
    known++;
} return { balance, limit, known, unknown, percent: limit ? balance / limit * 100 : null }; }
export function compareReports(a, b) {
    assert(a.id !== b.id, 'Choose two different reports');
    const out = [];
    const map = (r) => new Map(r.observations.map(o => [o.alias.toLowerCase(), o]));
    const x = map(a), y = map(b);
    for (const k of new Set([...x.keys(), ...y.keys()])) {
        const l = x.get(k), r = y.get(k);
        const emit = (field, before, after) => out.push({ alias: r?.alias ?? l.alias, field, before, after, beforePage: l?.page ?? null, afterPage: r?.page ?? null });
        if (!l || !r) {
            emit('Presence', l ? 'Observed' : 'Not observed', r ? 'Observed' : 'Not observed');
            continue;
        }
        for (const f of ['balanceMinor', 'limitMinor', 'status', 'kind', 'asOf'])
            if (l[f] !== r[f]) {
                const show = (o) => o[f] === null ? 'Unknown' : typeof o[f] === 'number' ? `USD ${decimal(o[f], 'USD')}` : String(o[f]);
                emit(f, show(l), show(r));
            }
    }
    const inquiries = (r) => new Map(r.inquiries.map(i => [JSON.stringify([i.alias.toLowerCase(), i.date]), i]));
    const ia = inquiries(a), ib = inquiries(b);
    for (const k of new Set([...ia.keys(), ...ib.keys()])) {
        const l = ia.get(k), r = ib.get(k);
        if (!l || !r)
            out.push({ alias: (r ?? l).alias, field: 'Inquiry ' + (r ?? l).date, before: l ? 'Observed' : 'Not observed', after: r ? 'Observed' : 'Not observed', beforePage: l?.page ?? null, afterPage: r?.page ?? null });
    }
    return out;
}
const day = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export function refreshStatus(d, today) { dateISO(today); return BUREAUS.map(bureau => { const latest = d.reports.filter(r => r.bureau === bureau).sort((a, b) => b.date.localeCompare(a.date))[0]; const due = latest ? day(latest.date, d.refreshDays) : null; return { bureau, last: latest?.date ?? null, due, reminder: due === null || due <= today }; }); }
export function addCase(d, reportId, p, issue, requested, id = uid()) { const c = { id, reportId, page: p, issue, requested, state: 'draft' }; const next = { ...d, cases: [...d.cases, c] }; validateCredit(next); d.cases = next.cases; return c; }
export function updateCase(d, id, state, sentOn, dueOn) { const c = d.cases.find(c => c.id === id); assert(c, 'Dispute missing'); assert((c.state === 'draft' && state === 'sent') || (c.state === 'sent' && state === 'resolved'), 'Invalid dispute transition'); assert(c.sentOn === undefined || c.sentOn === sentOn, 'Submission date changed'); const next = { ...d, cases: d.cases.map(c => c.id === id ? { ...c, state, sentOn, dueOn } : c) }; validateCredit(next); d.cases = next.cases; }
export function disputeDraft(d, id) { const c = d.cases.find(c => c.id === id); assert(c, 'Dispute missing'); const r = d.reports.find(r => r.id === c.reportId); return `DRAFT — review and complete before sending\n[Your name and mailing address]\n[Date]\n${r.bureau} — [verify current dispute address]\n\nI am writing to dispute information in my credit report dated ${r.date}, page ${c.page}.\nInformation I believe is inaccurate: ${c.issue}\nRequested correction: ${c.requested}\nPlease investigate and provide the results in writing.\n\n[Attach copies of relevant evidence; redact unnecessary identifiers.]\n[Your signature]\n\nLocal evidence reference: ${r.pdf?.sha256 ?? 'No PDF archived'}\n`; }
export function removeObservation(d, id, name) { const r = d.reports.find(r => r.id === id); assert(r && r.observations.some(o => o.alias === name), 'Account observation missing'); r.observations = r.observations.filter(o => o.alias !== name); }
export function removeInquiry(d, id, name, date) { const r = d.reports.find(r => r.id === id); assert(r && r.inquiries.some(i => i.alias === name && i.date === date), 'Inquiry observation missing'); r.inquiries = r.inquiries.filter(i => i.alias !== name || i.date !== date); }
