// Deterministic large-workspace fixture shared by benchmarks and scale tests.
import { emptyWorkspace, createAccount } from '../../v3/dist/domain.js';

export function bigWorkspace(n = 50000, years = 5) {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const w = emptyWorkspace();
  const ids = ['chk', 'sav', 'card'];
  createAccount(
    w,
    { name: 'Checking', kind: 'checking', currency: 'USD', openingMinor: 500000 },
    'chk'
  );
  createAccount(
    w,
    { name: 'Savings', kind: 'savings', currency: 'USD', openingMinor: 1000000 },
    'sav'
  );
  createAccount(w, { name: 'Card', kind: 'credit-card', currency: 'USD', openingMinor: 0 }, 'card');
  const merchants = Array.from({ length: 400 }, (_, i) => `Merchant ${i}`);
  const cats = [
    'Groceries',
    'Dining',
    'Fuel',
    'Utilities',
    'Rent',
    'Shopping',
    'Health',
    'Travel',
    'Subscriptions',
    'Misc',
  ];
  const start = Date.UTC(2026 - years, 0, 1),
    span = years * 365;
  for (let i = 0; i < n; i++) {
    const date = new Date(start + Math.floor(rnd() * span) * 86400000).toISOString().slice(0, 10);
    const r = rnd();
    if (r < 0.04) {
      const amt = 1000 + Math.floor(rnd() * 50000),
        pairId = `p${i}`;
      const common = {
        currency: 'USD',
        date,
        description: 'Transfer',
        kind: 'transfer',
        category: 'Transfer',
        pairId,
      };
      w.entries.push(
        { ...common, id: `e${i}a`, accountId: 'chk', deltaMinor: -amt },
        { ...common, id: `e${i}b`, accountId: 'sav', deltaMinor: amt }
      );
      i++;
    } else if (r < 0.1) {
      w.entries.push({
        id: `e${i}`,
        accountId: 'chk',
        currency: 'USD',
        date,
        description: 'Payroll',
        kind: 'income',
        category: 'Income',
        deltaMinor: 150000 + Math.floor(rnd() * 100000),
      });
    } else {
      w.entries.push({
        id: `e${i}`,
        accountId: ids[rnd() < 0.5 ? 0 : 2],
        currency: 'USD',
        date,
        description: merchants[Math.floor(rnd() * merchants.length)],
        kind: 'expense',
        category: cats[Math.floor(rnd() * cats.length)],
        deltaMinor: -(100 + Math.floor(rnd() * 20000)),
      });
    }
  }
  return w;
}
