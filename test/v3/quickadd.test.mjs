// Quick add: a spoken or typed sentence becomes a draft. A wrong amount, a wrong day or income taken for spending is
// worse than a question, so half of these tables are sentences that must be asked about.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { alreadyThere, budgetEffect, draftEntry } from '../../v3/dist/quickadd.js';
import {
  createAccount,
  emptyWorkspace,
  record,
  setBudget,
  validate,
} from '../../v3/dist/domain.js';

const TODAY = '2027-01-01'; // a Friday
function ledger() {
  const w = emptyWorkspace();
  const add = (name, kind, currency = 'USD') =>
    createAccount(w, { name, kind, currency, openingMinor: 0 });
  const accounts = {
    checking: add('Everyday Checking', 'checking'),
    visa: add('Visa Rewards', 'credit-card'),
    savings: add('Rainy Day', 'savings'),
    euro: add('Euro trip', 'checking', 'EUR'),
  };
  return { w, ...accounts };
}
const { w, ...accounts } = ledger();
const nameOf = (id) => Object.keys(accounts).find((k) => accounts[k].id === id);
const draft = (sentence, book = w, today = TODAY) => draftEntry(book, sentence, today);
/** "expense 150.00 Lowe's (Paint)": the money, its direction, and what the ledger would say. */
const said = (sentence) => {
  const { entry: e } = draft(sentence);
  const amount = e.amountMinor === undefined ? '?' : (e.amountMinor / 100).toFixed(2);
  return `${e.kind} ${amount} ${e.description || '?'}${e.note ? ` (${e.note})` : ''}`;
};
const asked = (sentence) => draft(sentence).problems.map((p) => p.field ?? draft(sentence).go);
const each = (rows, read) => {
  for (const [sentence, expected] of rows) assert.deepEqual(read(sentence), expected, sentence);
};

test('the sentence this feature was asked for, in every way it is likely to be heard', () => {
  for (const sentence of [
    "I spent $150 at Lowe's",
    "I spent $150 at Lowe's, add it to my budget or subtract",
    "I spent $150 at Lowe's add it to my budget or subtract",
    "you know, I spent $150 at Lowe's, add it to my budget or subtract",
    "hey, I spent this much here, 150 dollars at Lowe's",
    "I spent 150 dollars at Lowe's, put it under the correct sector",
    "I spent one hundred and fifty dollars at Lowe's",
    "a hundred fifty bucks at lowe's",
    "um, I spent like 150 bucks at Lowe's today, please",
  ]) {
    const d = draft(sentence);
    assert.deepEqual(d.problems, [], sentence);
    assert.deepEqual(
      d.entry,
      {
        accountId: accounts.checking.id,
        kind: 'expense',
        date: TODAY,
        description: "Lowe's",
        amountMinor: 15000,
        category: 'Home improvement',
      },
      sentence
    );
  }
});

test('amounts: digits, words, cents and thousands', () => {
  each(
    [
      ['$12.50 Starbucks', 'expense 12.50 Starbucks'],
      ['Starbucks 4.50', 'expense 4.50 Starbucks'],
      ['spent 4.5 at Lidl', 'expense 4.50 Lidl'],
      ['12 dollars and 50 cents at Subway', 'expense 12.50 Subway'],
      ['5 dollars 50 at Subway', 'expense 5.50 Subway'],
      ['a dollar fifty at Subway', 'expense 1.50 Subway'],
      ['dinner twenty seven dollars and thirty five cents', 'expense 27.35 Dinner'],
      ['50 cents for gum', 'expense 0.50 Gum'],
      ['spent .99 on a song', 'expense 0.99 Song'],
      ['spent $1,234.56 at Costco', 'expense 1234.56 Costco'],
      ['spent two thousand three hundred dollars on tires', 'expense 2300.00 Tires'],
      ['spent twenty five hundred on a couch', 'expense 2500.00 Couch'],
      ['spent $2k on a laptop at Best Buy', 'expense 2000.00 Best Buy (Laptop)'],
      ['Paid rent 1450', 'expense 1450.00 Rent'],
    ],
    said
  );
});

