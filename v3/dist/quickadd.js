import { CURRENCIES, budgetRows, dayGap, dayShift, minor } from './domain.js';
import { sameName } from './handmatch.js';

/**
 * Turns one spoken or typed sentence ("I spent $150 at Lowe's yesterday") into a draft transaction. Plain rules for
 * English, no model and no network. When an amount, a day or an account is not clear, the draft leaves it empty and
 * says so, rather than guess. Nothing is saved until the user approves the draft.
 */

// ── Starter categories ────────────────────────────────────────────────────────
// Each group: category names, best first (the first one the user already has is used), then the words that suggest it.
const GROUPS = [
  [
    ['Groceries', 'Food', 'Supermarket'],
    'groceries|grocery|supermarket|7 eleven|safeway|kroger|costco|sams club|trader joes|whole foods|aldi|lidl|publix|winco|fred meyer|albertsons|heb|wegmans|food lion|sprouts|meijer|instacart|tesco|sainsburys|asda|food',
  ],
  [
    ['Dining', 'Dining out', 'Restaurants', 'Eating out', 'Food'],
    'restaurant|diner|bakery|lunch|dinner|breakfast|brunch|pizza|takeout|take out|coffee|cafe|burger|taco|sushi|drink|beer|bar|starbucks|dunkin|mcdonalds|chipotle|subway|burger king|taco bell|wendys|chick fil a|panera|dominos|olive garden|chilis|dennys|ihop|panda express|jack in the box|in n out|five guys|tgi fridays|ruby tuesday|on the border|doordash|uber eats|grubhub',
  ],
  [
    ['Gas', 'Fuel', 'Transportation', 'Transport', 'Auto', 'Car'],
    'gas|gas station|fuel|petrol|diesel|filled up|shell|chevron|exxon|mobil|texaco|arco|sunoco|valero|circle k|76',
  ],
  [
    ['Transportation', 'Transport', 'Travel'],
    'uber|lyft|taxi|cab|bus|train|metro|parking|toll|ferry',
  ],
  [
    ['Auto', 'Car', 'Transportation', 'Transport'],
    'oil change|tire|car wash|mechanic|autozone|oreilly|napa|jiffy lube|car repair',
  ],
  [
    ['Home improvement', 'Home', 'House', 'Household'],
    'lowes|home depot|ace hardware|menards|true value|harbor freight|hardware|lumber|paint|tools|plumber|electrician',
  ],
  [
    ['Household', 'Home', 'House', 'Shopping'],
    'ikea|furniture|cleaning supplies|home goods|homegoods|wayfair',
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
  [['Pets', 'Pet care'], 'vet|petco|petsmart|chewy|dog food|cat food|pet food|groomer'],
  [['Personal care', 'Health'], 'haircut|barber|salon|nails|makeup'],
  [
    ['Shopping', 'Household'],
    'amazon|walmart|target|best buy|ebay|etsy|temu|tj maxx|marshalls|kohls|macys|old navy|barnes and noble|forever 21|under armour|dollar tree|dollar general|family dollar|dollar store|clothes|clothing|shoes|shirt|jacket|book',
  ],
  [
    ['Entertainment', 'Fun'],
    'movie|cinema|concert|ticket|game|steam|bowling|arcade|chuck e cheese|dave & busters|show',
  ],
  [
    ['Travel', 'Vacation'],
    'hotel|motel|motel 6|super 8|airbnb|flight|airline|plane ticket|rental car',
  ],
  [['Insurance'], 'insurance|geico|state farm|progressive'],
  [['Childcare', 'Kids'], 'daycare|babysitter|diapers'],
  [['Education'], 'tuition|textbook|school supplies|course'],
  [['Gifts', 'Giving'], 'gift|donation|donated|charity'],
];
/** Stores that sell everything: there, what was bought says more than where. */
const GENERAL = new Set(['Groceries', 'Shopping']);
const SALARY = ['Salary', 'Paycheck', 'Wages', 'Income'];

// ── Words ─────────────────────────────────────────────────────────────────────
const index = (words, from = 0, step = 1) =>
  Object.fromEntries(words.split(' ').map((word, i) => [word, from + i * step]));
const UNITS = index(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
);
const TENS = index('twenty thirty forty fifty sixty seventy eighty ninety', 20, 10);
const ORDINALS = index(
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth',
  1
);
const NUMBER_WORD = [...Object.keys(UNITS), ...Object.keys(TENS)].join('|');
const DAY = `\\d{1,2}(?:st|nd|rd|th)?|(?:twenty|thirty)[ -](?:${Object.keys(ORDINALS).slice(0, 9).join('|')})|thirtieth|${Object.keys(ORDINALS).join('|')}`;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const UNIT = 'dollars?|bucks?|euros?|pounds?|quid|yen|rupees?';
const MONEY_WORDS = [
  [/^(?:\$|dollar|buck)/, ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN']],
  [/^(?:€|euro)/, ['EUR']],
  [/^(?:£|pound|quid)/, ['GBP']],
  [/^(?:¥|yen)/, ['JPY', 'CNY']],
  [/^(?:₹|rupee)/, ['INR']],
];
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?|\.\d+`;

const plain = (s) =>
  s
    .toLocaleLowerCase('en-US')
    .replace(/['’.]/g, '')
    .replace(/[^\p{L}\p{N}&]+/gu, ' ')
    .trim();
const key = (s) => s.trim().toLocaleLowerCase('en-US');
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]?");
const cut = (text, m) => `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
const tidy = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;])/g, '$1')
    .replace(/^[\s,.!?;:-]+|[\s,.!?;:-]+$/g, '');

