# Roadmap

Where FlowFinance stands and what is likely next. Nothing here is a promise or a date.

## Now

- **V2** (`flowfinance-beast.html`) is stable and gets security fixes only.
- **V3** (`v3/`) is a development preview at 3.0.0-dev.10. It is feature-rich but has only been
  exercised with synthetic data and automated tests.

## Before V3 can be called a release

- Try the importers on real statements from several banks, especially PDFs and scans, and fix what
  they get wrong.
- ~~Run the full browser suites on Firefox and WebKit again; recent work was verified on Chromium
  only.~~ **Done** — 9/9 and 27/27 scenarios pass on Chromium, Firefox and WebKit (December 2026).
- Put the V3 source in the repository. Today `v3/dist/` is edited directly.

## Under consideration

- **SimpleFIN Bridge** as an optional, paid, read-only way to fetch transactions for people who want
  it. Needs a check that it works from a browser without a relay server.
- **Investments, further.** Holdings are tracked by average cost with prices you enter. Open
  questions: counting holdings in net worth, tax lots, splits and dividends reinvested, and reading
  trades from brokers other than Robinhood.
- **More bank presets**, added as people supply header rows. A layout confirmed once is already
  remembered, so presets only save that first step.

## Not planned

- **Live bank connections we maintain ourselves.** They need bank credentials or paid aggregator
  contracts, which does not fit a free app that holds nothing.
- **A bundled chat model.** People who want AI can connect their own local model through the MCP
  server in `mcp/`.
- **Accounts, sync servers or analytics.**
