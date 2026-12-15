# FlowFinance Pro

A powerful, privacy-first personal finance management app that runs entirely in your browser. No servers, no accounts, no data collection - your financial data stays on your device.

[![CI](https://github.com/PNWImport/Flowfinance/actions/workflows/ci.yml/badge.svg)](https://github.com/PNWImport/Flowfinance/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green.svg)
![V2](https://img.shields.io/badge/V2-2.0.0-blue.svg)
![V3](https://img.shields.io/badge/V3-3.0.0--dev.10%20preview-yellow.svg)
![Tested on](https://img.shields.io/badge/tested%20on-Chromium%20%7C%20Firefox%20%7C%20WebKit-informational.svg)
![PWA Ready](https://img.shields.io/badge/PWA-ready-purple.svg)
![Desktop & Mobile](https://img.shields.io/badge/platform-Desktop%20%26%20Mobile-orange.svg)

![FlowFinance V3 overview](docs/screenshots/v3-overview.png)

## FlowFinance V3 (preview)

A modular, local-first rewrite lives in [`v3/`](v3/). It runs side by side with V2 and uses its own
IndexedDB database, so it never touches V2 data. It is a **development preview**: use synthetic data
until release validation is complete.

**What's new in V3:** exact integer money in minor units across 26 currencies, double-entry transfers,
split transactions and refunds, in-place editing with category suggestions, budget alerts, CSV, OFX/QFX, PDF and screenshot intake (bank layout auto-detected for Chase, Bank of America, Mint and Robinhood; scans read by on-device OCR) that learns categories, column layouts and destination accounts from your history, a statement inbox folder with one-button import for routine files, drop-a-file-anywhere, duplicate detection and per-batch rollback,
statement coverage tracking, encrypted AES-256-GCM backups, a core-only V2 → V3 migration, recurring
schedules and goals, cash-flow forecasting and what-if stress tests, Year in Review, FlowTax review,
a locally encrypted credit-report vault, and savings/CD offer comparison. It has a strict
Content-Security-Policy (no inline scripts, no third-party requests) and an offline service worker
that verifies every asset by SHA-256 before serving it.

```bash
npm run serve:v3          # then open http://127.0.0.1:8768/
```

### Screenshots (V3)

All screenshots use the built-in synthetic sample workspace; no real financial data.

V3 follows your system's light or dark setting (Toggle theme overrides it and is remembered):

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
| **Flow Opportunities**                                       | **Import & backup**                                   |
| ![Flow Opportunities](docs/screenshots/v3-opportunities.png) | ![Import and backup](docs/screenshots/v3-imports.png) |

<p>
  <img src="docs/screenshots/v3-mobile-overview.png" alt="V3 overview on mobile" width="260">
  <img src="docs/screenshots/v3-mobile-transactions.png" alt="V3 transactions on mobile" width="260">
</p>

Regenerate them after UI changes with `npm run docs:screenshots` (writes `docs/screenshots/`).

Deploy by publishing the contents of `v3/` to any static host. `v3/_headers` carries the security
headers for hosts that support it (e.g. Cloudflare Pages, Netlify). PDF and screenshot import use
engines bundled in `v3/vendor/` (pdf.js and Tesseract OCR; see `v3/vendor/README.md`), loaded only
when such a file is imported. OCR needs `/vendor/tesseract/*` served with the narrower policy in
`_headers`, which uses Cloudflare Pages' `!` syntax to replace the site-wide one; on hosts that merge
duplicate policies instead, OCR stops with an explanation and text PDFs still work.

### Use FlowFinance with a local AI model

[`mcp/`](mcp/) is an [MCP](https://modelcontextprotocol.io) server that lets an AI model running on
your own computer (LM Studio, or Ollama with an MCP front end) answer questions about your money and,
if you allow it, record transactions. It reads an encrypted backup, uses the same validation as the app,
makes no network requests, and saves any changes to a new backup file that you restore in the app.
Setup and privacy notes: [`mcp/README.md`](mcp/README.md).

### Working on V3

`v3/dist/` is the built output; the original source is not yet in this repository. After editing
**any** file in `v3/`, regenerate the release manifests, or the service worker will refuse to
install the new release:

```bash
npm run v3:release        # rewrites v3/sw.js digests + cache name and v3/SHA256SUMS
npm run test:v3           # manifest check + Node unit tests (test/v3/*.test.mjs)
npm run test:v3:browser   # end-to-end tests, Chromium by default (34 scenarios in test/v3/browser*.mjs)
npm run bench:v3 -- 50000 4   # interaction benchmark: 50k entries, 4x CPU slowdown
```

Performance notes, complexity changes and the scaling plan are in [`docs/v3-performance.md`](docs/v3-performance.md).

CI (`.github/workflows/ci.yml`) runs lint, format, the V2 suites, worker and MCP tests, V3 unit tests
and the V3 browser suites on Chromium for every pull request. Firefox and WebKit run on pushes to
`main`, on releases and on manual runs (Actions → CI → Run workflow), to keep Actions minutes down.
Run a suite on another engine locally with `FF_BROWSER=firefox npm run test:v3:browser` (after
`npx playwright install firefox`).
Set `FF_EXECUTABLE=/path/to/browser` to launch a browser binary installed outside Playwright's
cache (for example a system Chromium whose build differs from the pinned Playwright).

### Releasing V3

```bash
npm run v3:version -- set 3.0.0-rc.1   # updates the footer version and the release manifests
# add a "## [3.0.0-rc.1]" section to CHANGELOG.md, commit, merge
git tag v3.0.0-rc.1 && git push origin v3.0.0-rc.1
```

The release workflow refuses tags that don't match the version or lack a changelog section, reruns
all of CI, then publishes `flowfinance-v3-<version>.zip` with its SHA-256 and a signed provenance
attestation (`gh attestation verify <zip> -R PNWImport/Flowfinance`). Tags with a pre-release suffix
are published as pre-releases.

Security reports: see [`SECURITY.md`](SECURITY.md).

## Features (V2)

| Dashboard                                          | Cash Flow                                                |
| -------------------------------------------------- | -------------------------------------------------------- |
| ![V2 dashboard](docs/screenshots/v2-dashboard.png) | ![V2 cash flow](docs/screenshots/v2-flow.png)            |
| **Subscriptions**                                  | **All Transactions**                                     |
| ![V2 subscriptions](docs/screenshots/v2-subs.png)  | ![V2 transactions](docs/screenshots/v2-transactions.png) |

<img src="docs/screenshots/v2-mobile-dashboard.png" alt="V2 dashboard on mobile" width="260">

### Core Functionality

- **Transaction Tracking** - Add income and expenses with categories, dates, and descriptions
- **Monthly Overview** - Navigate between months to see historical data
- **Budget Management** - Set monthly budgets with visual progress tracking
- **Smart Insights** - AI-powered analysis of your spending patterns
- **Subscription Detection** - Automatically identifies recurring charges (Netflix, Spotify, etc.)

### Data Management

- **Multi-Format Import** - CSV, Excel (XLSX/XLS), OFX/QFX (bank exports), QIF (Quicken), Mint, Chase
- **CSV Export** - Export all transactions for backup or analysis
- **Offline Storage** - Uses IndexedDB for persistent local storage
- **No Cloud Required** - All data stays on your device

### User Experience

- **Responsive Design** - Optimized for desktop, tablet, AND mobile
- **Desktop Mode** - Full sidebar navigation with proper dashboard layout
- **Mobile Mode** - Full-width layout with touch gestures and quick month navigation
- **Quick Month Jump** - Buttons for "3M Ago", "Last Month", "This Month", "Today"
- **Dark Theme** - Easy on the eyes, designed for extended use
- **Swipe to Delete** - Intuitive touch gestures for transaction management (mobile)
- **Keyboard Navigation** - Full keyboard support for desktop users
- **AI Insights** - Optional Cloudflare Workers AI integration for financial analysis

### Accessibility (WCAG 2.1 AA)

- Full keyboard navigation with visible focus indicators
- Screen reader compatible with ARIA labels
- Skip navigation link for keyboard users
- Focus trap in modals with Escape key support
- High contrast mode support
- Reduced motion support
- Minimum 44px touch targets

## Quick Start

### Option 1: Direct Use

Simply open `flowfinance-beast.html` in any modern browser. That's it!

```bash
# Clone the repository
git clone https://github.com/PNWImport/Flowfinance.git

# Open in browser
open flowfinance-beast.html
# or
xdg-open flowfinance-beast.html  # Linux
start flowfinance-beast.html      # Windows
```

### Option 2: Serve Locally

For PWA features and better caching:

```bash
# Using Python
python -m http.server 8000

# Using Node.js
npx serve .

# Using PHP
php -S localhost:8000
```

Then visit `http://localhost:8000/flowfinance-beast.html`

### Option 3: Deploy to Web

Upload `flowfinance-beast.html` to any static hosting:

- GitHub Pages
- Netlify
- Vercel
- Cloudflare Pages
- Any web server

## Usage Guide

### Adding Transactions

1. Tap the **+** button in the bottom navigation
2. Select **Income** or **Expense**
3. Enter description, amount, date, and category
4. Tap **Add Transaction**

### Setting a Budget

1. Tap **Set Budget** in Quick Actions or the **Edit** link
2. Enter your monthly spending limit
3. Watch the progress ring track your spending

### Importing Data

1. Tap the **Import** button (📥) in the header
2. Select your file format
3. Choose your bank export file
4. Transactions are automatically categorized

### Navigating Months

- Use the **◀** and **▶** arrows to move between months
- All data is preserved and instantly accessible

### Deleting Transactions

- On mobile: Swipe left on any transaction, then release
- Keyboard: Focus the transaction and use the delete action

## Technical Details

### Architecture

- **Single HTML File** - Complete application in one portable file
- **Vanilla JavaScript** - No frameworks, minimal dependencies
- **IndexedDB** - Browser-native database for persistence
- **CSS Custom Properties** - Themeable design system

### Browser Support

- Chrome 80+
- Firefox 75+
- Safari 13+
- Edge 80+

### External Dependencies

- [SheetJS (xlsx)](https://sheetjs.com/) - Excel file parsing (loaded from CDN with SRI)

### Security

- Content Security Policy (CSP) headers
- Subresource Integrity (SRI) for external scripts
- Input sanitization for XSS prevention
- CSV injection protection on export
- URL validation for AI endpoints
- Category validation against allowed list
- No external data transmission
- No cookies or tracking

### Testing

- **Comprehensive Test Suite** - HTML, security, accessibility, performance checks
- **Stress Testing** - Parser limits, edge cases, large data handling
- **Red Team Security** - XSS, injection, prototype pollution, ReDoS testing

### Performance

- LRU caching for database queries
- Lazy loading for transaction lists
- Cached chart rendering
- Optimized re-renders with signature checking

## File Structure

```
Flowfinance/
├── flowfinance-beast.html   # Complete V2 application (single file, ~360KB)
├── README.md                # This file
├── CHANGELOG.md             # Version history
├── LICENSE                  # MIT License
├── .gitignore               # Git ignore patterns
├── test_suite.py            # Comprehensive test suite
├── stress_test.py           # Parser stress testing
├── redteam_test.py          # Security red team tests
├── v3/                      # V3 modular preview (deployable as-is)
│   ├── index.html, style.css, sw.js, _headers, SHA256SUMS
│   ├── dist/                # ES modules (domain, import, backup, tax, credit, ...)
│   └── vendor/              # pdf.js and Tesseract OCR, unmodified, loaded on demand
├── test/                    # v2/ browser regression, v3/ unit + browser suites, worker/ tests
├── scripts/                 # lint-html, v3-release, v3-version, v3-package, screenshots
├── docs/                    # v3-performance.md, screenshots/
├── .github/                 # CI + release workflows, Dependabot, PR/issue templates
├── SECURITY.md              # Vulnerability reporting
└── worker/                  # Cloudflare AI Worker (optional)
    ├── src/index.js         # Worker source code
    ├── wrangler.toml        # Worker configuration
    └── README.md            # Worker documentation
```

## Privacy

FlowFinance Pro is designed with privacy as a core principle:

- **No accounts** - No sign-up, no login
- **No servers** - Runs entirely in your browser
- **No tracking** - No analytics, no cookies
- **No data collection** - Your data never leaves your device
- **Local storage only** - Uses IndexedDB in your browser

To clear all data, use your browser's "Clear site data" function.

## Contributing

Contributions are welcome! Please feel free to submit issues and pull requests.

### Development

Since this is a single HTML file, development is straightforward:

1. Edit `flowfinance-beast.html`
2. Refresh browser to see changes
3. Test on multiple devices/browsers
4. Submit PR with clear description

### Code Style

- Use 2-space indentation
- Prefer `const` over `let`
- Use template literals for HTML
- Add ARIA labels for accessibility
- Test with keyboard navigation

### Running Tests

```bash
# Create virtual environment
python -m venv venv
source venv/bin/activate  # or venv\Scripts\activate on Windows

# Install dependencies
pip install beautifulsoup4

# Run test suite (95%+ quality score expected)
python test_suite.py flowfinance-beast.html

# Run stress tests
python stress_test.py

# Run security red team tests
python redteam_test.py flowfinance-beast.html
```

Or run everything: `npm test` (V2, V3 unit, worker and MCP tests), `npm run test:browser` (V2 + V3 browser
suites), `npm run lint`.

## AI Insights (Optional)

FlowFinance can optionally connect to a Cloudflare Worker for AI-powered financial insights:

1. Deploy the worker from `worker/` directory
2. Click the 🤖 AI Insights button in the app
3. Enter your Worker URL
4. Get personalized spending analysis

See [worker/README.md](worker/README.md) for setup instructions.

**Security**: No financial data is stored on the server - it's processed and discarded immediately.

## License

MIT License - see [LICENSE](LICENSE) for details.

## Acknowledgments

- Icons: Native emoji for maximum compatibility
- Font: System UI fonts for native feel
- Inspiration: Mint, YNAB, and other great finance apps

---

**Made with care for your financial privacy.**
