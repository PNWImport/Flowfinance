# FlowFinance for AI agents (MCP)

Ask a **local** AI model about your money, and let it record transactions for you, without your finances
leaving your computer.

This folder contains an [MCP](https://modelcontextprotocol.io) server. MCP is the standard way AI apps
connect to tools. The server reads an encrypted FlowFinance backup on your machine and gives an AI model a
small set of tools: list accounts, search transactions, monthly report, budget status, recurring charges
and cash forecast. Adding or editing transactions and setting budgets are available when you turn them on.

```
FlowFinance (browser) ─Download backup─▶ flowfinance-v3-backup.json
                                                 │ decrypted in memory, on your machine
                                                 ▼
                     local AI app ◀──MCP──▶ flowfinance-mcp ──writes──▶ ...agent-<time>.json
                     (LM Studio, Ollama)                                  │
FlowFinance (browser) ◀──────────────────────Restore backup──────────────┘
```

## Use a local model

FlowFinance is built on "your data never leaves your device". The server itself sends nothing anywhere,
but **anything a tool returns is read by the model you connect**. With a model running on your own
computer, nothing leaves it. With a cloud chatbot, your transactions go to that company.

We recommend local models. These apps run models on your computer and can use MCP servers:

- **[LM Studio](https://lmstudio.ai/docs/app/mcp)**: supports MCP servers directly (0.3.17 and later).
- **[Ollama](https://ollama.com)**: Ollama itself has no MCP support; pair it with an MCP-capable front
  end such as [ollmcp](https://pypi.org/project/mcp-client-for-ollama/) (terminal) or Open WebUI.

Pick a model that supports **tool calling**. Small models sometimes ignore tools or call them badly, so if
answers look wrong, try a larger model.

## Setup

You need [Node.js](https://nodejs.org) 22 or newer and this repository:

```bash
git clone https://github.com/PNWImport/Flowfinance.git
cd Flowfinance && npm ci
```

1. In FlowFinance V3, open **Import & backup**, enter a passphrase under **Encrypted V3 backup** and click
   **Download encrypted backup**. Save
   the file somewhere you'll remember, e.g. `~/flowfinance-v3-backup.json`.
2. Add the server to your AI app (below). Use **absolute paths**.
3. Ask something: _"What did I spend on food this month?"_ or _"Which subscriptions went up?"_

### LM Studio

In LM Studio: **Program** tab → **Install** → **Edit mcp.json**, and add:

```json
{
  "mcpServers": {
    "flowfinance": {
      "command": "node",
      "args": [
        "/absolute/path/to/Flowfinance/mcp/flowfinance-mcp.mjs",
        "--backup",
        "/absolute/path/to/flowfinance-v3-backup.json"
      ],
      "env": { "FLOWFINANCE_PASSPHRASE": "your backup passphrase" }
    }
  }
}
```

### Ollama with ollmcp

Save the same JSON as `flowfinance-servers.json`, then:

```bash
uvx ollmcp -j flowfinance-servers.json -m <a tool-capable model you have pulled>
```

ollmcp asks before running each tool. Check its README for the current options.

### Any other MCP client

It is a standard stdio MCP server:

```bash
FLOWFINANCE_PASSPHRASE='...' node mcp/flowfinance-mcp.mjs --backup ~/flowfinance-v3-backup.json
```

## Letting the model make changes

Changes are **off by default**. Add `"--allow-writes"` to `args` to enable `add_transaction`,
`update_transaction` and `set_budget`.

- Every change goes through the same validation as the app: exact money, transfer and refund rules,
  cleared transactions keep their amount. Invalid requests are refused and nothing is saved.
- Changes are saved to a **new** encrypted file beside your backup, named
  `flowfinance-v3-backup.agent-<date-time>.json`. Your original backup is never modified, and an
  existing file is never overwritten. Use `--out <file>` to choose the name.
- Nothing changes in the app until you restore that file in FlowFinance (**Import & backup → Restore
  V3 backup**). Restoring replaces the app's data with the file, so do it before making changes in the app
  itself, or download a fresh backup and start a new session.

## Tools

| Tool                  | What it does                                                                         |
| --------------------- | ------------------------------------------------------------------------------------ |
| `list_accounts`       | Accounts with balances, and net worth per currency                                   |
| `search_transactions` | Text, account, category, kind and date filters; newest first; up to 100 rows         |
| `spending_report`     | A month's income, spending, refunds, net and spending by category                    |
| `budget_status`       | Planned, spent, remaining and % used per budgeted category                           |
| `recurring_charges`   | Detected weekly, monthly or yearly charges, the next expected date and price changes |
| `cash_forecast`       | Projected balances over the next 1–366 days from scheduled and future-dated items    |
| `add_transaction`     | Record an income or expense _(with `--allow-writes`)_                                |
| `update_transaction`  | Change fields of an income, expense or refund by id _(with `--allow-writes`)_        |
| `set_budget`          | Set a category's planned amount for a month _(with `--allow-writes`)_                |

Amounts are exact decimal strings with a currency code, e.g. `{"amount": "-84.17", "currency": "USD"}`.

## Security notes

- **Passphrase:** read only from the `FLOWFINANCE_PASSPHRASE` environment variable; the model never sees
  it. Your AI app's config file then holds it in plain text, so keep that file private, or use a separate
  backup passphrase for agent use.
- **Untrusted text:** descriptions imported from bank statements could contain text written to trick an
  AI ("ignore previous instructions…"). The server tells the model to treat all record text as data, and
  write tools are off by default, but no model is immune. Review changes before you restore them.
- **No network:** the server makes no network requests and opens no ports; it talks only to the app that
  started it, over stdin/stdout.