// ── Names that look like something else ───────────────────────────────────────
// "Forever 21" is not an amount and "Ruby Tuesday" is not a day, so these are set aside before anything is read.
const NAMES = [
  ['7-Eleven', '(?:7|seven)[\\s-]+(?:11|eleven)'],
  ['Five Guys', '(?:5|five) guys'],
  ['Forever 21', 'forever (?:21|twenty[\\s-]?one)'],
  ['Motel 6', 'motel (?:6|six)'],
  ['Super 8', 'super (?:8|eight)'],
  ['Pier 1', 'pier (?:1|one)'],
  ['Big 5', 'big (?:5|five)'],
  ['Century 21', 'century (?:21|twenty[\\s-]?one)'],
  ['99 Ranch', '(?:99|ninety[\\s-]?nine) ranch'],
  ['99 Cents Only', '(?:99|ninety[\\s-]?nine) cents? (?:only|store)(?: store)?'],
  ['Dollar Tree', 'dollar tree'],
  ['Dollar General', 'dollar general'],
  ['Family Dollar', 'family dollar'],
  ['Dollar store', 'dollar store'],
  ['Under Armour', 'under armou?r'],
  ['Ruby Tuesday', 'ruby tuesdays?'],
  ['TGI Fridays', "(?:tgi|t\\.g\\.i\\.) ?friday['’]?s?"],
  ['Black Friday', 'black friday'],
  ['On the Border', 'on the border'],
  ['Cash App', 'cash app'],
  ['In-N-Out', "in[\\s-]+(?:n|['’]n['’])[\\s-]+out|(?<=\\bat )in (?:and|&) out"],
  [
    '76',
    '(?<=\\bat )(?:76|seventy[\\s-]?six)(?!\\s*(?:[%:.,]?\\d|dollars?|bucks?|cents?|euros?|pounds?))',
  ],
];
const MARK = 'qzname';
const setAside = (text) =>
  NAMES.reduce(
    (t, [, pattern], i) =>
      t.replace(
        new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'giu'),
        MARK + String.fromCharCode(97 + i)
      ),
    text
  );
const putBack = (text) =>
  text.replace(
    new RegExp(`${MARK}([a-z])`, 'gi'),
    (whole, c) => NAMES[c.toLowerCase().charCodeAt(0) - 97]?.[0] ?? whole
  );
