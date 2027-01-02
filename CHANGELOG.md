# Changelog

All notable changes to FlowFinance are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- V3 Quick add, at the top of the Overview: type a sentence such as "I spent $150 at Lowe's", or press Speak and say it.
  The app fills in the amount, the shop, the category, the account and the date, shows what is left in that budget before
  and after, and waits for Approve, Edit or Deny. An unclear amount, shop or date is asked, not guessed. So is a sentence
  about a plan, a debt, a shared bill, a count without a price, another currency, or money in and out at once. English only.
- V3 Quick add knows almost 2,000 shops and services and about 1,000 everyday things by name, in 25 types. So Lowe's is
  filed under Home improvement and Netflix under Subscriptions the first time, and "spent 40 on dog food at Target" under
  Pets. It uses the category you already have for that type, and how you filed a shop before always comes first.
- V3 Quick add answers questions, typed or spoken: "How much did I spend on food last month?", "How much is left in my
  grocery budget?", "How much is in checking?". The answer comes from the ledger on the device, without an AI service, and
  shows the days and the transactions it counted. A question it does not understand gets no number. English only.
- V3 Speak uses the browser's own speech recognition: on the device where the browser offers that, and otherwise through
  the browser's speech service, after asking once. In an iPhone Home Screen app it points to the keyboard's microphone.
- V3 import and bank sync: a purchase added by hand is recognised when the bank's row arrives up to 5 days later under a
  longer name ("LOWE'S #1234 SEATTLE WA" for "Lowe's"), and counts once. Before, the row had to have the same date, and
  in a file the same text as well. Repeat purchases at one shop are paired one to one, and a row that only resembles a
  purchase is left for you to decide.
- V3 statement inbox: a file that brings nothing new, because its rows are already in the ledger or were added by hand,
  can be settled with Mark as imported, and taken back with Undo import.

### Changed

- V3 `_headers`: `Permissions-Policy` allows the microphone to the app itself, `microphone=(self)`, which Speak needs.
  A host with its own header configuration needs the same change.

### Fixed

- V3 Quick add: money that came in is no longer taken for spending in "I got a $50 gift from mom", "got $60 for
  babysitting", "got venmoed 20 by John", "social security 1800", "client paid invoice 800" and sentences like them. What
  can go either way, such as "child support 350", is asked.
- V3 Quick add: income goes to the account where income went before, or else to checking, and no longer to the credit card
  used last. A refund goes to the account that paid for the purchase.
- V3 import: PDF statements can be read when the app is hosted on a stock nginx server. The PDF reader's files ended in
  `.mjs`, which nginx sends with a type that browsers refuse, so the import stopped with an error. They now end in `.js`.
- V3 import: CSV files from Wells Fargo, Schwab, Fidelity, Capital One, Ally, SoFi, USAA, Citibank and PNC can be
  imported from the form. The app recognised them and showed the preview, but the import then stopped with "Invalid source
  metadata", because the form's list of banks did not include them.
- V3 import: buys and sells in a Schwab brokerage export are listed but not selected, because they are not spending or
  income. Before, the one-button import could have counted them as spending.
- V3 import: a row outside the statement dates you enter no longer stops the import with an error.

### Documentation

- README rewritten for the current app, with a short guided run through the sample data. Setup, testing and releasing
  moved to `CONTRIBUTING.md`, and hosting to `docs/deploying.md`.

## [3.0.0-beta.1] - 2027-01-01

The first numbered V3 version. It covers everything since 1.1.0: the V3 app, its tests and its release tooling. It is a
beta because it has been tested only with synthetic data and automated browsers. `docs/roadmap.md` lists what is left
before 3.0.0.

### Fixed (debug and review)

- V3 OFX/QFX import: a transaction in another currency is refused, as intended. The check looked for a plain value,
  but `<CURRENCY>` and `<ORIGCURRENCY>` hold child elements, so a ¥5,000 row could be stored as $5,000.
- V3 CSV import: blank cells past the last header (a spare comma at the end of each row) no longer make every row an
  error, and summary lines above a known bank header, as in Bank of America checking exports, are skipped.
- V3 budget notifications count spending as the Budget page does: only the budget's own currency, refunds deducted
  and split transactions counted by part. Before, they could report an overspent budget that was not, or miss one.
- V3 bill notifications: paused bills, bills on archived accounts, and posted bills whose entry was renamed are no
  longer reported as due. Amounts use the currency's own decimals (80000 JPY, not 800.00).
- V3 notifications: checked when the app opens or is unlocked, as documented, and not only after a change. They use the
  device's calendar day instead of UTC, stay quiet while amounts are hidden, and show an icon that exists.
- V3 Flow Intelligence: the next date of a monthly or yearly charge keeps its calendar day. Before, it was 30 or 365
  days on, so a drafted schedule could start on the wrong day.
- V3 cash forecast: a transfer with one side before the forecast window and the other inside it no longer changes the
  projected total by the amount in transit.
- V3 import review: a file with only buys and sells can still be imported after a row is ticked and unticked.
- MCP server: `update_transaction` refuses a new amount for a split transaction. Before, it removed the split.
- V3 "Delete all data", on the lock screen and under Backup & data, also removes the link to the statement inbox
  folder. Before, the folder stayed connected after everything else was deleted.
- V3 lock screen "Delete all data" removes only V3's own settings. Before, it cleared the whole site's local storage,
  which includes V2's bills, debts, holdings and rules when both are served from one address. It also waits until the
  browser has deleted the data, and removes the lock last.
- V3 import from V2: names and descriptions with `&`, `<` or `>` arrive as written ("AT&T"), not as `AT&amp;T`.
- V3 notifications on Android: Chrome there refuses notifications created by a page, so none appeared while Settings
  said they were enabled. They now go through the service worker, a tap opens the app, and the test button says when the
  browser does not accept one.
