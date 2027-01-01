# Getting statements into FlowFinance V3

FlowFinance never holds your bank login. Unless you connect SimpleFIN, you download statements from
your bank the way you already do, and FlowFinance makes the rest as short as it safely can.
Everything below happens on your device; no file is uploaded.

## What it can read

| File                         | How it is read                                           | How much checking it needs                        |
| ---------------------------- | -------------------------------------------------------- | ------------------------------------------------- |
| **OFX / QFX**                | Exactly, including the bank's own transaction IDs        | Least. Often labelled Quicken, Money, Web Connect |
| **CSV / TSV**                | By column. [13 banks and apps](#banks-it-knows) built in | Columns once per bank, then none                  |
| **Excel (.xlsx)**            | First sheet, like a CSV. Date cells are read exactly     | Columns once per bank, then none                  |
| **PDF with selectable text** | From the PDF's text                                      | Every row is shown for review                     |
| **Scanned PDF, screenshot**  | On-device text recognition (OCR)                         | Every row; unclear ones are not selected          |

Limits: 5 MB for CSV, TSV, Excel, OFX and QFX; 20 MB for PDFs and images; 30 PDF pages, of which 10 may
be scanned. Old `.xls` workbooks and password-protected workbooks cannot be read: save as `.xlsx`
or CSV.

If your bank offers OFX or QFX, use it. It carries the account number and a stable ID for each
transaction, so FlowFinance can tell which account a file belongs to and which transactions it has
seen before without guessing.

## Banks it knows

The columns of these CSV exports are built in, so you don't fill them in yourself:

- **Checking and credit card:** Bank of America, Capital One, Chase, Wells Fargo
- **One layout each:** Ally, Citibank, Fidelity, PNC, Schwab checking, SoFi, USAA
- **Brokerage:** Robinhood, Schwab
- **Other apps:** Mint

Any other bank works too: you pick the columns once. Banks change their exports now and then, and these layouts were
tested with made-up files, so look at the preview the first time.

A file needs a line with the column names at the top. Wells Fargo's checking export usually comes without one. Open the
file in a text editor and add this as the first line:

```
date,amount,asterisk,check number,description
```

## Three ways to hand a file over

- **Statement inbox folder** (Chrome and Edge). On Import, choose the folder your downloads
  land in. FlowFinance lists the statements in it and marks which are new. It only reads the folder.
  Browsers ask again for permission after a restart: select **Check for new files**.
- **Pick files.** Works in every browser. Pick several at once to see which are new.
- **Drop files anywhere** on the page. One file opens in the import form; several are listed in the
  inbox.

## The first file from a bank

1. Choose the **destination account**.
2. For CSV: if the bank is recognised, the columns are filled in and folded away. Otherwise fill in
   which column is the date, the description and the amount (or separate money-out and money-in
   columns), and the date format.
3. **Preview import.** Every row is listed. Rows that look like something you already have are
   marked and not selected.
4. **Import selected rows.**

## Every file after that

FlowFinance remembers, from your own imports only:

- **which account** a file belongs to: by the bank's account number for OFX/QFX (last 4 digits), or
  by the file name with dates and counters ignored. Names that say nothing, such as
  `transactions.csv`, are never trusted;
- **the column layout** you confirmed for that account and header row, including the date format;
- **categories**: a description, or the same merchant spelled differently, that you have
  categorised the same way at least twice.

When all of that is known and every row reads cleanly, the inbox and the Overview show
**Import N transactions**. One click imports the new rows, leaves out the ones already in your
ledger and tells you how many. **Undo import** sits next to the file.

When a file brings nothing new, because all of it is already in your ledger, the button says **Mark as imported**
instead. It settles the file without adding anything.

## Purchases you already added yourself

A purchase you added with Quick add, or in the form, counts once. When the bank's row for it arrives, from a file or
from bank sync, FlowFinance looks for the same account, the same amount, a date from 2 days before yours to 5 days after
it, and the same shop under the bank's longer name ("LOWE'S #1234 SEATTLE WA" for "Lowe's").

- **All of it fits:** the row is left out, and your own entry stays as you wrote it. The preview says which entry the
  row stands for. Tick the row if it was a second purchase. Several equal purchases at one shop are paired one to one:
  three bank rows and two entries of yours leave one row to import.
- **Only the name is different:** nothing is decided for you. In a file, one-button import stops, and the preview points
  to the entry and leaves the row unticked. With bank sync, both are kept and the report names them, so you can delete
  one.

## When it asks you to review instead

One-button import is never offered when something would have to be guessed. The inbox says which:

| Message                                                                                               | What to do                                               |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Choose the destination account once                                                                   | Review the file and pick the account                     |
| Check the columns once                                                                                | Review the file and confirm the columns                  |
| Dates could be month-first or day-first                                                               | Review and set the date format                           |
| N rows need a look                                                                                    | Review; the preview shows what is wrong with each row    |
| Contains buys or sells                                                                                | Review; trades are listed but are not spending or income |
| A transaction the bank already sent has changed                                                       | Review; compare with the earlier import                  |
| Two rows in this file look identical                                                                  | Review; tick both if they are two real purchases         |
| A row has the date and amount of a transaction you already have                                       | Review; untick it if it is the same transaction, renamed |
| A row has the amount of a transaction you added by hand around that day; check it is not the same one | Review; tick it if it is another purchase                |
| PDFs are always reviewed row by row                                                                   | Review; check amounts and money-in/money-out on each row |

## Brokerage exports

A Robinhood activity export is recognised. Deposits, dividends, interest and fees import as cash
transactions as usual. Buys and sells are not spending or income, so they are not selected as cash
rows; they are recorded on the **Investments** page as holdings instead. Importing an overlapping
export does not double a position, and rolling back the import removes its trades.

A Schwab brokerage export is recognised too, but its buys and sells are only listed, not recorded: add them on the
Investments page. Everything else in it imports as cash transactions.

For any other broker, record trades by hand on the Investments page.

## Undoing and re-importing

Every import is a batch. **Undo import** in the inbox, or **Roll back** under Import history,
removes exactly the transactions that batch added. Importing the same file again is safe: rows
already in the ledger are recognised and left out.

## Good habits

- Download a slightly longer period than you need. Overlap is harmless; gaps are not.
- Keep the bank's file names. They are how FlowFinance recognises a CSV's account.
- For a PDF with dates that have no year, enter the statement start and end.
- Make an encrypted backup before a large first import.
