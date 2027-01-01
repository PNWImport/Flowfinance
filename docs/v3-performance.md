# V3 performance notes

FlowFinance V3 is local-first: there is no server, so "scale" means one person's ledger growing for
years on whatever device they own. The numbers below are for a 50,000-transaction ledger in Chromium
with a 4× CPU slowdown (roughly a mid-range phone). Reproduce with `npm run bench:v3 -- 50000 4`.

| Interaction               | Before   | After  |
| ------------------------- | -------- | ------ |
| Cold start to interactive | 3,013 ms | 626 ms |
| Search keystroke (median) | 2,200 ms | 90 ms  |
| Next page of transactions | 1,835 ms | 50 ms  |
| Change reporting month    | 1,861 ms | 46 ms  |
| Toggle privacy mode       | 356 ms   | 48 ms  |
| Save a transaction        | 2,742 ms | 668 ms |

At 5,000 transactions: search 287 → 62 ms, save 439 → 183 ms, cold start 519 → 224 ms.

## What was slow, and why

1. **Every action re-rendered every page**, 14 at the time. One `render()` rebuilt every page's DOM and re-ran every
   page's analysis on each keystroke, filter change, page turn and save, including 13 hidden pages.
2. **Hidden-page analyses dominated.** Per render at 50k entries (unthrottled): transfer matching
   ~160 ms (seven `Date` round-trips per expense), statement registry ~85 ms (ledger scan per account
   and per matched transfer), recurring detection ~80 ms (Unicode-normalizing every description),
   12-month history = 12 full ledger scans.
3. **Search re-sorted and re-concatenated everything.** Each keystroke sorted the full ledger with
   `localeCompare` and rebuilt a lowercase string per entry.
4. **Two listeners per filter control**, so every filter change rendered twice.
5. **`validate()` built a `Date` per entry**, and runs on every read and twice per write.
6. **Import batch list was O(batches × entries).**

## What changed

- **Page-scoped rendering with dirty tracking** (`sections`, `flush()` in `app.js`). `render()` marks
  every `[page, renderer]` pair dirty and renders only the visible page; `navigate()` flushes the page
  being opened. Hidden pages cost nothing until visited. List-only actions (search, filter, paging)
  call `renderEntries()` directly.
- **Per-snapshot derived cache** (`derived(w)`): newest-first entries, search haystacks, account
  names and batch counts are computed at most once per workspace snapshot. The in-memory workspace is
  only ever replaced, never mutated, so a `WeakMap` keyed on it cannot go stale and frees itself.
- **Incremental search**: extending the query narrows the previous result; keystrokes are coalesced
  to one render per frame.
- **Algorithms** (results verified identical to the originals on 0/3k/50k-entry ledgers):

  | Function               | Before                         | After                                         |
  | ---------------------- | ------------------------------ | --------------------------------------------- |
  | `transferCandidates`   | O(n · window) date conversions | O(n) lookups; dates converted once per day    |
  | `monthlyHistory(m)`    | O(m · n)                       | O(n + m)                                      |
  | `forecast`             | O(accounts · n)                | O(n)                                          |
  | `coverage` × accounts  | O(accounts · n)                | O(n) with shared batch counts                 |
  | matched-transfer table | O(matches · n)                 | O(n)                                          |
  | import batch list      | O(batches · n)                 | O(n)                                          |
  | `recurringCandidates`  | O(n) Unicode normalizations    | O(distinct descriptions)                      |
  | `validate` date checks | O(n) `Date` constructions      | O(distinct dates), then set lookups           |
  | `upcoming`             | O(n) set build always          | skipped with no schedules; recurring IDs only |
  | transaction search     | O(n log n) sort + O(n) concat  | O(matches of previous query)                  |

- **Reliability**: persistent storage is requested after the first save, so the browser will not
  evict the ledger under disk pressure. `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy`
  headers added.

## Known limits and the plan

1. **Storage is one IndexedDB record (highest priority).** Every save reads, validates and rewrites
   the whole ledger: O(n) per edit, which is now ~85% of save time. Move entries to their own object
   store keyed by ID (indexes on date and account), keep accounts/budgets/planning in a small header
   record, and bump the schema with an upgrade that splits the existing record inside one transaction.
   Saves become O(1); validation becomes incremental (validate the delta plus affected invariants).
   This needs the TypeScript source and a migration test matrix, so it was not done on the built output.
2. **Full validation on every write.** Keep full validation on load, backup and restore; validate
   only touched records on ordinary edits once (1) lands.
3. **Analyses run on the main thread.** Flow Intelligence and Imports take ~250 ms to open at 50k
   on a slow phone. Move recurring detection, transfer matching and forecasts to a Web Worker and
   render results when they arrive.
4. **No entry cap.** CSV imports are limited to 50,000 rows per file but the ledger is unbounded.
   Above ~200k entries the single-record store will hit structured-clone and memory limits on phones;
   (1) removes that ceiling.
5. **Tables rebuild 100 rows per page turn.** Fine today (~12 ms). If rows get richer, reuse row
   elements or use event delegation instead of two listeners per row.

## Guard rails

- `test/v3/unit.test.mjs` → `scale`: generous time ceilings on a 50k ledger to catch O(n²) regressions.
- `test/v3/browser.mjs`: "edits made on one page appear on every other page" protects the dirty-tracking
  contract; "search, filters and paging" protects incremental search.
- `npm run bench:v3 -- [entries] [cpuSlowdown] [appDir]` for before/after comparisons.