- V3 investments: a sell dated before an already recorded sell is refused when it would use shares the later one needs.
  Before, it was accepted and the later sell was marked as missing earlier buys.
- V3 import: zeros beyond the currency's decimals no longer make a row an error (12.5000 USD, 5000.00 JPY). "12.500" is
  still refused, because it can mean twelve thousand five hundred.
- V3 lock screen, passphrase window and the vault, notification and bank-sync settings are solid cards again. Their
  styles named colours that do not exist, so the page behind showed through the passphrase window.
- V3 on phones: the tab of the open page scrolls into view.
- V3 offline mode works on hosts that redirect `/index.html` to `/`, such as Cloudflare Pages. Before, the service
  worker refused the redirect and never installed there, without any message.
- V3 warns Safari and iPhone/iPad users that the browser deletes a site's data after 7 days of use without a visit, and
  what to do about it: use the Home Screen app, or visit weekly, and keep a backup. The first-run card and Backup & data
  now say that data exists only in this browser.
- Tests: `FF_ROOT=v3-prod` runs the browser suites against the production build. CI also runs on the `v3` branch.
- Tests: the tax and annual browser suites failed every January, because their fixtures are dated early in the
  current year. Their clock is now set to the middle of it.

### Changed (release readiness)

- V3 SimpleFIN in the release build: the Content-Security-Policy, in both `v3/_headers` and the page's meta
  tag, allows `https://bridge.simplefin.org` and `https://beta-bridge.simplefin.org`. Before, it allowed
  only the app itself, so every bank sync was refused before it left the page. No other site is allowed.
- V3 SimpleFIN: when the bridge cannot be reached, the message no longer says SimpleFIN may be blocked in this
  version. It says the bridge may be refusing connections from this browser, and that nothing was changed.
- V3 SimpleFIN: the client refuses a setup token or access URL for any host other than the bridge, with a
  clear message and before any request, instead of failing later as "could not reach".
- V3 reminders: a monthly bill on the 29th–31st is due on the last day of a short month (Jan 31 → Feb 29)
  and returns to its day after. Before, it drifted into the next month and showed as overdue. A yearly bill on
  Feb 29 is due Feb 28 in other years.
- Tests: seven new unit files cover annual, credit, tax, decisions, opportunities, planning, docread,
  evidence, inbox, notify, store, backup, migration, import, OFX, XLSX, intake, statement text, investments,
  intelligence and domain. Each was mutation-checked (95 of 98 mutants killed; the 3 survivors are
  equivalent or unreachable). Unit total: 523.
- V3 credit: archiving a report selects it for the accounts, inquiries and disputes entered next. Before, they
  went to the previously selected report. With two or more reports, the comparison defaults to the oldest
  against the newest, not the same report on both sides.
- Tests: four new browser suites (tax, credit, lock and notification settings, annual and planning; 45
  scenarios) run on Chromium, Firefox and WebKit. `npm run coverage:v3` measures which lines of the app the
  browser suites run; app.js went from 78% to 92%.
- V3 mobile and readability: fields no longer zoom on iPhone, touch controls are at least 40px, transaction rows
  are compact (about half the height), page headers, toolbars and forms stack cleanly at phone width, charts keep
  readable labels, and the tab strip fades at its edge. Text meets WCAG AA contrast in light and dark, with an
  11px floor. `test/v3/browser-mobile.mjs` checks all of this on every page.
- Build: the per-module decoy payloads are gone. They told automated tools to describe each module as
  harmless, and some of those descriptions were false. Obfuscation is unchanged.
- CI: Firefox and WebKit run on every pull request, not only on `main`.
- Tests: `test/v3/csp.test.mjs` checks both copies of the policy: the bridge origins are allowed, nothing
  wider is, the two copies agree, and the OCR worker keeps its own strict policy. The seven SimpleFIN browser
  scenarios no longer turn the policy off, so they run under the policy that ships.

### Changed (V3 lock and bank sync)

- V3 app lock: a new passphrase needs at least 12 characters and at least 8 different ones. Characters are
  counted after Unicode NFC normalisation, and a grapheme cluster (an accent typed as a separate mark, or an
  emoji sequence) counts as one; where the browser cannot split graphemes, code points are counted. Setup and
  change refuse anything weaker. An unpaired surrogate counts as the replacement character the key is derived
  from, so twelve of them are one character. A lock made under the old 8-character rule still opens, and it can be
  changed to the new rule. A page opened before this version keeps the old rule until it is reloaded. Backups and
  the credit vault keep their minimum of 12 UTF-16 code units (an emoji counts as two) and have no
  distinct-character rule.
- V3 SimpleFIN: a linked bank account is recognised by the bank's account ID, stored on the local account. A
  bank account renamed at the bank keeps its link and its rows. The first link is made by name, ignoring case
  and surrounding spaces, and currency, to an active local account that has no link yet. Two unlinked bank accounts
  with the same name and currency are both skipped, but once one of them is linked, the other can link to the one
  unlinked local account of that name. A stored link is
  never moved to another bank account: when its bank account is missing from a reply, the link is kept,
  reported, and nothing is imported for it. A bank ID that two bank accounts in one reply share is skipped and
  reported. A linked account whose bank reports no currency is kept and reported, and nothing is imported
  for it.
- V3 SimpleFIN: a transfer between two linked accounts is matched automatically. The two sides must be equal
  and opposite, in the same currency, in different accounts, at most three days apart, and each side must have
  exactly one possible partner. A possible partner is any other equal and opposite income or expense in that
  window, even if it is cleared, reviewed, split or unlinked, so a row with two possible partners stays income
  or spending. Only SimpleFIN rows are paired, and a row that is cleared, split, tax-reviewed, refunded,
  unlinked or in an archived account is never paired. Matched transfers are not counted as income or spending.
  Unlink a match under Import, in Transfer matches; later syncs leave those two rows apart, and they can be
  confirmed again by hand under Possible internal transfers. Confirming a candidate by hand accepts the same
  three-day window (it was same-day only), and a row with a tax review is never matched. Rolling back the import
  that holds a match does not remember the unlink, so a later sync can match its two rows again.