test('amounts: numbers in names, counts, dates and times are not taken for money', () => {
  each(
    [
      ['spent 30 at Forever 21', 'expense 30.00 Forever 21'],
      ['spent five dollars at seven eleven', 'expense 5.00 7-Eleven'],
      ['lunch at 5 guys 18.20', 'expense 18.20 Five Guys (Lunch)'],
      ['Dollar Tree 6.25', 'expense 6.25 Dollar Tree'],
      ['spent 50 at 76', 'expense 50.00 76'],
      ['spent 40 at Pier 39', 'expense 40.00 Pier 39'],
      ['Route 66 diner 18', 'expense 18.00 Route 66 diner'],
      ['iPhone 15 $999 at Best Buy', 'expense 999.00 Best Buy (iPhone 15)'],
      ['bought 2 shirts 40 at Target', 'expense 40.00 Target (2 shirts)'],
      ['3 coffees for 12', 'expense 12.00 3 coffees'],
      ['spent 20 for 2 tickets at AMC', 'expense 20.00 AMC (2 tickets)'],
      ["spent $150 at Lowe's for 3 gallons of paint", "expense 150.00 Lowe's (3 gallons of paint)"],
      ['spent twenty at five pm at Target', 'expense 20.00 Target'],
      ['spent 20 at Target at 12:30', 'expense 20.00 Target'],
      ['spent 20 dollars 2 days ago at Target', 'expense 20.00 Target'],
      ['20% tip 8 dollars', 'expense 8.00 20% tip'],
    ],
    said
  );
});

test('amounts: anything that can be read two ways is asked, never guessed', () => {
  for (const sentence of [
    "I spent some money at Lowe's",
    'spent twelve fifty at Starbucks', // 12.50 or 1,250
    'Safeway fifty four twenty',
    "spent 1 50 at Lowe's",
    "spent 1:50 at Lowe's",
    "spent 1,50 at Lowe's",
    'spent 1.250 at Lidl', // 1.25 or 1,250
    '$1 50 at Subway',
    'spent 5.999 at Shell',
    'spent $5 million on a yacht',
    'spent zero dollars at Target',
    'spent 99999999999999999999 at Target',
    'spent 20 or 25 at Target',
    'spent 20, maybe 25 at Target',
    'spent $20 at Target, no, $25',
    '$20 at Target and $40 at Safeway',
    'spent 20 at Target and 40 at Safeway',
    '2 coffees at $5 each',
    "spent 20 plus 5 tip at Chili's",
    'my haircut was 30 plus tip',
  ]) {
    const d = draft(sentence);
    assert.equal(d.entry.amountMinor, undefined, sentence);
    assert.ok(
      d.problems.some((p) => p.field === 'amount'),
      sentence
    );
  }
  // The rest of the sentence is kept, so only the amount is left to type.
  assert.equal(said("spent 1 50 at Lowe's"), "expense ? Lowe's");
  assert.equal(said('$20 at Target and $40 at Safeway'), 'expense ? Target');
  assert.equal(said("spent 20 plus 5 tip at Chili's"), "expense ? Chili's");
});

test('what and where: the merchant is the name, what was bought is the note', () => {
  each(
    [
      ['spent 40 on groceries at Safeway', 'expense 40.00 Safeway (Groceries)'],
      ['bought coffee for $4.50 at Corner Cafe', 'expense 4.50 Corner Cafe (Coffee)'],
      ['bought a TV from Best Buy for $400 on my Visa', 'expense 400.00 Best Buy (TV)'],
      ['spent 50 at Target on a gift for mom', 'expense 50.00 Target (Gift for mom)'],
      ["spent $150 at Lowe's. It was for paint. Thanks!", "expense 150.00 Lowe's (Paint)"],
      ['went to Target and bought shoes for 60', 'expense 60.00 Target (Shoes)'],
      ['I was at Costco and spent 212.40', 'expense 212.40 Costco'],
      ['spent 50 on shoes on Amazon', 'expense 50.00 Amazon (Shoes)'],
      ['lunch at work 12', 'expense 12.00 Lunch (At work)'],
      ['Uber to the airport 42.50', 'expense 42.50 Uber to the airport'],
      ['paid the electric bill 120', 'expense 120.00 Electric bill'],
      ['groceries came to 82.15', 'expense 82.15 Groceries'],
      ['Comcast charged me 89.99', 'expense 89.99 Comcast'],
      ['paid John 40 for tickets', 'expense 40.00 John (Tickets)'],
      ['paid 2000 to landlord for rent', 'expense 2000.00 Landlord (Rent)'],
      ['spent 15 at jack in the box', 'expense 15.00 Jack in the Box'],
      ['spent 14 at In-N-Out', 'expense 14.00 In-N-Out'],
      ["P.F. Chang's 62.10", "expense 62.10 P.F. Chang's"],
      ['Chuck E. Cheese 45', 'expense 45.00 Chuck E. Cheese'],
      ['St. Louis Bread 9.75', 'expense 9.75 St. Louis Bread'],
      ['spent 30 at Ruby Tuesday last Tuesday', 'expense 30.00 Ruby Tuesday'],
      ['<img src=x onerror=alert(1)> $5', 'expense 5.00 <img src=x onerror=alert(1)>'],
    ],
    said
  );
  assert.deepEqual(asked('spent $30'), ['description']);
  assert.deepEqual(asked('hello'), ['amount', 'description']);
  assert.deepEqual(asked('paid 40 for 2'), ['amount', 'description']);
});

