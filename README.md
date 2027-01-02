<div align="center">

<img src="docs/banner.svg" alt="FlowFinance. Your money. Your data. Your rules. Say “I spent $150 at Lowe’s” and it is filed for you to approve." width="100%">

[![CI](https://github.com/PNWImport/Flowfinance/actions/workflows/ci.yml/badge.svg)](https://github.com/PNWImport/Flowfinance/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-3.0.0--beta.1-yellow.svg)
![License](https://img.shields.io/badge/license-MIT-green.svg)
![Tested on](https://img.shields.io/badge/tested%20on-Chromium%20%7C%20Firefox%20%7C%20WebKit-informational.svg)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/v3-overview-dark.png">
  <img src="docs/screenshots/v3-overview.png" alt="FlowFinance overview: Quick add, net worth, income, spending and cash flow">
</picture>

</div>

## Why it exists

If a money app is free, ask what it's selling. Usually it's you: your transactions feed ads and "offers".

FlowFinance can't do that, because it never gets your data. It is a folder of files that runs in your browser and keeps
everything on your device.

|                        | A typical free money app      | FlowFinance                                                                 |
| ---------------------- | ----------------------------- | --------------------------------------------------------------------------- |
| Where your data lives  | Their servers                 | Your browser, on your device                                                |
| Sign-up                | Email, password, bank login   | None                                                                        |
| How it pays for itself | Ads, referral fees, your data | It doesn't. [Sponsors](https://github.com/sponsors/PNWImport) keep it going |
| Bank login             | Handed to an aggregator       | Never asked for. You import statements                                      |
| If the company folds   | Your history goes with it     | Nothing changes. The files are yours, MIT licensed                          |

## Press start

```bash
git clone https://github.com/PNWImport/Flowfinance.git
cd Flowfinance
python3 -m http.server 8768 --bind 127.0.0.1 --directory v3
```

Open <http://127.0.0.1:8768/> and hit **Load sample workspace**. No build step, no sign-up, and made-up
money to play with.

> **Beta.** Play with sample data until 3.0.0. [What's left before then](docs/roadmap.md).

## Just say it

Nobody likes filling in forms. So don't.

> _"I spent $150 at Lowe's."_

Say it or type it. FlowFinance works out the amount, the shop, the category, the account and the date, shows what it
does to that budget, and waits for **Approve**, **Edit** or **Deny**.

<p align="center">
  <img src="docs/screenshots/v3-mobile-quick-add.png" alt="Quick add on a phone: a spoken purchase with Approve, Edit and Deny" width="300">
</p>

- **It knows your shops.** Almost 2,000 shops and services, from Aldi to Zumiez, get the right category the first time.
  File one differently and it follows you from then on.
- **It asks, it doesn't guess.** An unclear amount, a plan ("I'm going to buy…"), a shared bill or a second price gets a
  question, not a wrong entry.
- **Ask it, too.** "How much did I spend on food last month?" "How much is left in my grocery budget?" The answer comes
  from your own ledger, with the days and transactions it counted. If it doesn't understand, it says so instead of making
  up a number.
- **Nothing is saved until you approve.** And when your bank's row for the same purchase arrives later, it counts once.
- **No AI service behind it.** Plain rules on your device. Speak uses your browser's own speech recognition, and asks
  first if the browser would send audio anywhere. English only for now.

## The six-level run

Play it on the sample data. Nothing you do there is real.

|          | Your move                                                                 | What you unlock                                                                                      |
| -------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **1**    | Load the sample workspace                                                 | Net worth, spending and cash flow on one screen                                                      |
| **2**    | Say or type **spent 45 on groceries at Safeway**                          | No form. It files the purchase, shows what's left in the food budget, and waits for your **Approve** |
| **3**    | Flow Intelligence → **Income interruption**                               | What happens to your cash if the paychecks stop, before it happens                                   |
| **4**    | Hit **Hide amounts**                                                      | Check your money on the bus                                                                          |
| **5**    | Import → drop in a statement (a made-up CSV will do)                      | It learns the layout once. After that, routine files take **one button**                             |
| **6**    | Backup & data → **Enable vault lock**, then **Download encrypted backup** | A lock on the app, and a backup only your passphrase can open                                        |
| **Boss** | Year in Review                                                            | Where the whole year went, merchant by merchant                                                      |

## Everything in the box

### Track

- **Every account in one place.** Checking, savings, cards and cash in 26 currencies, with money counted to the cent.
- **Real bookkeeping without the homework.** Transfers, split transactions, refunds, reconciliation, edit in place.
- **Feed it any statement.** CSV, Excel, OFX/QFX, PDFs, even a photo of a statement, all read on your device. The
  layouts of 13 banks and apps are built in, and any other is learned once. After that, routine files take one button.
  [How importing works](docs/importing.md)
- **No double counting.** Rows you already have are recognised and left out, and every import can be undone.

### Plan

- **Budgets that speak up.** Category budgets with alerts before you run over.
- **Bills and goals.** Recurring charges, upcoming bills and savings goals.
- **See next month today.** A cash forecast, plus what-if stress tests: what happens if the paychecks stop?

### Understand

- **Flow Intelligence.** Signals about your money, each with the evidence behind it. No black box, no mystery score.
- **Decision Studio.** Think a big decision through and keep a tamper-evident record of what you decided and why.
- **Reports and Year in Review.** Where the money went, by month, by category and by merchant.

### Go deeper

- **Investments.** Holdings, average cost and gains.
- **FlowTax.** Review the year's transactions for tax time.
- **FlowCredit.** Keep your credit reports in an encrypted vault on your device.
- **Flow Opportunities.** Compare savings and CD offers. No commissions, no automatic applications.
- **Your own AI.** Connect a model running on _your_ computer and ask it about your money.
  [Set it up](mcp/README.md)

### Anywhere

Light and dark. Phone and desktop. Works offline once loaded.

## Take a look

| Transactions                                               | Budget                                                |
| ---------------------------------------------------------- | ----------------------------------------------------- |
| ![Transactions](docs/screenshots/v3-transactions.png)      | ![Budget](docs/screenshots/v3-budget.png)             |
| **Flow Intelligence**                                      | **Decision Studio**                                   |
| ![Flow Intelligence](docs/screenshots/v3-intelligence.png) | ![Decision Studio](docs/screenshots/v3-decisions.png) |
| **Reports**                                                | **Year in Review**                                    |
| ![Reports](docs/screenshots/v3-reports.png)                | ![Year in Review](docs/screenshots/v3-annual.png)     |
| **Import**                                                 | **Investments**                                       |
| ![Import](docs/screenshots/v3-imports.png)                 | ![Investments](docs/screenshots/v3-investments.png)   |

<p align="center">
  <img src="docs/screenshots/v3-mobile-overview.png" alt="FlowFinance overview on a phone" width="260">
  <img src="docs/screenshots/v3-mobile-transactions.png" alt="FlowFinance transactions on a phone" width="260">
</p>

Every screenshot shows the built-in sample data. No real finances.

## Built like it matters

- **Encrypted where it counts.** Backups, the app lock and the credit vault use AES-256-GCM with a key from your
  passphrase.
- **It talks to no one.** The browser tests fail if the app contacts any site, except SimpleFIN when you connect bank
  sync.
- **Tamper-checked offline mode.** Every file is verified against the release before it is served.
- **Tested hard.** Over 600 unit tests and 138 end-to-end scenarios run in Chromium, Firefox and WebKit on every change.

The fine print, the known limits, and how to report a problem: [SECURITY.md](SECURITY.md)

## The rules of the house

- **Your data lives in your browser, on your device.** Five people can use the same site and none of them sees
  another's.
- **Nobody can recover it for you, us included.** Clear your browser's site data and it's gone. Keep an encrypted
  backup.
- **Voice goes where your browser sends it.** Some browsers turn speech into text on the device. Others send the
  recording to a [speech service](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API),
  so Speak asks first. Typing never leaves the device.
- **On iPhone or iPad,** add it to your Home Screen first. Safari can delete a site's data after
  [7 days of use without a visit](https://webkit.org/tracking-prevention/).
- **It's a beta.** It has been tested with made-up data, simulated speech and desktop browsers, not yet with real bank
  files, a real microphone or real phones. [The list](docs/roadmap.md)

## Host your own

It's a folder of files. Drop `v3/` on Cloudflare Pages or any HTTPS host and you're live, for you or for anyone you share
the link with. [The short guide](docs/deploying.md)

## Join in

No ads and no referral fees means this runs on people who like it.

**[Sponsor it](https://github.com/sponsors/PNWImport)** · [Open an issue](https://github.com/PNWImport/Flowfinance/issues) ·
[Build something](CONTRIBUTING.md)

[Roadmap](docs/roadmap.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