- V3 SimpleFIN: the sync report says what it stored and what it skipped, with a separate reason for each bank
  account that is not linked. Its count of possible transfers covers only the transactions in that sync. The list it
  points to leaves out split, refunded and tax-reviewed rows, and expenses that have a refund. A
  transaction or bank ID that is blank or too long to store is skipped and reported, and the rest of the sync
  lands. Linking a hand entry to its bank row keeps
  a current tax review current.
- V3 undo: undo of a deletion ends with any other saved change, including a SimpleFIN sync that imports or links
  rows, so a deleted entry cannot come back beside a copy entered or imported since. A sync that writes nothing
  leaves undo in place. Undo also refuses a copy whose ID, or whose source ID in its account, is already in the
  ledger.
- Tests: the unit and SimpleFIN suites have 197 tests, up from 123 at the last commit, covering the lock rule,
  transfer matching and bank links, SimpleFIN sync planning, and the review fixes. The vault browser suite has
  19 scenarios, up from 13: the lock rule, a renamed bank account, a transfer that is matched and then unlinked,
  and undo after a deletion, a sync and a re-entry. The feature suite (`browser-features.mjs`) has 28 scenarios, up
  from 27: an authorized decision ends undo, so a deleted row cannot come back beside its receipt.

### Added (local AI agents)

- `mcp/`: an MCP server so a local AI model can use FlowFinance. Read tools: `list_accounts`,
  `search_transactions`, `spending_report`, `budget_status`, `recurring_charges`, `cash_forecast`.
  With `--allow-writes`: `add_transaction`, `update_transaction`, `set_budget`.
- It runs the same V3 domain modules as the app, so agents get identical validation and exact
  decimal-string money. It reads an encrypted backup with the passphrase from the environment (never
  from the model), makes no network requests, and opens no ports.
- Writes are validated, then saved atomically to a new timestamped encrypted file; the original backup
  is never modified and existing files are never overwritten. The user applies changes by restoring
  that file in the app.
- The server instructions tell the model that record text (descriptions, notes, account names) is data,
  not instructions.
- Setup guide for LM Studio and Ollama (via ollmcp) leads with local models and states plainly that a
  cloud model would receive the tool results.
- 13 tests: every tool in memory, plus the real stdio program end to end (encrypted round trip, original
  untouched, refusal without or with a wrong passphrase). `npm test` now includes them.

### Added (everyday use)

- V3: **More bank presets**. Auto-detect now recognises Wells Fargo (checking and credit card),
  Schwab (checking and brokerage), Fidelity, Capital One (checking and credit card), Ally checking,
  SoFi, USAA, Citibank and PNC. A layout confirmed once is still remembered for one-button import
  regardless of preset; presets only save that first step on a new account.
- V3: **Include holdings in net worth**. A new checkbox on the Overview toolbar adds the current
  value of your investment holdings to the net worth figure. The checkbox is off by default;
  holdings stay out of the number until you opt in.
- V3: **Transaction notes visible at a glance**. Transactions with a note now show a 📝 indicator
  in the list; hover to preview the note text without opening the editor.

- V3: **Investments**. A new page works out positions from buys and sells: quantity, average cost,
  cost basis, value, unrealised and realised gain, per account and symbol. Trades are entered by
  hand or read from a Robinhood activity export during a normal import (the cash rows import as
  before; buys and sells become holdings, repeats in overlapping exports are skipped, and rolling
  back the import removes its trades). There is no price feed: a holding is valued at a price you
  enter, or else at the price of its latest trade, and the page says which. Quantities are exact to
  8 decimal places. Cost basis is average cost, for planning, not a tax-lot report; holdings are not
  added to net worth. Included in encrypted backups. The sample workspace has made-up holdings.
- V3: **Excel (.xlsx) import**. The first visible sheet of a workbook goes through the same path as a CSV:
  bank detection, remembered layouts, the inbox and one-button import. Date cells are read by their
  cell format, so they are never ambiguous; formulas are not evaluated (the saved value is used).
  Built in, with no library: old `.xls` and password-protected workbooks are refused with a reason.
- V3: investments and the Excel reader were hardened after a second independent review, before any
  release. Two identical fills on one day are both kept. A trade that two overlapping exports cover
  survives rolling one of them back. A file of only trades imports (and appears in import history
  with Roll back). Every trade can be deleted by hand. A back-dated sell is checked against what was
  held on its date. In workbooks: a time-of-day cell, accounting number formats and elapsed-hours
  formats are no longer mistaken for dates; dates before March 1900 are right; a hidden first sheet
  is skipped; XML is scanned in linear time whatever a crafted file contains; read errors are shown
  instead of "could not recognise the columns".
- V3: **Backup & data** page. Encrypted backup and restore, the V2 migration and Delete all moved
  off the Import page, which is now only about statements. Import & backup is renamed Import.
- V3: one-button import was hardened after an independent review, before any release. A remembered
  column layout is reused only for the account it was confirmed for (two banks can share a header
  row and differ in date order or sign). Identical rows in a file always go to review, including
  when one is already in the ledger. A new row with the date and amount of an existing transaction
  goes to review, so a transaction renamed after import is not doubled. File names of different
  accounts no longer share a key (`Chase2019…` and `Chase2023…`, `amex-12345` and `amex-67890`).
  Merchant matching keeps names that contain digits (`Forever21`, `Motel6`) and no longer strips
  `Online` or `Card` from a name. The drop overlay cannot stay stuck.