test('direction: money that came in is never logged as spending', () => {
  each(
    [
      ['got paid 3200 from Acme', 'income 3200.00 Acme'],
      ['got my paycheck 2200', 'income 2200.00 Paycheck'],
      ['got a 200 bonus', 'income 200.00 Bonus'],
      ['mom gave me 50', 'income 50.00 Mom'],
      ['John venmoed me 20 for pizza', 'income 20.00 John (Pizza)'],
      ['got 50 bucks from grandma for my birthday', 'income 50.00 Grandma (Birthday)'],
      ['sold my old bike for 200', 'income 200.00 Sold my old bike'],
      ['tax refund 800', 'income 800.00 Tax refund'],
      ['won 50 on a scratch ticket', 'income 50.00 Won (Scratch ticket)'],
      ['John paid me back 20', 'refund 20.00 John'],
      ['got paid back 20 by John', 'refund 20.00 John'],
      ["I got $20 back from Lowe's", "refund 20.00 Lowe's"],
      ['got a refund of 30 from Amazon', 'refund 30.00 Amazon'],
      ['returned a drill to Home Depot for $89.99', 'refund 89.99 Home Depot (Drill)'],
      ['got 12 cash back', 'refund 12.00 Cash back'],
      // and the same words about spending
      ["I got back from Lowe's, spent 40", "expense 40.00 Lowe's"],
      ['I venmoed John 40 for pizza', 'expense 40.00 John (Pizza)'],
      ['gave 20 to charity', 'expense 20.00 Charity'],
      ['made a payment of 50 to Comcast', 'expense 50.00 Comcast'],
    ],
    said
  );
});

test('dates: one clear day is used, and anything vague or ahead is asked', () => {
  each(
    [
      ['spent 20 at Target', TODAY],
      ['spent 20 at Target just now', TODAY],
      ['spent 20 at Target yesterday', '2026-12-31'],
      ['spent 20 at Target last night', '2026-12-31'],
      ['spent 20 at Target the day before yesterday', '2026-12-30'],
      ['spent 20 at Target three days ago', '2026-12-29'],
      ['spent 20 at Target two weeks ago', '2026-12-18'],
      ['spent 20 at Target on Tuesday', '2026-12-29'],
      ['spent 20 at Target last Friday', '2026-12-25'],
      ['Sunday brunch 45', '2026-12-27'],
      ['spent 20 at Target on December 30th', '2026-12-30'],
      ['spent 20 at Target on March third', '2026-03-03'],
      ['spent 20 at Target on the 15th of November', '2026-11-15'],
      ['spent 20 at Target on February 29', '2024-02-29'],
      ['spent 20 at Target on the 3rd', '2026-12-03'],
      ['spent 20 at Target on 12/30', '2026-12-30'],
      ['spent 20 at Target on 30/12/2025', '2025-12-30'],
      ['spent 20 at Target on 2026-11-05', '2026-11-05'],
      // asked
      ['spent 20 at Target on 3/4', undefined], // March 4 or 3 April
      ['spent 20 at Target last week', undefined],
      ['spent 20 at Target the other day', undefined],
      ['spent 20 at Target over the weekend', undefined],
      ['spent 20 at Target on February 30', undefined],
      ['spent 20 at Target on 2027-02-01', undefined],
      ['spent 20 at Target tomorrow', undefined],
    ],
    (sentence) => draft(sentence).entry.date
  );
  assert.deepEqual(asked('spent 20 at Target last week'), ['date']);
  assert.match(draft('spent 20 at Target tomorrow').problems[0].text, /not come yet/);
  assert.equal(draft('spent 20 at Target on Friday', w, '2027-01-02').entry.date, TODAY);
});

