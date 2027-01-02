<div align="center">

# FlowFinance

### Your money. Your data. Your rules.

A personal finance app that runs entirely in your browser. No account, no ads, no tracking.
Your data stays in your browser.

[![CI](https://github.com/PNWImport/Flowfinance/actions/workflows/ci.yml/badge.svg)](https://github.com/PNWImport/Flowfinance/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-3.0.0--beta.1-yellow.svg)
![License](https://img.shields.io/badge/license-MIT-green.svg)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/v3-overview-dark.png">
  <img src="docs/screenshots/v3-overview.png" alt="FlowFinance overview: net worth, income, spending and cash flow">
</picture>

</div>

## Press start

```bash
git clone https://github.com/PNWImport/Flowfinance.git
cd Flowfinance
python3 -m http.server 8768 --bind 127.0.0.1 --directory v3
```

Open <http://127.0.0.1:8768/> and hit **Load sample workspace**. No build step, no sign-up.

> **Beta.** Play with sample data until 3.0.0. [What's left before then](docs/roadmap.md).

## Say it, approve it

Type or say a purchase in plain English. FlowFinance fills in the amount, the shop, the category, the account and the
date, shows what it does to that budget, and waits for you.

> _"I spent $150 at Lowe's."_

Then **Approve**, **Edit** or **Deny**. Nothing is saved until you press Approve. When it is unsure of an amount, a shop
or a date, it asks instead of guessing.

<p align="center">
  <img src="docs/screenshots/v3-mobile-quick-add.png" alt="Quick add on a phone: a spoken purchase with Approve, Edit and Deny" width="300">
</p>

Speak uses your browser's own speech recognition, where the browser offers it. English only. Speak has been tested with
simulated speech, not yet with a real microphone. [Roadmap](docs/roadmap.md)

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

## Your loadout

- **Any statement, read on your device.** CSV, Excel, OFX/QFX, PDFs, and photos of statements. Built-in layouts for 13
  banks and apps. [How importing works](docs/importing.md)
- **Budgets that warn you.** Category budgets with alerts, bills, goals, a cash forecast and what-if stress tests.
- **Signals come with evidence.** Flow Intelligence shows what each one is based on, and where to check it.
- **Undo is built in.** Preview a change before you save it, and roll back a whole import.
- **Investments, tax and credit.** Track holdings, review taxes, and keep credit reports in an encrypted vault on your
  device.
- **Savings offers, no commissions.** They are compared without commissions and without automatic applications.
- **Anywhere.** 26 currencies, light and dark themes, phones from 320 px wide, and it works offline.
- **Your own AI.** Connect a model on your own computer, and it can answer questions about your money.
  [Set it up](mcp/README.md)

## The rules of the house

- **Your data lives in your browser, on your device.** Each browser keeps its own copy. Five people can use the same
  site, and none of them sees another's.
- **Nobody can recover it for you, us included.** Clear your browser's site data and it is gone. Keep an encrypted
  backup.
- **It talks to no one,** except SimpleFIN, and only if you connect bank sync. The browser tests fail if the app
  contacts any other site.
- **Voice goes where your browser sends it.** Some browsers turn speech into text on the device. Others send the
  recording to a [speech service](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API),
  so Speak asks first. Typing never leaves the device.
- **On iPhone or iPad,** add it to your Home Screen first. Safari can delete a site's data after
  [7 days of use without a visit](https://webkit.org/tracking-prevention/).

The fine print, and how to report a problem: [SECURITY.md](SECURITY.md)

## Host your own

It's a folder of files. Drop `v3/` on Cloudflare Pages or any HTTPS host and you're live.
[The short guide](docs/deploying.md)

## Join in

FlowFinance has no ads and no referral fees. If it is useful to you, [sponsor it](https://github.com/sponsors/PNWImport),
[open an issue](https://github.com/PNWImport/Flowfinance/issues), or [build something](CONTRIBUTING.md).

[Roadmap](docs/roadmap.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
