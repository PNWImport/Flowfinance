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
/** Words that start the names of different shops: "Dollar Tree" is not "DOLLAR GENERAL". */
const STARTS = new Set(
  'dollar family burger taco papa little golden red blue green white black royal car water power electric phone internet rental bike dog cat pet baby kids school state county park parking central north south east west sun star happy lucky good just one two three four five six seven texas california pacific jack trader whole'.split(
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
    // A store code or ".com" may be glued on ("MCDONALDSF123"), but "APPLEBEES" does not hold "Apple".
    if (
      text.startsWith(name) &&
      (name.length >= 8 || /^(?:com|\p{L}{0,2}\d)/u.test(text.slice(name.length)))
    )
      return true;
  }
  return false;
}

/** True when the bank's text has all of the name the user wrote. */
export function wholeName(written, bank) {
  const a = words(written),
    b = words(bank);
  if (a.join(' ') === b.join(' ')) return true;
  // "Coffee" is not the name of a shop, so "COFFEE HOUSE RENTALS" is not taken for it.
  if (a.length === 1 && COMMON.has(a[0])) return false;
  const name = a.join('');
  return name.length >= 3 && /\p{L}/u.test(name) && holds(b, name);
}

/** True when the bank's text names the merchant the user wrote, or most likely does. */
export function sameName(written, bank) {
  if (wholeName(written, bank)) return true;
  const a = words(written),
    b = words(bank);
  const telling = a.filter((word) => word.length >= 3 && /\p{L}/u.test(word) && !FILLER.has(word)),
    shared = telling.filter((word) => b.includes(word));
  return (
    shared.length >= 2 ||
    (shared.length === 1 &&
      shared[0] === telling[0] &&
      !COMMON.has(shared[0]) &&
      !STARTS.has(shared[0]))
  );
}

/**
 * Entered by hand, not by an import, a schedule or a transfer. A sync leaves its `sf:` id on an entry it recognised.
 * A file still has its own row for that purchase, so for files such an entry counts as well.
 */
export const byHand = (e, file = true) =>
  e.batchId === undefined &&
  e.kind !== 'transfer' &&
  !e.pairId &&
  (e.sourceId === undefined || (file && e.sourceId.startsWith('sf:')));

const dayOf = (iso) => Date.parse(iso) / 86_400_000;
const near = (mine, bank) => bank.day - mine.day <= LATE && mine.day - bank.day <= EARLY;
const gap = (mine, bank) => Math.abs(bank.day - mine.day);
const fold = (s) => s.trim().toLowerCase();

/** Pairs the hand entries and the bank rows of one amount. Both are sorted by date; `bank[].mine` is the result. */
function pairUp(all, bank, same, file) {
  const names = (m, b) => same(m.entry.description, b.row.description);
  const pair = (m, b) => {
    if (m.bank) m.bank.mine = undefined;
    m.bank = b;
    b.mine = m;
  };
  // An entry that an earlier file recognised belongs to that one row. After an undo it may take another.
  const open = all.filter((m) => {
    const tie = file && m.entry.bankRow;
    if (!tie) return true;
    const rows = bank.filter((b) => !b.mine && b.row.date === tie.date);
    const row =
      rows.find((b) => fold(b.row.description) === fold(tie.description)) ??
      rows.find((b) => names(m, b));
    if (row) pair(m, row);
    return !row && tie.batchId === undefined;
  });
  // In date order, and the oldest entry first, because its time runs out first. So a coffee on Friday and one on
  // Monday keep their own rows when the bank posts them on Monday and Thursday.
  let from = 0;
  for (const b of bank) {
    if (b.mine) continue;
    while (from < open.length && (open[from].bank || b.day - open[from].day > LATE)) from++;
    for (let i = from; i < open.length && open[i].day - b.day <= EARLY; i++)
      if (!open[i].bank && near(open[i], b) && names(open[i], b)) {
        pair(open[i], b);
        break;
      }
  }
  // With rows to spare, each entry takes the closest one.
  for (let i = open.length - 1; i >= 0; i--) {
    const m = open[i];
    if (!m.bank) continue;
    for (let j = bank.indexOf(m.bank) + 1; j < bank.length; j++) {
      if (bank[j].day - m.day >= gap(m, m.bank)) break;
      if (!bank[j].mine && gap(m, bank[j]) < gap(m, m.bank) && names(m, bank[j])) pair(m, bank[j]);
    }
  }
  for (const b of bank) b.sure = !!b.mine;
  // Of what is left only the amount and the rough date agree.
  for (const m of open) {
    if (m.bank) continue;
    let best;
    for (const b of bank)
      if (!b.mine && near(m, b) && (!best || gap(m, b) < gap(m, best))) best = b;
    if (best) pair(m, best);
  }
}

/**
 * Pairs bank rows ({ date, deltaMinor, description }) of one account with hand entries, one to one. Returns
 * Map(row → { entry, sure }). `sure` means the merchant matches too, or the entry was already tied to this row;
 * otherwise only the amount and the rough date agree. A file and a sync (`file: false`) each have a row of their own
 * for one purchase, so what one of them recognised does not count for the other.
 */
export function matchByHand(entries, accountId, rows, { file = true } = {}) {
  const amounts = new Map();
  for (const entry of entries)
    if (entry.accountId === accountId && byHand(entry, file)) {
      if (!amounts.has(entry.deltaMinor)) amounts.set(entry.deltaMinor, { mine: [], bank: [] });
      amounts.get(entry.deltaMinor).mine.push({ entry, day: dayOf(entry.date) });
    }
  for (const row of rows)
    amounts.get(row.deltaMinor)?.bank.push({ row, day: dayOf(row.date), mine: undefined });
  const known = new Map();
  const same = (a, b) => {
    const both = `${a}\u0000${b}`;
    if (!known.has(both)) known.set(both, sameName(a, b));
    return known.get(both);
  };
  const found = new Map(),
    byDay = (a, b) => a.day - b.day;
  for (const { mine, bank } of amounts.values()) {
    if (!bank.length) continue;
    pairUp(mine.sort(byDay), bank.sort(byDay), same, file);
    for (const b of bank) if (b.mine) found.set(b.row, { entry: b.mine.entry, sure: b.sure });
  }
  return found;
}
