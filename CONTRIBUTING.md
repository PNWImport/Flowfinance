# Contributing

What is planned next is in [`docs/roadmap.md`](docs/roadmap.md). Issues and pull requests are welcome. Please:

- run `npm test`, `npm run lint` and `npm run fmt:check` before opening a pull request, and
  `npm run test:browser` if you changed anything a user can see;
- run `npm run v3:release` after editing anything under `v3/`;
- add a test for new behaviour and a line under `[Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md);
- never put real financial records in code, fixtures or screenshots.

The app is in `v3/` and is developed on the [`v3`](https://github.com/PNWImport/Flowfinance/tree/v3) branch.
`flowfinance-beast.html` is the older version 2. It is no longer developed, but its tests still run.

## Setup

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
| `npm run test:v3:browser`     | 138 V3 end-to-end scenarios in 9 suites (`test/v3/browser*.mjs`) |
| `npm run coverage:v3`         | Browser-suite line coverage per file; lists unrun code in app.js |
| `npm run test:v2`             | V2 quality, parser stress and security suites (`test/v2/*.py`)   |
| `npm run test:worker`         | Cloudflare Worker tests                                          |
| `npm run test:mcp`            | MCP server tests                                                 |
| `npm run bench:v3 -- 50000 4` | Interaction benchmark: 50k entries, 4x CPU slowdown              |
| `npm run docs:screenshots`    | Regenerate `docs/screenshots/` from synthetic data               |

## Working on the app

`v3/dist/` is the built output; the original source is not yet in this repository. After editing
**any** file in `v3/`, run `npm run v3:release`, or the service worker will refuse to install the
new release and `npm run test:v3` will fail.

Browser tests use Chromium unless told otherwise. Run another engine with
`FF_BROWSER=firefox npm run test:v3:browser` (after `npx playwright install firefox`). Set
`FF_EXECUTABLE=/path/to/browser` to launch a browser binary installed outside Playwright's cache.
The test server applies `v3/_headers`, so the suites run under the production security policy.

To test the production build instead of `v3/`, run `npm run v3:build`, then
`FF_ROOT=v3-prod npm run test:v3:browser`.

The shops, services and everyday things Quick add knows are in `v3/dist/starter.js`, by type. To add one, put its name
in the right group. `test/v3/starter.test.mjs` then checks that it is read whole, gets its category and stands there once.

Performance notes and the scaling plan: [`docs/v3-performance.md`](docs/v3-performance.md).

## CI

`.github/workflows/ci.yml` runs lint, format, the V2 suites, worker and MCP tests, V3 unit tests and
the browser suites on Chromium, Firefox and WebKit for every pull request and every push to `main` or `v3`.

## Releasing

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
│   └── vendor/              # pdf.js and Tesseract OCR, unmodified, loaded on demand; licences
├── mcp/                     # MCP server for local AI models
├── worker/                  # Optional Cloudflare AI Worker for V2
├── test/
│   ├── v2/                  # Python quality, stress and security suites; browser regression
│   ├── v3/                  # Unit tests, browser scenarios, fixtures, benchmark, test server
│   ├── worker/              # Worker tests
│   └── mcp/                 # MCP server tests
├── scripts/                 # lint-html, screenshots, and v3-build, -coverage, -package, -release, -version
├── docs/
│   ├── importing.md         # How to get statements in
│   ├── deploying.md         # How to host it
│   ├── v3-performance.md    # Performance notes and scaling plan
│   ├── roadmap.md           # What is planned, and what is not
│   ├── screenshots/         # Generated; see npm run docs:screenshots
│   └── archive/             # Historical reports
├── .github/                 # CI and release workflows, Dependabot, PR and issue templates
├── CHANGELOG.md
├── CONTRIBUTING.md
├── SECURITY.md
└── LICENSE
```
