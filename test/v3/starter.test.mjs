// The built-in list of shops, services and things: everything in it must lead to its own type, and no name in it may
// be mistaken for an amount, a day or a word of the sentence.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GROUPS, listed, notCounted, starterGroup } from '../../v3/dist/starter.js';
import { draftEntry } from '../../v3/dist/quickadd.js';
import { createAccount, emptyWorkspace, record, setBudget } from '../../v3/dist/domain.js';

const TODAY = '2027-01-01';
const ledger = () => {
  const w = emptyWorkspace();
  const add = (name, kind) => createAccount(w, { name, kind, currency: 'USD', openingMinor: 0 });
  return { w, checking: add('Everyday Checking', 'checking'), visa: add('Visa', 'credit-card') };
};
const { w } = ledger();
const entry = (sentence, book = w) => draftEntry(book, sentence, TODAY).entry;
const bare = (s) => s.toLowerCase().replace(/^the /, '').replace(/['’.]/g, '');
const shopsOf = (group) => [...listed(group.shops), ...listed(group.words)];
const thingsOf = (group) => [...listed(group.things), ...listed(group.foods)];

test('every shop and every thing leads to its own type', () => {
  for (const group of GROUPS)
    for (const name of [...shopsOf(group), ...thingsOf(group)])
      assert.equal(starterGroup(name)?.names[0], group.names[0], name);
});

test('no name stands twice', () => {
  const seen = new Map();
  for (const group of GROUPS)
    for (const name of [...shopsOf(group), ...thingsOf(group)]) {
      const joined = name
        .toLowerCase()
        .replace(/['’.]/g, '')
        .replace(/&/g, 'and')
        .replace(/[^\p{L}\p{N}]/gu, '');
      assert.ok(!seen.has(joined), `${name} is in ${seen.get(joined)} and in ${group.names[0]}`);
      seen.set(joined, group.names[0]);
    }
});

test('the big types hold enough names to be useful', () => {
  const size = (type) => shopsOf(GROUPS.find(({ names }) => names[0] === type)).length;
  for (const type of [
    'Groceries',
    'Dining',
    'Gas',
    'Auto',
    'Utilities',
    'Subscriptions',
    'Clothing',
    'Shopping',
    'Travel',
  ])
    assert.ok(size(type) >= 100, `${type}: ${size(type)}`);
  assert.ok(GROUPS.reduce((n, { names }) => n + size(names[0]), 0) > 1900);
});

// "24 Hour Fitness", "Toys R Us", "Ruby Tuesday", "US Cellular": the amount and the whole name must come back.
test('every shop comes back whole, with the right amount and category, written or said', () => {
  for (const sentence of ['spent 20 at X', 'paid X 20'])
    for (const group of GROUPS)
      for (const shop of shopsOf(group)) {
        // Without "at", 76 is a number and "at home" is a place.
        if (sentence.startsWith('paid') && /^(?:76|At Home)$/.test(shop)) continue;
        const text = sentence.replace('X', () => shop.toLowerCase()),
          e = entry(text);
        assert.equal(e.kind, 'expense', text);
        assert.equal(e.amountMinor, 2000, text);
        assert.equal(bare(e.description), bare(shop), text);
        assert.equal(e.category, group.names[0], text);
      }
});

test('every thing bought gives its category', () => {
  for (const group of GROUPS)
    for (const thing of thingsOf(group)) {
      const text = `I spent 20 dollars on ${thing}`,
        e = entry(text);
      assert.equal(e.amountMinor, 2000, text);
      assert.equal(e.category, group.names[0], text);
    }
});

test('the names as people say, write and misspell them', () => {
  for (const [sentence, category] of [
    ["I spent $150 at Lowe's, add it to my budget", 'Home improvement'],
    ['12 bucks at Mc Donalds', 'Dining'],
    ['spent 31 on door dash', 'Dining'],
    ['spent 31 on Uber Eats', 'Dining'],
    ['spent 18 on uber', 'Transportation'],
    ['spent 62 at Krogers', 'Groceries'],
    ['spent 62 at wal mart', 'Shopping'],
    ['spent 62 at WAL-MART', 'Shopping'],
    ['spent 62 at H and M', 'Clothing'],
    ['paid T Mobile 70', 'Utilities'],
    ['paid US Cellular 70', 'Utilities'],
    ['paid AT&T 70', 'Utilities'],
    ['spent 40 at twenty four hour fitness', 'Fitness'],
    ['spent 45 at 1 800 flowers', 'Gifts'],
    ['spent 20 at 5 below', 'Shopping'],
    ['spent 20 at The Gap', 'Clothing'],
    ['bought gap insurance for 20', 'Insurance'],
    ['spent 20 at the apple store', 'Shopping'],
    ['bought 3 pounds of apples for 5 dollars', 'Groceries'],
    ['spent 3 dollars on subway fare', 'Transportation'],
    ['spent 9 at Subway', 'Dining'],
    ['spent 30 on chinese food', 'Dining'],
    ['spent 30 on dog food', 'Pets'],
    ['spent 30 on food', 'Groceries'],
    ['spent 5 on taco shells', 'Groceries'],
    ['spent 200 on a coffee table', 'Household'],
    ['put 40 dollars of gas in the car', 'Gas'],
    // Shops no list can hold: the kind is in the name.
    ["spent 40 at Bella's Trattoria", 'Dining'],
    ["spent 40 at Bush's Chicken", 'Dining'],
    ['spent 40 on chicken', 'Groceries'],
    ['spent 40 at Smallville Market', 'Groceries'],
    ['spent 40 at Smallville Family Dental', 'Health'],
    ['spent 40 at Main Street Hardware', 'Home improvement'],
    ['spent 40 at Zyxwv', 'Uncategorized'],
  ])
    assert.equal(entry(sentence).category, category, sentence);
});

test('what was bought decides where all sorts of things are sold, but extra costs do not', () => {
  for (const [sentence, category] of [
    ['bought shampoo at CVS for 12', 'Personal care'],
    ['spent 12 at CVS', 'Health'],
    // A department of a store counts for what it is.
    ['spent 12 at Kroger Pharmacy', 'Health'],
    ['spent 300 at Costco Tire Center', 'Auto'],
    ['spent 30 at Kroger Fuel', 'Gas'],
    ['bought a shirt at Target for 20', 'Clothing'],
    ['bought dog food at Costco for 40', 'Pets'],
    ['coffee at Shell 3 dollars', 'Dining'],
    ['lunch at IKEA 12', 'Dining'],
    ['bought beer at Kroger for 14', 'Groceries'],
    ["bought nails at Lowe's for 12", 'Home improvement'],
    ['spent 60 dollars at Target before tax', 'Shopping'],
    ['paid Jane Doe 300 for taxes', 'Taxes'],
  ])
    assert.equal(entry(sentence).category, category, sentence);
});

test('the categories the user already has are used', () => {
  const book = ledger();
  const has = (category) =>
    setBudget(book.w, { month: '2027-01', currency: 'USD', category, limitMinor: 1000 });
  has('Shopping');
  assert.equal(entry('spent 60 at Old Navy', book.w).category, 'Shopping');
  has('Clothes');
  assert.equal(entry('spent 60 at Old Navy', book.w).category, 'Clothes');
  has('Food');
  assert.equal(entry('spent 60 at Aldi', book.w).category, 'Food');
  assert.equal(entry('spent 60 at Chipotle', book.w).category, 'Food');
});

test('the city in a bank row does not hide how the user filed a shop', () => {
  const book = ledger();
  const filed = (description, category) =>
    record(book.w, {
      accountId: book.checking.id,
      kind: 'expense',
      date: '2026-12-01',
      description,
      amountMinor: 450,
      category,
    });
  filed('BELLAS 0412 ORANGE CA', 'Treats');
  assert.equal(entry("spent 20 at Bella's", book.w).category, 'Treats');
  filed('SHELL OIL 5744 DINER CITY', 'Car');
  assert.equal(entry('spent 20 at Shell', book.w).category, 'Car');
  assert.equal(entry('spent 20 at Shell Shock Diner', book.w).category, 'Dining');
});

test('a number before a shop or before gas is a price, before eggs it is not', () => {
  for (const text of ['Starbucks', 'gas', 'groceries at Aldi', "Lowe's yesterday", 'lunch'])
    assert.ok(notCounted(text), text);
  for (const text of ['eggs', 'shirts from Target', 'rolls of tape', ''])
    assert.ok(!notCounted(text), text);
});

test('halves of a grand', () => {
  for (const [sentence, amount] of [
    ['spent half a grand on a tv', 50000],
    ['spent a grand and a half on a laptop', 150000],
    ['spent a hundred and a half on shoes', 15000],
    ['spent two and a half grand on a couch', 250000],
    ['spent a grand on a laptop', 100000],
  ])
    assert.equal(entry(sentence).amountMinor, amount, sentence);
});