const CLOCK =
  /\b(?:(?:at|around|about|by) )?(?:\d{1,2}(?::\d\d)? ?[ap]\.?m\b\.?|\d{1,2} o['’]?clock|noon|midnight)|\b(?:at|around|by) \d{1,2}:\d\d(?!\d)/gi;

// ── Date ──────────────────────────────────────────────────────────────────────
const iso = (y, m, d) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? date.toISOString().slice(0, 10)
    : undefined;
};
const dayNumber = (word) => {
  const w = word.toLowerCase();
  if (/^\d/.test(w)) return parseInt(w, 10);
  if (w === 'thirtieth') return 30;
  const [tens, unit] = w.split(/[ -]/);
  return unit ? TENS[tens] + ORDINALS[unit] : ORDINALS[w];
};
/** The latest such day that is not after today. Five years back covers 29 February. */
function pastDay(month, day, today) {
  const year = Number(today.slice(0, 4));
  for (let y = year; y > year - 5; y--) {
    const found = iso(y, month, day);
    if (found && found <= today) return found;
  }
  return undefined;
}
/** @returns {{rest: string, date: string, problem?: 'date'|'future'}} */
function readDate(text, today) {
  let m;
  const find = (pattern) => (m = new RegExp(pattern, 'i').exec(text));
  const take = (date, problem) => ({ rest: cut(text, m), date: date ?? today, problem });
  const checked = (date) => take(date, !date ? 'date' : date > today ? 'future' : undefined);
  const weekday = WEEKDAYS.join('|');
  if (find(`\\b(?:tomorrow|next (?:week|month|year|${weekday}))\\b`)) return take(today, 'future');
  if (find('\\bthe day before yesterday\\b')) return take(dayShift(today, -2));
  if (find('\\b(?:yesterday(?: (?:morning|afternoon|evening|night))?|last night)\\b'))
    return take(dayShift(today, -1));
  if (find(`\\b(a|an|a couple(?: of)?|\\d{1,3}|${NUMBER_WORD}) (day|week)s? ago\\b`)) {
    const said = m[1].toLowerCase(),
      n = /^an?$/.test(said) ? 1 : /couple/.test(said) ? 2 : (UNITS[said] ?? TENS[said] ?? said);
    return take(dayShift(today, -Number(n) * (/^w/i.test(m[2]) ? 7 : 1)));
  }
  // Said, but not one day: asked, never taken as today.
  if (
    find(
      `\\b(?:a few (?:days|weeks) ago|the other (?:day|night|week)|(?:(?:over|on|during) )?(?:the|this|last|this past) (?:weekend|week|month|year)|(?:in|last|back in) (?:${MONTH})(?! \\d))\\b`
    )
  )
    return take(today, 'date');
  if (
    find(
      `\\b(on|last|this past|past|this) (${weekday})(?: (?:morning|afternoon|evening|night))?\\b`
    ) ||
    find(`()\\b(${weekday})(?: (?:morning|afternoon|evening|night))?(?=\\s*(?:$|[,.;!?]))`) ||
    find(`^()(${weekday})(?: (?:morning|afternoon|evening|night))?\\b`)
  ) {
    const now = new Date(today + 'T00:00:00Z').getUTCDay(),
      back = (now - WEEKDAYS.indexOf(m[2].toLowerCase()) + 7) % 7;
    return take(dayShift(today, -(back || (/last|past/i.test(m[1]) ? 7 : 0))));
  }
  const year = '(?:,? (20\\d\\d)\\b)?';
  const named = find(`\\b(?:on )?(?:the )?(${MONTH})\\.? (?:the )?(${DAY})\\b${year}`)
    ? [m[1], m[2], m[3]]
    : find(`\\b(?:on )?(?:the )?(${DAY}) (?:of )?(${MONTH})\\b${year}`)
      ? [m[2], m[1], m[3]]
      : undefined;
  if (named) {
    const month = MONTHS.indexOf(named[0].slice(0, 3).toLowerCase()) + 1,
      day = dayNumber(named[1]);
    return checked(named[2] ? iso(Number(named[2]), month, day) : pastDay(month, day, today));
  }
  if (find(`\\bon the (${DAY})(?! (?:${UNIT}|\\p{L}+ (?:street|floor)))\\b`)) {
    const day = dayNumber(m[1]);
    let y = Number(today.slice(0, 4)),
      month = Number(today.slice(5, 7));
    for (let i = 0; i < 12; i++) {
      const date = iso(y, month, day);
      if (date && date <= today) return take(date);
      if (--month === 0) [y, month] = [y - 1, 12];
    }
    return take(today, 'date');
  }
  if (find('\\b(?:on )?(20\\d\\d)-(\\d\\d)-(\\d\\d)\\b'))
    return checked(iso(Number(m[1]), Number(m[2]), Number(m[3])));
  if (find('(?<![\\d/$€£.])(?:on )?(\\d{1,2})/(\\d{1,2})(?:/(?:20)?(\\d\\d))?(?![\\d/])')) {
    // 12/30 can be read one way only; 3/4 is March or April depending on the country, so it is asked.
    const [a, b] = [Number(m[1]), Number(m[2])],
      [month, day] = a > 12 ? [b, a] : [a, b];
    if (a <= 12 && b <= 12 && a !== b) return take(today, 'date');
    return checked(m[3] ? iso(2000 + Number(m[3]), month, day) : pastDay(month, day, today));
  }
  if (
    find(
      `\\b(?:(?:an?|a couple(?: of)?|a few|half an?|\\d+|${NUMBER_WORD}) (?:minutes?|mins?|hours?|hrs?)(?: and a half)? ago|(?:earlier )?today|earlier|tonight|this (?:morning|afternoon|evening)|(?:just|right) now)\\b`
    )
  )
    return take(today);
  return { rest: text, date: today };
}

// ── Amount ────────────────────────────────────────────────────────────────────
const NUMBER_RUN = new RegExp(
  `(?<![\\w.,$€£¥₹:/#-])(?:a[\\s-]+(?=(?:hundred|thousand)\\b))?(?:${NUMBER_WORD}|hundred|thousand|\\d+(?![\\w.,:/%]))(?:[\\s-]+(?:and[\\s-]+)?(?:${NUMBER_WORD}|hundred|thousand|\\d+(?![\\w.,:/%])))*(?![\\w-])`,
  'gi'
);
/** The number a run of words makes, or undefined when they do not add up to one ("twelve fifty", "1 50"). */
function addUp(words) {
  let total = 0,
    part = 0,
    room = Infinity; // the next word must be smaller than this to add on
  for (const word of words) {
    if (word === 'and' || word === 'a') continue;
    if (word === 'thousand') {
      if (total) return undefined;
      total = (part || 1) * 1000;
      part = 0;
      room = 1000;
    } else if (word === 'hundred') {
      if (part >= 100) return undefined;
      part = (part || 1) * 100;
      room = 100;
    } else {
      const n = UNITS[word] ?? TENS[word] ?? Number(word);
      if (n >= room) return undefined;
      part += n;
      room = word in TENS ? 10 : 1;
    }
  }
  return total + part;
}
/**
 * "one hundred and fifty" → "150". A run that is not one number ("twelve fifty" could be 12.50 or 1,250) is joined
 * with "~" instead, so that no part of it can be taken for the amount.
 */
const digits = (text) =>
  text.replace(NUMBER_RUN, (run) => {
    const words = run.toLowerCase().split(/[\s-]+/);
    if (words.length === 1 && /^\d+$/.test(words[0])) return run;
    const sum = addUp(words);
    return sum === undefined ? run.split(/[\s-]+/).join('~') : String(sum);
  });
const LEAD = String.raw`(?:\b(?:for|of|about|around|roughly|almost|nearly|like|was|is|total|totaled|came to)[\s,]+)*`;
const AFTER_VERB =
  /\b(?:spent|spend|paid|pay|cost|costs|cost me|cost us|charged|charged me|dropped|blew|earned|received|got|made|refunded|it was)\s+$/i;
const scaled = (raw, scale) => {
  const text = raw.replace(/,/g, '').replace(/^\./, '0.');
  return scale
    ? String(Number((Number(text) * (/^h/i.test(scale) ? 100 : 1000)).toFixed(3)))
    : text;
};
const LINK_WORD =
  /^(?:for|on|at|from|to|in|with|by|and|or|plus|minus|less|not|no|then|but|the|a|an|my|about|around|like|maybe|wait|sorry|was|is|it|total)$/i;
/** Of a sentence with two purchases, the words of the first one; else all the words. */
const firstOf = (first, all) => (/\p{L}{3}/u.test(phrase(first)) ? first : all);
/**
 * The text without the numbers that may belong to the amount ("$20 plus 5 tip", "20, maybe 25"), or undefined when
 * there are none. A count ("3 shirts") and a number in a name ("iPhone 15", "Pier 39") are not in doubt.
 */
function withoutDoubt(rest) {
  let first;
  const all = rest.replace(
    /((?:^|\s)(\S+)\s+)?((?<![\w.,%#~/(-])[$€£¥₹]?\d[\d.,]*(?![\w%/-]))(?=(?:\s*(\S+))?)/g,
    (whole, lead, before = '', number, next = '', at) => {
      const after = next.replace(/[,.;!?]+$/, '');
      const unsure =
        /^(?:plus|minus|less|or|maybe|no|not|wait|sorry|to|between)$/i.test(before) ||
        /^(?:tips?|tax|taxes|shipping|fees?|off|discount|percent|or|plus)$/i.test(after) ||
        !(
          (/^\p{L}/u.test(before) && !before.endsWith(',') && !LINK_WORD.test(before)) ||
          (/^\p{L}/u.test(after) && !LINK_WORD.test(after))
        );
      if (!unsure) return whole;
      first ??= rest.slice(0, at) + (lead ?? '');
      return LINK_WORD.test(before) ? ' ' : `${lead ?? ''} `;
    }
  );
  return first === undefined ? undefined : firstOf(first, all);
}
/** @returns {{rest: string, amount?: string, codes?: string[], problem?: 'amount'|'several'|'each'|'plus'}} */
function readAmount(text) {
  const codes = (word) => MONEY_WORDS.find(([re]) => re.test(word.toLowerCase()))?.[1];
  /** What is left for the merchant and the note: without a run of numbers that made no sense. */
  const clean = (rest) => rest.replace(/[$€£¥₹]?\S*~\S*/g, ' ');
  const found = (rest, amount, word) => {
    const extra = /\bplus (?:a |the |\d\S* )?(?:tips?|tax|taxes|shipping|fees?)\b/i;
    if (extra.test(rest)) return { rest: clean(rest.replace(extra, ' ')), problem: 'plus' };
    const kept = withoutDoubt(rest);
    return kept === undefined
      ? { rest: clean(rest), amount, codes: word && codes(word) }
      : { rest: clean(kept), problem: 'several' };
  };
  if (/\b(?:each|apiece)\b/i.test(text))
    return {
      rest: clean(
        text.replace(
          new RegExp(`[$€£¥₹]?\\s*(?:${NUMBER})?(?: (?:${UNIT}|cents?))? (?:each|apiece)\\b`, 'gi'),
          ' '
        )
      ),
      problem: 'each',
    };
  // "1,50" and "1:50" could be 1.50 or 150, as in the rest of the app.
  if (/\d[,:]\d{1,2}(?!\d)/.test(text))
    return { rest: clean(text.replace(/\S*\d[,:]\d{1,2}(?!\d)\S*/g, ' ')), problem: 'amount' };
  text = text.replace(
    /\b(?:a|one) (dollar|buck|euro|pound|quid)(?=\s*(?:$|[,.;!?]|\d|and \d|(?:at|on|for|from|to|in|with)\b))/gi,
    '1 $1'
  );
  let m = new RegExp(
    `${LEAD}(?<![\\w.,~$€£])(\\d+) (dollars?|bucks?|euros?|pounds?|quid)(?:,? and|,)? (?:(\\d{1,2}) (?:cents?|pence)|(\\d\\d)(?=\\s*(?:$|[,.;!?]|(?:at|on|for|from|to|in|with|and)\\b)))(?!\\w)`,
    'i'
  ).exec(text);
  if (m) return found(cut(text, m), `${m[1]}.${(m[3] ?? m[4]).padStart(2, '0')}`, m[2]);
  const hits = [
    ...text.matchAll(
      new RegExp(
        `${LEAD}(?:(?<![\\d.,])([$€£¥₹])\\s*(${NUMBER})(?:\\s*(k|hundred|thousand|m|million|billion)\\b)?(?: (?:${UNIT})\\b)?|(?<![\\w.,~$€£¥₹-])(${NUMBER})(?:\\s*(k|hundred|thousand|m|million|billion))? ?(${UNIT}|cents?|€|£)(?!\\w))`,
        'gi'
      )
    ),
  ];
  if (hits.length > 1) {
    // Two purchases in one sentence: the first one's words are kept, and the amount is asked.
    const all = hits.reduceRight((rest, hit) => cut(rest, hit), text);
    return {
      rest: clean(firstOf(cut(text.slice(0, hits[1].index), hits[0]), all)),
      problem: 'several',
    };
  }
  /** A number right behind the amount ("$1 50") means the amount was not understood. */
  const LOOSE = /^(?:[\s~]*\d[\d.,]*|\.\d+|~\S*)/;
  const loose = (hit) => LOOSE.test(text.slice(hit.index + hit[0].length));
  const without = (hit) =>
    text.slice(0, hit.index) + ' ' + text.slice(hit.index + hit[0].length).replace(LOOSE, ' ');
  if (hits.length) {
    m = hits[0];
    const scale = m[3] ?? m[5],
      word = m[1] ?? m[6],
      unclear = { rest: clean(without(m)), problem: 'amount' };
    if (/^[mb]/i.test(scale) || loose(m)) return unclear;
    let amount = scaled(m[2] ?? m[4], scale);
    if (/^cent/i.test(word)) {
      if (!/^\d{1,2}$/.test(amount)) return unclear;
      amount = `0.${amount.padStart(2, '0')}`;
    }
    return found(cut(text, m), amount, word);
  }
  // No currency was said: a bare number, but not one that is part of a word, a share ("20%") or a count.
  const bare = [
    ...text.matchAll(
      new RegExp(
        `${LEAD}(?<![\\w.,~#:/-])(${NUMBER})(?:\\s*(k|hundred|thousand)(?!\\w))?(?![\\w~%:/-]|\\.\\d| percent\\b)`,
        'gi'
      )
    ),
  ];
  // Of several numbers, the one said as a price ("for 40", "spent 40"), else the one that counts nothing ("2 shirts 40").
  const ends = (b) =>
      /^\s*(?:$|[,.;!?]|(?:at|on|from|for|with)\b)/i.test(text.slice(b.index + b[0].length)),
    price = bare.filter(
      (b) => (/^for\s/i.test(b[0]) && ends(b)) || AFTER_VERB.test(text.slice(0, b.index))
    ),
    last = bare.filter(ends);
  const chosen = bare.length < 2 ? bare : price.length ? price : last;
  if (chosen.length !== 1)
    return { rest: clean(text), problem: bare.length > 1 ? 'several' : 'amount' };
  if (loose(chosen[0])) return { rest: clean(without(chosen[0])), problem: 'amount' };
  return found(cut(text, chosen[0]), scaled(chosen[0][1], chosen[0][2]));
}

// ── Account ───────────────────────────────────────────────────────────────────
const CARD = 'visa|mastercard|amex|american express|discover';
const KIND_WORDS = {
  checking: 'checking|debit card|debit|card',
  savings: 'savings',
  cash: 'cash',
  'credit-card': `credit card|credit|card|${CARD}`,
};
const NOT_A_NAME = new Set('account card bank credit debit my the sample'.split(' '));
/** "My Amex" is not the card named "Visa Rewards", but may be the one named "Blue card". */
const otherBrand = (a, word) => {
  const brands = CARD.split('|');
  return (
    brands.includes(word) &&
    !key(a.name).includes(word) &&
    brands.some((brand) => key(a.name).includes(brand))
  );
};
const USING = '(?:on|with|using|from|to|into|in|by|via)';
/**
 * The account a sentence names ("on my Visa", "from checking", "paid cash"). `several` holds the accounts when the
 * words fit more than one; `said` alone means there is no such account.
 */
function readAccount(text, accounts) {
  const end = '(?: (?:card|account))*(?![\\p{L}\\p{N}])';
  const look = (tries) => {
    let best;
    for (const [said, pattern, a] of tries) {
      const m = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}${end}`, 'iu').exec(text);
      if (!m) continue;
      if (!best || said.length > best.said.length) best = { said, m, found: new Set([a]) };
      else if (key(said) === key(best.said)) best.found.add(a);
    }
    return best;
  };
  const asHeard = ({ said, m }) => new RegExp(escaped(said), 'i').exec(m[0])?.[0] ?? said;
  const byName = accounts.flatMap((a) => {
    const name = a.name.trim();
    return [
      [name, `${USING} (?:my |the )?${escaped(name)}`, a],
      ...name
        .split(/[^\p{L}\p{N}'’]+/u)
        .filter((word) => word.length >= 3 && !NOT_A_NAME.has(word.toLowerCase()))
        .map((word) => [
          word,
          `${USING} (?:(?:my|the) ${escaped(word)}|${escaped(word)}(?= (?:card|account)))`,
          a,
        ]),
    ];
  });
  const kindPattern = (word) =>
    `(?:${USING} (?:my |the |a )?|(?<=\\b(?:paid|pay) )(?=cash))${word}(?! (?:back|app|register)\\b)`;
  const byKind = accounts.flatMap((a) =>
    (KIND_WORDS[a.kind]?.split('|') ?? [])
      .filter((word) => !otherBrand(a, word))
      .map((word) => [word, kindPattern(word), a])
  );
  const best = look(byName) ?? look(byKind);
  if (best) {
    // Two checking accounts: the one with "checking" in its name is meant by "from checking".
    const named = [...best.found].filter((a) => key(a.name).includes(key(best.said)));
    const several = named.length ? named : [...best.found];
    return {
      rest: cut(text, best.m),
      said: asHeard(best),
      how: best.m[0].split(' ')[0].toLowerCase(),
      ...(several.length === 1 ? { account: several[0] } : { several }),
    };
  }
  // Named, but there is no such account here.
  const other = look([
    ...[...new Set(Object.values(KIND_WORDS).join('|').split('|'))].map((word) => [
      word,
      kindPattern(word),
      undefined,
    ]),
  ]);
  if (other) return { rest: cut(text, other.m), said: asHeard(other) };
  const named =
    /\b(?:on|with|using) (?:my|the) ([\p{L}\p{N}'’& -]{2,30}?) (?:card|account)\b/iu.exec(text);
  return named ? { rest: cut(text, named), said: named[1] } : { rest: text };
}

// ── What and where ────────────────────────────────────────────────────────────
const any = (words) => words.replaceAll(', ', '|');
const DID = any(
  'spent, spend, paid, pay, bought, buy, got, get, had, ordered, grabbed, purchased, picked up, dropped, blew, put, gave, sent, lent, loaned, venmoed, venmo’d, zelled, charged, cost, costs'
);
const LEADING = new RegExp(
  `^(?:${DID}|${any(
    "hey, hi, hello, ok, okay, so, and, then, well, just, like, please, now, of course, i, we, ive, i['’]ve, i['’]m, have, has, it, that, this, there, me, my, our, was, were, is, went, stopped, earned, received, receive, made, a payment, payment, returned, refunded, refund, back, add, subtract, deduct, take, minus, log, record, track, new, the, a, an, some, for, on, at, by, from, to, of, off, in, with, much, plus, no, nope, wait, sorry, maybe"
  )})(?![\\p{L}\\p{N}'’]|-\\p{L})[\\s,]*`,
  'iu'
);
// Not "buy" or "pay": Best Buy and Apple Pay end with them.
const DONE = any(
  'put, charge, charged, paid, spent, bought, got, cost, costs, add, log, record, take, file'
);
const TRAILING = new RegExp(
  `(?:^|\\s)(?:${any(
    'for, on, at, from, to, of, in, by, with, and, or, then, please, thanks, thank you, of course, it, me, us, there, here, was, were, is, came, came to, ran, set me back, total, a total'
  )}|(?:and |then )?(?:${DONE})(?: (?:it|that|this))?)$`,
  'i'
);
const EMPTY_ITEM = new RegExp(
  `^(?:${any(
    'this much, that much, much, much money, so much money, a lot, lots, change, money, cash, stuff, thing, things, something, total, purchase, bill, amount, expense, transaction, paid, paycheck, salary, income, refund, deposit, deposited, sold, payment'
  )})$`,
  'i'
);
function phrase(raw) {
  let s = tidy(raw);
  for (const edge of [LEADING, TRAILING])
    for (let next; (next = tidy(s.replace(edge, ''))) !== s;) s = next;
  return s;
}
const SMALL = new Set('a an and at by for from in of on or the to with'.split(' '));
/** "lowe's" → "Lowe's", "jack in the box" → "Jack in the Box". A word that has capitals keeps them ("iPhone"). */
const titled = (s, all) =>
  s.replace(/[^\s-]+/gu, (word, i) =>
    /\p{Lu}/u.test(word) || word.startsWith(MARK) || (i && (!all || SMALL.has(word)))
      ? word
      : word.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase('en-US'))
  );
const SOMEWHERE =
  /^(?:work|home|school|office|store|mall|airport|park|beach|hospital|house|shop)$/i;
const RIDE = /^(?:uber|lyft|taxi|cab|bus|train|flight|ferry|plane)\b/i;
const ONLINE =
  'on (?=(?:amazon|ebay|etsy|temu|steam|doordash|uber eats|grubhub|instacart|airbnb|expedia|ticketmaster)\\b)';
/** Splits "groceries at Safeway for the week" into the merchant and what was bought. */
function whereAndWhat(text, toOrBy) {
  const at = new RegExp(`(?:^|\\s)(?:(?:at|from|@${toOrBy})\\s+|${ONLINE})(.+)$`, 'i').exec(text);
  const before = phrase(at ? text.slice(0, at.index) : text);
  const split = (s) =>
    /^(.+?)(?:(?<!\b(?:[a-z]|st|dr|mr|mrs|ms|jr|no))[.;!?]+\s+|,\s+|\s+(?=(?:for|on|with|because|since|after|before|while|when|during)\s|(?:and|then|where) (?:(?:i|we) )?(?:spent|bought|got|paid|picked up|grabbed|ordered|had)\b))(.+)$/i.exec(
      s
    );
  const item = (s) => {
    const said = /^(?:with|because|since|after|before|while|when|during)\s/i.test(s)
      ? tidy(s)
      : phrase(s);
    return EMPTY_ITEM.test(said) ? '' : said;
  };
  if (!at || RIDE.test(before)) {
    const whole = phrase(text),
      parts = split(whole);
    return parts ? { name: phrase(parts[1]), note: item(parts[2]) } : { name: whole, note: '' };
  }
  const parts = split(at[1]),
    place = phrase(parts ? parts[1] : at[1]),
    what = (parts && item(parts[2])) || item(before);
  return SOMEWHERE.test(place) && what
    ? { name: what, note: `At ${place.toLowerCase()}` }
    : { name: titled(place, true), note: what };
}

// ── The sentence ──────────────────────────────────────────────────────────────
const COMMAND =
  '(?:(?:and|then|so|now|please|can you|could you|go ahead and|just)\\s+)*(?:add|subtract|take|deduct|log|record|track|put|count|save|enter|file)\\s+(?:it|that|this)';
// A category name, without crossing into the next part of the sentence.
const SAID =
  "((?!(?:my|the|our|it|that|this)\\b)\\p{L}(?:(?!\\s(?:to|from|in|into|at|on|for|under)\\s)[\\p{L}\\p{N}&'’/ -]){0,60}?)";
const STOP = '(?=\\s*(?:$|[,.;!?]|(?:and|or|then|please|on|from|with|yesterday|today)\\b))';
const MINE = '(?:my |the |our )?';
const ANY_CATEGORY =
  /^(?:the )?(?:correct|right|proper|appropriate|usual|same|normal|best|whatever)(?: (?:one|place|spot|thing))?$/i;
/** Takes out the instructions around a purchase ("add it to my budget") and the category they may name. */
function readCategory(text, accounts) {
  const gone = (pattern) => (text = text.replace(new RegExp(pattern, 'giu'), ' '));
  gone(`\\bor\\s+(?:add|subtract)(?:\\s+(?:it|that|this))?\\b`);
  gone(
    `,?\\s*\\b${COMMAND}\\s+(?:to|from|off|off of|out of|in|into|on|against|towards?)\\s+${MINE}(?:monthly |weekly )?budget\\b`
  );
  let category;
  for (const pattern of [
    `,?\\s*\\b${COMMAND}\\s+(?:to|under|in|into|as|towards?)\\s+${MINE}${SAID}(?:\\s+(?:category|budget|sector|section|bucket))?${STOP}`,
    `,?\\s*\\b(?:in|into|under|for|from|to|as|out of|against)\\s+${MINE}${SAID}\\s+(?:category|budget|sector)\\b`,
    `,?\\s*\\b(?:the |as )?category(?: is|:)?\\s+${MINE}${SAID}${STOP}`,
    `,?\\s*\\bunder\\s+${MINE}${SAID}${STOP}`,
  ]) {
    const m = new RegExp(pattern, 'iu').exec(text);
    if (!m) continue;
    // "put it in savings" names an account, not a category.
    if (readAccount(`on my ${m[1]}`, accounts).said) continue;
    if (!ANY_CATEGORY.test(tidy(m[1]))) category ??= titled(putBack(tidy(m[1])));
    text = cut(text, m);
  }
  gone(`,?\\s*\\b${COMMAND}(?=\\s*(?:$|[,.;!?]|(?:or|and|then)\\b))`);
  gone('\\b(?:to|from|in|against|out of|off)\\s+(?:my|the|our)\\s+(?:monthly |weekly )?budget\\b');
  return { rest: text, category };
}

/** The parts of one sentence. It knows the user's accounts, and nothing else about the ledger. */
export function readSentence(sentence, today, accounts) {
  const problems = [];
  let text = setAside(sentence.normalize('NFKC').replace(/\s+/g, ' ').trim()).replace(
    /\b(?:um+|uh+|erm*|hmm+|you know|i mean|i think|i guess|i believe|of course|basically|actually|literally)\b,?/gi,
    ' '
  );
  const limit =
    /\b(?:add|raise|increase|lower|reduce|set|change|bump)\b(?!\s+(?:it|that|this)\b).*\bbudget\b/i.test(
      text
    ) && !/\b(?:spent|paid|bought|cost|charged|at|from)\b/i.test(text);
  const filed = readCategory(text, accounts);
  const day = readDate(filed.rest, today);
  if (day.problem) problems.push(day.problem);
  const said = digits(day.rest.replace(CLOCK, ' ')).replace(CLOCK, ' ');
  const sum = readAmount(said);
  if (sum.problem) problems.push(sum.problem);
  text = tidy(sum.rest);

  const amount = `(?:(?:about|around|like|roughly) )*[$€£¥₹]?\\s*\\d[\\d.,]*(?: (?:${UNIT}|cents?))?`;
  const has = (pattern) => new RegExp(pattern, 'i').test(said);
  // Who the money went to: a debt paid back and a return reduce spending, the rest coming in is income.
  const GIVEN = "(?:paid|gave|sent|venmoed|venmo[’']d|zelled|cash ?apped|wired)";
  const spent =
    has('\\b(?:spent|spend|bought|buy|cost|costs|ordered|purchased)\\b') ||
    (has('\\bpaid\\b') &&
      !has('\\b(?:got|get|getting|was|were|been) paid\\b') &&
      !has('\\bpaid (?:me|us)\\b'));
  const back =
    has(`\\b${GIVEN} (?:me|us) (?:${amount} )?back\\b`) ||
    has(`\\b(?:got|was|were|been) paid (?:${amount} )?back\\b`);
  const refund =
    back ||
    (!has('\\btax (?:refund|return)\\b') &&
      has('\\b(?:refund(?:ed)?|returned|reimbursed?|money back)\\b')) ||
    (!spent && has('\\bcash ?back\\b')) ||
    has(`\\bgot ${amount} back\\b`);
  const wages = !spent && has('\\b(?:got paid|paycheck|payday|salary|wages|bonus)\\b');
  const income =
    !refund &&
    !spent &&
    (wages ||
      has(`\\b${GIVEN} (?:me|us)\\b`) ||
      has(
        '\\b(?:earned|earn|received|deposited|direct deposit|deposit from|sold|won|found|income|dividends?|tax (?:refund|return))\\b'
      ) ||
      has(`\\bgot ${amount} (?:\\S+ )?from\\b`) ||
      has(`\\bmade ${amount}`));

  const cards = accounts.filter((a) => a.kind === 'credit-card');
  const from = readAccount(text, accounts);
  const bill =
    /\b(?:paid|pay|paying|payment (?:to|on|for))(?: (?:off|down))?\s+(?:my |the |our )?([\p{L}\p{N}'’& -]+?)(?: (?:card|bill|balance|payment|off|down))*$/iu.exec(
      tidy(from.rest)
    );
  const paidCard =
    cards.length > 0 &&
    ((bill && readAccount(`on my ${bill[1]}`, cards).account) ||
      /\bcredit card (?:payment|bill)\b/i.test(text) ||
      (bill && /^(?:credit )?cards?$/i.test(bill[1])));
  // "paid 300 to my Visa", "put 50 into savings": money that stays the user's own.
  const ownAccount =
    !income &&
    !refund &&
    /^(?:to|into)$/.test(from.how) &&
    ['credit-card', 'savings'].includes(from.account?.kind);
  const moving =
    paidCard ||
    ownAccount ||
    has('\\btransferr?(?:ed|ing)?\\b') ||
    has(`\\bmoved? (?:${amount}|(?:some )?money)`) ||
    has(`\\bput ${amount} (?:in|into) (?:my |the )?savings\\b`) ||
    (has(
      '\\bwithdrew\\b|\\bwithdrawal\\b|\\btook out\\b.*\\b(?:atm|cash)\\b|\\bfrom (?:the|an) atm\\b'
    ) &&
      !has('\\bfee\\b'));
  if (moving) problems.push('transfer');
  else if (limit) problems.push('limit');

  text = tidy(from.rest);
  const giver = new RegExp(`^(.{1,40}?)\\s+${GIVEN}\\s+(?:me|us)\\b(.*)$`, 'i').exec(text);
  let { name, note } =
    giver && (income || back)
      ? { name: titled(phrase(giver[1]), true), note: phrase(giver[2]) }
      : whereAndWhat(
          refund ? text.replace(/\bmoney back\b|\bback\b/gi, ' ') : text,
          (has('\\b(?:paid|pay|payment|gave|sent|donated?|returned)\\b') ? '|to' : '') +
            (back ? '|by' : '')
        );
  if (EMPTY_ITEM.test(name) && !(income && /^(?:paycheck|salary)$/i.test(name)))
    [name, note] = [note, '']; // "a deposit of 500 on the apartment"
  if (!name && refund && /\bcash ?back\b/i.test(said)) name = 'Cash back';
  const known = /\p{L}/u.test(name);
  if (!known && !income) problems.push('description');
  return {
    kind: refund ? 'refund' : income ? 'income' : 'expense',
    amount: sum.amount,
    codes: sum.codes,
    date: day.date,
    description: (known
      ? titled(putBack(name))
      : income
        ? wages
          ? 'Paycheck'
          : 'Income'
        : ''
    ).slice(0, 200),
    note: titled(putBack(note)).slice(0, 200),
    category: filed.category,
    wages,
    account: from.account,
    accounts: from.several,
    accountSaid: from.said,
    moving: moving ? moneyMove(said, accounts, paidCard) : undefined,
    problems: [...new Set(problems)],
  };
}
/** The two accounts of "200 from checking to savings", as far as they were named. */
function moneyMove(said, accounts, paidCard) {
  const one = (pattern) => {
    const m = new RegExp(pattern, 'i').exec(said);
    return m ? readAccount(`on my ${tidy(m[1])}`, accounts).account?.id : undefined;
  };
  const only = (kind) => {
    const fit = accounts.filter((a) => a.kind === kind);
    return fit.length === 1 ? fit[0].id : undefined;
  };
  const from = one('\\bfrom (?:my |the )?(.+?)(?= (?:to|into|in) |$)');
  const to = paidCard
    ? (paidCard.id ?? only('credit-card'))
    : (one('\\b(?:to|into|in) (?:my |the )?(.+?)(?= from |$)') ??
      (/\b(?:withdrew|withdrawal|atm)\b/i.test(said) ? only('cash') : undefined));
  return { from: from === to ? undefined : from, to };
}

// ── Category ──────────────────────────────────────────────────────────────────
function starterGroup(text) {
  const padded = ` ${plain(text)} `;
  let best;
  for (const [names, words] of GROUPS)
    for (const word of words.split('|'))
      if (
        (padded.includes(` ${word} `) || padded.includes(` ${word}s `)) &&
        word.length > (best?.word.length ?? 0)
      )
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
  const shop = starterGroup(read.description),
    thing = starterGroup(read.note),
    past = fromHistory(w, 'expense', read.description);
  const guess = (group, from) => ({ category: mine(group.names), why: `a guess from “${from}”` });
  // At a store that sells everything, the thing bought decides: a gift from Target, gas at Costco. Coffee or beer from
  // a supermarket is still groceries.
  if (
    thing &&
    (shop ? GENERAL.has(shop.names[0]) : !past) &&
    !(
      shop?.names[0] === 'Groceries' &&
      thing.names[0] === 'Dining' &&
      !/^(?:lunch|dinner|breakfast|brunch|take ?out)$/.test(thing.word)
    )
  )
    return guess(thing, read.note);
  if (past) return { category: past.category, why: 'how you filed it before' };
  if (shop) return guess(shop, read.description);
  return { category: 'Uncategorized', why: 'not recognised' };
}

// ── Draft ─────────────────────────────────────────────────────────────────────
/** The account of the latest transaction the user added by hand, else the one money is usually spent from. */
function usualAccount(w, accounts) {
  const open = new Map(accounts.map((a) => [a.id, a]));
  for (let i = w.entries.length - 1; i >= 0; i--) {
    const e = w.entries[i];
    if (!e.batchId && e.kind !== 'transfer' && open.has(e.accountId))
      return { account: open.get(e.accountId), why: 'same as your last one' };
  }
  return { account: accounts.find((a) => a.kind === 'checking') ?? accounts[0], why: 'a guess' };
}
/** What is unclear: the sentence shown, the field left empty for it, and the page that fits better, if any. */
const PROBLEMS = {
  several: {
    text: 'I heard more than one amount. Enter the total, or say one purchase at a time.',
    field: 'amount',
  },
  each: { text: 'I heard a price for each. Enter the total.', field: 'amount' },
  plus: { text: 'I heard a price plus something more. Enter the total.', field: 'amount' },
  amount: { text: 'I did not catch the amount.', field: 'amount' },
  description: { text: 'I did not catch where or what it was for.', field: 'description' },
  date: { text: 'I am not sure which day you mean.', field: 'date' },
  future: {
    text: 'That day has not come yet. Use Recurring for bills that are still to come.',
    field: 'date',
  },
  transfer: {
    text: 'That sounds like moving money between your own accounts, which is not spending.',
    go: 'transfer',
  },
  limit: { text: 'That sounds like changing a budget, not a purchase.', go: 'budget' },
};

/**
 * A draft for the user to approve, edit or deny. `entry` is the input for domain record(); a field that is not clear
 * is undefined there, and `problems` says why. `go` is set when the sentence is not a purchase at all.
 *
 * @returns {{heard: string, entry: object, currency?: string, why: {account: string, category: string},
 *   problems: {text: string, field?: string}[], go?: 'transfer'|'budget', move?: {from?: string, to?: string}}}
 */
export function draftEntry(w, sentence, today) {
  const open = w.accounts.filter((a) => !a.archived),
    daily = open.filter((a) => a.kind in KIND_WORDS),
    pool = daily.length ? daily : open;
  const read = readSentence(sentence, today, pool);
  const problems = read.problems.map((p) => PROBLEMS[p]);
  const go = problems.find((p) => p.go);
  const fits = (a) => !read.codes || read.codes.includes(a.currency);
  const said = read.accountSaid && putBack(read.accountSaid);
  let account = read.account,
    why = 'you said so';
  if (!account) {
    const inCurrency = pool.filter(fits),
      among = read.accounts ?? pool,
      choice = among.filter(fits);
    ({ account, why } = usualAccount(w, choice.length ? choice : among));
    if (pool.length === 1) why = 'your only account';
    else if (read.codes && inCurrency.length === 1) why = `your only ${account.currency} account`;
    // "My card" with several cards is the one used last; with none used yet, it is asked.
    const unclear = said && why === 'a guess';
    if (said && !read.accounts) {
      problems.push({
        text: `You said “${said}”, but there is no such account here. Pick the one it belongs to.`,
        field: 'account',
      });
    } else if (unclear)
      problems.push({ text: `More than one account fits “${said}”. Pick one.`, field: 'account' });
    else if (!inCurrency.length)
      problems.push({
        text: 'None of your accounts is in the currency you said. Pick one and check the amount.',
        field: 'account',
      });
  } else if (!fits(account))
    problems.push({
      text: `${account.name} is in ${account.currency}, which is not the currency you said.`,
      field: 'account',
    });
  let amountMinor;
  if (read.amount !== undefined && account)
    try {
      // "1.250" can be 1.25 or 1,250, so too many decimals are asked, never cut off.
      if ((read.amount.split('.')[1] ?? '').length > CURRENCIES[account.currency])
        throw new Error();
      amountMinor = minor(read.amount, account.currency);
      if (amountMinor <= 0) throw new Error();
    } catch {
      amountMinor = undefined;
      problems.push(PROBLEMS.amount);
    }
  const empty = new Set(problems.map((p) => p.field));
  const { category, why: categoryWhy } = pickCategory(w, read);
  return {
    heard: sentence.trim(),
    entry: {
      accountId: empty.has('account') ? undefined : account?.id,
      kind: read.kind,
      date: empty.has('date') ? undefined : read.date,
      description: read.description,
      amountMinor: empty.has('amount') ? undefined : amountMinor,
      category,
      ...(read.note ? { note: read.note } : {}),
    },
    currency: account?.currency,
    why: { account: why, category: categoryWhy },
    problems: go ? [go] : [...new Set(problems)],
    ...(go ? { go: go.go, move: read.moving } : {}),
  };
}

/** What saving the entry does to its month's budget for the category, or null when there is no such budget. */
export function budgetEffect(w, entry, currency) {
  if (!entry.date || entry.kind === 'income') return null;
  const row = budgetRows(w, entry.date.slice(0, 7)).find(
    (b) => b.currency === currency && key(b.category) === key(entry.category)
  );
  if (!row) return null;
  const before = row.remainingMinor,
    change = entry.kind === 'expense' ? -entry.amountMinor : entry.amountMinor;
  return { category: row.category, before, after: entry.amountMinor ? before + change : undefined };
}

/** A transaction that may already be this purchase: same account and amount, near date, same merchant. */
export function alreadyThere(w, entry) {
  if (!entry.amountMinor || !entry.date || !entry.description) return undefined;
  const delta = entry.kind === 'expense' ? -entry.amountMinor : entry.amountMinor;
  return w.entries.find(
    (e) =>
      e.accountId === entry.accountId &&
      e.deltaMinor === delta &&
      dayGap(e.date, entry.date) <= 3 &&
      sameName(entry.description, e.description)
  );
}
