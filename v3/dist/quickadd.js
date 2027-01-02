import { CURRENCIES, budgetRows, dayGap, dayShift, liability, minor } from './domain.js';
import { sameName } from './handmatch.js';
import { GROUPS, listed, notCounted, starterGroup } from './starter.js';

/**
 * Turns one spoken or typed sentence ("I spent $150 at Lowe's yesterday") into a draft transaction. Plain rules for
 * English, no model and no network. When an amount, a day or an account is not clear, the draft leaves it empty and
 * says so, rather than guess. Nothing is saved until the user approves the draft.
 */

/** Places that sell all sorts of things: there, what was bought says more than where. */
const GENERAL = new Set(['Groceries', 'Shopping', 'Clothing', 'Gas', 'Health']);
/** What comes on top of a price. At a known shop it does not say what was bought: "60 at Target before tax". */
const ON_TOP = new Set(['Taxes', 'Shipping', 'Fees']);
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
/** A day of the month on its own: "the 5th", not "the 5 dollar menu". */
const NTH = `\\d{1,2}(?:st|nd|rd|th)|(?:twenty|thirty)[ -](?:${Object.keys(ORDINALS).slice(0, 9).join('|')})|thirtieth`;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const COUNTRY =
  '(?:us|u\\.s\\.|american|canadian|australian|aussie|new zealand|singapore|hong kong|mexican|british|swiss|korean|chinese|japanese|indian|brazilian)';