- V3: category suggestions recognise a merchant under different spellings. Card-processor prefixes
  (`SQ *`, `TST*`, `PAYPAL *`), bank boilerplate (`POS DEBIT`, `PURCHASE AUTHORIZED ON 03/14`), store
  numbers, dates, reference codes, masked card numbers and a trailing state are ignored, so
  `SQ *CORNER CAFE 0423 Seattle WA` and `Corner Cafe #12 SEATTLE WA` count as one merchant. The exact
  description is still tried first, the same two-match majority rule applies, and generic lines such
  as `CHECK 1234` are never treated as a merchant. Plain rules on your device; no model.
- V3: one-button import for routine statements. In the statement inbox, a file shows **Import N
  transactions** when nothing is left to ask: the destination account is known from your own import
  history, the layout is OFX/QFX, a recognised bank export with unambiguous dates or columns you
  confirmed before, and every row reads cleanly. Rows already in your ledger are left out and
  counted. Everything else says why it needs a review (unknown columns, unknown account, a row that
  failed, buys and sells, a changed bank transaction, two identical rows in one file, any PDF).
  Imported files get **Undo import** next to them.
- V3: remembered column layout. The mapping and date format you confirm for a header row are stored
  with that import (column names only) and filled in for the next file with the same header row, so
  a bank without a preset needs its columns set once. Rolled-back imports teach nothing.
- V3: statements waiting on the Overview. When the inbox has files to deal with, a card lists them
  with the same one-button import.
- V3: drop a statement anywhere. One file opens in the import form (previewed straight away when the
  layout and account are remembered); several are listed in the inbox. Files that are not statements
  are refused with a reason instead of the browser opening them in place of the app.
- V3: visual polish. Themed file pickers, status chips, a soft focus ring on fields, short fade
  transitions between pages (off when the system asks for reduced motion), evenly spaced Overview
  cards, import history listed by file name, and the Import selected rows button appears only once
  there is a preview. The column fields start folded.
- V3: shorter import form. The ten column and date-format fields fold into one "Columns and date
  format" section that closes itself when there is nothing in it to check (a recognised bank layout,
  OFX/QFX, PDFs and images) and says what filled it in. A best-effort guess stays open for checking,
  and a missing required column reopens it.
- V3: remembered destination account. When a file is picked, FlowFinance looks at your own import
  history and preselects the account that statements like it went to before: by the bank account
  number for OFX/QFX (last 4 digits), otherwise by the file name with dates and counters ignored.
  Generic names such as `transactions.csv`, a history that disagrees, archived accounts and currency
  mismatches give no suggestion. From the statement inbox, a remembered file opens its preview
  straight away, so a routine download is Review, check, Import. The preview now names the
  destination account.
- V3: PDF statements, screenshots and photos. Most bank PDFs are read exactly from their text; scanned
  pages and images go through Tesseract OCR running in the browser. Both engines are bundled in
  `v3/vendor/` and load only when such a file is imported, so nothing is uploaded and no CDN is
  contacted. The reader finds "date … description … amount" lines, takes the year from the
  statement period (or the dates you enter), skips balance and total lines, and decides money in or
  out from Withdrawals/Deposits columns, the running balance, CR/DR markers, minus signs or section
  headings, treating credit-card statements the right way round. Rows whose direction had to be
  guessed or whose scan was unclear are listed but not selected. PDFs and the inbox accept files up
  to 20 MB; 30 pages and 10 scanned pages per statement.
- V3: import auto-detection. Picking a CSV or TSV (directly or from the statement inbox) reads its
  header row and fills in the bank preset, the column mapping and the date format; it says which
  layout it recognised and flags dates that could be month-first or day-first. Nothing is imported
  until you preview and confirm. Recognised layouts: Chase checking and credit card, Bank of America
  checking and credit card, Mint, and Robinhood; other files get a best-effort column guess.
- V3: Robinhood account activity preset. Trans codes become readable categories (Dividends,
  Interest, Bank transfer, Fees), multi-line descriptions are joined, the closing disclaimer line is
  skipped, and buys and sells are listed but not selected, since they are investments rather than
  spending or income. Rows with no cash amount (such as stock splits) are shown as not importable.
- V3: statement inbox. Choose the folder your bank downloads land in (Chrome and Edge) and the Import
  page lists its CSV, TSV, OFX and QFX files, marks the ones already imported by file fingerprint,
  and loads a new one into the import form in one click. The folder is remembered and checked when
  the app opens. It is read-only: files are never changed, moved or uploaded. Other browsers can pick
  several files at once to see which are new.
- V3: OFX and QFX import (the "Quicken", "Money" or "Web Connect" download most banks offer). No
  column mapping is needed: signs, dates and the bank's transaction IDs come from the file, so
  re-importing an overlapping download flags every transaction already recorded. Handles OFX 1.x
  (SGML) and 2.x (XML), bank and credit-card statements, Windows-1252 files and decimal commas; the
  statement period and the last 4 digits of the account number are shown for review. A file in a
  different currency from the destination account is refused.
- V3: import categories learned from your own history. When an imported row has no category, the
  preview fills one in if at least two past transactions with the same description (ignoring case and
  spacing) clearly agree on it, and labels it "learned from N past". Categories in the file always win,
  income and spending are learned separately, and a checkbox on the import form turns it off. Runs
  entirely on the device.
- V3: budget alerts. Overview shows this month's budgets that are 80% used or over, with the amount
  left and the days remaining, plus an Open budget shortcut; the 80% case also appears as a Flow
  Intelligence signal. Hidden in privacy mode.
- V3: edit a transaction in place. Each income, expense and refund row has an Edit button that loads it
  into the form; saving updates it under the same ID, so refunds, import batches and tax reviews still
  point at it (an edited tax-reviewed entry shows as needing review again). A cleared entry keeps its
  account, date and amount until it is marked pending. Transfers stay delete-and-re-enter, so both legs
  always change together. Cancel edit leaves the entry untouched.
