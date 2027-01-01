# Roadmap

Where FlowFinance stands and what is likely next. Nothing here is a promise or a date.

## Now

- **V2** (`flowfinance-beast.html`) is the older version. It has known bugs and gets security fixes only.
- **V3** (`v3/`) is in beta at 3.0.0-beta.1, developed on the `v3` branch. It is feature-rich but has only been
  exercised with synthetic data and automated tests.

## Before V3 can be called a release

- Try the importers on real statements from several banks, especially PDFs and scans, and fix what
  they get wrong.
- Try V3 on a real iPhone and Android phone. The phone layout and contrast are checked automatically
  at 320 and 375px wide in Chromium, Firefox and WebKit, but not on a device.
- Try Speak with a real microphone in Chrome, Edge, Firefox and Safari. The tests play the browser's side of speech
  recognition, so they cannot show how well a browser hears.
- Put the V3 source in the repository. Today `v3/dist/` is edited directly.
- Connect SimpleFIN once with a real setup token. The policy allows the bridge, but whether the bridge
  accepts requests from a browser (CORS) is not verified. If it does not, sync needs a server-side relay,
  or the feature has to be hidden in the release build.

## Under consideration

- **SimpleFIN Bridge** as an optional, paid, read-only way to fetch transactions for people who want
  it. The V3 client is written and tested against a fake bridge. It makes one request per sync for the
  last 90 days, links an expense typed in by hand to its bank row, does not import a row you deleted,
  and reports each row it cannot store with the reason. The release policy allows the bridge. Open:
  whether the bridge answers browser requests with CORS headers; this is not verified (see the release
  item above), and the browser tests answer the bridge themselves. Open behaviour:
  a bank account is linked by its ID once a name match has linked it, so a rename at the bank keeps the
  link. A stored link is never moved to another bank account: when its bank account is missing from a
  reply, the link is kept and reported, and nothing is imported for it. Transfers between two linked
  accounts are matched automatically: same currency, equal and opposite, at most three days apart, and each
  side has exactly one possible partner. Any other equal and opposite income or expense in that window is a
  possible partner, even if it is cleared, reviewed, split or unlinked, so a row with two possible partners
  stays income or spending. Only SimpleFIN rows are paired, and a row that is cleared, split, tax-reviewed,
  refunded, unlinked or in an archived account is never paired.
  A wrong match is unlinked under Import, in Transfer matches, and stays apart. A rollback of the import that holds
  it does not remember the unlink, so a later sync can match the two rows again. Still open: there is no
  control in the app to remove a bank link, and disconnecting clears only the credentials; rolling back a
  SimpleFIN batch keeps its links; if the bank reassigned an ID to a different account, its rows would
  import into the linked account, and nothing detects that; pending transactions are skipped until they
  post; bank dates are read as UTC calendar dates (not verified against the bridge); whether bank account
  IDs stay the same across reconnects is not verified; and the memory of deleted rows keeps the newest
  50,000.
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
