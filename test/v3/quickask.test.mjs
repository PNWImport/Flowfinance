// Questions in Quick add. A wrong total is worse than no answer, so what is not understood must be refused, and every
// total must be the one the app's own report gives. Run: node --test test/v3/
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { answerQuestion } from '../../v3/dist/quickask.js';
import {
  createAccount,
  decimal,
  emptyWorkspace,
  record,
  report,
  setBudget,
  transfer,
} from '../../v3/dist/domain.js';

const TODAY = '2027-01-10'; // a Sunday
const money = (n, c) => `${c} ${decimal(n, c)}`;
function ledger() {
  const w = emptyWorkspace();
  const account = (name, kind, openingMinor = 0, currency = 'USD') =>
    createAccount(w, { name, kind, currency, openingMinor });
  const checking = account('Everyday Checking', 'checking', 100000),
    visa = account('Visa Rewards', 'credit-card'),
    savings = account('Rainy Day', 'savings', 500000);
  const add = (a, kind, amountMinor, description, category, date, more) =>
    record(w, { accountId: a.id, kind, amountMinor, description, category, date, ...more });
  add(checking, 'income', 320000, 'Acme', 'Salary', '2027-01-01');
  add(checking, 'expense', 120000, 'January rent', 'Housing', '2027-01-01');
  add(visa, 'expense', 1549, 'Netflix', 'Subscriptions', '2027-01-02');
  add(visa, 'expense', 4000, 'Safeway', 'Food', '2027-01-03');
  add(visa, 'expense', 1500, 'Starbucks', 'Dining', '2027-01-04', { note: 'Coffee' });
  add(visa, 'expense', 6000, 'COSTCO WHSE #0123 SEATTLE WA', 'Food', '2027-01-05');
  add(visa, 'expense', 3000, 'Costco', 'Gas', '2027-01-06', { note: 'Gas' });
  add(visa, 'refund', 2000, 'Costco', 'Food', '2027-01-08');
  add(visa, 'expense', 5000, 'Target', 'Split', '2027-01-09', {
    splits: [
      { category: 'Food', amountMinor: 2000 },
      { category: 'Household', amountMinor: 3000 },
    ],
  });
  add(visa, 'expense', 500, 'Starbucks', 'Dining', '2027-01-10', { note: 'Coffee' });
  add(visa, 'expense', 10000, 'Safeway', 'Food', '2026-12-20');
  add(visa, 'expense', 8000, 'Bed Bath & Beyond', 'Household', '2026-11-15');
  transfer(w, {
    from: checking.id,
    to: savings.id,
    amountMinor: 10000,
    date: '2027-01-07',
    description: 'To savings',
  });
  setBudget(w, { month: '2027-01', currency: 'USD', category: 'Food', limitMinor: 60000 });
  setBudget(w, { month: '2027-01', currency: 'USD', category: 'Dining', limitMinor: 1500 });
  return w;
}
const w = ledger();
const ask = (sentence, book = w) => answerQuestion(book, sentence, TODAY, money);
const title = (sentence) => ask(sentence)?.title;
const fact = (sentence, name) => ask(sentence).facts.find(([n]) => n === name)?.[1];
const titles = (rows) => {
  for (const [sentence, expected] of rows) assert.equal(title(sentence), expected, sentence);
};

test('spending: by category, shop, thing, account and all of it', () => {
  titles([
    ['How much have I spent on groceries this month?', 'You spent USD 100.00 on Food in January'],
    ['how much did I spend at Costco', 'You spent USD 70.00 at Costco in January'],
    ['how much did I spend at Costco on gas', 'You spent USD 30.00 on Gas at Costco in January'],
    [
      'how much did I spend on groceries at Costco',
      'You spent USD 40.00 on Food at Costco in January',
    ],
    ['how much does Netflix cost me', 'You spent USD 15.49 at Netflix in January'],
    ['did I pay rent this month?', 'You spent USD 1200.00 on “rent” in January'],
    ['how much was my rent', 'You spent USD 1200.00 on “rent” in January'],
    ['how much did I spend on coffee', 'You spent USD 20.00 on “coffee” in January'],
    ['show me my household spending', 'You spent USD 30.00 on Household in January'],
    [
      'how much did I spend at Bed Bath and Beyond last year',
      'You spent USD 80.00 at Bed Bath and Beyond in 2026',
    ],
    [
      'how much did I spend on my Visa this month',
      'You spent USD 195.49 with Visa Rewards in January',
    ],
    [
      'hey can you tell me how much I spent on food this month please',
      'You spent USD 100.00 on Food in January',
    ],
    ['how many times did I go to Starbucks', '2 times at Starbucks in January, USD 20.00 in all'],
    ['how much did I spend at Ikea', 'Nothing spent at Ikea in January'],
    ['How much have I spent this month?', 'You spent USD 1395.49 in January'],
    ['where did my money go this month', 'You spent USD 1395.49 in January'],
  ]);
  assert.equal(
    ask('How much have I spent on groceries this month?').note,
    '“Groceries” is filed under Food here.'
  );
  assert.equal(fact('how much did I spend on food', 'Budget'), 'USD 500.00 left of USD 600.00');
  assert.equal(fact('how much did I spend on food', 'Counted'), '3 purchases and 1 refund');
  assert.match(
    fact('where did my money go this month', 'Most on'),
    /^Housing USD 1200\.00\nFood USD 100\.00\n/
  );
});