- V3: category suggestions. Category fields on transactions, budgets and schedules suggest categories
  already in use, and a category typed in a different case ("food") is saved with the existing spelling
  ("Food"), so one category never splits into two.
- V3 Flow Intelligence: a recurring charge whose expected date has passed now reads "expected
  2026-12-02, not seen yet" instead of "estimated next" with a past date.

### Fixed

- V3 app lock: enabling a lock when one already exists is refused (it used to orphan the saved
  workspace copy). A passphrase change is refused unless the current workspace is passed, so the saved
  copy is always re-encrypted; both records are encrypted before either is written.
- V3 app lock: encrypting a large workspace no longer throws a `RangeError`.
- V3 Flow Intelligence: insights with an unrecognised kind sorted in an unpredictable order; they now
  sort after the known kinds.
- V3 app lock: while the encrypted lock copy cannot be read, changes are refused rather than written
  over it. Turning the lock off is the explicit way to start over.
- V3 app lock: restoring a backup refreshes the lock copy, including an empty backup. Before, unlocking
  could bring back data that the backup had removed.
- V3 app lock: a second submit during setup no longer replaces the new key, and a failed removal of the
  lock leaves the lock on.
- V3 SimpleFIN: each sync is its own Imports entry, so Roll back removes only that sync. Two bank
  accounts with the same name and currency are both skipped instead of being merged into one.
- V3 SimpleFIN: a transaction you delete is not imported again by a later sync. Undo restores it once.
- V3 SimpleFIN: a bridge that stalls while sending its reply is reported as a timeout.
- V3 app lock: a window that was open before the lock changed in another window is told by a storage
  event, and refuses to save until it is reloaded. Before, it kept writing with the old key.
- V3 app lock: the change-passphrase form can be opened from Settings; its button was missing. Two
  changes made at once no longer drop the SimpleFIN link or a pending write.
- V3 app lock: a backup restore writes the lock copy first. If the copy cannot be written, the restore is
  refused and the ledger keeps its data, so a later unlock cannot bring back what the restore removed.
- V3 app lock: a setup that cannot write its lock copy is taken back, and the dialog says why (for
  example, when browser storage is full).
- V3 app lock: if startup fails after the data has loaded, the lock screen is shown instead of the data.
- V3 app lock: turning the lock off while its copy is unreadable says that the copy may hold the only
  copy of your data.
- V3 app lock: an empty list of deleted SimpleFIN rows no longer makes an empty workspace look used, so
  unlocking after the ledger was lost restores from the lock copy instead of overwriting it.
- V3 SimpleFIN: an expense typed in by hand is linked to the bank row it matches (same account, date and
  signed amount) when a sync reports that row, instead of being imported again. The sync says how many
  were linked.
- V3 SimpleFIN: bank amounts with trailing zeros beyond the currency's decimal places (for example
  -1200.00 JPY or -4.5000 USD) are accepted. Other amounts with too many decimal places are still refused,
  and the sync lists every distinct reason, not only the first.
- V3 SimpleFIN: a bank date that is not a whole number of seconds, or is before 2000, is skipped with a
  reason. Before, a value like that could be stored as 1 January 1970.
- V3 SimpleFIN: a claim that times out says the setup token may already be used. A reply that cannot be
  read, or a connection that drops while it is read, is reported as such.
- V3 SimpleFIN: the sync says it covers the last 90 days, and warns when rows already imported sit in local
  accounts that this sync did not link (usually after a bank renamed an account).
- V3: undoing a deletion checks for a duplicate within the same account only, so the same bank transaction
  id on two accounts no longer blocks it.

### Security

- **V2: AI insights could execute script (XSS).** The reply was inserted as HTML, and it is shaped by
  user-supplied category names (for example from an imported bank CSV). It is now escaped before the
  bold/italic formatting is applied. Regression test: `test/v2/ai-insights.mjs` (the old code fails it).
- **AI worker hardened** (`worker/src/index.js`, 15 tests in `test/worker/`):
  - origin allowlist now fails closed (it allowed every origin when `ALLOWED_ORIGIN` was unset);
  - wildcard origins match on a dot boundary (`evilflowfinance.app` matched `*.flowfinance.app`);
  - `AUTH_TOKEN` is enforced (it was documented but never checked);
  - `NaN`, non-numeric amounts and oversized bodies are rejected (they crashed or passed through);
  - internal error messages are no longer returned to clients; responses carry a request ID;
  - distributed rate limiting via the `RATE_LIMITER` binding, bounded fallback otherwise;
  - user text is passed to the model as quoted data; markup is stripped from model output;
  - 20 s model timeout (HTTP 504) and a `GET /health` endpoint.
- `SECURITY.md`: private reporting channel, supported versions, security model, known limitations.

### Release engineering

- `npm run v3:build` writes a production copy to `v3-prod/`: Terser minification, then
  javascript-obfuscator (string arrays, hexadecimal identifiers, and control-flow flattening and
  dead-code injection in the vault and SimpleFIN modules). Module exports are preserved. The output is
  generated and not committed. Obfuscation makes the code harder to read; it is not a security boundary.
- Toolchain pinned in `devDependencies` with a committed lockfile; CI uses `npm ci`.
- CI runs the V3 browser suites on **Chromium, Firefox and WebKit**, plus worker tests, a format check
  and the V2 browser regression.
- Release pipeline (`.github/workflows/release.yml`): pushing a `v3.*` tag verifies the tag matches the
  app version and has a CHANGELOG section, reruns the full CI suite, builds a deterministic zip with a
  SHA-256 file and a signed build-provenance attestation, and publishes a GitHub release.
- `npm run v3:version` (read/set the version), `npm run v3:package` (build the release zip).
- Dependabot for npm and GitHub Actions; pull request template; issue template links to private
  vulnerability reporting.

