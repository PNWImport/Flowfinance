import { assert } from './domain.js';
/**
 * OFX / QFX statement reader (bank and credit-card statements). Handles OFX 1.x SGML, where leaf
 * elements have no closing tag, and OFX 2.x XML. Only <STMTTRN> records inside one statement are
 * read; investment, loan and multi-account files are refused rather than guessed at.
 */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decodeEntities = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isSafeInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
});
/** True when the text looks like OFX (SGML header or XML processing instruction plus an <OFX> root). */
export function isOFX(text) {
    const head = text.slice(0, 4096).replace(/^﻿/, '');
    return /^\s*OFXHEADER\s*:/i.test(head) || (/<\?OFX\b/i.test(head) && /<OFX>/i.test(text)) || /^\s*<OFX>/i.test(head);
}
/** Decodes OFX bytes: UTF-8 unless the header declares a Windows code page (common in OFX 1.x). */
export function decodeOFX(bytes) {
    const ascii = new TextDecoder('latin1').decode(bytes.slice(0, 1024));
    const charset = ascii.match(/CHARSET\s*:\s*(\d+)/i)?.[1] ?? ascii.match(/encoding\s*=\s*["']([\w-]+)["']/i)?.[1];
    if (charset === '1252' || /^windows-1252$/i.test(charset ?? ''))
        return new TextDecoder('windows-1252').decode(bytes);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
}
const leaf = (block, tag) => {
    const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i'));
    return m ? decodeEntities(m[1]).trim() : undefined;
};
/** OFX datetime: YYYYMMDD[HHMMSS[.XXX]][[+-]hh[.mm]:TZ] → YYYY-MM-DD as written (the bank's posting day). */
const ofxDate = (raw, what) => {
    const m = raw?.match(/^(\d{4})(\d{2})(\d{2})/);
    assert(m, `Missing or invalid ${what}`);
    const iso = `${m[1]}-${m[2]}-${m[3]}`;
    const d = new Date(iso + 'T00:00:00Z');
    assert(!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso, `Invalid ${what}`);
    return iso;
};
/** TRNAMT: signed decimal; some European exports use a decimal comma. */
const ofxAmount = (raw) => {
    assert(raw !== undefined && raw !== '', 'Missing amount');
    let s = raw.replace(/\s/g, '');
    if (/^[+-]?\d+,\d+$/.test(s))
        s = s.replace(',', '.');
    assert(/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s), `Invalid amount: ${raw.slice(0, 40)}`);
    s = s.replace(/^\+/, '');
    if (s.startsWith('.'))
        s = '0' + s;
    else if (s.startsWith('-.'))
        s = '-0' + s.slice(1);
    return s.endsWith('.') ? s.slice(0, -1) : s;
};
export function parseOFX(text) {
    assert(isOFX(text), 'Not an OFX/QFX file');
    const body = text.slice(text.search(/<OFX>/i));
    assert(body.length > 0 && /<OFX>/i.test(body), 'Missing <OFX> element');
    assert(!/<INVSTMTRS>/i.test(body), 'Investment statements are not supported yet; export the cash/bank account instead');
    const statements = [...body.matchAll(/<(STMTRS|CCSTMTRS)>([\s\S]*?)<\/\1>/gi)];
    assert(statements.length > 0, 'No bank or credit-card statement found in this file');
    assert(statements.length === 1, `This file holds ${statements.length} account statements; export one account at a time`);
    const [, kind, stmt] = statements[0];
    const currency = leaf(stmt, 'CURDEF')?.toUpperCase();
    const acct = leaf(stmt, 'ACCTID');
    const list = stmt.match(/<BANKTRANLIST>([\s\S]*?)<\/BANKTRANLIST>/i)?.[1] ?? '';
    const from = leaf(list, 'DTSTART'), to = leaf(list, 'DTEND');
    const transactions = [...list.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)].map(([, t], i) => {
        try {
            const payee = t.match(/<PAYEE>([\s\S]*?)<\/PAYEE>/i)?.[1];
            const name = leaf(t.replace(/<PAYEE>[\s\S]*?<\/PAYEE>/i, ''), 'NAME') || (payee && leaf(payee, 'NAME')) || '';
            const memo = leaf(t, 'MEMO') ?? '';
            const fitid = leaf(t, 'FITID');
            const description = (name || memo).replace(/\s+/g, ' ').trim();
            assert(description, 'Transaction has no NAME or MEMO');
            // <CURRENCY> and <ORIGCURRENCY> hold child elements (<CURRATE>, <CURSYM>), not a value of their own. A row
            // that names any currency but the statement's is refused, so its amount is never stored as the account's.
            const foreign = t.match(/<(?:ORIG)?CURRENCY>([\s\S]*?)(?:<\/(?:ORIG)?CURRENCY>|$)/i)?.[1];
            const code = foreign === undefined ? undefined : (leaf(foreign, 'CURSYM') || foreign.trim().split(/[<\s]/)[0]).toUpperCase();
            assert(code === undefined || (code && code === currency), 'Foreign-currency transactions are not supported yet');
            return { index: i, date: ofxDate(leaf(t, 'DTPOSTED'), 'posting date'), amount: ofxAmount(leaf(t, 'TRNAMT')), description: description.slice(0, 200), memo: memo && memo !== description ? memo : undefined, fitid: fitid || undefined, type: leaf(t, 'TRNTYPE')?.toUpperCase() };
        }
        catch (e) {
            return { index: i, error: e instanceof Error ? e.message : String(e) };
        }
    });
    assert(transactions.length > 0, 'The statement contains no transactions');
    let period;
    try {
        period = from && to ? { from: ofxDate(from, 'statement start'), to: ofxDate(to, 'statement end') } : undefined;
    }
    catch {
        period = undefined;
    }
    return { kind: kind.toUpperCase() === 'CCSTMTRS' ? 'credit-card' : 'bank', currency, account: acct ? acct.slice(-4) : undefined, period, transactions };
}
