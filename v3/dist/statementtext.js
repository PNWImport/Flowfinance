import { assert, dateISO } from './domain.js';
/**
 * Statement text → transactions, for PDF text layers and OCR alike. Input is positioned words; output
 * is dated, signed amounts plus how each sign was decided, so the review screen can say when it is a
 * guess. Nothing here is bank-specific. Lines that are not clearly "date … description … amount" are
 * left out rather than guessed at.
 *
 * Page input, either form:
 *   { items: [{ str, x, y, w, h }] }        pdf.js text items (y measured from the top of the page)
 *   { lines: [{ y, tokens: [{ t, x0, x1, conf }] }] }   OCR lines (conf 0–100)
 */
const FULL_MONTHS = 'january february march april may june july august september october november december'.split(' ');
/** 'Jan', 'jan.', 'January', 'Sept' → 0-based month, else -1. */
const monthIndex = (s) => {
    const m = s.toLowerCase().replace(/\.$/, '');
    if (m.length < 3)
        return -1;
    if (m === 'sept')
        return 8;
    return FULL_MONTHS.findIndex(full => full.startsWith(m));
};
const MONEY = /^(\()?(-)?\$?(-)?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(\))?(-)?(CR|DR)?$/i;
/** A money token → { cents (BigInt-safe string), negative, credit, debit } or undefined. Requires exactly two decimals. */
export function money(token) {
    const m = MONEY.exec(token.replace(/^\$/, '').replace(/[,]$/, ''));
    if (!m || (m[1] && !m[6]) || (!m[1] && m[6]))
        return undefined;
    const digits = m[4].replace(/,/g, '') + '.' + m[5];
    return { value: digits, negative: !!(m[1] || m[2] || m[3] || m[7]), credit: m[8]?.toUpperCase() === 'CR', debit: m[8]?.toUpperCase() === 'DR' };
}
/** Groups pdf.js items into lines and splits them into word tokens with x positions. OCR lines pass through. */
export function toLines(page) {
    if (page.lines)
        return page.lines.map(l => ({ y: l.y, tokens: l.tokens.filter(t => t.t.trim()) })).filter(l => l.tokens.length);
    const items = (page.items ?? []).filter(i => i.str && i.str.trim()).slice().sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
        const h = it.h || 10;
        const line = lines.find(l => Math.abs(l.y - it.y) <= Math.max(2, h * 0.45));
        if (line)
            line.items.push(it);
        else
            lines.push({ y: it.y, items: [it] });
    }
    return lines.sort((a, b) => a.y - b.y).map(l => {
        const tokens = [];
        for (const it of l.items.sort((a, b) => a.x - b.x)) {
            const str = it.str, w = it.w || str.length * (it.h || 10) * 0.5;
            const re = /\S+/g;
            let m;
            while ((m = re.exec(str))) {
                const x0 = it.x + (w * m.index) / str.length, x1 = it.x + (w * (m.index + m[0].length)) / str.length;
                tokens.push({ t: m[0], x0, x1 });
            }
        }
        // Words split across items ("1,234." + "56") are rejoined when they touch.
        const merged = [];
        for (const t of tokens) {
            const prev = merged.at(-1);
            if (prev && t.x0 - prev.x1 < 0.5 && !/\s/.test(t.t))
                Object.assign(prev, { t: prev.t + t.t, x1: t.x1 });
            else
                merged.push({ ...t });
        }
        return { y: l.y, tokens: merged };
    });
}
const pad = (n) => String(n).padStart(2, '0');
const fullYear = (y) => (y.length === 2 ? 2000 + Number(y) : Number(y));
/** Reads a date at the start of a token list → { parts: {y?, m, d}, used } or undefined. `order` is 'mdy' or 'dmy' for numeric dates. */
function leadingDate(tokens, order) {
    const [a, b, c] = tokens.map(t => t?.t ?? '');
    let m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a)))
        return { parts: { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }, used: 1 };
    if ((m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(a))) {
        const [p, q] = [Number(m[1]), Number(m[2])];
        const [mo, d] = order === 'dmy' ? [q, p] : [p, q];
        return { parts: { y: m[3] ? fullYear(m[3]) : undefined, m: mo, d }, used: 1 };
    }
    const mi = monthIndex(a);
    if (mi >= 0 && (m = /^(\d{1,2}),?$/.exec(b))) {
        const y = /^\d{4}$/.test(c) ? Number(c) : undefined;
        return { parts: { y, m: mi + 1, d: Number(m[1]) }, used: y ? 3 : 2 };
    }
    if (/^\d{1,2}$/.test(a) && monthIndex(b) >= 0) {
        const y = /^\d{4}$/.test(c) ? Number(c) : undefined;
        return { parts: { y, m: monthIndex(b) + 1, d: Number(a) }, used: y ? 3 : 2 };
    }
    return undefined;
}
const isoOf = (p) => {
    const s = `${String(p.y).padStart(4, '0')}-${pad(p.m)}-${pad(p.d)}`;
    try {
        dateISO(s);
        return s;
    }
    catch {
        return undefined;
    }
};
const MONTH_NAMES = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
/** Statement period from the text: numeric ("01/01/2024 - 01/31/2024") or named ("December 15 - January 14, 2024"). */
export function findPeriod(text) {
    const sep = '\\s*(?:-|–|—|to|through|thru)\\s*';
    let m = new RegExp(`(\\d{1,2})/(\\d{1,2})/(\\d{2,4})${sep}(\\d{1,2})/(\\d{1,2})/(\\d{2,4})`, 'i').exec(text);
    if (m) {
        const from = isoOf({ y: fullYear(m[3]), m: Number(m[1]), d: Number(m[2]) }), to = isoOf({ y: fullYear(m[6]), m: Number(m[4]), d: Number(m[5]) });
        if (from && to && from <= to)
            return { from, to };
    }
    m = new RegExp(`${MONTH_NAMES}\\s+(\\d{1,2}),?\\s*(\\d{4})?${sep}${MONTH_NAMES}\\s+(\\d{1,2}),?\\s*(\\d{4})`, 'i').exec(text);
    if (m) {
        const toY = Number(m[6]), fm = monthIndex(m[1]) + 1, tm = monthIndex(m[4]) + 1;
        const fromY = m[3] ? Number(m[3]) : fm > tm ? toY - 1 : toY;
        const from = isoOf({ y: fromY, m: fm, d: Number(m[2]) }), to = isoOf({ y: toY, m: tm, d: Number(m[5]) });
        if (from && to && from <= to)
            return { from, to };
    }
    return undefined;
}
const IN_WORDS = /\b(deposits?|credits?|additions?|refunds?|received)\b/i;
const OUT_WORDS = /\b(withdrawals?|debits?|purchases?|checks?|cheques?|fees?|charges?|subtractions?|payments?|spending)\b/i;
const SUMMARY = /\b(beginning|ending|opening|closing|previous|new|starting|average|available)\s+(daily\s+)?balance\b|^balance\b|^(sub)?totals?\b/i;
/** Column headers ("Withdrawals", "Deposits", "Balance") on one line → x centres for each role. */
function columnHeader(line) {
    const cols = [];
    for (const t of line.tokens) {
        const w = t.t.toLowerCase().replace(/[^a-z]/g, '');
        const role = /^(withdrawals?|debits?|charges?|subtractions?|paidout|moneyout|out)$/.test(w) ? 'out' : /^(deposits?|credits?|additions?|paidin|moneyin|in)$/.test(w) ? 'in' : /^balance$/.test(w) ? 'balance' : undefined;
        if (role)
            cols.push({ role, x: (t.x0 + t.x1) / 2 });
    }
    const roles = new Set(cols.map(c => c.role));
    return roles.has('in') && roles.has('out') ? cols : roles.has('balance') && (roles.has('in') || roles.has('out')) ? cols : undefined;
}
/**
 * Parses statement pages. Options: { liability: boolean (credit card: purchases are money out even when
 * printed positive), period?: { from, to } (overrides the one found in the text), dateOrder: 'mdy' | 'dmy' }.
 * Returns { period, transactions: [{ date, description, amount, sign, lowConfidence, page }], skipped }.
 */