### Tests

- `test/v3/vault-simplefin.test.mjs` (run by `npm run test:v3`): the app lock round trip, wrong
  passphrase, the three guards above, and the SimpleFIN endpoint path. The guard and endpoint tests
  fail on the previous code.
- Three more browser scenarios: reconciliation (pending rows excluded), credit-report PDF evidence
  (header check, SHA-256 fingerprint, encrypted at rest, byte-identical recovery) and SEC/Treasury
  snapshot import (offering forms only, path traversal in document names refused). The three browser
  suites hold 49 scenarios (9, 27 and 13). They were run on Chromium only for this release.
- Failure messages now name the URL behind any failed load and any visible form field whose native
  validation blocked a submit. `FF_EXECUTABLE` launches a browser binary outside Playwright's cache.
- `test/v3/vault-simplefin.test.mjs` has 48 tests, run by `npm run test:v3`. `test/v3/browser-vault.mjs`
  has 13 scenarios. The newer ones cover two windows (a lock removed in one is reported in the other, and
  an unlocked window refuses to save), changing the passphrase, a backup restore refused when the lock
  copy cannot be written, rebuilding the ledger from the lock copy after its database is lost, a setup
  that cannot write its copy, and a hand-typed expense linked by a sync. Removing the stale-window guard,
  the copy-first restore or the setup undo each makes its scenario fail. The vault suite has been run on
  Chromium only.

### Documentation

- README reorganised: a V2/V3 comparison up front, a contents list, V3 features grouped by what they
  are for, one Development section with a command table, and an accurate repository layout. Removed
  V2 claims that were not true (it is not an installable PWA) and stated plainly which version
  makes outside requests.
- New [`docs/importing.md`](docs/importing.md): what each file type needs, the three ways to hand a
  file over, what is remembered, and what each "needs review" message means.
- New [`docs/roadmap.md`](docs/roadmap.md) replaces the V1-era roadmap that was at the end of this
  file.
- README now has screenshots: every main V3 page on desktop, V3 and V2 on mobile, and the V2 pages.
  `npm run docs:screenshots` regenerates them from synthetic data only (the V3 sample workspace and
  made-up V2 transactions), with all network access blocked. Added CI and per-version badges.

### Maintenance

- Repository tidy-up: the three V2 Python suites moved from the root to `test/v2/`, and the January
  2026 V1.1 mobile evaluation moved to `docs/archive/`. `npm run test:v2` is unchanged. Formatting
  checks now cover `docs/`, `mcp/` and `worker/` Markdown.
- CI uses fewer Actions minutes: pull requests run the Chromium job only; Firefox and WebKit run on
  pushes to `main`, releases and manual runs. The MCP server tests, previously only in `npm test`,
  now run in CI too.
- Prettier 3.10.3. CI and release workflows move to Node 26 (current LTS; the full suite, browser
  tests and MCP CLI were run on 26.15.0 first) and Python 3.13. `npm audit` and `pip-audit` (for the
  V2 test dependencies) report no known vulnerabilities.
- Dev tooling updated to the latest releases: eslint 10.17.0, playwright 1.66.0, prettier 3.10.2
  (exact pins, lockfile committed, `npm audit` clean). GitHub Actions bumped to current majors.
- V2: lint is now warning-free. Removed the unused `ZeroBasedBudget` class, an unused `CryptoEngine`
  instance and nine dead locals/parameters; no behaviour change.
- The formatter and `fmt:check` now cover `test/` and `eslint.config.mjs`; the test files were
  reformatted once to match (no logic changes).
- `npm run test:browser` runs every browser suite (V2 and V3); it previously pointed at a script
  that was never committed.

### Fixed (import)

- PDF/OCR reader: balance tables such as "Daily ledger balances" were read as transactions; rows
  with no words and rows under a balance heading are now skipped. On credit-card statements a
  "Payments" section counts as money in.
- The two checkboxes on the import form sat above their labels; they are inline now.

### Fixed (tooling)

- The V3 browser suites now run under the production headers from `v3/_headers` (the test server
  previously sent none), so the security policy, including the OCR worker's narrower exception, is
  exercised by every scenario.
- The statement inbox browser test used a browser-only global without `window.`, which failed lint
  on main. Lint results in local checks are now read from the exit code.

### Fixed (dark mode)

- V3 now follows the system light/dark setting until you pick one with Toggle theme, and the theme is
  applied before first paint, so dark mode no longer flashes white on load.
- Dark mode uses neutral charcoal surfaces instead of green-tinted ones; green stays as the accent.
- Sliders in Flow Intelligence no longer draw a bright white track in dark mode, and the slider
  percentages, baseline line and progress signals use the theme accent (the fixed green failed
  contrast on dark panels).

### Fixed (first-run walkthrough)

Found by going through V3 as a brand-new user:

- Typed amounts accept thousands separators ("2,500.00"). Malformed grouping such as "1,50" is still
  refused rather than guessed; stored data, CSV intake and exports keep the strict format.
- Amounts display with thousands separators ("USD 4,215.83").
- The category resets after saving a transaction; a paycheck no longer inherits "Groceries".
- Moving to another page clears the previous page's message ("Transaction saved." no longer follows you).
- A search with no results says so, instead of "Nothing to display yet."
- Short pages no longer shift down: the main column was vertically centred when the content was
  shorter than the window.
- Phones: table rows stack into labelled cards, so the amount column is visible without sideways
  scrolling.
- The empty overview shows one "get started" prompt instead of two.
- Chart axes use round steps ("1,000.00 / 2,000.00") instead of arbitrary fractions of the maximum.
- Desktop sidebar: the menu fades at its bottom edge when more items are below, and the last item is
  never left faded once scrolled into view.
- Two regression scenarios cover all of the above (27 browser scenarios at the time; 28 with in-place editing).

