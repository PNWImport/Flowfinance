import { add, balances, budgetRows, dayShift, liability } from './domain.js';
import {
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
} from './quickadd.js';
import { isShop, starterGroup } from './starter.js';

/**
 * Answers a question typed or spoken into Quick add ("How much did I spend on food last month?") from the ledger on
 * this device. Plain rules, no model and no network. An answer always says which days and how many transactions it
 * counted, and a question that is not fully understood gets no number at all: a wrong total is worse than none.
 */

const LONG_MONTHS =
  'January February March April May June July August September October November December'.split(
    ' '
  );

// ── When ──────────────────────────────────────────────────────────────────────
/** A whole month; 0 is December of the year before. */
function wholeMonth(year, month, count = 1) {
  const first = new Date(Date.UTC(year, month - 1, 1)),
    last = new Date(Date.UTC(year, month - 1 + count, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}
/** The same day some months back; 31 March minus one month is the last of February. */
function monthsBack(day, n) {
  const [y, m, d] = day.split('-').map(Number),
    last = wholeMonth(y, m - n).to;
  return d > Number(last.slice(8)) ? last : last.slice(0, 8) + day.slice(8);
}
/**
 * The days a question is about, taken out of it; without any, this month.
 *
 * @returns {{rest: string, from?: string, to?: string, said: string, given?: boolean, unclear?: boolean}}
 */
function readPeriod(text, today) {
  const year = Number(today.slice(0, 4)),
    month = Number(today.slice(5, 7)),
    weekday = new Date(today).getUTCDay();
  let m;
  const find = (pattern) => (m = new RegExp(pattern, 'i').exec(text));
  const take = (days, said) => ({ rest: cut(text, m), ...days, said, given: true });
  const inMonth = (y, n) => {
    const days = wholeMonth(y, n),
      at = Number(days.from.slice(0, 4));
    return take(
      days,
      `in ${LONG_MONTHS[Number(days.from.slice(5, 7)) - 1]}${at === year ? '' : ` ${at}`}`
    );
  };
  const inYear = (y) => take({ from: `${y}-01-01`, to: `${y}-12-31` }, `in ${y}`);
  const unclear = { rest: text, said: '', unclear: true };
  const IN = '\\b(?:(?:in|for|over|during|within|of|from) )?';

  if (find(`${IN}(?:all[- ]?time|ever)\\b`)) return take({}, 'in all');
  // since …, up to today
  if (find(`\\bsince (?:last )?(${MONTH})(?:,? (20\\d\\d))?(?! \\d)\\b`)) {
    const n = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1,
      y = m[2] ? Number(m[2]) : n > month ? year - 1 : year,
      from = wholeMonth(y, n).from;
    if (from > today) return unclear;
    return take({ from, to: today }, `since ${LONG_MONTHS[n - 1]}${y === year ? '' : ` ${y}`}`);
  }
  if (find('\\bsince (?:the )?(?:start|beginning) of (?:the |this )?(month|year)\\b'))
    return /m/i.test(m[1][0])
      ? take({ from: today.slice(0, 8) + '01', to: today }, 'since the start of the month')
      : take({ from: `${year}-01-01`, to: today }, 'since the start of the year');
  if (find('\\bsince (?=\\S)')) {
    const day = readDate(text.replace(/\bsince (?:on )?(?:last )?/i, 'on '), today);
    if (day.problem || day.rest.includes('on ' + text.slice(m.index + 6))) return unclear;
    return {
      ...day,
      from: day.date,
      to: today,
      said: `since ${inWords(day.date, year)}`,
      given: true,
    };
  }
  if (
    find(
      `${IN}(?:the )?(?:last|past|previous) (\\d{1,3}|couple(?: of)?) (day|week|month|year)s?\\b`
    )
  ) {
    const n = /^\d/.test(m[1]) ? Number(m[1]) : 2,
      unit = m[2].toLowerCase();
    if (!n) return unclear;
    const from =
      unit === 'day' || unit === 'week'
        ? dayShift(today, 1 - n * (unit === 'week' ? 7 : 1))
        : dayShift(monthsBack(today, n * (unit === 'year' ? 12 : 1)), 1);
    return take({ from, to: today }, `in the last ${n} ${unit}${n === 1 ? '' : 's'}`);
  }
  if (
    find(
      `${IN}(the )?(this|last|past|this past|previous|current) (week|weekend|month|quarter|year)\\b`
    )
  ) {
    const which = m[2].toLowerCase(),
      unit = m[3].toLowerCase(),
      back = /last|previous/.test(which) ? 1 : 0;
    // "over the past month" runs up to today, "last month" is the one before this.
    if (/past/.test(which) || (m[1] && which === 'last')) {
      if (unit === 'week')
        return take({ from: dayShift(today, -6), to: today }, 'in the last 7 days');
      if (unit === 'month')
        return take({ from: dayShift(monthsBack(today, 1), 1), to: today }, 'in the last month');
      if (unit === 'year')
        return take({ from: dayShift(monthsBack(today, 12), 1), to: today }, 'in the last year');
    }
    if (unit === 'month') return inMonth(year, month - back);
    if (unit === 'year') return inYear(year - back);
    if (unit === 'quarter')
      return take(
        wholeMonth(year, Math.floor((month - 1) / 3) * 3 + 1 - back * 3, 3),
        `${back ? 'last' : 'this'} quarter`
      );
    if (unit === 'week') {
      const from = dayShift(today, -weekday - back * 7); // Sunday to Saturday; the answer shows the days
      return take({ from, to: dayShift(from, 6) }, `${back ? 'last' : 'this'} week`);
    }
    const running = weekday === 6 || weekday === 0,
      saturday = dayShift(today, -((weekday + 1) % 7) - (running && back ? 7 : 0));
    return take({ from: saturday, to: dayShift(saturday, 1) }, `${back ? 'last' : 'this'} weekend`);
  }
  if (find('\\b(?:so far |earlier )?(?:today|tonight)\\b|\\bthis (?:morning|afternoon|evening)\\b'))
    return take({ from: today, to: today }, 'today');
  // One day: "yesterday", "on Friday", "on December 24th"
  const day = readDate(text, today);
  if (!day.problem && day.rest !== text)
    return {
      ...day,
      from: day.date,
      to: day.date,
      said: day.date === dayShift(today, -1) ? 'yesterday' : `on ${inWords(day.date, year)}`,
      given: true,
    };
  const names = LONG_MONTHS.join('|');
  if (
    find(
      `\\b(?:back )?(?:in|for|during|of|from) (?:(this|last) )?(${MONTH})\\.?(?:,? (20\\d\\d))?(?! \\d)\\b`
    ) ||
    find(`\\b(this|last) (${MONTH})(?:,? (20\\d\\d))?\\b`) ||
    find(`\\b()(${names.replace('May|', '')})(?:,? (20\\d\\d))?(?:['’]s)?\\b`)
  ) {
    const n = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1,
      last = /last/i.test(m[1]) && n === month;
    return inMonth(m[3] ? Number(m[3]) : n > month || last ? year - 1 : year, n);
  }
  if (find(`${IN}(20\\d\\d)\\b`)) return inYear(Number(m[1]));
  return day.problem ? unclear : { ...inMonthNow(year, month), rest: text };
}
const inMonthNow = (year, month) => ({
  ...wholeMonth(year, month),
  said: `in ${LONG_MONTHS[month - 1]}`,
});
const inWords = (day, thisYear) =>
  new Date(day + 'T00:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    ...(Number(day.slice(0, 4)) === thisYear ? {} : { year: 'numeric' }),
  });
/** Left over after the period: another one, or a question about a rhythm. */
const MORE_TIME = new RegExp(
  `\\b(?:days?|daily|weeks?|weekly|weekends?|months?|monthly|years?|yearly|annual(?:ly)?|quarters?|today|yesterday|tomorrow|since|until|till|before|after|between|ago|20\\d\\d|${WEEKDAYS.join('|')}|${LONG_MONTHS.join('|').replace('|May|', '|')})\\b`,
  'i'
);

// ── Is it a question? ─────────────────────────────────────────────────────────
const LEAD =
  /^(?:(?:hey|hi|hello|ok|okay|so|and|well|please|now|just|quick question|(?:can|could|would|will) you(?: please)?|(?:please )?(?:tell|show|give) (?:me|us)|do you know|i(?: want| need|['’]d like| would like) to (?:know|see)|i wonder|i['’]m wondering|let me (?:see|know)|check)\b[\s,:]*)+/i;
const SHOW =
  /\b(?:show|tell|give) (?:me|us)\b|\bto (?:know|see)\b|\bwonder(?:ing)?\b|\blet me\b|\bcheck\b/i;
/** With one of these at the start it is a question, whatever follows. */
const ASKS =
  /^(?:how(?:['’]?s| (?:much|many|often|am|are|is))|compare|what(?:['’]?s| is| was| are| were| did| do| does| have| has)|where (?:did|does|do|is|are|has|have|was)|which|when (?:did|was|is)|why|who)\b/i;
/** These are one only when no number is left: "did I spend 50 at Walmart" may be a purchase put as a question. */
const MAY_ASK = new RegExp(
  `^(?:what (?:i|we)(?:['’]ve| have)? (?:spen[dt]|pa(?:y|id)|ma[dk]e|earn(?:ed)?)|(?:did|do|does|have|has|am|are|is|was|were) (?:i|we|my|our|it|there)|(?:can|could|should|will) (?:i|we) (?!(?:please |just )?(?:add|log|record|track|enter|put|take|note|file)\\b)|(?:my |our |the |total |all |overall )*(?:[\\p{L}&'’ -]{2,40} )??(?:spending|expenses|balance|budget left)\\b)|\\?$`,
  'iu'
);

// ── What about ────────────────────────────────────────────────────────────────
const any = (words) => words.replaceAll(', ', '|');
/** Words that carry the question and not what it is about, taken off the front one by one. */
const FRONT = new RegExp(
  `^(?:${any(
    "how much, how many, how often, how['’]?s, how is, how are, how many times, times, time, what, what['’]?s, what is, is, are, was, were, did, do, does, have, has, had, got, i, we, i['’]ve, we['’]ve, me, us, my, our, the, a, an, any, all, of, money, total, totals, overall, amount, sum, much, been, go, went, gone, going, get, spent, spend, spending, expenses, pay, paid, paying, buy, bought, buying, purchased, make, made, ordered, order, visited, visit, shopped, shop, blown, blow, blew, dropped, drop, wasted, waste, used, use, at, on, in, for, to, from, towards, toward, already, just, really, so far, it, that, there, purchases, purchase, transactions, costs, cost, come, came"
  )})(?![\\p{L}\\p{N}'’&]|-\\p{L})[\\s,]*`,
  'iu'
);
const BACK = new RegExp(
  `(?:^|\\s)(?:${any(
    'cost me, cost us, costs, cost, costing me, run me, spending, spendings, expenses, purchases, transactions, category, total, in total, overall, altogether, all together, so far, already, please, now, right now, currently, for, on, at, in, to, from, with, me, i, it, go, going, is, was, are, been'
  )})$`,
  'i'
);
/** The subject must be a plain name: what is still a sentence was not understood. */
const STILL_A_SENTENCE = new RegExp(
  `(?<![\\p{L}'’])(?:${any(
    "i, we, me, my, did, do, does, have, had, is, was, were, spend, spent, pay, paid, how, what, when, why, who, which, than, versus, vs, compared?, compare, average, avg, per, each, every, usually, normally, typically, more, less, least, except, excluding, besides, without, not, don['’]t, didn['’]t, next, will, should, would, could, can, afford, save, saved, saving, invest, invested, transfer, transferred, move, moved, put, withdraw, withdrew, refund, refunded, returned, over, under, if, until, that, this, those, it, make, made, get, got"
  )})(?![\\p{L}'’])`,
  'iu'
);
const WHERE_MOST =
  /\bwhere (?:did|does|do|is|has|have|was|are)\b.*\b(?:money|cash|paycheck|it|income|spending)\b.*\b(?:go|went|gone|going)\b|\b(?:top|biggest|largest|highest|main) (?:\d+ )?(?:categor(?:y|ies)|expenses?|spending|purchases?|costs?)\b|\b(?:spen[dt]|spending)\b.*\bthe most(?: money)?(?: on)?\b|\bmost of my (?:money|spending|income)\b/i;

const EXAMPLES =
  'Try “How much did I spend on food last month?”, “How much is left in my grocery budget?” or “How much is in checking?”';
const cannot = (title = 'I can’t answer that one yet.', note = EXAMPLES) => ({
  title,
  facts: [],
  note,
  unanswered: true,
});
const noAccount = (said) => cannot(`There is no “${putBack(said)}” account here.`, '');
const list = (parts) =>
  parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const words = (s) => key(s).match(/[\p{L}\p{N}]+/gu) ?? [];
/** True when the words stand in a text one after the other: "rent" in "January rent", not in "Parent's". */
const mentions = (text, said) =>
  ` ${words(text).join(' ')} `.includes(` ${words(said).join(' ')} `);

/** What a name in a question stands for: one of the user's categories, a shop, or a word in their transactions. */
function subjectOf(w, name, atPlace) {
  const { mine, named } = categoriesOf(w),
    rows = w.entries.filter((e) => e.kind !== 'transfer'),
    shop = () => rows.some((e) => sameShop(name, e.description));
  const category = named(name);
  if (category && !(atPlace && shop()))
    return {
      category,
      ...(same(category, name)
        ? {}
        : { note: `“${titled(name)}” is filed under ${category} here.` }),
    };
  if (shop()) return { shop: titled(name, true) };
  const word = [name, stem(name)].find((said) => rows.some((e) => mentions(textOf(e), said)));
  if (word) return { word, note: `Counted: transactions with “${word}” in the name or the note.` };
  const group = !atPlace && !isShop(name) && starterGroup(name, { shop: false });
  if (group) {
    const filed = mine(group.names);
    return {
      category: filed,
      note: `“${titled(name)}” is filed under ${filed}, and this is all of ${filed}.`,
    };
  }
  return { shop: titled(name, true) };
}
const textOf = (e) => `${e.description} | ${e.note ?? ''}`;
const stem = (s) => key(s).replace(/ies$/, 'y').replace(/s$/, '');
const same = (a, b) => stem(a) === stem(b);

/** Takes the grammar off a question. What is left is what it is about, or nothing for all of it. */
function readSubject(w, text) {
  const whole = (s) =>
    !!categoriesOf(w).named(s) ||
    starterGroup(s)?.word === words(s.replace(/['’.]/g, '').replace(/&/g, ' and ')).join('') ||
    w.entries.some((e) => key(e.description) === key(s));
  let s = tidy(text),
    place = false;
  for (let m; s && !whole(putBack(s)) && (m = FRONT.exec(s));) {
    place = /^(?:at|from)\b/i.test(m[0]) || (place && /^(?:the|my|a|an)\b/i.test(m[0]));
    s = tidy(s.slice(m[0].length));
  }
  for (let m; s && !whole(putBack(s)) && (m = BACK.exec(s));) s = tidy(s.slice(0, m.index));
  return { name: putBack(s), place };
}

// ── Answers ───────────────────────────────────────────────────────────────────
/**
 * @param w the workspace
 * @param {(minor: number, currency: string) => string} money how the page writes an amount (hidden in privacy mode)
 * @returns {{title: string, facts: [string, string][], note?: string, unanswered?: boolean} | undefined} undefined
 *   when the sentence is not a question
 */
export function answerQuestion(w, sentence, today, money) {
  const asked = tidy(withoutFillers(oneLine(sentence))),
    lead = LEAD.exec(asked)?.[0] ?? '',
    question = tidy(asked.slice(lead.length));
  if (!question || new RegExp(MONEY, 'i').test(question)) return undefined;
  const period = readPeriod(digits(spoken(question)), today);
  const open = ASKS.test(question),
    shown = SHOW.test(lead) && !/^(?:add|log|record|track|enter|put|note|file)\b/i.test(question);
  if (!open && !shown && !MAY_ASK.test(question) && !/\?\s*$/.test(sentence)) return undefined;
  if (!open && /(?<![\p{L}\p{N}-])\d/u.test(period.rest)) return undefined;

  const rest = tidy(
    period.rest.replace(/\b(?:so far|altogether|in total|right now|currently|exactly)\b/gi, ' ')
  );
  if (/\bnet worth\b/i.test(rest)) return cannot('Your net worth is on this page, just below.', '');
  if (period.unclear || MORE_TIME.test(rest)) return cannot();
  const accounts = w.accounts.filter((a) => !a.archived);
  const ask = { w, rest, period, today, money, accounts };
  return (
    (/\b(?:budget|left|remaining|still spend)\b/i.test(rest) && leftAnswer(ask)) ||
    (/\b(?:balances?|owe|in the bank|(?:do|have) (?:i|we) (?:have|got)|(?:is|['’]?s|are|money) in)\b/i.test(
      rest
    ) &&
      balanceAnswer(ask)) ||
    (/\b(?:ma[dk]e|earn(?:ed|ings)?|income|get paid|got paid|been paid|paid me|bring in|brought in|receive[d]?|came in|come in|g[eo]t (?:paid )?from|g[eo]t\b.*\bfrom)\b/i.test(
      rest
    ) &&
      !/\b(?:spen[dt]|purchases?|transactions)\b/i.test(rest) &&
      flowAnswer(ask, 'income')) ||
    (WHERE_MOST.test(rest) && flowAnswer({ ...ask, rest: '' }, 'expense')) ||
    (/\b(?:spen[dt]|spending|expenses?|pa(?:y|id)|cost|costs|b(?:uy|ought)|go|been|visit(?:ed)?|order(?:ed)?|shop(?:ped)?|drop(?:ped)?|blow|blew|blown|purchases?|transactions|waste[d]?|use[d]?)\b/i.test(
      rest
    ) &&
      flowAnswer(ask, 'expense')) ||
    // "how much was my rent": only what is in the ledger, not "how much is a flight to Paris"
    (/^how much (?:is|was|are|were)\b/i.test(rest) &&
      flowAnswer({ ...ask, onlyKnown: true }, 'expense')) ||
    cannot()
  );
}

/** "How much is left in my food budget?", "Am I over budget?" */
function leftAnswer({ w, rest, period, money, accounts }) {
  const left = tidy(
    rest.replace(
      /\b(?:budgets?|left|left over|remaining|still|can|spend|over|under|on track|am|within|with)\b/gi,
      ' '
    )
  );
  const toBudget = /\b(?:budget|spend)\b/i.test(rest);
  if (!toBudget && readAccount(rest, accounts).said) return undefined; // "how much do I have left in checking"
  const { name } = readSubject(w, left);
  if (!name && !toBudget) return undefined; // "how much money do I have left"
  if (STILL_A_SENTENCE.test(name)) return cannot();
  const month = period.from?.slice(0, 7);
  if (!month || !isMonth(period))
    return cannot('Budgets are kept by month, so ask about one month.', '');
  const rows = budgetRows(w, month);
  const line = (b) =>
    b.remainingMinor < 0
      ? `${money(-b.remainingMinor, b.currency)} over, of ${money(b.limitMinor, b.currency)}`
      : `${money(b.remainingMinor, b.currency)} left of ${money(b.limitMinor, b.currency)}`;
  if (!name) {
    if (!rows.length) return { title: `You have no budgets ${period.said}.`, facts: [] };
    const over = rows.filter((b) => b.remainingMinor < 0);
    return {
      title: over.length
        ? `Over budget ${period.said}: ${list(over.map((b) => b.category))}`
        : `No budget is over ${period.said}.`,
      facts: [...rows]
        .sort(
          (a, b) => a.remainingMinor / (a.limitMinor || 1) - b.remainingMinor / (b.limitMinor || 1)
        )
        .map((b) => [b.category, line(b)]),
    };
  }
  // A budget is for a category, so "my rent budget" is the one that rent is filed under.
  const { mine: pick, named } = categoriesOf(w),
    group = starterGroup(name, { shop: false }),
    category = named(name) ?? (group && pick(group.names));
  if (!category) return cannot();
  const mine = rows.filter((b) => key(b.category) === key(category));
  if (!mine.length)
    return {
      title: `There is no budget for ${category} ${period.said}.`,
      facts: [],
    };
  return {
    title: `${mine[0].category}: ${list(
      mine.map((b) =>
        b.remainingMinor < 0
          ? `${money(-b.remainingMinor, b.currency)} over budget`
          : `${money(b.remainingMinor, b.currency)} left`
      )
    )} ${period.said}`,
    facts: mine.flatMap((b) => [
      ['Budget', money(b.limitMinor, b.currency)],
      ['Spent', money(b.spentMinor, b.currency)],
    ]),
    ...(same(category, name) ? {} : { note: `“${titled(name)}” is filed under ${category} here.` }),
  };
}
const isMonth = ({ from, to }) =>
  from?.endsWith('-01') && to === wholeMonth(Number(from.slice(0, 4)), Number(from.slice(5, 7))).to;

/** "How much is in checking?", "What's my Visa balance?", "How much do I owe?" */
function balanceAnswer({ w, rest, period, today, money, accounts }) {
  if (period.given && !(period.from === today && period.to === today))
    return cannot('I only know balances as of now.', '');
  const now = balances(w),
    owing = /\bowe\b/i.test(rest);
  let found = readAccount(rest, accounts),
    left = found.rest;
  if (!found.said) {
    // "my checking balance", "the Visa": no "in" or "on" before the name
    const bare = tidy(
      rest.replace(
        /\b(?:balances?|accounts?|owe|what['’]?s|what is|how much|the|my|our|is|of|on|for)\b/gi,
        ' '
      )
    );
    if (bare) {
      found = readAccount(`on my ${bare}`, accounts);
      left = found.account || found.several ? found.rest.replace(/\b(?:on|my)\b/gi, ' ') : rest;
    }
  }
  const picked = found.account ? [found.account] : (found.several ?? []);
  if (found.said && !picked.length) return noAccount(found.said);
  const over = tidy(
    readSubject(w, left).name.replace(
      /\b(?:balances?|accounts?|owe|left|bank|credit|cards?|debt|with|right|savings)\b/gi,
      ' '
    )
  );
  if (over) return undefined;
  const shown = picked.length
    ? picked
    : owing
      ? accounts.filter((a) => liability(a.kind) && now.get(a.id) < 0)
      : accounts.filter((a) => ['checking', 'savings', 'cash'].includes(a.kind));
  const say = (a) => {
    const value = now.get(a.id);
    return liability(a.kind)
      ? value < 0
        ? `${money(-value, a.currency)} owed`
        : money(value, a.currency)
      : money(value, a.currency);
  };
  if (!shown.length)
    return {
      title: owing ? 'You owe nothing on the accounts here.' : 'There is no such account here.',
      facts: [],
    };
  if (shown.length === 1) {
    const [a] = shown,
      value = now.get(a.id);
    return {
      title: liability(a.kind)
        ? value < 0
          ? `You owe ${money(-value, a.currency)} on ${a.name}`
          : `You owe nothing on ${a.name}`
        : `${a.name} has ${money(value, a.currency)}`,
      facts: [],
      note: AS_OF,
    };
  }
  const sums = new Map();
  for (const a of shown) sums.set(a.currency, add(sums.get(a.currency) ?? 0, now.get(a.id)));
  const debts = shown.every((a) => liability(a.kind));
  return {
    title: `You ${debts ? 'owe' : 'have'} ${list([...sums].map(([c, n]) => money(debts ? Math.abs(n) : n, c)))}${
      picked.length || debts ? '' : ' in checking, savings and cash'
    }`,
    facts: shown.map((a) => [a.name, say(a)]),
    note: AS_OF,
  };
}
const AS_OF = 'From what is in FlowFinance. Your bank may show something newer.';

/** Money that went out ("on food", "at Costco", "on my Visa") or came in, over some days. */
function flowAnswer({ w, rest, period, today, money, accounts, onlyKnown }, kind) {
  const income = kind === 'income',
    year = Number(today.slice(0, 4)),
    counting = /^how (?:many|often)\b/i.test(rest);
  if (/^(?:when|why|who|which)\b/i.test(rest)) return cannot();
  const paid = readAccount(rest, accounts);
  if (paid.several) return cannot('More than one account fits. Say its name.', '');
  if (paid.said && !paid.account) return noAccount(paid.said);
  let text = paid.account ? paid.rest : rest;
  if (income)
    text = text.replace(
      /\b(?:make|made|earn|earned|earnings|income|get paid|got paid|been paid|paid me|bring in|brought in|receive[d]?|came in|come in)\b/gi,
      ' '
    );
  const { name, place } = readSubject(w, text);
  const filters = [];
  if (name) {
    // "on groceries at Costco", "at Costco on groceries": both
    const one = subjectIsOne(w, name),
      two = one ? null : /^(.+?) (?:at|from) (.+)$/i.exec(name),
      swapped = one || two || !place ? null : /^(.+?) (?:on|for) (.+)$/i.exec(name),
      parts = two
        ? [
            [two[1], false],
            [two[2], true],
          ]
        : swapped
          ? [
              [swapped[2], false],
              [swapped[1], true],
            ]
          : [[name, place]];
    for (const [part, at] of parts) {
      const plain = readSubject(w, part).name;
      if (!plain) continue;
      if (/^(?:work|my job)$/i.test(plain) && income) continue;
      if (!subjectIsOne(w, plain)) {
        if (/ (?:and|or) /i.test(plain)) return cannot('One thing at a time, please.');
        if (STILL_A_SENTENCE.test(plain)) return cannot();
      }
      filters.push(income ? { shop: titled(plain, true) } : subjectOf(w, plain, at));
    }
  }
  if (
    onlyKnown &&
    (!filters.length ||
      !w.entries.some((e) => e.kind === 'expense' && filters.every((f) => fits(e, f))))
  )
    return undefined;
  const sums = new Map(),
    rows = [];
  for (const e of w.entries) {
    if (e.kind === 'transfer' || (e.kind === 'income') !== income) continue;
    if ((period.from && e.date < period.from) || (period.to && e.date > period.to)) continue;
    if (paid.account && e.accountId !== paid.account.id) continue;
    if (!filters.every((f) => fits(e, f))) continue;
    const category = filters.find((f) => f.category)?.category,
      parts = partsOf(e).filter((p) => !category || key(p.category) === key(category));
    const sign = e.kind === 'refund' ? -1 : 1,
      amount = parts.reduce((n, p) => add(n, p.amountMinor), 0),
      sum = sums.get(e.currency) ?? { total: 0, categories: new Map() };
    sum.total = add(sum.total, sign * amount);
    for (const p of parts)
      sum.categories.set(
        p.category,
        add(sum.categories.get(p.category) ?? 0, sign * p.amountMinor)
      );
    sums.set(e.currency, sum);
    rows.push({ e, amount });
  }
  const about = filters
    .map((f) =>
      f.category
        ? ` on ${f.category}`
        : f.shop
          ? ` ${income ? 'from' : 'at'} ${f.shop}`
          : ` on “${f.word}”`
    )
    .join('');
  const where = `${about}${paid.account ? ` ${income ? 'into' : paid.account.kind === 'credit-card' ? 'with' : 'from'} ${paid.account.name}` : ''} ${period.said}`;
  const note = filters.map((f) => f.note).find(Boolean);
  const days = ['Days', period.from ? span(period, year) : 'All of your transactions'];
  if (!rows.length && onlyKnown) return cannot();
  if (!rows.length)
    return {
      title: income ? `You received nothing${where}` : `Nothing spent${where}`,
      facts: [days],
      note: note ?? 'Only what is in FlowFinance counts.',
    };
  const total = list([...sums].map(([c, s]) => money(Math.abs(s.total), c))),
    refunds = rows.filter((r) => r.e.kind === 'refund').length,
    bought = rows.length - refunds,
    allBack = [...sums.values()].every((s) => s.total < 0);
  const facts = [
    days,
    [
      'Counted',
      income
        ? many(rows.length, 'payment')
        : list([
            ...(bought ? [many(bought, 'purchase')] : []),
            ...(refunds ? [many(refunds, 'refund')] : []),
          ]),
    ],
  ];
  const [only] = filters;
  if (!income && filters.length === 1 && only.category && !paid.account && isMonth(period))
    for (const b of budgetRows(w, period.from.slice(0, 7)))
      if (key(b.category) === key(only.category))
        facts.push([
          'Budget',
          b.remainingMinor < 0
            ? `${money(-b.remainingMinor, b.currency)} over`
            : `${money(b.remainingMinor, b.currency)} left of ${money(b.limitMinor, b.currency)}`,
        ]);
  if (!filters.length && !income && !allBack)
    facts.push([
      'Most on',
      [...sums]
        .flatMap(([c, s]) =>
          [...s.categories]
            .filter(([, n]) => n > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([name, n]) => `${name} ${money(n, c)}`)
        )
        .join('\n'),
    ]);
  else
    facts.push([
      'Latest',
      rows
        .sort((a, b) => b.e.date.localeCompare(a.e.date))
        .slice(0, 3)
        .map(
          ({ e, amount }) =>
            `${e.date} · ${e.description} · ${money(amount, e.currency)}${e.kind === 'refund' ? ' back' : ''}`
        )
        .join('\n'),
    ]);
  return {
    title: income
      ? `You received ${total}${where}`
      : allBack
        ? `You got back ${total} more than you spent${where}`
        : counting && /\b(?:times|often)\b/i.test(rest)
          ? `${many(bought, 'time')}${where}, ${total} in all`
          : `You spent ${total}${where}`,
    facts,
    ...(note ? { note } : {}),
  };
}
const partsOf = (e) => e.splits ?? [{ category: e.category, amountMinor: Math.abs(e.deltaMinor) }];
const fits = (e, { category, shop, word }) =>
  category
    ? partsOf(e).some((p) => key(p.category) === key(category))
    : shop
      ? sameShop(shop, e.description)
      : mentions(textOf(e), word);
/** A name that only looks like two: "Bed Bath and Beyond", or a category such as "Gas & Electric". */
const subjectIsOne = (w, name) =>
  !!categoriesOf(w).named(name) ||
  w.entries.some((e) => key(e.description) === key(name)) ||
  oneShop(name);
const oneShop = (name) => {
  const squeezed = (s) => words(s.replace(/['’.]/g, '').replace(/&/g, ' and ')).join('');
  return starterGroup(name)?.word === squeezed(name);
};
const span = ({ from, to }, year) =>
  from === to
    ? inWords(from, year)
    : `${inWords(from, from.slice(0, 4) === to.slice(0, 4) ? Number(from.slice(0, 4)) : year)} to ${inWords(to, year)}`;