export function parseStatement(pages, opts = {}) {
    const order = opts.dateOrder === 'dmy' ? 'dmy' : 'mdy';
    const all = pages.map((p, i) => ({ page: i + 1, lines: toLines(p) }));
    const text = all.flatMap(p => p.lines.map(l => l.tokens.map(t => t.t).join(' '))).join('\n');
    const period = opts.period ?? findPeriod(text);
    const out = [];
    let skipped = 0, section, columns, balance;
    for (const { page, lines } of all) {
        columns = undefined; // column positions are per page
        for (const line of lines) {
            const tokens = line.tokens;
            const header = columnHeader(line);
            if (header && !leadingDate(tokens, order)) {
                columns = header;
                continue;
            }
            const date = leadingDate(tokens, order);
            // Trailing money tokens (a CR/DR or $ token next to an amount is folded into it).
            const tail = [];
            let i = tokens.length - 1;
            while (i >= (date?.used ?? 0)) {
                const t = tokens[i];
                if (/^(CR|DR)$/i.test(t.t) && i > 0 && money(tokens[i - 1].t)) {
                    tail.unshift({ ...tokens[i - 1], m: money(tokens[i - 1].t + t.t) });
                    i -= 2;
                    continue;
                }
                const m = money(t.t);
                if (!m)
                    break;
                tail.unshift({ ...t, m });
                i--;
            }
            if (i >= 0 && tokens[i].t === '$')
                i--;
            const words = tokens.slice(date?.used ?? 0, i + 1).filter(t => t.t !== '$');
            // A second date right after the first (transaction date + posting date) is not description.
            if (date && words.length && leadingDate(words, order))
                words.splice(0, leadingDate(words, order).used);
            const description = words.map(t => t.t).join(' ').replace(/\s+/g, ' ').trim();
            if (!date) {
                // Section headings steer the sign of the rows below them; summary lines carry the balance.
                if (!tail.length && description.split(' ').length <= 6 && !/^total\b/i.test(description)) {
                    // A balance table ("Daily ledger balances") lists dates and amounts that are not transactions.
                    if (/\bbalances\b|\bbalance\s+(summary|history)\b/i.test(description))
                        section = 'skip';
                    else if (opts.liability && /^payments?\b/i.test(description))
                        section = 'in'; // on a card statement, payments reduce what is owed
                    else if (IN_WORDS.test(description))
                        section = 'in';
                    else if (OUT_WORDS.test(description))
                        section = 'out';
                    else if (section === 'skip' && /\b(transactions?|activity|detail)\b/i.test(description))
                        section = undefined;
                }
                if (tail.length && /\b(beginning|opening|previous|starting)\b.*\bbalance\b/i.test(description))
                    balance = Number(tail.at(-1).m.value) * (tail.at(-1).m.negative ? -1 : 1);
                continue;
            }
            if (!tail.length || !description)
                continue;
            // A real transaction has words in it; rows of only dates and numbers come from balance tables.
            if (section === 'skip' || (description.match(/\p{L}/gu) ?? []).length < 2) {
                skipped++;
                continue;
            }
            if (SUMMARY.test(description)) {
                if (/\b(beginning|opening|previous|starting)\b/i.test(description))
                    balance = Number(tail.at(-1).m.value) * (tail.at(-1).m.negative ? -1 : 1);
                continue;
            }
            // Which trailing amount is the transaction, and which (if any) the running balance?
            let amt = tail[0], bal;
            let sign;
            if (columns) {
                const near = (t) => columns.reduce((best, c) => (Math.abs(c.x - (t.x0 + t.x1) / 2) < Math.abs(best.x - (t.x0 + t.x1) / 2) ? c : best));
                const roles = tail.map(t => ({ t, role: near(t).role }));
                const money_ = roles.find(r => r.role !== 'balance');
                bal = roles.find(r => r.role === 'balance')?.t;
                if (money_) {
                    amt = money_.t;
                    sign = { dir: money_.role, source: 'column' };
                }
            }
            else if (tail.length >= 2) {
                bal = tail.at(-1);
                amt = tail.at(-2);
            }
            const value = Number(amt.m.value);
            if (!sign && (amt.m.credit || amt.m.debit))
                sign = { dir: amt.m.credit ? 'in' : 'out', source: 'marker' };
            if (!sign && bal && balance !== undefined) {
                const b = Number(bal.m.value) * (bal.m.negative ? -1 : 1);
                const up = Math.abs(balance + value - b) < 0.005, down = Math.abs(balance - value - b) < 0.005;
                if (up !== down) {
                    const grew = up;
                    // A card's balance is what is owed: it grows with purchases.
                    sign = { dir: grew !== !!opts.liability ? 'in' : 'out', source: 'balance' };
                }
            }
            if (!sign && amt.m.negative)
                sign = { dir: opts.liability ? 'in' : 'out', source: 'sign' };
            if (!sign && section)
                sign = { dir: section, source: 'section' };
            if (!sign)
                sign = { dir: 'out', source: 'guess' };
            if (bal)
                balance = Number(bal.m.value) * (bal.m.negative ? -1 : 1);
            // Year: from the date itself, else from the statement period.
            const p = { ...date.parts };
            if (p.y === undefined) {
                if (!period) {
                    out.push({ page, error: 'Year not shown: enter the statement start and end dates, then preview again', description });
                    continue;
                }
                p.y = Number(period.to.slice(0, 4));
                const guess = isoOf(p);
                if (guess && guess > period.to)
                    p.y -= 1;
            }
            const iso = isoOf(p);
            if (!iso) {
                skipped++;
                continue;
            }
            const conf = [...tokens.slice(0, date.used), amt].map(t => t.conf).filter(c => c !== undefined);
            out.push({
                page,
                date: iso,
                description: description.slice(0, 200),
                amount: (sign.dir === 'in' ? '' : '-') + amt.m.value,
                sign: sign.source,
                lowConfidence: conf.length > 0 && Math.min(...conf) < 85,
            });
        }
    }
    assert(out.length > 0, 'No transactions found. The statement layout was not recognised; a CSV or OFX download from your bank will import more reliably.');
    return { period, transactions: out, skipped };
}
