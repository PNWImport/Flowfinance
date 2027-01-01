import { CURRENCIES, budgetRows, dayGap, dayShift, minor } from './domain.js';
import { sameName } from './handmatch.js';

/**
 * Turns one spoken or typed sentence ("I spent $150 at Lowe's yesterday") into a draft transaction. Plain rules for
 * English, no model and no network. It never guesses an amount: a sentence it cannot read says what is missing, and
 * nothing is saved until the user approves the draft.
 */

// ── Starter categories ────────────────────────────────────────────────────────
// Each group: category names, best first (the first one the user already has is used), then the words that suggest it.
const GROUPS = [
  [
    ['Groceries', 'Food', 'Supermarket'],
    'groceries|grocery|supermarket|safeway|kroger|costco|trader joes|whole foods|aldi|lidl|publix|winco|fred meyer|albertsons|heb|wegmans|food lion|tesco|sainsburys|asda|food',
  ],
  [
    ['Dining', 'Dining out', 'Restaurants', 'Eating out', 'Food'],
    'restaurant|lunch|dinner|breakfast|brunch|pizza|takeout|take out|coffee|cafe|burger|burgers|tacos|sushi|drinks|beer|bar|starbucks|dunkin|mcdonalds|chipotle|subway|burger king|taco bell|wendys|chick fil a|panera|dominos|doordash|uber eats|grubhub|tip',
  ],
  [
    ['Gas', 'Fuel', 'Transportation', 'Transport', 'Auto', 'Car'],
    'gas|gas station|fuel|petrol|diesel|shell|chevron|exxon|mobil|texaco|arco|sunoco',
  ],
  [
    ['Transportation', 'Transport', 'Travel'],
    'uber|lyft|taxi|cab|bus|train|metro|parking|toll|tolls|ferry',
  ],
  [
    ['Auto', 'Car', 'Transportation', 'Transport'],
    'oil change|tires|car wash|mechanic|autozone|oreilly|napa|jiffy lube|car repair',
  ],
  [
    ['Home improvement', 'Home', 'House', 'Household'],
    'lowes|home depot|ace hardware|menards|true value|harbor freight|hardware|lumber|paint|tools|plumber|electrician',
  ],
  [
    ['Household', 'Home', 'House', 'Shopping'],
    'ikea|furniture|cleaning supplies|home goods|wayfair',
  ],
  [['Housing', 'Rent', 'Mortgage', 'Home'], 'rent|mortgage|landlord|hoa'],
  [
    ['Utilities', 'Bills'],
    'electric bill|electricity|power bill|water bill|gas bill|internet|wifi|phone bill|cell phone|comcast|xfinity|verizon|t mobile|at&t|trash|garbage',
  ],
  [
    ['Subscriptions', 'Entertainment'],
    'subscription|netflix|spotify|hulu|disney plus|youtube premium|icloud|audible|patreon',
  ],
  [
    ['Health', 'Medical', 'Healthcare', 'Pharmacy'],
    'doctor|dentist|pharmacy|prescription|medicine|copay|hospital|cvs|walgreens|rite aid|glasses',
  ],
  [['Fitness', 'Gym', 'Health'], 'gym|planet fitness|yoga'],
  [['Pets', 'Pet care'], 'vet|petco|petsmart|dog food|cat food|pet food|groomer'],
  [['Personal care', 'Health'], 'haircut|barber|salon|nails|makeup'],
  [
    ['Shopping', 'Household'],
    'amazon|walmart|target|best buy|ebay|etsy|clothes|clothing|shoes|shirt|jacket',
  ],
  [['Entertainment', 'Fun'], 'movie|movies|cinema|concert|tickets|game|games|steam|bowling|show'],
  [['Travel', 'Vacation'], 'hotel|motel|airbnb|flight|flights|airline|plane ticket|rental car'],
  [['Insurance'], 'insurance|geico|state farm|progressive'],
  [['Childcare', 'Kids'], 'daycare|babysitter|diapers'],
  [['Education'], 'tuition|textbooks|textbook|school supplies|course'],
  [['Gifts', 'Giving'], 'gift|gifts|donation|charity'],
];
const SALARY = ['Salary', 'Paycheck', 'Wages', 'Income'];