### Fixed (cross-browser)

- V3 (Safari/WebKit): saving a schedule, an offer or a statement import could silently do nothing.
  Optional date fields were prefilled with today and then cleared, and current WebKit treats a date
  field emptied that way as invalid, so the browser blocked the submit. Optional dates now start blank.

- V3: the page declares `icon.svg` as its icon, so browsers no longer request a missing
  `/favicon.ico` (a 404 in the console on first load).

- V3: on Firefox and WebKit a wrong passphrase showed "The operation failed for an operation-specific
  reason". All engines now show the same plain message.

### Added

- **FlowFinance V3 preview** (`v3/`), imported from the 3.0.0-dev10 staging build. Runs alongside V2 with
  its own database.
- `scripts/v3-release.mjs` (`npm run v3:release`): regenerates the service-worker asset digests, cache
  name and `SHA256SUMS`; `--check` fails when they are stale.
- V3 Node unit tests (`test/v3/unit.test.mjs`, 29 tests): money parsing, ledger invariants, transfers,
  splits, budgets, CSV parsing/import/dedupe/rollback, bank presets, statement batches, encrypted
  backup round-trip and tamper detection, V2 migration, workspace reset and demo data.
- V3 Chromium end-to-end tests (`test/v3/browser.mjs`, 9 scenarios): all pages, sample data persistence,
  manual entry, backup → wipe → restore, CSV import, mobile overflow, service-worker install and offline load.
- GitHub Actions CI running lint, the V2 suite and all V3 checks.
- ESLint zones for V3 modules, the service worker and Node tooling.

### Performance

- V3 at 50,000 transactions on a phone-class CPU: search keystroke 2,200 → 90 ms, save 2,742 → 668 ms,
  cold start 3,013 → 626 ms. Only the visible page renders; derived data is cached per snapshot;
  transfer matching, history, forecast, coverage and validation no longer rescan or re-parse per item.
  See `docs/v3-performance.md`.
- `npm run bench:v3` interaction benchmark; scale guard and two new browser scenarios.

### Reliability & security

- V3 requests persistent storage after the first save so browsers do not evict the ledger.
- `Cross-Origin-Opener-Policy` / `Cross-Origin-Resource-Policy` headers.

### Tests

- `test/v3/browser-features.mjs`: 13 Chromium scenarios for the pages that had none (Budget, Recurring,
  Goals, transfers and undo, Decision Studio, FlowTax, credit vault, Opportunities, V2 migration) and
  for cross-cutting guarantees: multi-tab write conflicts, tampered receipt chains, encryption at rest,
  XSS on every page, privacy mode on every page, and an accessibility audit.
- Shared harness (`test/v3/harness.mjs`): every scenario fails on console errors, page errors and
  off-origin requests. CI uploads failure screenshots.

### Fixed

- V3: a wrong passphrase (credit vault unlock, backup restore) showed an empty red error box. It now
  says the passphrase is incorrect or the data is damaged; storage-full and unnamed errors get a
  readable message too.
- V3 accessibility: the two what-if sliders on Flow Intelligence had no accessible name.
- V3 filter controls rendered twice per change (duplicate listeners).
- V3 mobile layout: on narrow screens, wide tables stretched seven pages (Transactions, Budget,
  Flow Intelligence, Reports, Year in Review, FlowTax, Imports) up to 500px past the viewport.
  Page grids are now capped at the container width, so tables scroll inside their wrappers.

## [1.1.0] - 2024-12-31

### Added

#### Desktop Layout

- Full sidebar navigation with Home, Analytics, Transactions, Budget, Settings sections
- Proper grid layout with responsive breakpoints
- Stat cards with income, expenses, net, and savings rate
- Clean dashboard design for large screens

#### Mobile Improvements

- Quick month jump bar with "3M Ago", "Last Month", "This Month", "Today" buttons
- Tappable month display with native date picker
- Improved calendar navigation

#### AI Insights Integration

- Optional Cloudflare Workers AI integration
- Secure proxy architecture (no secrets in client)
- CORS protection, rate limiting, input validation
- Uses Llama 3.1 8B model (free tier)
- Modal-based UI for AI insights

#### Security Enhancements

- CSV injection protection on export (escapes formula characters)
- URL validation for AI endpoints
- Category validation against allowed list
- Numeric sanitization across all parsers (OFX, QIF, Chase)

#### Testing Suite

- `test_suite.py` - Comprehensive HTML, security, accessibility, performance tests
- `stress_test.py` - Parser limits, edge cases, large data handling (100K records)
- `redteam_test.py` - Adversarial security testing (XSS, injection, ReDoS, etc.)
- All tests passing: 95.2% quality score, 0 vulnerabilities

#### Repository Improvements

- Added `.gitignore` for Python venv, IDE files, Node modules
- Complete `worker/` directory with Cloudflare Worker code
- Updated documentation

---

## [1.0.0] - 2024-12-30

### Added

#### Core Features

- Complete personal finance management application
- Transaction tracking with income/expense categorization
- Monthly budget setting with visual progress ring
- Smart insights based on spending patterns
- Automatic subscription detection (15+ services)
- Multi-format file import (CSV, XLSX, XLS, OFX, QFX, QIF, Mint, Chase)
- CSV export functionality
- 6-month and 12-month spending trend charts
- Category breakdown with percentage visualization
- Cash flow diagram showing income sources and expense categories

#### User Interface

- Desktop AND Mobile responsive design
- Dark theme with carefully chosen color palette
- Swipe-to-delete for transactions on touch devices
- Bottom navigation with quick access to all sections
- Modal-based forms with close buttons
- Toast notifications for user feedback
- Empty states with helpful guidance

#### Data Management

- IndexedDB-based persistent storage
- LRU cache with configurable size limits (24 months max)
- Chart data caching with signature-based invalidation
- Lazy loading for transaction lists (20 items per batch)

