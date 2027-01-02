# Security Policy

## Reporting a vulnerability

Please report vulnerabilities **privately** through GitHub:
[Security → Report a vulnerability](https://github.com/PNWImport/Flowfinance/security/advisories/new).
Do not open a public issue for security problems.

Include the affected component (V2, V3, the MCP server or the AI worker), the version (V3 shows it in the page
footer), steps to reproduce, and the impact you observed. We aim to acknowledge reports within
3 business days and to share a remediation plan within 14 days.

## Supported versions

| Component                     | Supported                                   |
| ----------------------------- | ------------------------------------------- |
| V3 (`v3/`), latest release    | Yes                                         |
| V2 (`flowfinance-beast.html`) | Security fixes only, until V3 reaches 3.0.0 |
| AI worker (`worker/`)         | Yes                                         |
| MCP server (`mcp/`)           | Yes                                         |

## Security model

FlowFinance is local-first. The V2 and V3 apps run entirely in the browser; there is no FlowFinance
account or server holding user data.

**V3 properties (enforced by tests in `test/v3/`):**

- Strict Content-Security-Policy: `script-src 'self'`, no inline script, no third-party requests.
  Browser tests fail on any off-origin request unless the scenario names the origin it expects. The
  SimpleFIN scenarios answer the bridge inside the test (`test/v3/browser-vault.mjs`).
- All user text is rendered with `textContent`; no `innerHTML`, `eval` or `new Function` in the app.
  An XSS scenario injects markup through account names and CSV imports and checks every page.
- Backups and the credit vault use AES-256-GCM with PBKDF2-SHA256 (600,000 iterations). Credit vault
  contents are encrypted at rest in IndexedDB; a test checks the stored record for plaintext.
- The optional app lock uses the same key derivation and cipher. It keeps an encrypted copy of the
  workspace in localStorage, refuses a wrong passphrase, and re-encrypts that copy on a passphrase
  change. It refuses to enable over an existing lock (`test/v3/vault-simplefin.test.mjs`). While that
  copy cannot be read, changes are refused rather than written over it, until the lock is turned off or
  a backup is restored (`test/v3/browser-vault.mjs`). A window that was open before the lock changed in
  another window is told by a storage event, and refuses to save until it is reloaded. A backup restore
  writes the copy first and is refused if the copy cannot be written, so a later unlock cannot bring back
  data the restore removed.
- SimpleFIN access URLs are encrypted with AES-256-GCM, authenticated with HMAC-SHA-512 (encrypt-then-MAC,
  subkeys from HKDF-SHA-512). Requests go only to the access URL's host, over https, and the credential
  travels in a Basic-auth header, not in the URL. Each row is checked by the ledger validator before it
  is written, and a row the user deletes is not imported again (`test/v3/vault-simplefin.test.mjs`).
- Decision Studio receipts form a SHA-256 hash chain; a tampered chain fails verification and blocks
  backup export.
- The offline service worker refuses any asset whose SHA-256 does not match the release manifest.
- Multi-tab writes use revision checks; a stale tab's write is refused rather than merged.
- Questions typed or spoken into Quick add are answered on the device, from its ledger, and change nothing.
- Quick add turns one sentence into a draft on the device. Nothing is saved before Approve, and Approve saves what the
  card shows. An unclear amount, shop or date is asked, and so is a sentence about a plan, a debt, a shared bill, a count
  without a price, another currency, or money in and out at once. A category or account that was not said is a guess, and
  the card says where it comes from: how you filed that shop before, or the list of shops in the app
  (`v3/dist/starter.js`). Nothing is looked up online.
- Speak uses the browser's own speech recognition. FlowFinance gets only the words, never the recording, and does not
  keep the sentence. Recognition on the device is used where the browser offers it. Otherwise the browser sends the
  recording to a speech service, and Speak asks before the first time. The answer can be taken back under the button,
  and both ways to delete all data remove it. Listening ends after about 30 seconds at most, and when the user opens
  another page or tab or the app locks. `v3/_headers` allows the microphone to this site only
  (`test/v3/voice.test.mjs`, `test/v3/browser-quickadd.mjs`, `test/v3/csp.test.mjs`).
- The statement inbox asks for read-only folder access, reads only top-level CSV, TSV, Excel (`.xlsx`), OFX
  and QFX files of 5 MB or less and PDFs of 20 MB or less, and never writes, moves or uploads them. The
  folder handle is kept in its own IndexedDB database, outside workspace data and backups, and
  Forget folder and both ways to delete all data remove it.
- One-button import never guesses. It is offered only when the account, layout and date order are
  already known from the file or from imports the user confirmed, every row parses, and no row is a
  trade, a changed bank record, an in-file repeat or a look-alike of a transaction already there; PDFs
  and images always go through row-by-row review. The import is a normal batch that can be rolled back.
- Files dropped on the page are handled by the same import code and size limits. The drop handler
  stops the browser from navigating away to a dropped file.
- PDF and image statements are read entirely in the browser with pdf.js (`isEvalSupported: false`)
  and Tesseract OCR, both vendored unmodified with recorded SHA-256s in `v3/vendor/README.md` and
  covered by `SHA256SUMS`. Only the OCR worker files under `/vendor/tesseract/` are served with
  `'wasm-unsafe-eval'`, under a policy otherwise stricter than the page's (`default-src 'none'`);
  the page keeps `script-src 'self'`. The browser suites run under these headers and fail on any
  off-origin request. If the OCR engine cannot start (for example because the exception is missing),
  import stops with an explanation after a time limit rather than hanging.
- Excel workbooks are read by built-in code, not a library: the zip container is parsed by hand,
  unpacked size is capped while inflating (a small file cannot expand without limit), formulas are
  never evaluated and external references are never followed.
- OFX/QFX parsing is text-only (no XML entity expansion beyond the five standard entities and
  numeric references, no external DTDs). Investment, multi-account and foreign-currency records are
  refused rather than guessed at, and only the last 4 digits of the bank account number are kept.

**AI worker properties (enforced by `test/worker/`):** origin allowlist that fails closed, optional
bearer token, distributed rate limiting via Cloudflare's rate-limit binding, strict input schema with
size caps, user text passed to the model as quoted data, markup stripped from model output, no
internal error details in responses.

**MCP server properties (enforced by `test/mcp/`):** read-only unless started with `--allow-writes`;
passphrase only from the environment; writes validated by the V3 domain and saved atomically to a new
file, never over the input backup or an existing file; no network access or listening ports (stdio only).

## Known limitations

- **The live V3 ledger in IndexedDB is not encrypted.** Anyone with access to the browser profile can
  read it. Encrypted at rest: backups, the credit vault, the copy kept by the app lock, and the SimpleFIN
  access URL. Use device encryption and an OS account password.
- **SimpleFIN keeps its device key beside the encrypted access URL when the lock is off.** Anyone who
  can read this browser profile can read the access URL. Turn on the lock to keep the key wrapped with
  your passphrase.
- **SimpleFIN depends on the bridge accepting requests from a browser.** The Content-Security-Policy, in
  `v3/_headers` and `v3/index.html`, lets the page connect to `https://bridge.simplefin.org` and
  `https://beta-bridge.simplefin.org` and to no other site; `test/v3/csp.test.mjs` fails if either copy
  drops them or allows anything wider. Requests made without a setup token were redirected to
  `beta-bridge.simplefin.org` without an `Access-Control-Allow-Origin` header, which a browser refuses.
  Whether the real claim and account requests send that header is not verified. If they do not, sync stops
  with "Could not reach SimpleFIN" and nothing is changed. The browser tests answer the bridge themselves,
  so they cannot show this.
- **The app lock has no attempt limit.** Guesses are slowed only by PBKDF2 cost, and the lock does not
  stop script already running on the page. Choose a long passphrase: the minimum is 12 characters, with
  at least 8 different ones.
- **Passphrase rules differ by place.** The app lock requires 12 characters with at least 8 different ones.
  Backups and the credit vault require 12 UTF-16 code units (an emoji counts as two) and do not check for
  distinct characters. Unlock does not apply the lock rule, so a lock made under the earlier 8-character minimum
  still opens.
- **The check for a lock changed in another window depends on storage events.** If a browser does not
  deliver them, a window that was open before the change keeps its old key until it is reloaded.
- **A page open across this release keeps the old lock rule until it is reloaded.** The new service worker waits
  for every page to close before it takes over, so a page opened before the release can still set an eight-character
  lock.
- **A SimpleFIN setup token is single-use.** The claim spends it. If the app stops after the bridge
  accepts the claim and before the access URL is saved, the token is spent and a new one is needed.
- **Where `AbortSignal.timeout` is missing** (older browsers), a SimpleFIN request has no time limit.
- **Automatic transfer matching can be wrong.** Two unrelated SimpleFIN rows of the same amount, in two linked
  accounts of the same currency and at most three days apart, can be matched when each has exactly one
  possible partner. A possible partner is any other equal and opposite income or expense in that window,
  whatever its state, so a row with two possible partners is not matched. Each match is listed under Import,
  in Transfer matches, and can be unlinked; a later sync does not match an unlinked pair again. Rolling back the
  import that holds a match does not remember the unlink, so a later sync can match its two rows again.
- **Speech recognition belongs to the browser.** Which service gets a recording, and what it does with it, is up to the
  browser and cannot be seen or checked from the page. That recognition stays on the device, where the browser says so,
  is the browser's promise too.
- **Matching a bank row to a purchase added by hand can be wrong.** A row with the same account, amount and shop, dated
  from 2 days before to 5 days after the purchase, is taken for that purchase and left out. Two equal purchases at one
  shop in that time, of which only one was added by hand, are two bank rows, and only one of them is left out. The
  import preview names the purchase each row stands for, and the row can be ticked; a sync says how many it linked.
- **The production build is obfuscated, not protected.** Obfuscation makes the code harder to read. It
  does not hide the behaviour from anyone who runs the page, and no secrets are placed in the bundle.
- **Deletion is logical, not secure erasure.** Browsers may retain deleted data on disk.
- **A forgotten passphrase cannot be recovered.** There is no key escrow.
- **V2 has a weaker CSP** (`'unsafe-inline'`, a CDN for spreadsheet import). V3 does not.
- **The AI worker's fallback rate limiter is per isolate.** Bind `RATE_LIMITER` in production; see
  `worker/README.md`.
- **MCP tool results go to whatever model is connected.** With a cloud model, that includes your
  transactions. The setup guide recommends local models. Record text can contain prompt-injection
  attempts from bank statements; the model is told to treat it as data, but review agent changes before
  restoring them.
- **Browser extensions** with page access can read anything the app displays.