test('accounts: named by name, by kind or by brand; one that does not exist is asked', () => {
  each(
    [
      ['spent 20 at Target on my visa', 'visa'],
      ['spent 20 at Target with my credit card', 'visa'],
      ["spent $60 at Trader Joe's from checking", 'checking'], // the one named so, not the euro account
      ['got paid 500 put it in savings', 'savings'],
      ['spent €30 on dinner', 'euro'],
      ['spent 30 euros on dinner', 'euro'],
      ['spent 20 on my Amex at Target', undefined],
      ['spent 20 on my Chase card at Target', undefined],
      ['paid cash 20 for parking', undefined],
      ['spent 20 pounds at Tesco', undefined],
      ['spent €30 on dinner on my visa', undefined],
    ],
    (sentence) => nameOf(draft(sentence).entry.accountId)
  );
  assert.match(draft('spent 20 on my Amex at Target').problems[0].text, /“Amex”.*no such account/);
  assert.match(draft('spent 20 pounds at Tesco').problems[0].text, /None of your accounts/);
  assert.match(draft('spent €30 on dinner on my visa').problems[0].text, /Visa Rewards is in USD/);

  const book = ledger();
  assert.equal(draft('gum 1', book.w).why.account, 'a guess');
  assert.deepEqual(
    draft('spent 20 at Target on my card', book.w).problems.map((p) => p.field),
    ['account'],
    'debit or credit is not known yet'
  );
  record(book.w, {
    accountId: book.visa.id,
    kind: 'expense',
    date: TODAY,
    description: 'Gum',
    amountMinor: 100,
    category: 'Food',
  });
  assert.equal(draft('gum 1', book.w).entry.accountId, book.visa.id, 'the account used last');
  assert.deepEqual(draft('spent 20 at Target on my card', book.w).problems, []);
  book.visa.archived = true;
  assert.equal(draft('gum 1', book.w).entry.accountId, book.checking.id, 'not an archived one');
});

test('accounts: names with symbols are matched as text', () => {
  const book = emptyWorkspace();
  const odd = createAccount(book, {
    name: 'C++ (joint) [a.*b$',
    kind: 'cash',
    currency: 'JPY',
    openingMinor: 0,
  });
  const d = draft('spent 1500 yen on ramen from C++ (joint) [a.*b$', book);
  assert.equal(d.entry.accountId, odd.id);
  assert.equal(d.entry.amountMinor, 1500, 'yen has no decimals');
  assert.equal(draft('spent 15.50 on ramen', book).entry.amountMinor, undefined);
});

test('category: said, then how the user filed it before, then a guess they can see', () => {
  const book = ledger();
  const add = (description, category, times = 1) => {
    for (let i = 0; i < times; i++)
      record(book.w, {
        accountId: book.checking.id,
        kind: 'expense',
        date: '2026-12-01',
        description,
        amountMinor: 450,
        category,
      });
  };
  const category = (sentence) => {
    const d = draft(sentence, book.w);
    return [d.entry.category, d.why.category];
  };
  add('CORNER CAFE 0423 SEATTLE WA', 'Treats', 2);
  add('CORNER CAFE 0423 SEATTLE WA', 'Work', 1);
  add('SHELL OIL 5744', 'Car');
  const before = 'how you filed it before';
  each(
    [
      ['spent 25 on lunch, category treats', ['Treats', 'you said so']],
      ['spent 50 at Ikea put it under home', ['Home', 'you said so']],
      ['spent 40 at Safeway add it to groceries', ['Groceries', 'you said so']],
      ['take 40 out of my fun budget for a movie', ['Fun', 'you said so']],
      ['coffee at Corner Cafe 4.50', ['Treats', before]],
      ['spent 30 at Shell', ['Car', before]],
      ["nails at Lowe's 12", ['Home improvement', "a guess from “Lowe's”"]],
      // A store that sells everything: what was bought decides.
      ['gift for mom at Target 40', ['Gifts', 'a guess from “Gift for mom”']],
      ['lunch at Costco 9', ['Dining', 'a guess from “Lunch”']],
      ['beer at Safeway 14', ['Groceries', 'a guess from “Safeway”']],
      ['spent 12 at Zyxwv', ['Uncategorized', 'not recognised']],
      ['got paid 3200 from Acme', ['Salary', 'a guess']],
    ],
    category
  );
  // The user's own names win over the built-in ones.
  setBudget(book.w, { month: '2027-01', currency: 'USD', category: 'eating out', limitMinor: 1 });
  assert.equal(category('pizza 20')[0], 'eating out');
});

