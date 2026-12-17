# Roadmap

Where FlowFinance stands and what is likely next. Nothing here is a promise or a date.

## Now

- **V2** (`flowfinance-beast.html`) is stable and gets security fixes only.
- **V3** (`v3/`) is a development preview at 3.0.0-dev.10. It is feature-rich but has only been
  exercised with synthetic data and automated tests.

## Before V3 can be called a release

- Try the importers on real statements from several banks, especially PDFs and scans, and fix what
  they get wrong.
- Run the browser suites on Firefox and WebKit again. The 9 and 27 scenarios last passed on all three
  engines in December 2026. Since then, the 13 vault scenarios were added and the app changed; all of
  that has run on Chromium only.
- Put the V3 source in the repository. Today `v3/dist/` is edited directly.
- Decide whether SimpleFIN ships. Either allow `bridge.simplefin.org` in the Content-Security-Policy
  (`connect-src 'self'`, in `v3/_headers` and `v3/index.html`), or hide the feature in the release build.
  Until one of them is done, it does not work in the release.

## Under consideration

- **SimpleFIN Bridge** as an optional, paid, read-only way to fetch transactions for people who want
  it. The V3 client is written and tested against a fake bridge. It makes one request per sync for the
  last 90 days, links an expense typed in by hand to its bank row, does not import a row you deleted,
  and reports each row it cannot store with the reason. It does not reach the bridge in the release
  build (see the release item above). Open: whether the bridge answers browser requests with CORS
  headers; this is not verified, and the browser tests answer the bridge themselves. Open behaviour:
  money in is imported as income, so a transfer between your own accounts counts twice until it is
  linked; a renamed bank account, with a new local account linked to it, imports its rows again (the
  sync warns about this); pending transactions are skipped until they post; bank dates are read as UTC
  calendar dates (not verified against the bridge); and the memory of deleted rows keeps the newest
  50,000. Open decisions: whether to store a bank-account link so a renamed account is recognised, and
  whether to match transfers between your accounts automatically.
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
