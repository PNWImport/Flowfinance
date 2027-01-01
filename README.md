# FlowFinance

Private personal finance that runs in your browser. No account, no server, no tracking: your
financial data stays on your device.

[![CI](https://github.com/PNWImport/Flowfinance/actions/workflows/ci.yml/badge.svg)](https://github.com/PNWImport/Flowfinance/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green.svg)
![V2](https://img.shields.io/badge/V2-2.0.0-blue.svg)
![V3](https://img.shields.io/badge/V3-3.0.0--beta.1-yellow.svg)
![Tested on](https://img.shields.io/badge/tested%20on-Chromium%20%7C%20Firefox%20%7C%20WebKit-informational.svg)

![FlowFinance V3 overview](docs/screenshots/v3-overview.png)

## Two versions

|             | **V3** ([`v3/`](v3/))                                           | **V2** ([`flowfinance-beast.html`](flowfinance-beast.html)) |
| ----------- | --------------------------------------------------------------- | ----------------------------------------------------------- |
| Status      | Beta, in active development. Use synthetic data until 3.0.0.    | Older version, kept as it is. It has known bugs.            |
| Shape       | Modular app: several accounts, exact money, statements, backups | One HTML file: one ledger, monthly budget                   |
| Run it      | `npm run serve:v3`, then open <http://127.0.0.1:8768/>          | Open the file in a browser                                  |
| Third party | None. Everything is bundled.                                    | SheetJS from a CDN (with SRI); optional AI worker           |

They use separate browser databases, so V3 never touches V2 data. V3 can import a V2 export.

V3 is developed on the [`v3`](https://github.com/PNWImport/Flowfinance/tree/v3) branch.

## Contents

- [FlowFinance V3](#flowfinance-v3)
  - [What it does](#what-it-does)
  - [Getting statements in](#getting-statements-in)
  - [Screenshots](#screenshots)
  - [Deploying](#deploying)
  - [Use it with a local AI model](#use-it-with-a-local-ai-model)
- [FlowFinance V2](#flowfinance-v2)
- [Development](#development)
- [Repository layout](#repository-layout)
- [Privacy and security](#privacy-and-security)
- [Supporting FlowFinance](#supporting-flowfinance)
- [Contributing](#contributing)

## FlowFinance V3

### What it does

- **Ledger.** Several accounts in 26 currencies, exact integer money, double-entry transfers, split
  transactions, refunds, in-place editing, reconciliation.
- **Importing.** CSV/TSV, Excel, OFX/QFX, PDF statements, screenshots and photos, with a statement inbox
  and one-button import for routine files. See [Getting statements in](#getting-statements-in).
- **Planning.** Monthly category budgets with alerts, recurring schedules, goals, cash-flow forecast
  and what-if stress tests.
- **Investments.** Positions, average cost and gains from buys and sells you enter or import from
  a brokerage export. No price feed: you enter prices, or the latest trade price is used.
- **Review.** Flow Intelligence signals, Decision Studio with tamper-evident receipts, Year in
  Review, FlowTax review, savings and CD offer comparison.
- **Safekeeping.** Encrypted AES-256-GCM backups, a locally encrypted credit-report vault, statement
  coverage tracking, per-import rollback.
- **Built to stay private.** A strict Content-Security-Policy (no inline scripts; the only outside
  host allowed is the SimpleFIN bridge, for people who connect it) and an offline service worker that
  verifies every file by SHA-256 before serving it.
- **Light and dark.** Follows your system setting; Toggle theme overrides it and is remembered.
  Both themes meet WCAG AA text contrast.
- **Phone-ready.** Compact touch layout from 320px up: 40px touch targets, no zoom when you tap a
  field, and screen-edge (notch) insets.

### Getting statements in

Full guide: [`docs/importing.md`](docs/importing.md). In short:

1. **Download statements from your bank as usual.** OFX/QFX (often labelled Quicken, Money or Web
   Connect) is the most reliable; CSV or Excel works for any bank; PDFs and screenshots are read on your
   device.
2. **Hand them to FlowFinance** in whichever way suits you: point the statement inbox at your
   Downloads folder (Chrome and Edge), pick files, or drop them anywhere on the page.
3. **The first file from a bank is reviewed by hand, once.** You confirm the account, and the
   columns if FlowFinance does not already know that bank's layout (Chase, Bank of America, Mint and
   Robinhood are recognised).
4. **After that it is one button.** FlowFinance remembers the account and layout, leaves out
   transactions you already have, fills in categories from your own history, and offers **Import N
   transactions**. Anything unclear is sent to review with the reason, and every import can be
   undone.

There are no live bank connections: FlowFinance never holds your bank login.

### Screenshots

All screenshots use the built-in synthetic sample workspace; no real financial data.

![FlowFinance V3 overview in dark mode](docs/screenshots/v3-overview-dark.png)

| Transactions                                                 | Budget                                                |
| ------------------------------------------------------------ | ----------------------------------------------------- |
| ![Transactions](docs/screenshots/v3-transactions.png)        | ![Budget](docs/screenshots/v3-budget.png)             |
| **Flow Intelligence**                                        | **Decision Studio**                                   |
| ![Flow Intelligence](docs/screenshots/v3-intelligence.png)   | ![Decision Studio](docs/screenshots/v3-decisions.png) |
| **Reports**                                                  | **Year in Review**                                    |
| ![Reports](docs/screenshots/v3-reports.png)                  | ![Year in Review](docs/screenshots/v3-annual.png)     |
| **FlowTax**                                                  | **FlowCredit**                                        |
| ![FlowTax](docs/screenshots/v3-tax.png)                      | ![FlowCredit](docs/screenshots/v3-credit.png)         |
| **Flow Opportunities**                                       | **Import**                                            |
| ![Flow Opportunities](docs/screenshots/v3-opportunities.png) | ![Import](docs/screenshots/v3-imports.png)            |
| **Investments**                                              | **Backup & data**                                     |
| ![Investments](docs/screenshots/v3-investments.png)          | ![Backup and data](docs/screenshots/v3-data.png)      |

<p>
  <img src="docs/screenshots/v3-mobile-overview.png" alt="V3 overview on mobile" width="260">
  <img src="docs/screenshots/v3-mobile-transactions.png" alt="V3 transactions on mobile" width="260">
</p>

### Deploying

Publish the contents of `v3/` to any static host. `v3/_headers` carries the security headers for
hosts that support it (Cloudflare Pages, Netlify).

There is no server part, so a static host is enough, and it must use HTTPS (`localhost` also works). Everyone who opens
the site has their own separate workspace, stored in their own browser on that device. Nothing is shared or synced, and
the host never receives it. Use one address: a different domain, including a host's preview URLs, starts empty.

Safari deletes a site's stored data after 7 days of browser use without a visit
([WebKit](https://webkit.org/tracking-prevention/)); the app warns people there. On iPhone and iPad, add FlowFinance to
the Home Screen, which is exempt, and use it from there. It
[starts empty](https://bugs.webkit.org/show_bug.cgi?id=181849), so restore a backup if you already entered data in
Safari. In any browser, clearing site data deletes the workspace and nobody can recover it, so keep an encrypted backup.

On **Cloudflare Pages**, create a project with
[Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) and drop in the `v3/` folder. There
is no build step.

PDF and screenshot import use engines bundled in `v3/vendor/` (pdf.js and Tesseract OCR; see
[`v3/vendor/README.md`](v3/vendor/README.md)), loaded only when such a file is imported. OCR needs
`/vendor/tesseract/*` served with the narrower policy in `_headers`, which uses Cloudflare Pages'
`!` syntax to replace the site-wide one. On hosts that merge duplicate policies instead, OCR stops
with an explanation and text PDFs still work.

### Use it with a local AI model

[`mcp/`](mcp/) is an [MCP](https://modelcontextprotocol.io) server that lets an AI model running on
your own computer (LM Studio, or Ollama with an MCP front end) answer questions about your money
and, if you allow it, record transactions. It reads an encrypted backup, uses the same validation as
the app, makes no network requests, and saves any changes to a new backup file that you restore in
the app. Setup and privacy notes: [`mcp/README.md`](mcp/README.md).

## FlowFinance V2

One portable HTML file. Open `flowfinance-beast.html` in any modern browser, or serve the folder
(`npm run serve`, then <http://127.0.0.1:8767/flowfinance-beast.html>).

| Dashboard                                          | Cash Flow                                                |
| -------------------------------------------------- | -------------------------------------------------------- |
| ![V2 dashboard](docs/screenshots/v2-dashboard.png) | ![V2 cash flow](docs/screenshots/v2-flow.png)            |
| **Subscriptions**                                  | **All Transactions**                                     |
| ![V2 subscriptions](docs/screenshots/v2-subs.png)  | ![V2 transactions](docs/screenshots/v2-transactions.png) |

<img src="docs/screenshots/v2-mobile-dashboard.png" alt="V2 dashboard on mobile" width="260">

- **Tracking.** Income and expenses with categories, month-by-month navigation, a monthly budget
  with a progress ring, automatic detection of recurring charges.
- **Import and export.** CSV, Excel (XLSX/XLS), OFX/QFX, QIF, Mint and Chase exports in; CSV out.
- **Phone and desktop.** Sidebar layout on desktop, touch layout with swipe-to-delete on mobile,
  full keyboard navigation, dark theme.
- **Accessibility.** Built to WCAG 2.1 AA: visible focus, ARIA labels, skip link, focus-trapped
  dialogs, high-contrast and reduced-motion support, 44px touch targets.
- **Optional AI insights.** Sends a spending summary to a Cloudflare Worker you deploy yourself
  ([`worker/README.md`](worker/README.md)). Off unless you enter a Worker URL.

Everyday use: **+** adds a transaction, **Set Budget** sets the monthly limit, the 📥 button
imports a bank file, and ◀ ▶ move between months.

V2 loads one outside script, [SheetJS](https://sheetjs.com/), from a CDN with Subresource Integrity,
for Excel files. To erase V2 data, use your browser's "Clear site data".

## Development

Requires Node.js 22 or newer and Python 3 (V2 suites: `pip install beautifulsoup4 html5lib`).

```bash
npm ci
npm test                  # V2 suites, V3 unit tests, worker tests, MCP tests
npm run test:browser      # V2 + V3 end-to-end tests (Chromium by default)
npm run lint
npm run fmt:check
```

| Command                       | What it does                                                     |
| ----------------------------- | ---------------------------------------------------------------- |
| `npm run serve:v3`            | Serve V3 at <http://127.0.0.1:8768/>                             |
| `npm run serve`               | Serve the repository root (V2) at <http://127.0.0.1:8767/>       |
| `npm run v3:release`          | Regenerate `v3/sw.js` digests and `v3/SHA256SUMS`                |
| `npm run test:v3`             | Manifest check and V3 unit tests (`test/v3/*.test.mjs`)          |
| `npm run test:v3:browser`     | 115 V3 end-to-end scenarios in 8 suites (`test/v3/browser*.mjs`) |
| `npm run coverage:v3`         | Browser-suite line coverage per file; lists unrun code in app.js |
| `npm run test:v2`             | V2 quality, parser stress and security suites (`test/v2/*.py`)   |
| `npm run test:worker`         | Cloudflare Worker tests                                          |
| `npm run test:mcp`            | MCP server tests                                                 |
| `npm run bench:v3 -- 50000 4` | Interaction benchmark: 50k entries, 4x CPU slowdown              |
| `npm run docs:screenshots`    | Regenerate `docs/screenshots/` from synthetic data               |

### Working on V3

`v3/dist/` is the built output; the original source is not yet in this repository. After editing
**any** file in `v3/`, run `npm run v3:release`, or the service worker will refuse to install the
new release and `npm run test:v3` will fail.

Browser tests use Chromium unless told otherwise. Run another engine with
`FF_BROWSER=firefox npm run test:v3:browser` (after `npx playwright install firefox`). Set
`FF_EXECUTABLE=/path/to/browser` to launch a browser binary installed outside Playwright's cache.
The test server applies `v3/_headers`, so the suites run under the production security policy.

To test the production build instead of `v3/`, run `npm run v3:build`, then
`FF_ROOT=v3-prod npm run test:v3:browser`.

Performance notes and the scaling plan: [`docs/v3-performance.md`](docs/v3-performance.md).

### CI

`.github/workflows/ci.yml` runs lint, format, the V2 suites, worker and MCP tests, V3 unit tests and
the browser suites on Chromium, Firefox and WebKit for every pull request and every push to `main` or `v3`.

### Releasing V3

```bash
npm run v3:version -- set 3.0.0-beta.2   # updates the footer version and the release manifests
# add a "## [3.0.0-beta.2]" section to CHANGELOG.md, commit, merge
git tag v3.0.0-beta.2 && git push origin v3.0.0-beta.2
```

The release workflow refuses tags that don't match the version or lack a changelog section, reruns
all of CI, then publishes `flowfinance-v3-<version>.zip` with its SHA-256 and a signed provenance
attestation (`gh attestation verify <zip> -R PNWImport/Flowfinance`). Tags with a pre-release suffix
are published as pre-releases.

## Repository layout

```
Flowfinance/
├── flowfinance-beast.html   # V2: the complete application in one file
├── v3/                      # V3: deployable as-is
│   ├── index.html, style.css, sw.js, manifest.webmanifest, _headers, SHA256SUMS
│   ├── dist/                # ES modules (domain, import, intake, investments, xlsx, backup, ...)
│   └── vendor/              # pdf.js and Tesseract OCR, unmodified, loaded on demand
├── mcp/                     # MCP server for local AI models
├── worker/                  # Optional Cloudflare AI Worker for V2
├── test/
│   ├── v2/                  # Python quality, stress and security suites; browser regression
│   ├── v3/                  # Unit tests, browser scenarios, fixtures, benchmark, test server
│   ├── worker/              # Worker tests
│   └── mcp/                 # MCP server tests
├── scripts/                 # lint-html, v3-release, v3-version, v3-package, screenshots
├── docs/
│   ├── importing.md         # How to get statements into V3
│   ├── v3-performance.md    # Performance notes and scaling plan
│   ├── roadmap.md           # What is planned, and what is not
│   ├── screenshots/         # Generated; see npm run docs:screenshots
│   └── archive/             # Historical reports
├── .github/                 # CI and release workflows, Dependabot, PR and issue templates
├── CHANGELOG.md
├── SECURITY.md
└── LICENSE
```

## Privacy and security

- **No accounts, no servers, no tracking.** Data is stored in your browser's IndexedDB.
- **V3 makes no third-party requests** unless you connect SimpleFIN, which talks only to the SimpleFIN
  bridge. The browser tests fail on any other off-origin request.
- **V2 makes one**, for the SheetJS script, plus the AI worker if you configure it.
- **Backups are yours.** V3 backups are encrypted with your passphrase; live browser storage is
  not encrypted, so protect the device.

What is and is not protected, and how to report a vulnerability: [`SECURITY.md`](SECURITY.md).

## Supporting FlowFinance

FlowFinance has no ads, no referral links and no data for sale, so nobody pays us to show you
anything. If it is useful to you, you can support its development through
[GitHub Sponsors](https://github.com/sponsors/PNWImport).

## Contributing

What is planned next is in [`docs/roadmap.md`](docs/roadmap.md). Issues and pull requests are welcome. Please:

- run `npm test`, `npm run lint` and `npm run fmt:check` before opening a pull request, and
  `npm run test:browser` if you changed anything a user can see;
- run `npm run v3:release` after editing anything under `v3/`;
- add a test for new behaviour and a line under `[Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md);
- never put real financial records in code, fixtures or screenshots.

## License

MIT. See [LICENSE](LICENSE). Bundled third-party engines keep their own licences in `v3/vendor/`.