#### Security

- Content Security Policy (CSP) meta tag
- Subresource Integrity (SRI) for external XLSX library
- Input sanitization to prevent XSS attacks
- Number validation with min/max bounds
- Description length limits (200 characters)

#### Accessibility (WCAG 2.1 AA Compliant)

- Skip navigation link for keyboard users
- Focus trap in all modals with Escape key support
- ARIA roles and labels on all interactive elements
- Improved color contrast ratios (4.5:1 minimum)
- 44px minimum touch targets
- `aria-live` regions for dynamic content updates
- `prefers-reduced-motion` media query support
- `prefers-contrast: high` media query support
- Focus restoration when modals close
- Visible focus indicators for keyboard navigation

---

### Fixed (Before → After)

| Issue                               | Before                                                                                | After                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **FlowFinanceApp class**            | Class definition completely missing - app crashed on load with `ReferenceError`       | Full class with constructor, init(), bindEvents(), loadData(), renderAll(), and 10+ methods |
| **Cache growth**                    | `this.cache = new Map()` with no size limit - memory leak over time                   | `new LRUCache(24)` - auto-evicts oldest entries when over 24 months                         |
| **addTransactions race condition**  | `months.forEach(m => this.invalidateCache(m))` called immediately before DB commit    | Moved to `transaction.oncomplete` callback - only invalidates after successful commit       |
| **getSetting error handling**       | `request.onerror = () => resolve(null)` - errors silently swallowed                   | `reject(request.error)` with try-catch wrapper for proper error propagation                 |
| **QIF year parsing**                | `parseInt(y) > 50 ? '19' : '20'` - hardcoded cutoff at year 50                        | `parseInt(y) <= (currentYear % 100) + 10 ? '20' : '19'` - dynamic pivot adapts yearly       |
| **Budget remaining variable**       | `const remaining = Math.max(0, this.budget - spent)` - calculated but never displayed | Now shows "($XXX left)" or "$XXX over budget!" in budget detail text                        |
| **Viewport zoom**                   | `maximum-scale=1.0, user-scalable=no` - blocked pinch zoom                            | `maximum-scale=5.0` - allows zoom for accessibility                                         |
| **Color contrast (text-secondary)** | `#8b8b9e` - 3.8:1 ratio (failed WCAG AA)                                              | `#a0a0b8` - 4.6:1 ratio (passes WCAG AA)                                                    |
| **Color contrast (text-muted)**     | `#5a5a6e` - 3.2:1 ratio (failed WCAG AA)                                              | `#7a7a94` - 4.5:1 ratio (passes WCAG AA)                                                    |
| **Touch targets**                   | `width: 40px; height: 40px` - below WCAG minimum                                      | `min-width: 44px; min-height: 44px` (WCAG 2.5.5 compliant)                                  |
| **Transaction rendering**           | `this.transactions.slice(0, 100).map(...)` - all 100 rendered at once                 | 20-item initial batch with "Load More" button for progressive loading                       |
| **Icon maps**                       | `const icons = {...}` duplicated in 4 render methods                                  | Single `const CATEGORY_ICONS = {...}` at top, shared across all methods                     |
| **Modal focus**                     | No focus management - keyboard users got lost                                         | Focus trap with Tab cycling, Escape to close, focus restored to trigger on close            |
| **Modal UX**                        | Long scrolling content, no close button, handle bar only                              | Modal header with title + close button, scrollable body, better organization                |
| **Script security**                 | `<script src="...xlsx.min.js">` with no integrity check                               | Added `integrity="sha512-..."`, `crossorigin="anonymous"`, `referrerpolicy="no-referrer"`   |

---

### Security Additions (Before → After)

| Header                  | Before | After                                                                                                                                                             |
| ----------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content-Security-Policy | None   | `default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self';` |
| X-Content-Type-Options  | None   | `nosniff`                                                                                                                                                         |
| X-Frame-Options         | None   | `SAMEORIGIN`                                                                                                                                                      |
| Referrer-Policy         | None   | `strict-origin-when-cross-origin`                                                                                                                                 |
| SRI Hash                | None   | `sha512-WJBbKFKzEP8WQnLmFJ4HVQX4jEtrGMq3h9hmdM7s9S3tFgK+...`                                                                                                      |

---

### Performance Improvements (Before → After)

| Area           | Before                          | After                         | Impact                       |
| -------------- | ------------------------------- | ----------------------------- | ---------------------------- |
| Cache          | `new Map()` unbounded           | `LRUCache(24)` with eviction  | Prevents memory leaks        |
| Transactions   | 100 items at once               | 20 + "Load More" lazy loading | Faster initial paint         |
| Icons          | 4 duplicate objects (~1KB each) | 1 shared constant             | Less memory, DRY code        |
| Flow chart     | Re-rendered every `renderAll()` | Cached with signature key     | Skip redundant renders       |
| Swipe handlers | Re-attached every render        | `data-swipe-attached` check   | No duplicate event listeners |
| Scrollbar      | Default browser style           | Custom slim 4px scrollbar     | Better modal UX              |

---

## [0.9.0] - 2024-12-30 (Pre-release)

### Added

- Initial application structure
- Basic transaction management
- IndexedDB storage layer
- File parsing for multiple formats
- Analytics engine for insights

### Known Issues (Fixed in 1.0.0)

- FlowFinanceApp class definition was incomplete
- No accessibility features
- Cache could grow unbounded
- Some error handling gaps

---

## Upgrade Guide

### From 0.9.x to 1.0.0

No data migration required. Simply replace `flowfinance-beast.html` with the new version. All existing data in IndexedDB will be preserved.

### Fresh Install

Open `flowfinance-beast.html` in any modern browser. No installation or setup required.

---

What is planned next: [`docs/roadmap.md`](docs/roadmap.md).
