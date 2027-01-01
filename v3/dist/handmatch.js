import { dayGap } from './domain.js';

/**
 * Recognises a bank row that is a purchase the user already added by hand, so it is not counted twice. Banks post
 * card purchases days later and under a longer name ("LOWE'S #1234 SEATTLE WA" for "Lowe's").
 */
/** A bank row may be dated this many days after the hand entry, or up to EARLY days before it. */
const LATE = 5,
  EARLY = 2;
const FILLER = new Set(['the', 'and', 'my', 'from', 'for', 'with']);
/** Words that many merchants share, so one of them alone does not name anybody. */
const COMMON = new Set(
  'home best first city corner new old big great american national united bank store market shop cafe coffee pizza grill bar food foods gas fuel rent lunch dinner breakfast groceries grocery online payment purchase card credit debit super family general center centre house club'.split(
    ' '
  )
);
const words = (s) =>
  s
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    // Two big stores that shorten their own name on statements.
    .replace(/\bamzn\b/g, 'amazon')
    .replace(/\bwm (?=supercenter)/g, 'walmart ')
    .replace(/['’.]/g, '')
    .replace(/[^\p{L}\p{N}&]+/gu, ' ')
    .trim()
    .split(' ');

/** True when the bank's text contains the whole name, starting at a word ("WAL-MART #12" holds "Walmart"). */
function holds(bank, name) {
  for (let i = 0; i < bank.length; i++) {
    let text = '';
    for (let j = i; j < bank.length && text.length < name.length; j++) text += bank[j];
    if (text === name) return true;
    // A store code may be glued on ("MCDONALDSF123"); a short name must end where a word or a number does.
    if (text.startsWith(name) && (name.length >= 5 || /^\d/.test(text.slice(name.length))))
      return true;
  }
  return false;
}

/** True when the bank's text names the merchant the user wrote. */
export function sameName(written, bank) {
  const a = words(written),
    b = words(bank);
  if (a.join(' ') === b.join(' ')) return true;
  // "Coffee" is not the name of a shop, so "COFFEE HOUSE RENTALS" is not taken for it.
  if (a.length === 1 && COMMON.has(a[0])) return false;
  const name = a.join('');
  if (name.length >= 3 && /\p{L}/u.test(name) && holds(b, name)) return true;
  const telling = a.filter((word) => word.length >= 3 && /\p{L}/u.test(word) && !FILLER.has(word)),
    shared = telling.filter((word) => b.includes(word));
  return (
    shared.length >= 2 ||
    (shared.length === 1 && shared[0] === telling[0] && !COMMON.has(shared[0]))
  );
}

/** Entered by hand and not yet tied to a bank row by a sync, an import or a schedule. */
const byHand = (e) =>
  e.sourceId === undefined && e.batchId === undefined && e.kind !== 'transfer' && !e.pairId;

/**
 * Pairs bank rows ({ date, deltaMinor, description }) of one account with hand entries. Each entry pairs with one
 * row at most, the closest in date first. Returns Map(row → { entry, sure }). `sure` means the merchant matches too,
 * or the entry was already tied to a row of that date; otherwise only the amount and the rough date agree.
 */
export function matchByHand(entries, accountId, rows) {
  const pool = new Map();
  for (const e of entries)
    if (e.accountId === accountId && byHand(e)) {
      if (!pool.has(e.deltaMinor)) pool.set(e.deltaMinor, []);
      pool.get(e.deltaMinor).push(e);
    }
  const found = new Map();
  if (!pool.size) return found;
  const pairs = [];
  for (const row of rows)
    for (const entry of pool.get(row.deltaMinor) ?? []) {
      const days = dayGap(entry.date, row.date),
        near = days <= (row.date >= entry.date ? LATE : EARLY);
      if (entry.bankDate !== undefined) {
        if (entry.bankDate === row.date) pairs.push({ row, entry, sure: true, rank: -1 });
      } else if (near) {
        const sure = sameName(entry.description, row.description);
        pairs.push({ row, entry, sure, rank: sure ? days : 100 + days });
      }
    }
  const used = new Set();
  for (const { row, entry, sure } of pairs.sort((a, b) => a.rank - b.rank)) {
    if (found.has(row) || used.has(entry)) continue;
    used.add(entry);
    found.set(row, { entry, sure });
  }
  return found;
}
