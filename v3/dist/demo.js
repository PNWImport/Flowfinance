import { assert, createAccount, record, transfer, setBudget, validate } from './domain.js';
import { addSchedule, addGoal, contribute } from './planning.js';
import { addTrade, setPrice } from './investments.js';
const shift = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
export function loadDemo(w, today) {
    assert(!w.accounts.length && !w.entries.length && !w.budgets.length && !w.planning?.goals.length && !w.planning?.schedules.length, 'Sample requires empty workspace');
    const checking = createAccount(w, { name: 'Sample checking', kind: 'checking', currency: 'USD', openingMinor: 100000 }), card = createAccount(w, { name: 'Sample credit card', kind: 'credit-card', currency: 'USD', openingMinor: 0 }), saving = createAccount(w, { name: 'Sample savings', kind: 'savings', currency: 'USD', openingMinor: 240000 });
    const month = today.slice(0, 7), d = new Date(month + '-01T00:00:00Z');
    for (let i = 5; i >= 1; i--) {
        const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7);
        record(w, { accountId: checking.id, kind: 'income', date: m + '-01', description: 'Sample paycheck', amountMinor: 320000, category: 'Salary', cleared: true });
        for (const [description, category, amountMinor] of [['Sample rent', 'Housing', 145000], ['Sample groceries', 'Food', 26000 + i * 3400], ['Sample utilities', 'Utilities', 19000 + i * 1100], ['Sample transportation', 'Transportation', 18000 + i * 6500]]) {
            record(w, { accountId: checking.id, kind: 'expense', date: m + '-02', description, amountMinor, category, cleared: true });
        }
    }
    record(w, { accountId: checking.id, kind: 'income', date: today, description: 'Sample paycheck', amountMinor: 320000, category: 'Salary' });
    record(w, { accountId: card.id, kind: 'expense', date: today, description: 'Sample groceries', amountMinor: 8545, category: 'Food' });
    record(w, { accountId: checking.id, kind: 'expense', date: today, description: 'Sample rent', amountMinor: 145000, category: 'Housing' });
    record(w, { accountId: checking.id, kind: 'expense', date: today, description: 'Sample fuel', amountMinor: 6400, category: 'Transportation' });
    record(w, { accountId: card.id, kind: 'expense', date: today, description: 'Sample subscription', amountMinor: 1599, category: 'Subscriptions' });
    transfer(w, { from: checking.id, to: card.id, date: today, description: 'Sample card payment', amountMinor: 8545 });
    for (const [category, limitMinor] of [['Food', 50000], ['Housing', 145000], ['Transportation', 25000], ['Subscriptions', 4000], ['Utilities', 22000]]) {
        setBudget(w, { month, currency: 'USD', category, limitMinor });
    }
    addSchedule(w, { accountId: checking.id, description: 'Internet', category: 'Utilities', kind: 'expense', amountMinor: 6500, start: shift(today, 3), frequency: 'monthly' });
    addSchedule(w, { accountId: checking.id, description: 'Next paycheck', category: 'Salary', kind: 'income', amountMinor: 320000, start: shift(today, 14), frequency: 'monthly' });
    addSchedule(w, { accountId: card.id, description: 'Streaming subscription', category: 'Subscriptions', kind: 'expense', amountMinor: 1599, start: shift(today, 8), frequency: 'monthly' });
    // Made-up holdings in made-up funds, so the Investments page has something to show.
    for (const [days, side, symbol, quantity, amountMinor] of [[150, 'buy', 'SMPL', '12', 240000], [90, 'buy', 'SMPL', '8', 172000], [60, 'buy', 'DEMO', '25.5', 127500], [20, 'sell', 'SMPL', '5', 115000]])
        addTrade(w, { accountId: saving.id, date: shift(today, -days), side, symbol, quantity, amountMinor });
    setPrice(w, { symbol: 'SMPL', currency: 'USD', date: today, price: '236.40' });
    const g = addGoal(w, { name: 'Emergency fund', currency: 'USD', targetMinor: 500000, targetDate: shift(today, 365) });
    contribute(w, g.id, today, 125000);
    const g2 = addGoal(w, { name: 'Summer vacation', currency: 'USD', targetMinor: 200000, targetDate: shift(today, 180) });
    contribute(w, g2.id, today, 65000);
    validate(w);
    return { checking: checking.id, card: card.id, saving: saving.id };
}