// ── Words ─────────────────────────────────────────────────────────────────────
const UNITS = Object.fromEntries(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
    .split(' ')
    .map((word, i) => [word, i])
);
const TENS = Object.fromEntries(
  'twenty thirty forty fifty sixty seventy eighty ninety'
    .split(' ')
    .map((word, i) => [word, (i + 2) * 10])
);
const NUMBER_WORD = [...Object.keys(UNITS), ...Object.keys(TENS)].join('|');
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS =
  'january february march april may june july august september october november december'
    .split(' ')
    .map((m) => m.slice(0, 3));
const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DOLLARS = ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN'];
const MONEY_WORDS = [
  [/^(?:\$|dollars?|bucks?|cents?)$/, DOLLARS],
  [/^(?:€|euros?)$/, ['EUR']],
  [/^(?:£|pounds?|quid)$/, ['GBP']],
  [/^(?:¥|yen)$/, ['JPY', 'CNY']],
  [/^(?:₹|rupees?)$/, ['INR']],
];
const UNIT = 'dollars?|bucks?|euros?|pounds?|quid|yen|rupees?';

const plain = (s) =>
  s
    .toLocaleLowerCase('en-US')
    .replace(/['’.]/g, '')
    .replace(/[^\p{L}\p{N}&]+/gu, ' ')
    .trim();
const key = (s) => s.trim().toLocaleLowerCase('en-US');

/** "one hundred and fifty" → "150". Words that do not add up to one number ("twelve fifty") stay as they are. */
function digits(text) {
  const run = new RegExp(
    `\\b(?:(?:a|${NUMBER_WORD}|\\d+)[\\s-]+(?:hundred|thousand)|${NUMBER_WORD})(?:[\\s-]+(?:and[\\s-]+)?(?:${NUMBER_WORD}|hundred|thousand))*\\b`,
    'gi'
  );
  return text.replace(run, (words) => {
    let total = 0,
      part = 0,
      room = Infinity; // the next word must be smaller than this to add on
    for (const word of words.toLowerCase().split(/[\s-]+/)) {
      if (word === 'and') continue;
      if (word === 'thousand') {
        if (total) return words;
        total = (part || 1) * 1000;
        part = 0;
        room = 1000;
      } else if (word === 'hundred') {
        if (part >= 100) return words;
        part = (part || 1) * 100;
        room = 100;
      } else {
        const n = word === 'a' ? 1 : (UNITS[word] ?? TENS[word] ?? Number(word));
        if (n >= room) return words;
        part += n;
        room = word in TENS ? 10 : 1;
      }
    }
    return String(total + part);
  });
}

// ── Date ──────────────────────────────────────────────────────────────────────
const cut = (text, m) => `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
const iso = (y, m, d) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? date.toISOString().slice(0, 10)
    : undefined;
};
/** The latest such day that is not after today. */
function pastDay(month, day, today) {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year - 1, year - 2, year - 3, year - 4]) {
    const found = iso(y, month, day);
    if (found && found <= today) return found;
  }
  return undefined;
}
function readDate(text, today) {
  let m;
  const take = (date, problem) => ({ rest: cut(text, m), date, problem });
  if (
    (m =
      /\b(?:tomorrow|next (?:week|month|year|sunday|monday|tuesday|wednesday|thursday|friday|saturday))\b/i.exec(
        text
      ))
  )
    return take(today, 'future');
  if ((m = /\bthe day before yesterday\b/i.exec(text))) return take(dayShift(today, -2));
  if ((m = /\b(?:yesterday(?: (?:morning|afternoon|evening|night))?|last night)\b/i.exec(text)))
    return take(dayShift(today, -1));
  if ((m = /\b(?:earlier )?(?:today|tonight|this (?:morning|afternoon|evening))\b/i.exec(text)))
    return take(today);
  if ((m = /\b(a|\d{1,3}) (day|week)s? ago\b/i.exec(text))) {
    const n = m[1].toLowerCase() === 'a' ? 1 : Number(m[1]);
    return take(dayShift(today, -n * (m[2].toLowerCase() === 'week' ? 7 : 1)));
  }
  if ((m = new RegExp(`\\b(on|last|this past|this) (${WEEKDAYS.join('|')})\\b`, 'i').exec(text))) {
    const now = new Date(today + 'T00:00:00Z').getUTCDay(),
      back = (now - WEEKDAYS.indexOf(m[2].toLowerCase()) + 7) % 7;
    return take(dayShift(today, -(back || (/last|past/i.test(m[1]) ? 7 : 0))));
  }
  const named = (m = new RegExp(
    `\\b(?:on )?(?:the )?(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (20\\d\\d)\\b)?`,
    'i'
  ).exec(text))
    ? [m[1], m[2], m[3]]
    : (m = new RegExp(
          `\\b(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})\\b(?:,? (20\\d\\d)\\b)?`,
          'i'
        ).exec(text))
      ? [m[2], m[1], m[3]]
      : undefined;
  if (named) {
    const month = MONTHS.indexOf(named[0].slice(0, 3).toLowerCase()) + 1,
      day = Number(named[1]),
      date = named[2] ? iso(Number(named[2]), month, day) : pastDay(month, day, today);
    if (!date) return take(today, 'date');
    return take(date, date > today ? 'future' : undefined);
  }
  if ((m = /\bon the (\d{1,2})(?:st|nd|rd|th)\b/i.exec(text))) {
    const day = Number(m[1]);
    let y = Number(today.slice(0, 4)),
      month = Number(today.slice(5, 7));
    for (let i = 0; i < 12; i++) {
      const date = iso(y, month, day);
      if (date && date <= today) return take(date);
      if (--month === 0) [y, month] = [y - 1, 12];
    }
    return take(today, 'date');
  }
  if ((m = /\b(20\d\d)-(\d\d)-(\d\d)\b/.exec(text))) {
    const date = iso(Number(m[1]), Number(m[2]), Number(m[3]));
    return take(date ?? today, !date ? 'date' : date > today ? 'future' : undefined);
  }
  if ((m = /\b(?:on )?(\d{1,2})\/(\d{1,2})(?:\/(?:20)?(\d\d))?\b/.exec(text))) {
    // 12/30 can only be read one way; 3/4 is March or April depending on the country, so it is asked.
    const [a, b] = [Number(m[1]), Number(m[2])],
      [month, day] = a > 12 ? [b, a] : [a, b];
    if (a <= 12 && b <= 12 && a !== b) return take(today, 'date');
    const date = m[3] ? iso(2000 + Number(m[3]), month, day) : pastDay(month, day, today);
    return take(date ?? today, !date ? 'date' : date > today ? 'future' : undefined);
  }
  return { rest: text, date: today };
}

// ── Amount ────────────────────────────────────────────────────────────────────
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+`;
const LEAD = String.raw`(?:\b(?:for|of|about|around|roughly|almost|nearly|like|was|is)\s+)*`;
function scaled(raw, scale) {
  const text = raw.replace(/,/g, '');
  if (!scale) return text.startsWith('.') ? '0' + text : text;
  const by = /^h/i.test(scale) ? 100 : 1000;
  return String(Number((Number(text) * by).toFixed(3)));
}
function readAmount(text) {
  const said = (word) => MONEY_WORDS.find(([re]) => re.test(word.toLowerCase()))?.[1];
  let m = new RegExp(
    `${LEAD}(?<![\\w.])(\\d+) (dollars?|bucks?|euros?|pounds?)(?: and)? (\\d{1,2}) (?:cents?|pence)\\b`,
    'i'
  ).exec(text);
  if (m)
    return { rest: cut(text, m), amount: `${m[1]}.${m[3].padStart(2, '0')}`, codes: said(m[2]) };
  const marked = new RegExp(
    `${LEAD}(?:([$€£¥₹])\\s*(${NUMBER})(?:\\s*(k|hundred|thousand|m|million|billion)\\b)?(?: (?:${UNIT})\\b)?|(?<![\\w.])(${NUMBER})(?:\\s*(k|hundred|thousand|m|million|billion))? ?(${UNIT}|cents?|€|£)(?!\\w))`,
    'gi'
  );
  const hits = [...text.matchAll(marked)];
  if (hits.length > 1) return { rest: text, problem: 'several' };
  if (hits.length) {
    m = hits[0];
    const scale = m[3] ?? m[5],
      word = m[1] ?? m[6];
    if (scale && /^[mb]/i.test(scale)) return { rest: cut(text, m), problem: 'amount' };
    let amount = scaled(m[2] ?? m[4], scale);
    if (/^cent/i.test(word)) {
      if (!/^\d{1,2}$/.test(amount)) return { rest: cut(text, m), problem: 'amount' };
      amount = `0.${amount.padStart(2, '0')}`;
    }
    return { rest: cut(text, m), amount, codes: said(word) };
  }
  // No currency was said: a bare number, not one that belongs to a name ("7-Eleven", "#1234", "3rd").
  const bare = [
    ...text.matchAll(
      new RegExp(
        `${LEAD}(?<![\\w.#-])(${NUMBER})(?:\\s*(k|hundred|thousand))?(?![\\w-]|\\.\\d)`,
        'gi'
      )
    ),
  ];
  const after =
    /(?:\b(?:spent|spend|paid|pay|cost|costs|cost me|charged|charged me|dropped|blew|earned|received|got|made|refunded)\s+)$/i;
  const chosen =
    bare.length > 1
      ? bare.filter((b) => /^\s*for\s/i.test(b[0]) || after.test(text.slice(0, b.index)))
      : bare;
  if (chosen.length !== 1) return { rest: text, problem: bare.length > 1 ? 'several' : 'amount' };
  return { rest: cut(text, chosen[0]), amount: scaled(chosen[0][1], chosen[0][2]) };
}

// ── Account ───────────────────────────────────────────────────────────────────
const KIND_WORDS = {
  checking: ['checking account', 'checking', 'debit card', 'debit'],
  savings: ['savings account', 'savings'],
  cash: ['cash'],
  'credit-card': ['credit card', 'credit'],
};
const NOT_A_NAME = new Set(['account', 'card', 'bank', 'credit', 'debit', 'my', 'the', 'sample']);
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]?");
function readAccount(text, accounts) {
  const tries = [];
  for (const a of accounts) {
    const name = a.name.trim();
    tries.push([name, `(?:on|with|using|from|to|into|in|via) (?:my |the )?${escaped(name)}`, a]);
    for (const word of name.split(/[^\p{L}\p{N}'’]+/u))
      if (word.length >= 3 && !NOT_A_NAME.has(word.toLowerCase()))
        tries.push([
          word,
          `(?:on|with|using|from|to|into) (?:(?:my|the) ${escaped(word)}|${escaped(word)}(?= (?:card|account)))`,
          a,
        ]);
    for (const word of KIND_WORDS[a.kind] ?? [])
      tries.push([
        word,
        `(?:(?:on|with|using|from|to|into|in|by|via) (?:my |the |a )?|(?<=\\bpaid )(?=cash))${word}`,
        a,
      ]);
  }
  let best;
  for (const [said, pattern, a] of tries) {
    const m = new RegExp(
      `(?<![\\p{L}\\p{N}])${pattern}(?: (?:card|account))*(?![\\p{L}\\p{N}])`,
      'iu'
    ).exec(text);
    if (!m) continue;
    if (!best || said.length > best.said.length) best = { said, m, found: new Set([a]) };
    else if (key(said) === key(best.said)) best.found.add(a);
  }
  if (!best) return { rest: text };
  return {
    rest: cut(text, best.m),
    said: best.said,
    account: best.found.size === 1 ? [...best.found][0] : undefined,
    several: best.found.size > 1,
  };
}

// ── What and where ────────────────────────────────────────────────────────────
const LEADING =
  /^(?:um+|uh+|hey|hi|ok|okay|so|and|then|well|just|like|please|you know|i|we|ive|i've|i’ve|i'm|i’m|have|had|has|it|that|me|my|our|spent|spend|paid|pay|bought|buy|got|get|cost|costs|was|were|is|charged|dropped|blew|picked up|ordered|grabbed|purchased|earned|received|receive|made|a payment|returned|refunded|refund|a refund|back|add|log|record|the|a|an|some|for|on|at|from|to|of|off|in|with)\b(?!['’])[\s,]*/i;
const tidy = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;])/g, '$1')
    .replace(/^[\s,.!?;:-]+|[\s,.!?;:-]+$/g, '');
function phrase(raw) {
  let s = tidy(raw);
  for (let next; (next = tidy(s.replace(LEADING, ''))) !== s;) s = next;
  for (
    let next;
    (next = tidy(
      s.replace(/\b(?:for|on|at|from|to|of|in|with|and|then|please|thanks|it|me|there)$/i, '')
    )) !== s;
  )
    s = next;
  return s;
}
/** "lowe's" → "Lowe's". Text that already has capitals keeps them. */
const titled = (s, all) =>
  /\p{Lu}/u.test(s)
    ? s
    : all
      ? s.replace(/(^|[\s-])(\p{Ll})/gu, (_, gap, c) => gap + c.toLocaleUpperCase('en-US'))
      : s.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase('en-US'));

/** The parts of one sentence, without looking at the ledger beyond its accounts. */
export function readSentence(sentence, today, accounts) {
  let text = digits(sentence.normalize('NFKC').replace(/\s+/g, ' ').trim());
  const problems = [];
  // "add it to my budget" and "subtract it" say what every purchase already does.
  text = text.replace(
    /,?\s*\b(?:(?:and|then|so|please|can you|could you|go ahead and)\s+)*(?:add|subtract|take|deduct|log|record|put|count)\s+(?:it|that|this)(?:\s+(?:to|from|off|out of|in|into|on|against)\s+(?:my|the)\s+(?:monthly\s+)?budget)?(?=\s*(?:$|[,.;]|or\b|and\b|under\b))(?:\s*or\s+(?:add|subtract)(?:\s+it)?)?/gi,
    ' '
  );
  text = text.replace(/\b(?:to|from|in|against)\s+(?:my|the)\s+(?:monthly\s+)?budget\b/gi, ' ');
  let category;
  const filed =
    /,?\s*\b(?:(?:and|then)\s+)?(?:(?:put|file|log)\s+(?:it|that|this)\s+(?:under|in|into|as)|under|(?:the\s+|as\s+)?category(?:\s+is)?)\s+(?:the\s+|my\s+)?([\p{L}][\p{L}&' -]*?)(?:\s+category)?\s*(?=$|[,.;])/iu.exec(
      text
    );
  if (filed) {
    category = titled(tidy(filed[1]));
    text = cut(text, filed);
  }
  const day = readDate(text, today);
  if (day.problem) problems.push(day.problem);
  const sum = readAmount(day.rest);
  if (sum.problem) problems.push(sum.problem);
  text = sum.rest;
  const cards = accounts.filter((a) => a.kind === 'credit-card');
  const paidCard = new RegExp(
    `\\b(?:paid|pay|payment)(?: (?:off|on|to|towards?))*\\s+(?:my |the )?(?:credit card|${['credit card', ...cards.map((a) => escaped(a.name.trim()))].join('|')})(?: (?:bill|balance|off|payment))*\\s*$`,
    'i'
  ).test(tidy(text));
  if (paidCard || /\b(?:transfer(?:red)?|moved?)\b/i.test(text)) problems.push('transfer');
  const refund = /\b(?:refund(?:ed)?|returned|money back|got\b.{0,30}\bback|gave me back)\b/i.test(
      text
    ),
    income =
      /\b(?:got paid|paid me|earned|earn|received|deposit(?:ed)?|paycheck|payday|salary|bonus|sold|income)\b/i.test(
        text
      ) || /\bmade\b/i.test(text.replace(/\bmade a\b/gi, ''));
  const wages = /\b(?:got paid|paycheck|payday|salary|wages|bonus)\b/i.test(text);
  const from = readAccount(text, accounts);
  text = tidy(
    from.rest.replace(/\b(?:got|gave me)\b(.{0,30})\bback\b/i, '$1').replace(/\bmoney back\b/i, '')
  );
  let place, item;
  const at = /(?:^|\s)(?:at|from|to|@)\s+(.+)$/i.exec(text);
  if (at) {
    const parts = at[1].split(/\s(?:for|on)\s/i);
    place = phrase(parts[0]);
    item = phrase(parts.slice(1).join(' ')) || phrase(text.slice(0, at.index));
  } else item = phrase(text);
  if (/^(?:paid|paycheck|salary|income|refund|deposit|deposited|sold)$/i.test(item ?? ''))
    item = place ? '' : titled(item === 'paid' ? 'paycheck' : item);
  const description = place ? titled(place, true) : item ? titled(item) : '';
  if (!description && !(income && !refund)) problems.push('description');
  return {
    kind: refund ? 'refund' : income ? 'income' : 'expense',
    amount: sum.amount,
    codes: sum.codes,
    date: day.date,
    description: (description || (wages ? 'Paycheck' : 'Income')).slice(0, 200),
    item: place && item ? titled(item).slice(0, 200) : '',
    category,
    wages,
    account: from.account,
    severalAccounts: from.several ? from.said : undefined,
    problems: [...new Set(problems)],
  };
}

// ── Category ──────────────────────────────────────────────────────────────────
function starterGroup(text) {
  const padded = ` ${plain(text)} `;
  let best;
  for (const [names, words] of GROUPS)
    for (const word of words.split('|'))
      if (padded.includes(` ${word} `) && word.length > (best?.word.length ?? 0))
        best = { names, word };
  return best;
}
const isDefault = (e) =>
  e.category === 'Uncategorized' || (e.kind === 'income' && e.category === 'Income');
/** How the user filed this merchant before: the most used category, the latest one on a tie. */
function fromHistory(w, kind, name) {
  const counts = new Map(),
    seen = new Map();
  for (let i = w.entries.length - 1; i >= 0; i--) {
    const e = w.entries[i];
    if (e.kind !== kind || e.splits || isDefault(e)) continue;
    if (!seen.has(e.description)) seen.set(e.description, sameName(name, e.description));
    if (seen.get(e.description)) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return top && { category: top[0], count: top[1] };
}
/** @returns {{category: string, why: string}} */
function pickCategory(w, read) {
  const used = new Map();
  for (const row of [...w.budgets, ...w.entries])
    if (row.category && !used.has(key(row.category))) used.set(key(row.category), row.category);
  const mine = (names) => {
    for (const name of names) if (used.has(key(name))) return used.get(key(name));
    return names[0];
  };
  if (read.category) {
    const exact = used.get(key(read.category)),
      group = GROUPS.find(([names]) => key(names[0]) === key(read.category));
    return { category: exact ?? (group ? mine(group[0]) : read.category), why: 'you said so' };
  }
  if (read.kind === 'income') {
    const past = fromHistory(w, 'income', read.description);
    if (past) return { category: past.category, why: 'how you filed it before' };
    return read.wages
      ? { category: mine(SALARY), why: 'a guess' }
      : { category: 'Income', why: 'a guess' };
  }
  const thing = read.item && starterGroup(read.item);
  if (thing) return { category: mine(thing.names), why: `a guess from “${thing.word}”` };
  const past = fromHistory(w, 'expense', read.description);
  if (past) return { category: past.category, why: 'how you filed it before' };
  const shop = starterGroup(read.description);
  if (shop) return { category: mine(shop.names), why: `a guess from “${read.description}”` };
  return { category: 'Uncategorized', why: 'not recognised' };
}

// ── Draft ─────────────────────────────────────────────────────────────────────
/** The account of the latest transaction the user added by hand, else the first one money is spent from. */
function usualAccount(w, accounts) {
  const open = new Map(accounts.map((a) => [a.id, a]));
  for (let i = w.entries.length - 1; i >= 0; i--) {
    const e = w.entries[i];
    if (!e.batchId && e.kind !== 'transfer' && open.has(e.accountId)) return open.get(e.accountId);
  }
  return accounts.find((a) => a.kind === 'checking') ?? accounts[0];
}
const PROBLEMS = {
  several: 'I heard more than one amount. Say one purchase at a time.',
  amount: 'I did not catch the amount.',
  description: 'I did not catch where or what it was for.',
  date: 'I am not sure which day you mean.',
  future: 'That day has not come yet. Use Recurring for upcoming bills.',
  transfer: 'That sounds like moving money between your own accounts. Use Move money for that.',
};

/**
 * A draft for approval. `problems` is empty when it can be saved as it stands; otherwise it holds one plain sentence
 * for each thing the user has to settle. `entry` is the input for domain record(), as far as it is known.
 */
export function draftEntry(w, sentence, today) {
  const accounts = w.accounts.filter(
    (a) => !a.archived && ['checking', 'savings', 'cash', 'credit-card'].includes(a.kind)
  );
  const pool = accounts.length ? accounts : w.accounts.filter((a) => !a.archived);
  const read = readSentence(sentence, today, pool);
  const problems = read.problems.map((p) => PROBLEMS[p]);
  const fits = (a) => !read.codes || read.codes.includes(a.currency);
  let account = read.account,
    accountWhy = 'you said so';
  if (read.severalAccounts) {
    problems.push(`More than one account matches “${read.severalAccounts}”. Pick one.`);
    accountWhy = 'not clear';
  } else if (!account) accountWhy = pool.length === 1 ? 'your only account' : 'a guess';
  if (!account) {
    const ok = pool.filter(fits);
    account = usualAccount(w, ok.length ? ok : pool);
  }
  if (account && !fits(account))
    problems.push(`${account.name} is in ${account.currency}, which is not the currency you said.`);
  let amountMinor;
  if (read.amount !== undefined && account)
    try {
      const places = CURRENCIES[account.currency],
        text = read.amount.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
      if ((text.split('.')[1] ?? '').length > places) throw new Error('digits');
      amountMinor = minor(text, account.currency);
      if (amountMinor <= 0) throw new Error('zero');
    } catch {
      amountMinor = undefined;
      problems.push(PROBLEMS.amount);
    }
  const { category, why } = pickCategory(w, read);
  return {
    entry: {
      accountId: account?.id,
      kind: read.kind,
      date: read.date,
      description: read.description,
      amountMinor,
      category,
      ...(read.item ? { note: read.item } : {}),
    },
    currency: account?.currency,
    accountName: account?.name,
    accountWhy,
    categoryWhy: why,
    amountText: read.amount ?? '',
    problems: [...new Set(problems)],
  };
}

/** What approving does to this month's budget for the category, or null when there is none. */
export function budgetEffect(w, { entry, currency }) {
  if (!entry.amountMinor || entry.kind === 'income') return null;
  const row = budgetRows(w, entry.date.slice(0, 7)).find(
    (b) => b.currency === currency && key(b.category) === key(entry.category)
  );
  if (!row) return null;
  const change = entry.kind === 'expense' ? -entry.amountMinor : entry.amountMinor;
  return { limit: row.limitMinor, before: row.remainingMinor, after: row.remainingMinor + change };
}

/** A transaction that may already be this purchase: same account and amount, near date, same merchant. */
export function alreadyThere(w, { entry }) {
  const delta = entry.kind === 'expense' ? -entry.amountMinor : entry.amountMinor;
  return w.entries.find(
    (e) =>
      e.accountId === entry.accountId &&
      e.deltaMinor === delta &&
      dayGap(e.date, entry.date) <= 3 &&
      sameName(entry.description, e.description)
  );
}