const UNIT = `(?:${COUNTRY} )?(?:dollars?|bucks?|euros?|pounds?(?! of [a-z])|quid|yen|rupees?|pesos?|won|francs?|reais|kroner|kronor|krona|krone|zloty|zlotys|rand|yuan|rmb|dinars?|rials?|baht|shekels?|lira|rubles?|dirhams?|${Object.keys(CURRENCIES).join('|')})`;
// A word that no list holds belongs to none of the user's accounts, and is asked.
const MONEY_WORDS = [
  [/^(?:us|u\.s\.|american) /, ['USD']],
  [/^canadian /, ['CAD']],
  [/^(?:australian|aussie) /, ['AUD']],
  [/^new zealand /, ['NZD']],
  [/^singapore /, ['SGD']],
  [/^hong kong /, ['HKD']],
  [/^(?:\$|dollar|buck)/, ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN']],
  [/^(?:€|euro)/, ['EUR']],
  [/^(?:£|(?:british )?pound|quid)/, ['GBP']],
  [/^(?:¥|(?:japanese )?yen)/, ['JPY', 'CNY']],
  [/^(?:₹|(?:indian )?rupee)/, ['INR']],
  [/^mexican peso/, ['MXN']],
  [/^peso/, ['MXN', 'CLP']],
  [/^(?:korean )?won/, ['KRW']],
  [/^(?:swiss )?franc/, ['CHF']],
  [/^(?:brazilian )?reais/, ['BRL']],
  [/^kron/, ['SEK', 'NOK', 'DKK']],
  [/^zloty/, ['PLN']],
  [/^rand/, ['ZAR']],
  [/^(?:(?:chinese )?yuan|rmb)/, ['CNY']],
  [/^dinar/, ['KWD', 'BHD', 'JOD', 'TND']],
  [/^rial/, ['OMR']],
];
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?|\.\d+`;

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
const PAID_AT = '(?<=(?:^|\\b(?:at|from|paid|to) )(?:the )?)';
const NOT_MONEY = '(?!\\s*(?:dollars?|bucks?|cents?|euros?|pounds?|percent|%))';
const NAMES = [
  ['7-Eleven', '(?:7|seven)[\\s-]+(?:11|eleven)'],
  ['Century 21', 'century (?:21|twenty[\\s-]?one)'],
  ['99 Cents Only', '(?:99|ninety[\\s-]?nine) cents? (?:only|store)(?: store)?'],
  ['Dollar Tree', 'dollar tree'],
  ['Dollar General', 'dollar general'],
  ['Family Dollar', 'family dollar'],
  ['Dollar store', 'dollar store'],
  ['Under Armour', 'under armou?r'],
  ['Ruby Tuesday', 'ruby tuesdays?'],
  ['TGI Fridays', "(?:tgi|t\\.g\\.i\\.) ?friday['’]?s?"],
  ['Tuesday Morning', `${PAID_AT}tuesday morning`],
  ['Black Friday', 'black friday'],
  ['March of Dimes', 'march of dimes'],
  ['On the Border', 'on the border'],
  ['On the Run', `${PAID_AT}on the run`],
  ['Dash In', `${PAID_AT}dash in`],
  ['Take 5', `${PAID_AT}take (?:5|five)(?! (?:off|from|out|percent))${NOT_MONEY}`],
  ['Cash App', 'cash app'],
  ['HelloFresh', 'hello ?fresh'],
  ['Cost Plus', 'cost plus'],
  ['Pick ’n Save', "pick ['’]?n['’]? save"],
  ['Ten Thousand Villages', '(?:10,?000|ten thousand) villages'],
  ['24/7', '(?<!\\bon )24/7'],
  ['In-N-Out', "in[\\s-]+(?:n|['’]n['’])[\\s-]+out|(?<=\\bat )in (?:and|&) out"],
  [
    '76',
    '(?<=\\bat )(?:76|seventy[\\s-]?six)(?!\\s*(?:[%:.,]?\\d|dollars?|bucks?|cents?|euros?|pounds?))',
  ],
];
/** A number the way it is written or said: 24 is "24", "twenty four" or "twenty-four". */
const eitherWay = (n) => {
  const words = [...Object.keys(UNITS), ...Object.keys(TENS)],
    say = (i) =>
      i < 20
        ? words[i]
        : words[18 + Math.floor(i / 10)] + (i % 10 ? `[\\s-]?${words[i % 10]}` : ''),
    rest = n % 100 ? `(?: and)? ?${say(n % 100)}` : '';
  return `(?:${n}|${n < 100 ? say(n) : `${say(Math.floor(n / 100))}(?: hundred)?${rest}`})`;
};
// Built-in shops with a number or a small word in their name: "24 Hour Fitness", "Toys R Us", "Rooms To Go".
const ODD = new RegExp(
  `\\d|\\b(?:${NUMBER_WORD}|for|with|to|at|us|no|we|buy|cost|dollar|today|drive-in)\\b`,
  'i'
);
for (const name of new Set(GROUPS.flatMap(({ shops }) => listed(shops))))
  if (ODD.test(name) && name !== '76' && !NAMES.some(([known]) => key(known) === key(name)))
    NAMES.push([
      name,
      name
        .match(/\d+|[^\s\d-]+/g)
        .map((part) => {
          const n = /^\d/.test(part)
            ? +part
            : (UNITS[part.toLowerCase()] ?? TENS[part.toLowerCase()]);
          return n === undefined ? escaped(part).replace('&', '(?:&|and)') : eitherWay(n);
        })
        .join('[\\s-]*') + (/(?:\d|\bone)$/i.test(name) ? NOT_MONEY : ''),
    ]);
const MARK = 'qzname';
const markOf = (i) => MARK + String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
const SET_ASIDE = NAMES.map(([, pattern], i) => [
  new RegExp(`(?<![\\p{L}\\p{N}$€£])(?:${pattern})(?![\\p{L}\\p{N}])`, 'giu'),
  markOf(i),
]);
const setAside = (text) => SET_ASIDE.reduce((t, [pattern, mark]) => t.replace(pattern, mark), text);
const putBack = (text) =>
  text.replace(
    new RegExp(`${MARK}[a-z]{2}`, 'gi'),
    (mark) => NAMES.find((_, i) => markOf(i) === mark.toLowerCase())?.[0] ?? mark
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
const DAY_PART = '(?: (?:morning|afternoon|evening|night))?';
/** What may come after a day inside a sentence: "20 dollars Saturday at Target", not "Sunday brunch". */
const GOES_ON =
  '(?=\\s*(?:$|[,;!?]|\\.(?!\\w)|(?:at|for|on|from|with|to|in|by|and|but|then|i|we|spent|paid|bought|got|had|went)\\b))';
const HOLIDAY =
  "(?:christmas(?: (?:day|eve))?|new year['’]?s(?: (?:day|eve))?|thanksgiving|halloween|easter(?: sunday)?|valentine['’]?s(?: day)?|memorial day|labor day|independence day|my birthday|payday)";
/** @returns {{rest: string, date: string, problem?: 'date'|'future'}} */
function readDate(text, today) {
  const weekday = WEEKDAYS.join('|');
  // "on Monday, December 21st", "on Friday the 25th": the date counts, and the weekday has to agree with it.
  const both = new RegExp(
    `\\b(?:on )?(${weekday}),? (?=(?:the )?(?:(?:${MONTH})\\.? (?:the )?(?:${DAY})\\b|(?:${DAY}) (?:of )?(?:${MONTH})\\b|(?:the )?(?:${NTH}|${Object.keys(ORDINALS).join('|')})${GOES_ON}))`,
    'i'
  ).exec(text);
  const day = readDay(
    both
      ? text.replace(both[0], 'on ').replace(/\bon (?=\d{1,2}(?:st|nd|rd|th)\b)/i, 'on the ')
      : text,
    today
  );
  if (day.problem) return day;
  if (both && new Date(day.date).getUTCDay() !== WEEKDAYS.indexOf(both[1].toLowerCase()))
    return { ...day, problem: 'date' };
  // A second day is left ("on Monday no Tuesday"), or a feast that could also be what it was for.
  const second = new RegExp(
      `\\b(?:(?:no|or|and|maybe) )?(?:(?:yesterday|today|tonight)(?![\\w'’])|(?:on |last )?(?:${weekday})${DAY_PART}${GOES_ON})`,
      'i'
    ).exec(day.rest),
    feast = new RegExp(`\\bon ${HOLIDAY}${GOES_ON}`, 'i').test(day.rest);
  if (second) {
    const again = readDay(day.rest, today);
    if (!again.problem && again.date === day.date) return again; // the same day, said twice
    return { rest: cut(day.rest, second), date: today, problem: 'date' };
  }
  return feast ? { ...day, problem: 'date' } : day;
}
/** The day a text names, taken out of it; without one, today. */
function readDay(text, today) {
  let m;
  const find = (pattern) => (m = new RegExp(pattern, 'i').exec(text));
  const take = (date, problem) => ({ rest: cut(text, m), date: date ?? today, problem });
  const checked = (date) => take(date, !date ? 'date' : date > today ? 'future' : undefined);
  const weekday = WEEKDAYS.join('|');
  if (find(`\\b(?:tomorrow|next (?:week|month|year|${weekday}))\\b`)) return take(today, 'future');
  if (find('\\b(?:the )?day before yesterday\\b')) return take(dayShift(today, -2));
  if (find('\\b(?:yesterday(?: (?:morning|afternoon|evening|night))?|last night)\\b'))
    return take(dayShift(today, -1));
  if (
    find(
      `\\b(a|an|a couple(?: of)?|\\d{1,3}|(?:${Object.keys(TENS).join('|')})[ -](?:${NUMBER_WORD})|${NUMBER_WORD}) (day|night|week)s? ago\\b`
    )
  ) {
    const said = m[1].toLowerCase(),
      n = /^an?$/.test(said)
        ? 1
        : /couple/.test(said)
          ? 2
          : /^\d/.test(said)
            ? Number(said)
            : addUp(said.split(/[ -]/));
    return n === undefined
      ? take(today, 'date')
      : take(dayShift(today, -n * (/^w/i.test(m[2]) ? 7 : 1)));
  }
  // Said, but not one day: asked, never taken as today.
  if (
    find(
      `\\b(?:(?:a few|several|some) (?:days|nights|weeks) ago|(?:an?|a couple(?: of)?|a few|\\d+|${NUMBER_WORD}) (?:months?|years?) ago|the other (?:day|night|week)|(?<!\\b(?:for|of) )(?:(?:over|on|during) )?(?:the|this|last|this past) (?:weekend|week|month|year)|(?:in|last|back in) (?:${MONTH})(?! \\d))\\b`
    )
  )
    return take(today, 'date');
  if (
    find(`\\b(on|last|this past|past|this) (${weekday})${DAY_PART}\\b`) ||
    find(`()\\b(${weekday})${DAY_PART}${GOES_ON}`) ||
    find(`^()(${weekday})${DAY_PART}\\b`)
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
  if (
    find(
      `\\bon the (${NTH})(?! (?:\\S+ )?(?:street|st|avenue|ave|floor|hole|birthday|anniversary)\\b)\\b`
    ) ||
    find(`\\bon the (${Object.keys(ORDINALS).join('|')})${GOES_ON}`)
  ) {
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
/** What may follow the number in a shop's name: "at Seven Springs", not "at five dollars each" or "at seven pm". */
const IN_A_NAME = new RegExp(
  `^ (?!(?:${UNIT}|cents?|percent|each|apiece|[ap]m|o['’]?clock|an?|the|for|on|in|at|from|to|with|and|or|plus|off)\\b)\\p{L}`,
  'iu'
);
/**
 * "one hundred and fifty" → "150". A run that is not one number ("twelve fifty" could be 12.50 or 1,250) is joined
 * with "~" instead, so that no part of it can be taken for the amount.
 */
const digits = (text) =>
  text.replace(NUMBER_RUN, (run, at, all) => {
    const next = all.slice(at + run.length);
    if (/\b(?:at|from) $/i.test(all.slice(0, at)) && IN_A_NAME.test(next)) return run;
    const words = run.toLowerCase().split(/[\s-]+/);
    if (words.length === 1) {
      if (/^\d+$/.test(words[0])) return run;
      // "the last one" holds no number, and "2.5 thousand" is read as it stands.
      if (words[0] === 'one' && !new RegExp(`^ (?:${UNIT}|cents?|percent)\\b`, 'iu').test(next))
        return run;
      if (/^(?:hundred|thousand)$/.test(words[0]) && /\d\.\d+ $/.test(all.slice(0, at))) return run;
    }
    const sum = addUp(words);
    return sum === undefined ? run.split(/[\s-]+/).join('~') : String(sum);
  });
/** "two and a half thousand" → "2.5 thousand", "half a grand" → "500", "a dollar and a half" → "1.5 dollars". */
const HALVES = new RegExp(
  `(?<![\\p{L}\\p{N}.,])((?:(?:${Object.keys(TENS).join('|')})[\\s-])?(?:${NUMBER_WORD})|\\d{1,3}) and a half(?! (?:hours?|hrs?|minutes?|days?|weeks?|months?|years?|miles?)\\b)`,
  'giu'
);
const spoken = (text) =>
  text
    .replace(/(?<!\p{L})half an? (hundred|thousand|grand)(?!\p{L})/giu, (_, n) =>
      /^h/i.test(n) ? '50' : '500'
    )
    .replace(/(?<!\p{L})(?:an?|one) (hundred|thousand|grand) and a half(?!\p{L})/giu, (_, n) =>
      /^h/i.test(n) ? '150' : '1500'
    )
    .replace(HALVES, (_, n) => `${/^\d/.test(n) ? n : addUp(n.toLowerCase().split(/[\s-]+/))}.5`)
    .replace(
      /(?<![\p{L}\p{N}])(an?|one|\d+) (dollar|buck|euro|pound)s? and a half(?!\p{L})/giu,
      (_, n, unit) => `${/^\d/.test(n) ? n : 1}.50 ${unit}s`
    )
    .replace(
      new RegExp(
        `(?<![\\p{L}\\p{N}])(an?|\\d[\\d.,]*|${NUMBER_WORD}|couple|few|several) grand(?! (?:canyon|hotel|central|prix|piano|rapids|total)\\b)(?!\\p{L})`,
        'giu'
      ),
      '$1 thousand'
    );
/** An amount nobody can read exactly: "a couple hundred bucks", "several thousand". */
const VAGUE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:an? )?(?:couple(?: of)?|few|several|some|many) (?:(?:hundred|thousand|million)s?(?: (?:of )?(?:${UNIT}))?|(?:${UNIT}))(?![\\p{L}\\p{N}])`,
  'iu'
);
/** What one costs: "$15 each", "20 dollars per shirt", "120 a night". A month or a week is how bills are paid. */
const PER =
  '(?:each|apiece|per (?!month|week|year)\\p{L}+|an? (?:night|day|hour|person|head|piece|pop|plate|ticket|gallon|pound|dozen|box|bag|bottle|pair|seat|shirt|item|unit|session|class|visit|mile|yard|foot))';
const LEAD = String.raw`(?:\b(?:for|of|about|around|roughly|almost|nearly|like|was|is|total|totaled|came to)[\s,]+)*`;
const AFTER_VERB =
  /\b(?:spent|spend|paid|pay|cost|costs|cost me|cost us|charged|charged me|dropped|blew|earned|received|got|made|refunded|it was)\s+$/i;
const scaled = (raw, scale) => {
  const text = raw.replace(/,/g, '').replace(/^\./, '0.');
  return scale
    ? String(Number((Number(text) * (/^h/i.test(scale) ? 100 : 1000)).toFixed(3)))
    : text;
};
/** Words that come before a second amount, so a number behind one of them is in doubt. */
const IN_DOUBT =
  /^(?:plus|minus|less|or|maybe|no|not|wait|sorry|to|between|another|only|just|make|makes|that|mean|extra|additional|total|totaled|totaling|was|is|spent|spend|paid|pay|cost|costs|charged|tipped|tip|saved|sent|gave)$/i;
/** A part of a price, not the price: with another number beside it ("45 with a $5 coupon") it is asked. */
const PART =
  /^\s*(?:off\b|down\b|(?:\S+ )?(?:coupons?|tips?|discount|rebate|voucher|gift ?card|fees?|tax(?:es)?|shipping|delivery|deposit|credit|cash ?back|surcharge|gratuity)\b)/i;
const PLURAL = /[^s'’]s$/i;
const TIME_UNIT = /^(?:hours?|hrs?|minutes?|mins?|days?|nights?|weeks?|months?|years?|miles?)$/i;
const LINK_WORD =
  /^(?:for|on|at|from|to|in|with|by|and|or|plus|minus|less|not|no|then|but|the|a|an|my|about|around|like|maybe|wait|sorry|was|is|it|total)$/i;
/** Of a sentence with two purchases, the words of the first one; else all the words. */
const firstOf = (first, all) => (/\p{L}{3}/u.test(phrase(first)) ? first : all);
/**
 * The text without the numbers that may belong to the amount ("$20 plus 5 tip", "20, maybe 25"), or undefined when
 * there are none. A count ("3 shirts") and a number in a name ("iPhone 15", "Pier 39") are not in doubt.
 */
function withoutDoubt(rest, part) {
  let first;
  const all = rest.replace(
    /((?:^|\s)(\S+)\s+)?((?<![\w.,%#~/(-])[$€£¥₹]?\d[\d.,]*(?![\w%/-]))(?=(?:\s*(\S+))?)/g,
    (whole, lead, before = '', number, next = '', at) => {
      const after = next.replace(/[,.;!?]+$/, '');
      // "dinner for 4": how many it was for.
      if (/^for$/i.test(before) && /^\d$/.test(number) && (!after || LINK_WORD.test(after)))
        return whole;
      const counts = /^\p{L}/u.test(after) && !LINK_WORD.test(after),
        unsure =
          (IN_DOUBT.test(before) && !TIME_UNIT.test(after) && !(counts && PLURAL.test(after))) ||
          /^(?:tips?|tax|taxes|shipping|fees?|off|discount|percent|or|plus)$/i.test(after) ||
          (part && !counts) ||
          !((/^\p{L}/u.test(before) && !before.endsWith(',') && !LINK_WORD.test(before)) || counts);
      if (!unsure) return whole;
      first ??= rest.slice(0, at) + (lead ?? '');
      return LINK_WORD.test(before) ? ' ' : `${lead ?? ''} `;
    }
  );
  return first === undefined ? undefined : firstOf(first, all);
}
/** @returns {{rest: string, amount?: string, codes?: string[], problem?: 'amount'|'several'|'each'|'plus'|'count'}} */
function readAmount(text) {
  const codes = (word) =>
    word.toUpperCase() in CURRENCIES
      ? [word.toUpperCase()]
      : (MONEY_WORDS.find(([re]) => re.test(word.toLowerCase()))?.[1] ?? []);
  /** What is left for the merchant and the note: without a run of numbers that made no sense. */
  const clean = (rest) => rest.replace(/[$€£¥₹]?\S*~\S*/g, ' ');
  const found = (raw, amount, word, part = false) => {
    const extra = /\bplus (?:a |the |\d\S* )?(?:tips?|tax|taxes|shipping|fees?)\b/i,
      rest = raw.replace(/\s+/g, ' ');
    if (extra.test(rest)) return { rest: clean(rest.replace(extra, ' ')), problem: 'plus' };
    const kept = withoutDoubt(rest, part);
    return kept === undefined
      ? { rest: clean(rest), amount, codes: word && !/^cent/i.test(word) ? codes(word) : undefined }
      : { rest: clean(kept), problem: 'several' };
  };
  const one = new RegExp(
      `(?:\\b(?:at|for) )?(?:[$€£¥₹]\\s*(?:${NUMBER})|(?<![\\w.,])(?:${NUMBER}))(?: (?:${UNIT}|cents?))? ${PER}(?![\\p{L}\\p{N}])|\\b(?:each|apiece)\\b`,
      'giu'
    ),
    // "4 tickets at $15", but one ticket at $15 is the total.
    times = new RegExp(
      `(?<![\\w.,$€£¥₹])(?!1 )(\\d{1,3} (?!(?:${UNIT}|cents?|percent)\\b)(?:\\p{L}+ ){1,3})(?:at|@) (?:[$€£¥₹]\\s*(?:${NUMBER})|(?:${NUMBER}))(?: (?:${UNIT}|cents?))?(?![\\w%])(?=\\s*(?:$|[,.;!?]|(?:at|from|for|on|with|and)\\b))`,
      'iu'
    );
  if (one.test(text)) return { rest: clean(text.replace(one, ' ')), problem: 'each' };
  if (times.test(text)) return { rest: clean(text.replace(times, '$1')), problem: 'each' };
  // "1,50" and "1:50" could be 1.50 or 150, as in the rest of the app.
  if (/\d[,:]\d{1,2}(?!\d)/.test(text))
    return { rest: clean(text.replace(/\S*\d[,:]\d{1,2}(?!\d)\S*/g, ' ')), problem: 'amount' };
  text = text.replace(
    /\b(?:a|one) (dollar|buck|euro|pound|quid)(?=\s*(?:$|[,.;!?]|\d|and \d|(?:at|on|for|from|to|in|with)\b))/gi,
    '1 $1'
  );
  let m = new RegExp(
    `${LEAD}(?<![\\w.,~$€£])(\\d+) (dollars?|bucks?|euros?|pounds?|quid)(?:(?:,? and|,)? (\\d{1,2}) (?:cents?|pence)| (\\d\\d)(?=\\s*(?:$|[,.;!?]|(?:at|on|for|from|to|in|with|and)\\b)))(?!\\w)`,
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
    return found(cut(text, m), amount, word, PART.test(text.slice(m.index + m[0].length)));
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
    // "dinner for two": how many it was for, or what it cost.
    people = (b) => /^for\s/i.test(b[0]) && /^[1-9]$/.test(b[1]) && !b[2],
    price = bare.filter(
      (b) => (/^for\s/i.test(b[0]) && ends(b)) || AFTER_VERB.test(text.slice(0, b.index))
    ),
    last = bare.filter(ends);
  // "got 2 shirts 40", "paid 5 below 20": the first one counts something or is part of a name, so it is asked.
  const next = (b) => /^ (\p{L}[\p{L}'’]*)/u.exec(text.slice(b.index + b[0].length))?.[1],
    counts = (b) => next(b) !== undefined && !LINK_WORD.test(next(b));
  // "got 3 shirts", "2 pizzas from Domino's": only how many, unless the word is a shop ("5 Starbucks").
  const many = (b) =>
    counts(b) &&
    !b[2] &&
    /^\d+$/.test(b[1]) &&
    !notCounted(text.slice(b.index + b[0].length)) &&
    !/^(?:cash|back|change|extra|total|even|stimulus|checks?|cheques?|bonus|paycheck|refund)$/i.test(
      next(b)
    ) &&
    (/\b(?:bought|got|ordered|grabbed|purchased|picked up|had|found|won)\s+$/i.test(
      text.slice(0, b.index)
    ) ||
      (Number(b[1]) <= 12 && PLURAL.test(next(b))));
  const MEAL = /\b(?:lunch|dinner|brunch|breakfast|meal|table|tickets?|reservations?|seats?)\s+$/i;
  const sure = price.filter((b) => !counts(b) && !people(b));
  const chosen =
    bare.length < 2
      ? bare.filter((b) => !many(b) && !(people(b) && MEAL.test(text.slice(0, b.index))))
      : !price.length
        ? last
        : sure.length
          ? sure
          : last.some((b) => !price.includes(b))
            ? []
            : price;
  if (chosen.length !== 1) {
    const totals = last.filter((b) => !people(b)),
      kept = bare.length < 2 ? [] : totals.length ? totals : last;
    return {
      rest: clean(kept.reduceRight((rest, b) => cut(rest, b), text)),
      problem: bare.length > 1 ? 'several' : bare.length ? 'count' : 'amount',
    };
  }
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
const NOT_A_NAME = new Set('account card bank credit debit my the sample fund savings'.split(' '));
/** Words of an account's name that are said about other things: "on my day off", "on the trip", "for the kids". */
const EVERYDAY = new Set(
  'day trip car auto kids kid baby house home travel vacation holiday business family everyday daily main joint personal work school college wedding medical health food bills bill rent tax taxes emergency rainy fun shopping house gift gifts dog pet new old first second big little online free plus gold silver blue green red black white'.split(
    ' '
  )
);
/** "My Amex" is not the card named "Visa Rewards", but may be the one named "Blue card". */
const otherBrand = (a, word) => {
  const brands = CARD.split('|');
  return (
    brands.includes(word) &&
    !key(a.name).includes(word) &&
    brands.some((brand) => key(a.name).includes(brand))
  );
};
const USING =
  '(?:(?:and |i |we )*used|on|with|using|from|to|into|in|by|via|towards?|(?<!ran )out of)';
/**
 * The account a sentence names ("on my Visa", "from checking", "paid cash"). `several` holds the accounts when the
 * words fit more than one; `said` alone means there is no such account.
 */
function readAccount(text, accounts) {
  const end = '(?: (?:card|account|fund|savings))*(?![\\p{L}\\p{N}])';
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
        .map((word) => {
          const named = `${escaped(word)}(?= (?:card|account|fund|savings)\\b)`;
          return [
            word,
            EVERYDAY.has(word.toLowerCase()) || !['checking', 'credit-card'].includes(a.kind)
              ? `${USING} (?:my |the )?${named}`
              : `${USING} (?:(?:my|the) ${escaped(word)}|${named})`,
            a,
          ];
        }),
    ];
  });
  const kindPattern = (word) =>
    `(?:${USING} (?:my |the |a )?|(?:^|(?<=\\b(?:paid|pay) ))(?=cash))${word}(?! (?:back|app|register|converters|advance)\\b)`;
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
      how: /^(?:out of|\S+)/i.exec(best.m[0])[0].toLowerCase(),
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
    /\b(?:on|with|using|used) (?:my|the) ([\p{L}\p{N}'’& -]{2,30}?) (?:card|account)\b/iu.exec(
      text
    );
  return named ? { rest: cut(text, named), said: named[1] } : { rest: text };
}

// ── What and where ────────────────────────────────────────────────────────────
const any = (words) => words.replaceAll(', ', '|');
const DID = any(
  'spent, spend, paid, pay, bought, buy, got, get, had, ordered, grabbed, purchased, picked up, dropped, blew, put, gave, sent, lent, loaned, venmoed, venmo’d, zelled, charged, cost, costs, took, spending, paying, buying, getting, ordering, adding, logging, recording, shelled out, forked over, lost, won'
);
const LEADING = new RegExp(
  `^(?:${DID}|${any(
    "hey, hi, hello, ok, okay, so, and, then, well, just, like, please, now, of course, i, we, ive, i['’]ve, i['’]m, have, has, it, that, this, there, me, my, our, was, were, is, went, stopped, earned, received, receive, made, a payment, payment, returned, refunded, refund, back, add, subtract, deduct, take, minus, log, record, track, the, a, an, some, for, on, at, by, from, to, of, out of, off, in, with, much, plus, no, nope, wait, sorry, maybe, but, we['’]re, we['’]ve, needed, wanted"
  )})(?![\\p{L}\\p{N}'’&]|-\\p{L})[\\s,]*`,
  'iu'
);
// Not "buy" or "pay": Best Buy and Apple Pay end with them.
const DONE = any(
  'put, charge, charged, paid, spent, bought, got, cost, costs, add, log, record, take, file'
);
const TRAILING = new RegExp(
  `(?:^|\\s)(?:${any(
    'for, on, at, from, to, of, in, by, with, and, or, then, please, thanks, thank you, of course, it, me, us, there, here, was, were, is, came, came to, ran, set me back, total, a total, so, i, we, no, another, including, tipped, refunded, reimbursed'
  )}|but(?: (?:i|we))?(?: (?:only|just))?|(?:and |then )?(?<!\\b(?:service|interest|finance|bank|cover) )(?:${DONE})(?: (?:it|that|this))?)$`,
  'i'
);
const EMPTY_ITEM = new RegExp(
  `^(?:${any(
    'this much, that much, much, much money, so much money, a lot, lots, change, money, cash, stuff, thing, things, something, total, purchase, bill, amount, expense, transaction, paid, paycheck, salary, income, refund, deposit, deposited, sold, payment'
  )})$`,
  'i'
);
function strip(raw, edge) {
  let s = tidy(raw);
  for (let next; (next = tidy(s.replace(edge, ''))) !== s;) s = next;
  return s;
}
/** Without the words around it. Inside a sentence a capital starts a name: "paid Just Tires", "paid No Frills". */
function phrase(raw) {
  let s = tidy(raw);
  for (let m, first = true; (m = LEADING.exec(s)); first = false) {
    if (!first && /^\p{Lu}\p{Ll}/u.test(s)) break;
    s = tidy(s.slice(m[0].length));
  }
  return strip(s, TRAILING);
}
/** What follows "at" is a name, which may start with any word: "New Balance", "No Frills", "Cost Cutters". */
const placeName = (raw) => strip(strip(raw, /^(?:the|an?|my|our|this|that|like)\s+/i), TRAILING);
const SMALL = new Set('a an and at by for from in of on or the to with'.split(' '));
/** "lowe's" → "Lowe's", "jack in the box" → "Jack in the Box". A word that has capitals keeps them ("iPhone"). */
const titled = (s, all) =>
  s.replace(/[^\s-]+/gu, (word, i) =>
    /\p{Lu}/u.test(word) || word.startsWith(MARK) || (i && (!all || SMALL.has(word)))
      ? word
      : word.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase('en-US'))
  );
const SOMEWHERE =
  /^(?:work|home|school|office|store|mall|airport|park|beach|hospital|house|shop|vacation)$/i;
const RIDE = /^(?:uber|lyft|taxi|cab|bus|train|flight|ferry|plane)\b/i;
const ONLINE =
  'on (?=(?:amazon|ebay|etsy|temu|shein|aliexpress|zappos|poshmark|depop|mercari|offerup|wayfair|chewy|steam|doordash|uber eats|grubhub|instacart|airbnb|vrbo|expedia|priceline|ticketmaster|stubhub|facebook marketplace|craigslist)\\b)';
/** Splits "groceries at Safeway for the week" into the merchant and what was bought. */
function whereAndWhat(text, toOrBy) {
  const at = new RegExp(`(?:^|\\s)(?:(?:at|from|@${toOrBy})\\s+|${ONLINE})(.+)$`, 'i').exec(text);
  const before = phrase(at ? text.slice(0, at.index) : text);
  const split = (s) =>
    /^(.+?)(?:(?<!\b(?:[a-z]|st|dr|mr|mrs|ms|jr|no))[.;!?]+\s+|,\s+|\s+(?=(?:for(?! \d\s*(?:$|[,.;!?]|(?:at|on|from|with)\b))|on|with|because|since|after|before|while|when|during)\s|(?:and|then|where|but|so) (?:(?:i|we) )?(?:spent|bought|got|paid|picked up|grabbed|ordered|had|returned|used)\b))(.+)$/i.exec(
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
    place = placeName(parts ? parts[1] : at[1]),
    what = (parts && item(parts[2])) || item(before);
  return SOMEWHERE.test(place) && what
    ? { name: what, note: `${/^\s*from/i.test(at[0]) ? 'From' : 'At'} ${place.toLowerCase()}` }
    : { name: titled(place, true), note: what, place: true };
}

// ── Said, but not spent ───────────────────────────────────────────────────────
const SPEND =
    'spend|pay|buy|get|order|purchase|give|send|donate|grab|pick up|cost|charge|earn|receive|make|tip|return|transfer|move|withdraw',
  SPENT =
    'spent|paid|bought|got|ordered|purchased|gave|sent|donated|grabbed|picked up|charged|earned|received|made|tipped|returned|refunded|reimbursed';
const WILL =
  "(?:(?:i|we|you|he|she|it|they|that)['’](?:ll|d)|will|would|should|could|can|may|might|must|shall|gonna|wanna|gotta|(?:going|wants?|wanted|needs?|needed|have|has|got|plans?|planned|planning|hope|hoping|trying|about|supposed|forgot|forget|remember|remind me) to|if)";
const BETWEEN =
  '(?:(?:i|we|you|please|just|also|probably|maybe|really|go ahead and|(?:like|love|want|need|have) to)\\s+)*';
/** A polite way to say "add": "can you add", "let me log", "I forgot to record". */
const POLITE = new RegExp(
  `\\b(?:${WILL}|let me|let['’]?s|go ahead(?: and)?|help me|please)\\s+${BETWEEN}(?=(?:add|log|record|track|enter|file|note|subtract|deduct|take|put|raise|lower|increase|reduce|set|change|(?:save|write) (?:it|this|that))\\b)`,
  'gi'
);
/** A longer way to say that it did happen: "had to pay", "ended up spending". */
const AFTER_ALL =
  /\b(?:had to|must(?:['’]ve| have)|ended up|finished|went ahead and)\s+(?=(?:spen[dt]|pay|paid|buy|bought|get|order|give|send|grab)(?:ing|ting)?\b)/gi;
/** "I need to pay", "did I spend", "didn't buy", "could have bought": the money has not moved, or may not have. */
const PLAN = new RegExp(
  `\\b(?:${WILL}\\s+${BETWEEN}(?:(?:not|never)\\s+)?(${SPEND})|(?:did|do|does)\\s+(?:i|we)\\s+(${SPEND})|(?:(?:did|do|does|have|has|had|was|were|is|are|could|would|should|ca|wo)n['’]?t|(?:did|do|does|have|has|had|was|were|is|are|could|would|should|will) not|(?:may|might|could|should|would)(?:['’]ve| have)|cannot|never|almost|nearly)\\s+(?:(?:even|really|actually|ever|just|i|we)\\s+)*(${SPEND}|${SPENT}))\\b`,
  'gi'
);
/** Money that is only talked about: a debt, a price, a bill, a saving. */
const TALK =
  /\b(?:owes?|owed|owing|(?:(?:is|are|was|comes?) )?(?:past )?due|declined|cancell?ed|quoted|estimated|supposed to be|sav(?:e|ed|ing)(?= (?:me |us |up |about |around |almost |over )*[$€£¥₹]?\d)|sent (?:an? |the |my )?(?:\S+ )?(?:invoice|bill|quote)|(?:got|received|have|there['’]?s) (?:an? |the |my )?(?:\S+ ){0,2}(?:quote|estimate|bill|invoice)(?= (?:for|of|from)\b))\b/gi;
const MOVED = new RegExp(`\\b(?:${SPENT})\\b`, 'i');
/** True when the sentence does not say that money changed hands. */
const unspent = (text) => {
  const rest = text.replace(PLAN, ' ').replace(TALK, ' ');
  return rest !== text && !MOVED.test(rest);
};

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
    `,?\\s*\\b(?:in|into|under|for|from|to|as|out of|off|off of|on|against)\\s+${MINE}${SAID}\\s+(?:category|budget|sector)\\b`,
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

/** "40, I mean 45", "scratch that, 50", "Monday, I mean Tuesday": said twice, so it is asked. */
const CORRECTION = new RegExp(
  `[,.]?\\s*\\b(?:scratch that|make (?:that|it)|i meant?|correction|no wait|wait,? no|or rather)\\b[\\s,:]*(?=[$€£¥₹]?\\d|(?:${NUMBER_WORD}|a (?:hundred|thousand|grand)|(?:on )?(?:${WEEKDAYS.join('|')})|yesterday|today)\\b)`,
  'gi'
);
/** Changing a budget, not spending from it: "my grocery budget is 400", "set groceries to 400". */
const isLimit = (text) =>
  !/\b(?:spent|paid|bought|cost|charged)\b/i.test(text) &&
  ((/\b(?:add|raise|increase|lower|reduce|set|change|bump)\b(?!\s+(?:it|that|this)\b).*\bbudget\b/i.test(
    text
  ) &&
    !/\b(?:at|from)\b/i.test(text)) ||
    /\bbudget (?:is|should be|will be|to|of|at)\b/i.test(text) ||
    new RegExp(
      `^[\\s,]*(?:(?:please|now|hey|ok|okay),? )*(?:set|change|raise|increase|lower|reduce|bump)(?: up)? (?:my |the |our )?[\\p{L}& ]{2,30}? (?:to|by|at) (?:[$€£¥₹]?\\d|(?:${NUMBER_WORD}|an?)\\b)`,
      'iu'
    ).test(text));
// Who the money went to: a debt paid back and a return reduce spending, the rest coming in is income.
const GIVEN = "(?:paid|gave|sent|venmoed|venmo[’']d|zelled|cash ?apped|wired)";
const AMOUNT = `(?:(?:about|around|like|roughly) )*[$€£¥₹]?\\s*\\d[\\d.,]*(?: (?:${UNIT}|cents?))?`;
/** An amount with its currency, so that "got 4 tires from Costco" is not one. */
const MONEY = `(?:(?:about|around|like|roughly) )*(?:[$€£¥₹]\\s*\\d[\\d.,]*|\\d[\\d.,]* (?:${UNIT}|cents?))`;
const says = (...patterns) => {
  const all = patterns.map((p) => new RegExp(p, 'i'));
  return (text) => all.some((p) => p.test(text));
};
/** "John paid back 50", not "I paid back 50". */
const repaid = says(
  `^(?:(?:and|so|then|ok|okay|hey|well|no),? )*(?!(?:i|we|i['’]ve|we['’]ve|just|finally|and|so|then|got|was|were|been)\\b)[a-z'’]+(?: (?!got|was|were|been)[a-z'’]+)? paid (?:${AMOUNT} )?back\\b`
);
/** "My tenant paid 900", not "I paid my tenant 900". */
const payerPaid = says(
  '^(?:(?:and|so|then|ok|okay|hey|well),? )*(?:my |the |our |an? )?(?:tenants?|lodgers?|renters?|clients?|customers?|buyers?|employer|boss) (?:just |finally |already )?paid\\b'
);
const moneyOut = (text) =>
  /\b(?:spent|spend|bought|buy|costs?|ordered|purchased)\b/i.test(text) ||
  (/\bpaid\b/i.test(text) &&
    !/\b(?:got|get|getting|was|were|been) paid\b|\bpaid (?:me|us)\b|\binvoice paid\b/i.test(text) &&
    !payerPaid(text) &&
    !repaid(text));
const debtBack = says(
  `\\b${GIVEN} (?:me|us) (?:${AMOUNT} )?back\\b`,
  `\\b(?:got|was|were|been) paid (?:${AMOUNT} )?back\\b`
);
const moneyBack = (text) =>
  debtBack(text) ||
  repaid(text) ||
  (!/\btax (?:refund|return)\b/i.test(text) &&
    /\b(?:refund(?:ed)?|returned(?! (?:from|home|back))|reimbursed?|money back)\b/i.test(text)) ||
  (!moneyOut(text) && /\bcash ?back\b/i.test(text)) ||
  says(
    `\\bgot (?:${AMOUNT} back|back ${AMOUNT})`,
    "\\bgot (?:my|the|our|some|a) (?:[a-z'’]+ )?(?:deposit|money|cash|payment|fee|bond) back\\b"
  )(text);
const PAY = '\\b(?:got paid|paycheck|payday|salary|wages|bonus)\\b';
/** People who give money, where a shop sells things: "a $50 gift from mom" came in, "a $50 gift from Target" did not. */
const PEOPLE =
  "(?:(?:great|step)[ -]?)*(?:grand(?:ma|pa|mother|father|parents?)|mom|mommy|mum|mother|dad|daddy|father|granny|gran|nana|papa|parents?|aunt|auntie|aunty|uncle|brother|sister|cousin|son|daughter|wife|husband|partner|boyfriend|girlfriend|friends?|boss|coworkers?|co-workers?|neighbou?rs?|family|godmother|godfather|(?:mother|father|brother|sister)-in-law|in-laws)(?![\\w'’-])";
/** People who pay the user for something. */
const PAYERS = '(?:tenants?|lodgers?|renters?|clients?|customers?|buyers?|employer|boss)';
const FEAST =
  "(?:birthday|christmas|xmas|hanukkah|easter|graduation|wedding|anniversary|baby shower|retirement|valentine[’']?s(?: day)?)";
/** Work that is paid for; "parking" and "clothing" end the same way, and are bought. */
const WORK =
  '(?:baby ?sitting|(?:dog|house|pet) ?-?sitting|dog walking|mowing|cleaning|tutoring|driving|walking|painting|raking|shovell?ing|helping|working|selling|delivering|moving|fixing|teaching|coding|designing|editing|writing|modell?ing|participating|watching|doing|washing|plowing|consulting|landscaping|performing|playing|singing|catering)';
/** What only ever comes in, unless the sentence says that it was paid. */
const BENEFIT =
  '(?:unemployment|social security|pension(?! (?:fund|plan|contributions?)\\b)|stimulus|inheritance|severance|royalties|payout|winnings|disability (?:check|payment|benefits?)|ssi|rental income)';
/** What comes in for one person and goes out for the other. */
const EITHER_WAY =
  '(?:child support|alimony|spousal support|interest(?! (?:charges?|payments?|fees?)\\b)|freelance|settlement|invoice paid)';
const GAVE = /\b(?:gave|sent|send|give|donated?|lent|loaned|mailed|used|using|put|owed?|for)\b/i;
/** "I was given 50 by my uncle" is "I received 50 from my uncle". */
const HANDED =
  /\b(?:(?:was|were|been|got|get|getting|have been|i['’]ve been) )(?:given|sent|handed|gifted|tipped|venmoed|venmo[’']d|zelled|cash ?apped|wired)\b/gi;
const received = (text) =>
  text.replace(HANDED, 'received').replace(
    // what arrived, without how: "my check came in for 1500", "my paycheck hit"
    /\b((?:pay)?checks?|cheques?|money|payment|deposit|refund|bonus|commission|settlement|benefits?|unemployment|pension|social security|stimulus|disability|ssi|alimony|(?:child|spousal) support|rent|pay|dividends?|interest)((?: check| payment| money)?) (?:(?:has|have|just|finally|also) )*(?:came (?:in|through)|come (?:in|through)|hit|arrived|landed|showed up)(?: (?:my|the) (?:account|bank|bank account))?\b(?: for(?= [$€£¥₹]?\d))?/gi,
    'received $1$2'
  );
const moneyIn = says(
  PAY,
  // from people, for an occasion, or for work and things sold
  `^(?!.*\\b(?:gave|sent|donated?|used|using)\\b).*\\b(?:gifts?|presents?|money|cash)\\b(?! cards?\\b).*\\bfrom (?:my |the |our )?${PEOPLE}(?=\\s*(?:$|[,.;!?]|(?:for|on|and|at|to|in|with|via|by|today|yesterday|last|this|because|who)\\b))`,
  `(?:^|\\bgot |\\breceived )(?:my |some |the )?(?:${AMOUNT} )?(?:in |of )?(?:my |some )?(?:${FEAST}|gift|allowance|pocket) money\\b`,
  `\\bgot ${AMOUNT} for (?:my |our |the |a |an |some )?(?:${FEAST}\\b(?! (?:gift|present|party|cake|card))|old\\b|${WORK}\\b|(?:\\S+ )?(?:job|gig|shift|work|chores)\\b)`,
  `\\bgot (?:an? |my |the |some )?(?:${AMOUNT} )?(?:venmo|zelle|cash ?app|paypal|payment|wire)(?: payment| transfer)? (?:from|of)\\b`,
  `\\bgot (?:an? |my |some )?(?:${AMOUNT} )tips?\\b(?! jars?)`,
  // from someone who pays the user
  `\\bfrom (?:my |the |our |an? )?${PAYERS}\\b`,
  `^(?:(?:and|so|then|ok|okay|hey|well),? )*(?:my |the |our |an? )?${PAYERS} paid\\b`,
  // benefits
  '\\binherited\\b',
  `^(?!.*\\b(?:gave|sent|owed?)\\b).*\\b${BENEFIT}\\b`,
  `\\bgot (?:my |the |our |some )?(?:${AMOUNT} (?:in |of )?)?(?:my |the )?${EITHER_WAY}\\b`,
  '\\binterest (?:from|on) (?:my |the )?(?:\\S+ ){0,2}(?:savings|checking|cd|account)\\b',
  `\\b${GIVEN} (?:me|us)\\b`,
  "(?:\\b(?:i|we|i['’]ve|we['’]ve) |^)(?:was|were|been|get|getting) paid\\b",
  '\\b(?:earned|earn|deposited|direct deposit|deposit from|sold|income(?! tax)|dividends?|tax (?:refund|return))\\b',
  '\\breceived (?!(?:an? |my |the |our )?(?:\\S+ ){0,2}(?:bill|invoice|ticket|fine|package|order|delivery)\\b)',
  `\\b(?:won|found) (?:an? |my |the |some )?(?:${AMOUNT}|(?:\\S+ )?(?:money|cash|prize|lottery|jackpot|raffle|bet|pool)\\b)`,
  '\\bwon (?:at|in) ',
  `\\bgot (?:${AMOUNT} |${MONEY} (?:(?:in )?cash |extra )?)from\\b`,
  `\\b(?:got|cashed) (?:an? |my |the |our )?(?:${AMOUNT} )?(?:(?:stimulus|paper|insurance|government|settlement|birthday|rebate|cashier['’]s) )?(?:checks?|cheques?|stipend|grant|inheritance|settlement|prize|commission|allowance|reimbursement|payout|rebate)\\b(?! ?(?:up|in|out|engine)\\b)`,
  `\\bgot ${AMOUNT} (?:in |of )?tips\\b`,
  `\\bmade ${AMOUNT}`
);
/** "got $40 for lunch": money for something that is usually bought. */
const sureIn = (text) => !/\breceived (?:an? )?(?:\S+ )?gift cards?\b/i.test(text);
/** Nothing says which way it went: "alimony 500", "a $50 gift from Sarah", "mom's gift of 50", "got $40 for lunch". */
const maybeIn = (text, name, note) =>
  (!GAVE.test(text.replace(/\bfor\b/gi, '')) &&
    (new RegExp(`^(?:my |the )?(?:${AMOUNT} )?(?:my |the )?${EITHER_WAY}\\b`, 'i').test(text) ||
      new RegExp(`\\b${PEOPLE.replace("(?![\\w'’-])", "['’]s")} (?:gift|present)\\b`, 'i').test(
        text
      ) ||
      (/\b(?:gift|present)\b/i.test(note) &&
        /\b(?:got|get)\b.*\bfrom\b/i.test(text) &&
        !starterGroup(putBack(name), { place: true })))) ||
  new RegExp(`\\bgot ${MONEY} for\\b`, 'i').test(text);
/** The part of the sentence with the amount decides; "I got paid, so I bought dinner for 40" is a dinner. */
const partOf = (said) =>
  said
    .split(/\s*(?:[.;!?]+(?=\s|$)|,(?!\d)|\b(?:and|but|then|so)\b(?!\s+[$€£¥₹]?\d))\s*/i)
    .find((part) => /\d/.test(part)) ?? said;
/** A bill shared with others, unless the sentence says what the user's own part came to. */
const isShared = (text) =>
  /(?:^|\b(?:i|we|and|then) )split\b|\bsplitting\b|\bsplit (?:with|between|\d+ ways|the|our|a|it)\b|\bhalf (?:of|the (?!price))\b|\b(?:paid|covered) (?:for )?half\b(?! (?:price|off))/i.test(
    text
  ) && !/\bmy (?:own )?(?:share|half|part|portion|third|quarter|cut)\b/i.test(text);

/** One line, with the names that look like something else set aside. */
const oneLine = (sentence) => setAside(sentence.normalize('NFKC').replace(/\s+/g, ' ').trim());
const withoutFillers = (text) =>
  text.replace(
    /\b(?:um+|uh+|erm*|hmm+|you know|i mean|i think|i guess|i believe|of course|basically|actually|literally)\b,?/gi,
    ' '
  );
/** The parts of one sentence. It knows the user's accounts, and nothing else about the ledger. */
export function readSentence(sentence, today, accounts) {
  const problems = [];
  let text = withoutFillers(oneLine(sentence).replace(CORRECTION, ' no '))
    .replace(POLITE, ' ')
    .replace(AFTER_ALL, '');
  const limit = isLimit(text);
  const filed = readCategory(text, accounts);
  const day = readDate(filed.rest, today);
  let said = spoken(day.rest.replace(CLOCK, ' '));
  const vague = VAGUE.exec(said);
  if (vague) said = cut(said, vague);
  said = digits(said).replace(CLOCK, ' ');
  const planned = unspent(said),
    when = planned && day.problem !== 'future' ? 'unspent' : day.problem;
  if (when) problems.push(when);
  said = said.replace(PLAN, (_, a, b, c) => a ?? b ?? c);
  if (planned) said = said.replace(TALK, ' ');
  const passive = new RegExp(HANDED.source, 'i').test(said);
  said = received(said);
  const sum = readAmount(said);
  if (vague) Object.assign(sum, { amount: undefined, problem: 'amount' });
  if (sum.problem) problems.push(sum.problem);
  else if (isShared(said)) problems.push('share');
  text = tidy(sum.rest);

  const has = (pattern) => new RegExp(pattern, 'i').test(said);
  const part = partOf(said),
    spent = moneyOut(said),
    back = debtBack(said) || repaid(said),
    refund = moneyBack(part) || (!moneyOut(part) && moneyBack(said)),
    borrowed = !spent && has('\\bborrow(?:ed)?\\b'),
    income =
      !refund &&
      !(moneyOut(part) && !says(PAY)(part)) &&
      (borrowed || moneyIn(part) || (!spent && moneyIn(said))),
    wages = income && !spent && has(PAY);
  if (borrowed) problems.push('direction');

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
      (bill && /^(?:credit )?cards?$/i.test(bill[1])) ||
      // "paid the minimum on my credit card"
      ([from.account, ...(from.several ?? [])].some((a) => a?.kind === 'credit-card') &&
        /\b(?:paid|pay|paying)(?: off)? (?:my |the |our )?(?:(?:full|whole|entire|minimum|statement|remaining) )*(?:minimum|balance|statement|payment|amount due)\b/i.test(
          from.rest
        )));
  // "paid 300 to my Visa", "put 50 into savings": money that stays the user's own.
  const ownAccount =
    !income &&
    !refund &&
    /^(?:to|into|towards?)$/.test(from.how) &&
    ['credit-card', 'savings'].includes(from.account?.kind);
  const moving =
    paidCard ||
    ownAccount ||
    (!spent &&
      /^(?:from|out of)$/.test(from.how) &&
      from.account?.kind === 'savings' &&
      has('\\b(?:took|take|pulled|got|get)\\b')) ||
    has('\\btransferr?(?:ed|ing)?\\b') ||
    has(`\\bmoved? (?:${AMOUNT}|(?:some )?money)`) ||
    has(`\\bput ${AMOUNT} (?:in|into) (?:my |the )?savings\\b`) ||
    (has(
      '\\bwithdrew\\b|\\bwithdrawal\\b|\\btook out\\b.*\\b(?:atm|cash)\\b|\\bfrom (?:the|an) atm\\b'
    ) &&
      !has('\\bfee\\b'));
  if (
    part !== said &&
    (moneyOut(part) ? moneyBack(said) && !moneyBack(part) : (refund || moneyIn(part)) && spent)
  )
    problems.push('both');
  if (moving) problems.push('transfer');
  else if (limit) problems.push('limit');

  text = tidy(from.rest);
  text = text.replace(/\b(?:an?|per|every) (?:month|week|year)\b(?! of\b)/i, ' '); // "9.99 a month"
  if (problems.includes('share'))
    text = text.replace(/\b(?:half of|splitting|split|half)\b(?: (?:an?|the|our|my))?/i, ' ');
  const giver = new RegExp(
    `^(.{1,40}?)\\s+${GIVEN}\\s+(?:me|us${repaid(said) ? '|back' : ''})\\b(.*)$`,
    'i'
  ).exec(text);
  let { name, note, place } =
    giver && (income || back)
      ? { name: titled(phrase(giver[1]), true), note: phrase(giver[2]) }
      : whereAndWhat(
          refund ? text.replace(/\bmoney back\b|\bback\b/gi, ' ') : text,
          (has('\\b(?:paid|pay|payment|gave|sent|donated?|returned)\\b') ? '|to' : '') +
            (back || passive ? '|by' : '')
        );
  if (EMPTY_ITEM.test(name) && !(income && /^(?:paycheck|salary)$/i.test(name)))
    [name, note, place] = [note, '']; // "a deposit of 500 on the apartment"
  if (wages && SOMEWHERE.test(name)) name = ''; // "got paid from work" is a paycheck
  if (!name && refund && /\bcash ?back\b/i.test(said)) name = 'Cash back';
  if (!name && refund && /\bdeposit\b/i.test(said)) name = 'Deposit';
  if (!name && refund && note) [name, note] = [note, '']; // "got reimbursed 45 for gas"
  if (income && /^(?:found|inherited|gift)$/i.test(name))
    name = { found: 'Found money', inherited: 'Inheritance', gift: 'Gift' }[name.toLowerCase()];
  // It has the shape of a purchase, but a gift from someone unknown, or interest, may as well have come in.
  if (
    !refund &&
    !spent &&
    !moving &&
    !limit &&
    !borrowed &&
    (income ? !sureIn(said) : maybeIn(said, name, note))
  )
    problems.push('way');
  if (!name && filed.category) name = filed.category;
  const known = /\p{L}/u.test(name);
  if (!known && !income) problems.push('description');
  return {
    kind: refund ? 'refund' : income ? 'income' : 'expense',
    place,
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
    for (const m of said.matchAll(new RegExp(pattern, 'gi'))) {
      const id = readAccount(`on my ${tidy(m[1])}`, accounts).account?.id;
      if (id) return id;
    }
    return undefined;
  };
  const only = (kind) => {
    const fit = accounts.filter((a) => a.kind === kind);
    return fit.length === 1 ? fit[0].id : undefined;
  };
  const from = one('\\b(?:from|out of) (?:my |the )?(.+?)(?= (?:to|into|in) |$)');
  const to = paidCard
    ? (paidCard.id ?? only('credit-card'))
    : (one('\\b(?:to|into|in|towards?) (?:my |the )?(.+?)(?= from |$)') ??
      (/\b(?:withdrew|withdrawal|atm)\b/i.test(said) ? only('cash') : undefined));
  return { from: from === to ? undefined : from, to };
}

// ── Category ──────────────────────────────────────────────────────────────────
const isDefault = (e) =>
  e.category === 'Uncategorized' || (e.kind === 'income' && e.category === 'Income');
/** The same merchant, and not one of another sort that starts alike: "Uber" is not "UBER EATS". */
const sameShop = (name, bank) =>
  sameName(name, bank) &&
  // A bank puts the store's number and its city behind the name, and "BELLAS 0412 ORANGE CA" sells no oranges.
  starterGroup(name)?.names ===
    starterGroup(bank.replace(/(?<=\p{L}.*)[\s#*]+\d{3,}.*$/u, ''))?.names;
/** How the user filed this merchant before: the most used category, the latest one on a tie. */
function fromHistory(w, kind, name) {
  const counts = new Map(),
    seen = new Map();
  for (let i = w.entries.length - 1; i >= 0; i--) {
    const e = w.entries[i];
    if (e.kind !== kind || e.splits || isDefault(e)) continue;
    if (!seen.has(e.description)) seen.set(e.description, sameShop(name, e.description));
    if (seen.get(e.description)) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return top && { category: top[0], count: top[1] };
}
/** The user's own categories: `mine` picks theirs for a built-in type, `named` finds the one a word names. */
function categoriesOf(w) {
  const used = new Map(),
    see = (c) => c && !used.has(key(c)) && used.set(key(c), c);
  for (const b of w.budgets) see(b.category);
  for (const e of w.entries) {
    see(e.category);
    for (const part of e.splits ?? []) see(part.category);
  }
  const mine = (names) => {
    for (const name of names) if (used.has(key(name))) return used.get(key(name));
    return names[0];
  };
  const one = (s) => key(s).replace(/ies$/, 'y').replace(/s$/, ''); // "grocery" is "Groceries"
  const named = (word) => {
    const exact = used.get(key(word)) ?? [...used.values()].find((c) => one(c) === one(word)),
      group = exact ? undefined : GROUPS.find(({ names }) => one(names[0]) === one(word));
    return exact ?? (group && mine(group.names));
  };
  return { mine, named };
}
/** @returns {{category: string, why: string}} */
function pickCategory(w, read) {
  const { mine, named } = categoriesOf(w);
  if (read.category) return { category: named(read.category) ?? read.category, why: 'you said so' };
  if (read.kind === 'income') {
    const past = fromHistory(w, 'income', read.description);
    if (past) return { category: past.category, why: 'how you filed it before' };
    return read.wages
      ? { category: mine(SALARY), why: 'a guess' }
      : { category: 'Income', why: 'a guess' };
  }
  const shop = starterGroup(read.description, { place: read.place }),
    // A place or a gift card that was used is not what was bought.
    thing = /^(?:at|from|used) /i.test(read.note)
      ? undefined
      : starterGroup(read.note, { shop: false }),
    past = fromHistory(w, 'expense', read.description);
  const guess = (group, from) => ({ category: mine(group.names), why: `a guess from “${from}”` });
  // At a store that sells everything, the thing bought decides: a gift from Target, gas at Costco. Something to eat or
  // drink decides anywhere, but coffee or beer from a supermarket is still groceries.
  const [where, what] = [shop?.names[0], thing?.names[0]];
  const decides =
    what === 'Dining'
      ? where !== 'Groceries' ||
        /^(?:lunch|dinner|breakfast|brunch|supper|takeout)$/.test(thing.word)
      : GENERAL.has(where) && !ON_TOP.has(what);
  if (thing && (shop ? decides && what !== where : !past)) return guess(thing, read.note);
  if (past) return { category: past.category, why: 'how you filed it before' };
  if (shop) return guess(shop, read.description);
  return { category: 'Uncategorized', why: 'not recognised' };
}

// ── Draft ─────────────────────────────────────────────────────────────────────
/**
 * The account to suggest. Spending: the one of the latest purchase added by hand, else a checking account. A refund goes
 * back to where the purchase was. Income goes where income went before, and never to a card or a loan on a guess.
 */
function usualAccount(w, accounts, { kind, description }) {
  const open = new Map(accounts.map((a) => [a.id, a])),
    latest = (fits) =>
      open.get(w.entries.findLast((e) => open.has(e.accountId) && fits(e))?.accountId);
  const holds = accounts.filter((a) => !liability(a.kind));
  if (kind === 'income') {
    const into = (e) => e.kind === 'income' && !liability(open.get(e.accountId).kind);
    const same = latest((e) => into(e) && sameName(description, e.description)),
      last = same ?? latest(into);
    if (last)
      return { account: last, why: same ? 'where it went before' : 'where your last income went' };
    return {
      account: holds.find((a) => a.kind === 'checking') ?? holds[0] ?? accounts[0],
      why: 'a guess',
    };
  }
  const bought =
    kind === 'refund' &&
    latest((e) => e.kind === 'expense' && sameShop(description, e.description));
  if (bought) return { account: bought, why: 'where you paid' };
  const last = latest((e) => !e.batchId && ['expense', 'refund'].includes(e.kind));
  if (last) return { account: last, why: 'same as your last one' };
  return { account: accounts.find((a) => a.kind === 'checking') ?? accounts[0], why: 'a guess' };
}
/** What is unclear: the sentence shown, the field left empty for it, and the page that fits better, if any. */
const PROBLEMS = {
  unspent: {
    text: 'It sounds like this has not happened, or not yet. If it has, enter the date.',
    field: 'date',
  },
  both: { text: 'I heard money out and money in. Add them one at a time.' },
  direction: {
    text: 'Borrowed money comes in, but it is not earned. Check the type and the category.',
    field: 'kind',
  },
  way: {
    text: 'I could not tell whether this came in or went out. Check the type.',
    field: 'kind',
  },
  share: { text: 'I heard a shared bill. Enter your part.', field: 'amount' },
  count: { text: 'I heard how many, not what it cost. Enter the total.', field: 'amount' },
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
    ({ account, why } = usualAccount(w, choice.length ? choice : among, read));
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

/** What quickask.js reads questions with. */
export {
  MONEY,
  MONTH,
  MONTHS,
  WEEKDAYS,
  categoriesOf,
  cut,
  digits,
  key,
  oneLine,
  putBack,
  readAccount,
  readDate,
  sameShop,
  spoken,
  tidy,
  titled,
  withoutFillers,
};
