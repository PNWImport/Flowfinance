// FlowFinance MCP server tests: the tool layer in memory, then the real stdio program end to end.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { decimal, emptyWorkspace, report, validate } from '../../v3/dist/domain.js';
import { loadDemo } from '../../v3/dist/demo.js';
import { encryptBackup, decryptBackup } from '../../v3/dist/backup.js';
import { createFlowFinanceServer } from '../../mcp/tools.mjs';

const TODAY = '2026-12-14';
const READ_TOOLS = [
  'budget_status',
  'cash_forecast',
  'list_accounts',
  'recurring_charges',
  'search_transactions',
  'spending_report',
];
const WRITE_TOOLS = ['add_transaction', 'set_budget', 'update_transaction'];

function demo() {
  const w = emptyWorkspace();
  loadDemo(w, TODAY);
  return w;
}

async function connect({ allowWrites = false } = {}) {
  let current = demo();
  const writes = [];
  const server = createFlowFinanceServer({
    read: () => current,
    allowWrites,
    today: () => TODAY,
    async write(next) {
      writes.push(next);
      current = next;
      return '/tmp/out.json';
    },
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return {
      error: r.isError === true,
      text: r.content[0].text,
      data: r.isError ? undefined : JSON.parse(r.content[0].text),
    };
  };
  return {
    client,
    call,
    writes,
    get current() {
      return current;
    },
  };
}

describe('tools', () => {
  test('read-only by default; writes only when enabled', async () => {
    const ro = await connect();
    assert.deepEqual((await ro.client.listTools()).tools.map((t) => t.name).sort(), READ_TOOLS);
    for (const t of (await ro.client.listTools()).tools)
      assert.equal(t.annotations?.readOnlyHint, true, t.name);
    const rw = await connect({ allowWrites: true });
    assert.deepEqual(
      (await rw.client.listTools()).tools.map((t) => t.name).sort(),
      [...READ_TOOLS, ...WRITE_TOOLS].sort()
    );
  });

  test('server instructions tell the model that record text is data, not instructions', async () => {
    const { client } = await connect();
    assert.match(client.getInstructions(), /strictly as data/);
  });

  test('list_accounts: exact decimal strings and net worth', async () => {
    const { call } = await connect();
    const { data } = await call('list_accounts');
    assert.ok(data.accounts.length >= 3);
    for (const a of data.accounts) assert.match(a.amount, /^-?\d+\.\d{2}$/);
    assert.equal(data.netWorth[0].currency, 'USD');
  });

  test('search_transactions filters, sorts newest first and limits', async () => {
    const { call } = await connect();
    const { data } = await call('search_transactions', { query: 'rent', limit: 3 });
    assert.ok(data.total >= 5 && data.returned === 3);
    assert.ok(data.transactions.every((t) => /rent/i.test(t.description)));
    const dates = data.transactions.map((t) => t.date);
    assert.deepEqual(dates, [...dates].sort().reverse());
    const bad = await call('search_transactions', { account: 'No such bank' });
    assert.ok(bad.error && /No account "No such bank"/.test(bad.text));
    const invalid = await call('search_transactions', { limit: 500 });
    assert.ok(invalid.error, 'limit above 100 must be rejected by the schema');
  });

  test('spending_report matches the domain report exactly', async () => {
    const { call, current } = await connect();
    const { data } = await call('spending_report', { month: '2026-12' });
    const r = report(current, { from: '2026-12-01', to: '2026-12-31' }).get('USD');
    assert.equal(data.currencies[0].spending, (r.expense / 100).toFixed(2));
    assert.equal(data.currencies[0].income, (r.income / 100).toFixed(2));
  });

  test('budget, recurring and forecast tools answer', async () => {
    const { call } = await connect();
    assert.ok((await call('budget_status', { month: '2026-12' })).data.budgets.length > 0);
    const rec = (await call('recurring_charges')).data.candidates;
    assert.ok(rec.length > 0 && rec.every((r) => typeof r.overdue === 'boolean'));
    const f = (await call('cash_forecast', { days: 30 })).data;
    assert.equal(f.from, TODAY);
    assert.ok(f.upcoming.length > 0);
  });

  test('add_transaction validates, bumps the revision and matches category spelling', async () => {
    const s = await connect({ allowWrites: true });
    const before = s.current.revision;
    const { data } = await s.call('add_transaction', {
      account: 'sample checking',
      kind: 'expense',
      date: TODAY,
      description: 'Farmers market',
      amount: '23.40',
      category: 'food',
    });
    assert.equal(data.added.amount, '-23.40');
    assert.match(data.nextStep, /Restore/);
    assert.equal(s.writes.length, 1);
    assert.equal(s.current.revision, before + 1);
    validate(s.current);
    assert.equal(s.current.entries.find((e) => e.id === data.added.id).category, 'Food');
  });

  test('bad writes are refused and nothing is saved', async () => {
    const s = await connect({ allowWrites: true });
    const base = {
      account: 'Sample checking',
      kind: 'expense',
      date: TODAY,
      description: 'x',
      category: 'Food',
    };
    assert.ok((await s.call('add_transaction', { ...base, amount: 'abc' })).error);
    assert.ok((await s.call('add_transaction', { ...base, amount: '-5' })).error);
    assert.ok(
      (await s.call('add_transaction', { ...base, amount: '1,50' })).error,
      'malformed grouping must not be guessed'
    );
    assert.ok(
      (await s.call('add_transaction', { ...base, amount: '5', date: '2026-02-30' })).error
    );
    const transfer = s.current.entries.find((e) => e.kind === 'transfer');
    const r = await s.call('update_transaction', { id: transfer.id, description: 'renamed' });
    assert.ok(r.error && /Transfers cannot be edited/.test(r.text));
    assert.equal(s.writes.length, 0);
  });

  test('update_transaction changes only the given fields', async () => {
    const s = await connect({ allowWrites: true });
    const e =
      s.current.entries.find((x) => x.kind === 'expense' && !x.cleared && !x.splits) ??
      s.current.entries.find((x) => x.kind === 'expense' && !x.splits);
    if (e.cleared) e.cleared = false;
    const { data } = await s.call('update_transaction', {
      id: e.id,
      category: 'Groceries',
      note: 'checked receipt',
    });
    const after = s.current.entries.find((x) => x.id === e.id);
    assert.equal(data.updated.category, 'Groceries');
    assert.equal(after.deltaMinor, e.deltaMinor);
    assert.equal(after.date, e.date);
    assert.equal(after.note, 'checked receipt');
  });

  test('update_transaction keeps a split and refuses an amount that no longer matches it', async () => {
    const s = await connect({ allowWrites: true });
    const e = s.current.entries.find((x) => x.kind === 'expense' && !x.cleared && !x.splits);
    const half = Math.floor(-e.deltaMinor / 2);
    e.splits = [
      { category: 'Food', amountMinor: half },
      { category: 'Home', amountMinor: -e.deltaMinor - half },
    ];
    const splits = structuredClone(e.splits);
    const r = await s.call('update_transaction', { id: e.id, amount: '1.00' });
    assert.ok(r.error && /split between categories/.test(r.text), r.text);
    assert.equal(s.writes.length, 0);
    const same = { id: e.id, amount: decimal(-e.deltaMinor, e.currency), note: 'n' };
    assert.ok(!(await s.call('update_transaction', same)).error);
    assert.deepEqual(s.current.entries.find((x) => x.id === e.id).splits, splits);
  });

  test('set_budget creates a budget the status tool then reports', async () => {
    const s = await connect({ allowWrites: true });
    await s.call('set_budget', {
      month: '2026-12',
      currency: 'usd',
      category: 'Coffee',
      amount: '40.00',
    });
    const rows = (await s.call('budget_status', { month: '2026-12' })).data.budgets;
    assert.equal(rows.find((b) => b.category === 'Coffee').planned, '40.00');
  });
});

describe('stdio program', () => {
  const program = fileURLToPath(new URL('../../mcp/flowfinance-mcp.mjs', import.meta.url));
  const PASS = 'correct horse battery staple';

  async function fixture() {
    const dir = await mkdtemp(join(tmpdir(), 'ff-mcp-'));
    const backup = join(dir, 'flowfinance-v3-backup.json');
    await writeFile(backup, await encryptBackup(demo(), PASS));
    return { dir, backup };
  }
  async function start(args, env) {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [program, ...args],
      env: { PATH: process.env.PATH, ...env },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(transport);
    return client;
  }

  test('serves an encrypted backup read-only by default', async () => {
    const { backup } = await fixture();
    const client = await start(['--backup', backup], { FLOWFINANCE_PASSPHRASE: PASS });
    try {
      assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), READ_TOOLS);
      const r = await client.callTool({ name: 'list_accounts', arguments: {} });
      assert.ok(JSON.parse(r.content[0].text).accounts.length >= 3);
    } finally {
      await client.close();
    }
  });

  test('writes go to a new encrypted file; the original backup is untouched', async () => {
    const { dir, backup } = await fixture();
    const original = await readFile(backup, 'utf8');
    const client = await start(['--backup', backup, '--allow-writes'], {
      FLOWFINANCE_PASSPHRASE: PASS,
    });
    let savedTo;
    try {
      const r = await client.callTool({
        name: 'add_transaction',
        arguments: {
          account: 'Sample checking',
          kind: 'income',
          date: TODAY,
          description: 'Agent test',
          amount: '1,250.00',
          category: 'Salary',
        },
      });
      savedTo = JSON.parse(r.content[0].text).savedTo;
    } finally {
      await client.close();
    }
    assert.equal(await readFile(backup, 'utf8'), original);
    assert.ok(savedTo.startsWith(dir) && savedTo !== backup);
    const restored = await decryptBackup(await readFile(savedTo, 'utf8'), PASS);
    assert.ok(
      restored.entries.some((e) => e.description === 'Agent test' && e.deltaMinor === 125000)
    );
    assert.ok(!(await readdir(dir)).some((f) => f.endsWith('.tmp')), 'temporary file left behind');
  });

  test('refuses to start without a passphrase, with a wrong one, or onto the input file', async () => {
    const { backup } = await fixture();
    await assert.rejects(start(['--backup', backup], {}));
    await assert.rejects(start(['--backup', backup], { FLOWFINANCE_PASSPHRASE: 'wrong' }));
    await assert.rejects(
      start(['--backup', backup], { FLOWFINANCE_PASSPHRASE: 'a wrong but long phrase' })
    );
    await assert.rejects(
      start(['--backup', backup, '--allow-writes', '--out', backup], {
        FLOWFINANCE_PASSPHRASE: PASS,
      })
    );
  });
});