test('days: the period is what was said, and the answer shows it', () => {
  for (const [said, from, to] of [
    ['', '2027-01-01', '2027-01-31'],
    ['this month', '2027-01-01', '2027-01-31'],
    ['last month', '2026-12-01', '2026-12-31'],
    ['in December', '2026-12-01', '2026-12-31'],
    ['in January', '2027-01-01', '2027-01-31'],
    ['last January', '2026-01-01', '2026-01-31'],
    ['in February 2026', '2026-02-01', '2026-02-28'],
    ['this week', '2027-01-10', '2027-01-16'],
    ['last week', '2027-01-03', '2027-01-09'],
    ['last weekend', '2027-01-02', '2027-01-03'],
    ['last quarter', '2026-10-01', '2026-12-31'],
    ['in 2026', '2026-01-01', '2026-12-31'],
    ['last year', '2026-01-01', '2026-12-31'],
    ['in the last 30 days', '2026-12-12', '2027-01-10'],
    ['in the last two weeks', '2026-12-28', '2027-01-10'],
    ['over the past month', '2026-12-11', '2027-01-10'],
    ['since November', '2026-11-01', '2027-01-10'],
    ['since Monday', '2027-01-04', '2027-01-10'],
    ['since January 5th', '2027-01-05', '2027-01-10'],
    ['today', '2027-01-10', '2027-01-10'],
    ['yesterday', '2027-01-09', '2027-01-09'],
    ['on December 20th', '2026-12-20', '2026-12-20'],
  ]) {
    const sentence = `how much did I spend ${said}`,
      total = report(w, { from, to }).get('USD')?.expense ?? 0,
      got = title(sentence);
    assert.ok(
      total ? got.includes(money(Math.abs(total), 'USD')) : got.startsWith('Nothing spent'),
      `${sentence}: ${got}, expected ${total}`
    );
  }
  assert.equal(fact('how much did I spend last week', 'Days'), 'January 3 to January 9');
  assert.equal(fact('how much did I spend last month', 'Days'), 'December 1 to December 31, 2026');
});

test('budgets, balances and income', () => {
  titles([
    ['how much is left in my food budget', 'Food: USD 500.00 left in January'],
    ['how much can I still spend on groceries', 'Food: USD 500.00 left in January'],
    ["what's left in my dining budget", 'Dining: USD 5.00 over budget in January'],
    ['am I over budget', 'Over budget in January: Dining'],
    ['how much is left in my rent budget', 'There is no budget for Housing in January.'],
    ['how much do I have in checking', 'Everyday Checking has USD 2900.00'],
    ["what's my checking balance", 'Everyday Checking has USD 2900.00'],
    ['how much is in savings', 'Rainy Day has USD 5100.00'],
    ['how much money do I have', 'You have USD 8000.00 in checking, savings and cash'],
    ['how much do I owe on my Visa', 'You owe USD 375.49 on Visa Rewards'],
    ['how much did I make this month', 'You received USD 3200.00 in January'],
    ['how much did I get from Acme', 'You received USD 3200.00 from Acme in January'],
    ['how much did I earn last month', 'You received nothing in December 2026'],
  ]);
});

test('what is not understood gets no number', () => {
  for (const sentence of [
    'how much do I spend on average on food',
    'how much do I spend per week on food',
    'how much more did I spend than last month',
    'how much did I spend on food and gas',
    'how much did I spend between January and March',
    'how much did I spend on anything except rent',
    'how much did I transfer to savings',
    'how much did I save this month',
    'how much will I spend next month',
    'how much do I owe John',
    'how much was refunded',
    'how much did I spend with cash',
    'how much is a flight to Paris',
    'what was my checking balance last month',
    'can I afford a boat',
    'when did I last go to Costco',
    'what is a good budget',
    "what's the weather",
  ]) {
    const answer = ask(sentence);
    assert.ok(answer?.unanswered, `${sentence}: ${answer?.title}`);
    assert.doesNotMatch(answer.title + answer.note, /\d/, sentence);
  }
});

test('a purchase is never taken for a question', () => {
  for (const sentence of [
    "I spent $150 at Lowe's",
    'spent 45 on groceries at Safeway',
    'lunch at Chipotle 12',
    'did I spend 50 at Walmart',
    'how about $50 at Target',
    'what a day, spent 40 at Target',
    'show tickets 60',
    'can you add 40 for lunch',
    'can I add lunch',
    'paid rent',
    'bought groceries',
  ])
    assert.equal(ask(sentence), undefined, sentence);
});

test('several currencies are listed, never added up', () => {
  const book = ledger(),
    euro = createAccount(book, {
      name: 'Trip',
      kind: 'checking',
      currency: 'EUR',
      openingMinor: 0,
    });
  record(book, {
    accountId: euro.id,
    kind: 'expense',
    amountMinor: 900,
    description: 'Lidl',
    category: 'Food',
    date: TODAY,
  });
  assert.equal(
    ask('how much did I spend on food', book).title,
    'You spent USD 100.00 and EUR 9.00 on Food in January'
  );
});

test('any words at all are a question or not, and never an error', () => {
  const words =
    "how much many what did do I we spend spent on at from in since last this past month week year 30 food Costco Visa checking balance budget left owe make the my ? and January 5th 2026 ' $ rent Bed Bath & Beyond ever".split(
      ' '
    );
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 4000; i++) {
    const sentence = Array.from({ length: 1 + next(9) }, () => words[next(words.length)]).join(' ');
    for (const book of [w, emptyWorkspace()]) {
      const answer = ask(sentence, book);
      if (answer) assert.ok(answer.title && Array.isArray(answer.facts), sentence);
    }
  }
});
