import { dayGap } from './domain.js';

/**
 * Recognises a bank row that is a purchase the user already added by hand, so it is not counted twice. Banks post
 * card purchases days later and under a longer name ("LOWE'S #1234 SEATTLE WA" for "Lowe's").
 */
/** A bank row may be dated this many days after the hand entry, or up to EARLY days before it. */
const LATE = 5,
  EARLY = 2;
const FILLER = new Set(['the', 'and', 'a', 'an', 'my', 'of', 'at', 'to', 'from', 'for']);
const plain = (s) =>
  s
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .replace(/['’.]/g, '')
    .replace(/[^\p{L}\p{N}&]+/gu, ' ')
    .trim();

/** True when the bank's text names the merchant the user wrote: by its first telling word, or as a whole. */
export function sameName(written, bank) {
  const a = plain(written),
    b = plain(bank);
  const whole = a.replaceAll(' ', '');
  if (whole.length >= 3 && b.replaceAll(' ', '').includes(whole)) return true;
  const first = a.split(' ').find((word) => word.length >= 3 && !FILLER.has(word));
  return !!first && /\p{L}/u.test(first) && b.split(' ').includes(first);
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