test('moving money and changing a budget are not logged as purchases', () => {
  const move = (sentence) => {
    const d = draft(sentence);
    return [d.go, nameOf(d.move?.from), nameOf(d.move?.to)];
  };
  each(
    [
      ['transfer 200 from checking to savings', ['transfer', 'checking', 'savings']],
      ['moved 200 from checking to rainy day', ['transfer', 'checking', 'savings']],
      ['paid my credit card 300', ['transfer', undefined, 'visa']],
      ['paid my visa bill 300 from checking', ['transfer', 'checking', 'visa']],
      ['paid 300 to my visa', ['transfer', undefined, 'visa']],
      ['withdrew 100 from the ATM', ['transfer', undefined, undefined]],
      ['add 200 to my grocery budget', ['budget', undefined, undefined]],
      ['raise my food budget to 600', ['budget', undefined, undefined]],
      ['atm fee 3 dollars', [undefined, undefined, undefined]],
      ['spent 20 at Target on my credit card', [undefined, undefined, undefined]],
    ],
    move
  );
  assert.equal(draft('transfer 200 from checking to savings').entry.amountMinor, 20000);
  assert.equal(draft('transfer 200 from checking to savings').problems.length, 1);
});

test('budget effect: what is left before and after, in the month of the purchase', () => {
  const book = ledger();
  const limit = (month) =>
    setBudget(book.w, { month, currency: 'USD', category: 'Home improvement', limitMinor: 40000 });
  limit('2027-01');
  const effect = (sentence) => {
    const d = draft(sentence, book.w);
    return budgetEffect(book.w, d.entry, d.currency);
  };
  assert.deepEqual(effect("spent 150 at Lowe's"), {
    category: 'Home improvement',
    before: 40000,
    after: 25000,
  });
  assert.equal(effect("got $20 back from Lowe's").after, 42000);
  assert.equal(effect("spent 150 at Lowe's yesterday"), null, 'December has no such budget');
  assert.equal(effect('pizza 20'), null);
  // Without an amount, what is left now is still known.
  assert.deepEqual(effect("spent some money at Lowe's"), {
    category: 'Home improvement',
    before: 40000,
    after: undefined,
  });
  // The number shown is the number the budget page gives once it is saved.
  const d = draft("spent 150 at Lowe's", book.w);
  record(book.w, d.entry);
  assert.equal(effect("spent 1 dollar at Lowe's").before, 25000);
});

test('already there: the same purchase from a bank import is pointed out', () => {
  const book = ledger();
  record(book.w, {
    accountId: book.checking.id,
    kind: 'expense',
    date: '2026-12-31',
    description: "LOWE'S #1234 SEATTLE WA",
    amountMinor: 15000,
    category: 'Home',
  });
  const found = (sentence) => alreadyThere(book.w, draft(sentence, book.w).entry)?.description;
  assert.equal(found("spent 150 at Lowe's"), "LOWE'S #1234 SEATTLE WA");
  assert.equal(found("spent 151 at Lowe's"), undefined);
  assert.equal(found('spent 150 at Target'), undefined);
  assert.equal(found("spent 150 at Lowe's on my visa"), undefined);
  assert.equal(found("spent 150 at Lowe's on December 20"), undefined);
});

test('any text at all gives a draft that can be shown, and a complete one can be saved', () => {
  const words =
    "i spent paid got at from to for on my the and or plus no $20 $1,234.56 20 40.5 1,50 1:50 .99 $ € 5€ pm dollars cents hundred fifty twelve k each 20% yesterday friday last march 3rd 3/4 2026-02-30 ago visa checking cash card category budget add it that put under lowe's target 7 eleven forever 21 76 john me back refund paycheck transfer , . ! - ' ( [ { \\ * + ^ | <b>x</b> 😀 é 漢字 \u202e".split(
      ' '
    );
  let seed = 7;
  const next = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let i = 0; i < 1500; i++) {
    const sentence = Array.from({ length: 1 + next(24) }, () => words[next(words.length)]).join(
      ' '
    );
    const d = draft(sentence);
    assert.ok(d.entry.description.length <= 200, sentence);
    assert.doesNotMatch(JSON.stringify(d.entry), /qzname/, sentence);
    if (d.problems.length) continue;
    const copy = structuredClone(w);
    record(copy, d.entry);
    validate(copy);
  }
});
