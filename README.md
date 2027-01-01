<div align="center">

# FlowFinance

### Your money. Your data. Your rules.

If a money app is free, ask what it's selling.
This one has nothing to sell: no account, no ads, no tracking, and no server that could see a cent of it.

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

- **Skip the form.** Say "I spent $150 at Lowe's" and it picks the category and the account, and shows what that does to
  your budget. Then it's **Approve**, **Edit** or **Deny**. Typing works too. English only for now.
- **It knows your shops.** Almost 2,000 shops and services, from Aldi to Zumiez, get a category the first time you name
  them. File one differently, and it follows you from then on.
- **Feed it anything.** CSV, Excel, OFX/QFX, PDF statements, even a photo of one. All of it is read on your device.
  [How importing works](docs/importing.md)
- **See what's coming.** Budgets with alerts, bills, goals, a cash forecast and what-if stress tests.
- **Know why.** Every signal comes with its reason and a place to check it. No black box, no mystery score.
- **Undo is a feature.** Preview a change before it happens. Roll back a whole import if it went wrong.
- **Go deeper.** Investments, tax review, credit reports, and savings offers compared with no one paying for placement.
- **Take it anywhere.** 26 currencies, light and dark, phone and desktop, and it works offline.
- **Bring your own AI.** Let a model on _your_ computer answer questions about your money. [Set it up](mcp/README.md)

<p align="center">
  <img src="docs/screenshots/v3-mobile-quick-add.png" alt="Quick add on a phone: a spoken purchase with Approve, Edit and Deny" width="32%">
  <img src="docs/screenshots/v3-mobile-overview.png" alt="FlowFinance overview on a phone" width="32%">
  <img src="docs/screenshots/v3-mobile-transactions.png" alt="FlowFinance transactions on a phone" width="32%">
</p>

## The rules of the house

- **Your data lives in your browser, on your device.** Five people can use the same site and none of them sees another's.
- **Nobody can recover it for you, us included.** Clear your browser data and it's gone. Keep a backup.
- **It talks to nobody** unless you connect bank sync (SimpleFIN), and then only to SimpleFIN. Our tests fail if it
  contacts anyone else.
- **It asks before your voice goes anywhere.** Some browsers turn speech into text on your device. Others
  [send the recording to a speech service](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API),
  so you get to say no first. Typing never leaves the device.
- **On iPhone or iPad,** add it to your Home Screen first. Safari can delete a site's data after
  [7 days of use without a visit](https://webkit.org/tracking-prevention/).

The fine print, and how to report a problem: [SECURITY.md](SECURITY.md)

## Host your own

It's a folder of files. Drop `v3/` on Cloudflare Pages or any HTTPS host and you're live.
[The short guide](docs/deploying.md)

## Join in

No ads and no referral fees means this runs on people who like it. [Sponsor it](https://github.com/sponsors/PNWImport),
[open an issue](https://github.com/PNWImport/Flowfinance/issues), or [build something](CONTRIBUTING.md).

[Roadmap](docs/roadmap.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
