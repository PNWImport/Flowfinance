import { isPristine } from './lifecycle.js';
import {
  vaultEnabled,
  vaultHasData,
  vaultEnable,
  vaultUnlock,
  vaultSave,
  vaultLoad,
  vaultDisable,
  vaultClearSnapshot,
  vaultChangePassphrase,
  vaultPassphraseProblem,
  IdleLock,
  VAULT_META_KEY,
} from './vault.js';
import {
  emptyOpportunities,
  compareOffer,
  saveOffer,
  removeOffer,
  toggleSaved,
  loadSampleOffers,
  readSEC,
  readTreasury,
} from './opportunities.js';
import {
  emptyCredit,
  newCreditSession,
  sealCredit,
  openCredit,
  archivePDF,
  recoverPDF,
  addReport,
  addObservation,
  addInquiry,
  removeReport,
  removeObservation,
  removeInquiry,
  utilization,
  compareReports,
  refreshStatus,
  addCase,
  updateCase,
  disputeDraft,
} from './credit.js';
import {
  taxReport,
  taxBasis,
  reviewTax,
  taxCSV,
  taxSummaryCSV,
  taxCoverageCSV,
  acceptTaxSuggestions,
} from './tax.js';
import {
  detectMapping,
  suggestImport,
  SIGNATURES,
  suggestAccount,
  planImport,
  readStatement,
  statementTable,
  isOFXFile,
  prepareStatement,
  prepareDocument,
  commitStatement,
  undoStatement,
  coverage as statementCoverage,
  transferCandidates,
  matchTransfer,
  unmatchTransfer,
} from './intake.js';
import {
  annualComparison,
  annualCSV,
  annualTimeline,
  suggestCategory,
  addAnnualSample,
} from './annual.js';
import { EvidenceIndex } from './evidence.js';
import {
  propose,
  prepareApproval,
  verifyReceipts,
  dueCandidates,
  decisionsAsOf,
} from './decisions.js';
import { decodeOFX, parseOFX } from './ofx.js';
import { readPDF, readImage, releaseOcr, isPDF, isImage } from './docread.js';
import {
  folderSupported,
  saveFolder,
  loadFolder,
  forgetFolder,
  INBOX_DB,
  folderPermission,
  listFolder,
  pickFiles,
  inboxStatus,
} from './inbox.js';
import {
  simulate,
  insights,
  recurringCandidates,
  suggestCategories,
  budgetAlerts,
} from './intelligence.js';
import {
  addTrade,
  removeTrade,
  setPrice,
  clearPrice,
  holdings,
  investmentTotals,
  quantityText,
  priceText,
} from './investments.js';
import { loadDemo } from './demo.js';
import {
  addSchedule,
  upcoming,
  addGoal,
  contribute,
  goalProgress,
  balanceAt,
  markCleared,
  reconcile,
  forecast,
  monthlyHistory,
  planning,
} from './planning.js';
import {
  CURRENCIES,
  account,
  assert,
  balances,
  budgetRows,
  createAccount,
  decimal,
  liability,
  minor as strictMinor,
  netWorth,
  record,
  updateEntry,
  removeEntries,
  report,
  restoreEntries,
  rememberRemoved,
  setBudget,
  transfer,
  emptyWorkspace,
} from './domain.js';
import { WorkspaceStore, WORKSPACE_DB, deleteDatabase } from './store.js';
import { showStorageNotice } from './storagenotice.js';
import { bindQuickAdd } from './quickcard.js';
import { allowService } from './voice.js';
import { encryptBackup, decryptBackup } from './backup.js';
import { migrateLegacy } from './migration.js';
import {
  notificationsSupported,
  notificationsGranted,
  requestNotificationPermission,
  runNotificationCheck,
} from './notify.js';
import {
  simplefinStored,
  simplefinVaultBound,
  simplefinGetUrl,
  simplefinSetUrl,
  simplefinClear,
  simplefinClaim,
  simplefinSync,
  planSimplefinImport,
  applySimplefinPlan,
  simplefinBatchId,
  simplefinBatchLabel,
  SIMPLEFIN_WINDOW_DAYS,
  simplefinRewrap,
  simplefinBindVault,
  simplefinUnbindVault,
} from './simplefin.js';
const el = (id) => document.getElementById(id);
const make = (tag, text = '', cls = '') => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
let intake,
  previewPage = 0,
  entryPage = 0;
let pendingDecision;
let evidenceIndex, evidenceWorkspace;
let store,
  w = emptyWorkspace(),
  masked = false,
  preview,
  chosen = new Set(),
  migration,
  undo = [];
let vaultKey = null; // AES-GCM CryptoKey when vault is active, else null
let idleLock = null;
const enc_v = new TextEncoder();
/** True while the lock copy exists but cannot be read. Ordinary writes are refused, because the next save
 * would replace the only copy of the data. Cleared when a save of the live ledger succeeds. */
let lockCopyUnreadable = false;
/** Lock-copy writes run one at a time, in the order they were requested. */
let lockCopyQueue = Promise.resolve();
let vaultSetupBusy = false;
let vaultChangeBusy = false;
/** Set when another window set, changed or removed the vault lock. This window still holds the old key, so its
 * writes are refused until the page is reloaded. */
let vaultChangedElsewhere = false;
let lockScreenBound = false;
const value = (f, name) => String(f.get(name) ?? '');
/** Import rows that are selected without a closer look. */
const isReady = (r) =>
  r.entry && !r.duplicate && !r.hand && !r.trade && !r.signGuessed && !r.lowConfidence;
/** Typed amounts may use thousands separators ("2,500.00"). Only well-formed groups are accepted, so "1,50" stays an
 * error rather than a guess; stored values, CSV intake and exports keep the strict domain format. */
const minor = (raw, code) =>
  strictMinor(
    typeof raw === 'string' && /^\s*[+-]?\d{1,3}(,\d{3})+(\.\d+)?\s*$/.test(raw)
      ? raw.replace(/,/g, '')
      : raw,
    code
  );
/** Display only: group the integer part ("USD 4,215.83"). */
const grouped = (text) =>
  text.replace(
    /^(-?)(\d+)/,
    (_, sign, whole) => sign + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  );
/** Axis bounds and ticks on round steps (1, 2 or 5 × a power of ten, in minor units), so labels read
 * "1,000.00 / 2,000.00" rather than "1,053.96 / 2,107.92". Always includes lo and hi. */
function axis(lo, hi, target) {
  const raw = Math.max(1, (hi - lo) / target),
    p = 10 ** Math.floor(Math.log10(raw)),
    f = raw / p,
    step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  const top = Math.ceil(hi / step) * step,
    bottom = Math.floor(lo / step) * step,
    ticks = [];
  for (let v = top; v >= bottom - step / 2; v -= step) ticks.push(Math.round(v));
  return { hi: top, lo: bottom, span: top - bottom, ticks };
}
const money = (n, c) => (masked ? '••••' : `${c} ${grouped(decimal(n, c))}`);
/** Reuse an existing category's spelling so "groceries" and "Groceries" stay one category. */
const category = (raw) => {
  const t = raw.trim();
  return derived(w).categories.get(t.toLocaleLowerCase('en-US')) ?? t;
};
let editing; // id of the entry loaded into the entry form, if any
const status = (s, error = false) => {
  el('status').textContent = s;
  el('status').className = error ? 'error' : '';
};
/** WebCrypto reports a failed decryption as an OperationError with an empty message; never show a blank error. */
function describeError(e) {
  // Engines word these differently (empty in Chromium, generic in Firefox/WebKit); key on the type.
  if (e?.name === 'OperationError')
    return 'Incorrect passphrase, or the data is damaged. Nothing was changed.';
  if (e?.name === 'QuotaExceededError')
    return 'This browser is out of storage space for FlowFinance. Free up space, then retry. Nothing was changed.';
  const text = e instanceof Error ? e.message : String(e ?? '');
  if (text.trim()) return text;
  return `Unexpected error${e?.name ? ` (${e.name})` : ''}. Nothing was changed.`;
}
/** A lock-copy save runs after the ledger write has committed, so the message says the entry is kept. */
function lockCopyBehind(e) {
  if (e?.message === STALE_LOCK_TEXT) return `Saved. ${STALE_LOCK_TEXT}`;
  const why =
    e?.name === 'QuotaExceededError'
      ? 'this browser is out of storage space for FlowFinance'
      : 'the encrypted copy could not be written';
  return `Saved. The lock copy on this device is behind, because ${why}. It catches up after your next change or your next unlock.`;
}
/** Reports a write that already committed. A failed lock-copy save is reported too, not hidden. */
function statusAfterSave(failure, okText) {
  if (failure) status(lockCopyBehind(failure), true);
  else status(okText);
}
const LOCK_COPY_PAUSED =
  'Changes are paused. The encrypted lock copy on this device could not be read, and saving now would replace it. Restore a backup, or use Disable vault lock in Settings to start over.';
const STALE_LOCK_TEXT =
  'The vault lock was changed in another window. Reload this page before you make more changes.';
/** Installed as the store guard. Ordinary writes are refused when another window has changed the lock (this
 * window still holds the old key), and while the lock copy is unreadable, because the next save would replace the
 * only copy of the data. */
function assertLockCopyWritable() {
  if (vaultChangedElsewhere) throw new Error(STALE_LOCK_TEXT);
  if (lockCopyUnreadable) throw new Error(LOCK_COPY_PAUSED);
}
function empty(root, text) {
  root.replaceChildren(make('p', text, 'empty'));
}
function table(root, headers, rows) {
  if (!rows.length) {
    empty(root, 'Nothing to display yet.');
    return;
  }
  const t = make('table'),
    head = make('thead'),
    hr = make('tr');
  for (const h of headers) {
    const th = make('th', h);
    th.scope = 'col';
    hr.append(th);
  }
  head.append(hr);
  t.append(head);
  const body = make('tbody');
  for (const row of rows) {
    const tr = make('tr');
    for (const [i, cell] of row.entries()) {
      const td = make('td');
      td.dataset.label = headers[i] ?? '';
      if (typeof cell === 'string') td.textContent = cell;
      else td.append(cell);
      tr.append(td);
    }
    body.append(tr);
  }
  t.append(body);
  root.replaceChildren(t);
}
function btn(text, fn) {
  const b = make('button', text);
  b.type = 'button';
  b.addEventListener('click', () => void run(fn, b));
  return b;
}
function discardStaleDrafts(latest) {
  lockCredit();
  w = latest;
  lastQuery = undefined;
  preview = undefined;
  intake = undefined;
  migration = undefined;
  pendingDecision = undefined;
  undo = [];
  chosen.clear();
  evidenceIndex = undefined;
  evidenceWorkspace = undefined;
  el('undo').disabled = true;
}
async function run(fn, control) {
  if (control) control.disabled = true;
  try {
    await fn();
  } catch (e) {
    status(describeError(e), true);
    try {
      const latest = await store.read();
      if (latest.revision > w.revision) discardStaleDrafts(latest);
      render();
    } catch {
      /* preserve primary error */
    }
  } finally {
    if (control) control.disabled = false;
  }
}
/** IndexedDB is evictable "best effort" storage unless persistence is granted. Ask once the user has
 * saved something worth keeping, not at page load where some browsers would prompt immediately. */
let persistenceRequested = false;
function requestPersistence() {
  if (persistenceRequested || document.body.dataset.preview === 'true') return;
  persistenceRequested = true;
  try {
    void navigator.storage?.persist?.().catch(() => {});
  } catch {
    /* unsupported: storage stays best-effort */
  }
}
/**
 * Run `step` after every lock-copy write queued before it. Lock-copy writes and passphrase changes share this
 * queue, so no write can use a key that a passphrase change has already replaced. The queue never rejects.
 */
function queueLockStep(step) {
  const job = lockCopyQueue.then(step);
  lockCopyQueue = job.then(
    () => undefined,
    () => undefined
  );
  return job;
}
/**
 * Write the encrypted lock copy. Writes run one at a time, in request order, so an older copy cannot finish last
 * and overwrite a newer one. The key and the bytes are read when the write runs, so a write that waited behind a
 * passphrase change uses the new key. Resolves to the error, or null when saved.
 */
function queueLockCopy(bytesFor) {
  return queueLockStep(async () => {
    if (vaultChangedElsewhere) return new Error(STALE_LOCK_TEXT);
    // Nothing to keep up to date when the lock is off, or when the app is locked and holds no key.
    const key = vaultKey;
    if (!key || !vaultEnabled()) return null;
    try {
      await vaultSave(key, bytesFor());
      if (lockCopyUnreadable) {
        lockCopyUnreadable = false;
        renderVaultSettings();
      }
      return null;
    } catch (e) {
      return e;
    }
  });
}
/** Write the encrypted lock copy from the live ledger, after any lock-copy writes queued before it. */
function refreshLockCopy() {
  return queueLockCopy(() => enc_v.encode(JSON.stringify(w)));
}
/**
 * Replace the whole ledger with a backup or a migrated snapshot. The lock copy is written first. If that write
 * fails, the ledger keeps its data, so a later unlock cannot bring back what the replacement removed.
 */
async function replaceLedgerUnderLock(snapshot, revision) {
  if (vaultChangedElsewhere) throw new Error(STALE_LOCK_TEXT);
  if (vaultKey && vaultEnabled()) {
    const failure = await queueLockCopy(() => enc_v.encode(JSON.stringify(snapshot)));
    if (failure) throw failure;
  }
  return (await store.replace(snapshot, revision)).workspace;
}
// Any committed change ends undo, so a deleted entry cannot come back beside a copy entered since. A deletion sets
// undo again once its write returns. Every write that calls the store directly must call this once it has committed.
function endUndo() {
  undo = [];
  el('undo').disabled = true;
}
/** Budget and bill notifications for the user's own calendar day. They show amounts, so privacy mode holds them back. */
function announceDue() {
  if (!masked) runNotificationCheck(w, localDay());
}
async function mutate(fn, message) {
  const r = await store.mutate(fn, w.revision);
  w = r.workspace;
  endUndo();
  preview = undefined;
  intake = undefined;
  migration = undefined;
  render();
  status(message);
  requestPersistence();
  // Keep the encrypted lock copy in step with every committed write. A failed save is shown, not swallowed.
  refreshLockCopy().then((failure) => {
    if (failure) status(lockCopyBehind(failure), true);
  });
  // Check for budget/bill alerts after every data change.
  announceDue();
  return r.result;
}
/** Read-only views derived from one workspace snapshot. `w` is only ever replaced, never mutated in
 * place, so a cache keyed on the object cannot serve stale data and is collected with the snapshot. */
const derivedCache = new WeakMap();
function derived(x) {
  let d = derivedCache.get(x);
  if (!d) {
    const names = new Map(x.accounts.map((a) => [a.id, a.name]));
    const batchCounts = new Map();
    for (const e of x.entries)
      if (e.batchId) batchCounts.set(e.batchId, (batchCounts.get(e.batchId) ?? 0) + 1);
    let sorted, haystack, categories;
    d = {
      names,
      batchCounts,
      /** Lower-cased category → the spelling first used, across entries, splits, budgets and schedules. */
      get categories() {
        if (!categories) {
          categories = new Map();
          const see = (c) => {
            const k = typeof c === 'string' ? c.trim().toLocaleLowerCase('en-US') : '';
            if (k && !categories.has(k)) categories.set(k, c.trim());
          };
          for (const e of x.entries) {
            if (e.kind !== 'transfer') see(e.category);
            for (const sp of e.splits ?? []) see(sp.category);
          }
          for (const b of x.budgets) see(b.category);
          for (const sc of x.planning?.schedules ?? []) see(sc.category);
        }
        return categories;
      },
      /** Newest first. ISO dates order by code unit; the sort is stable, so ties keep ledger order. */
      get sorted() {
        return (sorted ??= [...x.entries].sort((a, b) =>
          a.date < b.date ? 1 : a.date > b.date ? -1 : 0
        ));
      },
      get haystack() {
        return (haystack ??= new Map(
          x.entries.map((e) => [
            e,
            `${e.description} ${e.category} ${names.get(e.accountId)}`.toLowerCase(),
          ])
        ));
      },
    };
    derivedCache.set(x, d);
  }
  return d;
}
const reportMonth = () => el('report-month').value || localDay().slice(0, 7);
/** Only the visible page is rendered. Each [page, renderer] pair is marked dirty by render() and
 * flushed when its page is, or becomes, visible. Hidden pages cost nothing until opened. */
let currentPage = 'overview';
let quickAdd; // the Quick add card, once the page is set up
const sections = [
  ['overview', () => quickAdd?.render()],
  ['overview', renderOverviewTotals],
  ['overview', renderBalances],
  ['overview', renderPlanning],
  ['overview', renderSignalSummary],
  ['overview', renderBudgetAlerts],
  ['overview', renderNudge],
  ['transactions', renderEntries],
  ['accounts', renderBalances],
  ['accounts', renderPlanning],
  ['budget', renderBudget],
  ['recurring', renderPlanning],
  ['goals', renderPlanning],
  ['reports', renderPlanning],
  ['investments', renderInvestments],
  ['intelligence', renderIntelligence],
  ['decisions', renderDecisions],
  ['decisions', renderEvidence],
  ['annual', renderAnnual],
  ['tax', renderTax],
  ['credit', renderCredit],
  ['opportunities', renderOpportunities],
  ['imports', renderImports],
  ['imports', renderInbox],
  ['data', renderMigration],
];
const dirty = new Set(sections);
function flush() {
  for (const s of sections)
    if (s[0] === currentPage && dirty.has(s)) {
      dirty.delete(s);
      s[1]();
    }
}
function render() {
  renderShared();
  for (const s of sections) dirty.add(s);
  flush();
}
/** Controls that exist on several pages; cost scales with accounts, not entries. */
function renderShared() {
  const active = w.accounts.filter((a) => !a.archived);
  for (const select of document.querySelectorAll('select.accounts')) {
    const old = select.value;
    select.replaceChildren(...active.map((a) => new Option(`${a.name} · ${a.currency}`, a.id)));
    if (active.some((a) => a.id === old)) select.value = old;
  }
  const fs = el('filter-account'),
    oldFilter = fs.value;
  fs.replaceChildren(
    new Option('All accounts', ''),
    ...w.accounts.map((a) => new Option(a.name, a.id))
  );
  fs.value = oldFilter;
  el('welcome').hidden = !!w.accounts.length;
  el('category-options').replaceChildren(
    ...[...derived(w).categories.values()]
      .sort((a, b) => a.localeCompare(b))
      .map((c) => new Option(c))
  );
  el('undo').disabled = !undo.length;
  el('demo').disabled = !!(w.accounts.length || w.entries.length || w.budgets.length);
}
function renderOverviewTotals() {
  const month = reportMonth();
  const end = new Date(0);
  end.setUTCFullYear(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0);
  const r = report(
      w,
      el('all-time').checked
        ? undefined
        : { from: month + '-01', to: end.toISOString().slice(0, 10) }
    ),
    nw = netWorth(w);
  if (el('invest-in-nw').checked) {
    for (const [code, t] of investmentTotals(w)) {
      if (t.valueMinor !== undefined && t.valueMinor > 0) {
        const v = nw.get(code) ?? { assets: 0, liabilities: 0, net: 0 };
        v.assets = v.assets + t.valueMinor;
        v.net = v.assets - v.liabilities;
        nw.set(code, v);
      }
    }
  }
  const currencies = new Set([...nw.keys(), ...r.keys()]);
  const totals = el('totals');
  totals.replaceChildren();
  for (const c of currencies) {
    const v = r.get(c);
    for (const [label, n] of [
      ['Net worth', nw.get(c)?.net ?? 0],
      ['Income', v?.income ?? 0],
      ['Net spending', v?.expense ?? 0],
      ['Cash flow', v?.net ?? 0],
    ]) {
      const card = make('div', '', 'metric');
      card.append(make('small', `${label} · ${c}`), make('strong', money(n, c), 'amount'));
      totals.append(card);
    }
  }
  totals.hidden = !currencies.size; // the welcome panel is the prompt for an empty workspace
  const cats = el('categories');
  cats.replaceChildren();
  for (const [c, v] of r) {
    let max = 1;
    for (const n of v.categories.values()) max = Math.max(max, Math.abs(n));
    for (const [cat, n] of [...v.categories].sort((a, b) => b[1] - a[1])) {
      const line = make('div', '', 'item');
      const d = make('div', '', 'category-label');
      d.append(make('strong', cat), make('small', c));
      line.append(d, make('strong', money(n, c), 'amount'));
      cats.append(line);
      if (!masked) {
        const bar = make('progress');
        bar.className = 'category-progress';
        bar.max = max;
        bar.value = Math.max(0, n);
        bar.setAttribute('aria-label', `${cat} net spending relative to largest category`);
        cats.append(bar);
      }
    }
  }
  if (!cats.children.length) empty(cats, 'No spending for this period.');
}
function renderBalances() {
  const b = balances(w),
    root = el(currentPage === 'accounts' ? 'account-list' : 'overview-balances');
  root.replaceChildren();
  for (const a of w.accounts) {
    const item = make('div', '', 'item'),
      details = make('div');
    details.append(make('strong', a.name), make('small', `${a.kind} · ${a.currency}`));
    item.append(details, make('strong', money(b.get(a.id), a.currency), 'amount'));
    root.append(item);
  }
  if (!w.accounts.length) empty(root, 'No accounts yet.');
}
/** Last list query. Typing usually extends the previous search, and every match of the longer text
 * is also a match of the shorter one, so the previous result is narrowed instead of rescanning. */
let lastQuery;
function renderEntries() {
  const d = derived(w),
    accountFilter = el('filter-account').value,
    state = el('filter-status').value;
  const search = el('search').value.toLowerCase().trim();
  const q = lastQuery;
  const narrowing =
    q &&
    q.w === w &&
    q.accountFilter === accountFilter &&
    q.state === state &&
    search.includes(q.search);
  let tx = narrowing ? q.tx : d.sorted;
  if (!narrowing && (accountFilter || state))
    tx = tx.filter(
      (e) =>
        (!accountFilter || e.accountId === accountFilter) &&
        (!state || (state === 'cleared') === (e.cleared === true))
    );
  if (search && !(narrowing && q.search === search)) {
    const haystack = d.haystack;
    tx = tx.filter((e) => haystack.get(e).includes(search));
  }
  lastQuery = { w, accountFilter, state, search, tx };
  const pages = Math.max(1, Math.ceil(tx.length / 100));
  entryPage = Math.max(0, Math.min(entryPage, pages - 1));
  const txNav = el('entry-pagination');
  const prior = btn('Previous', () => {
      entryPage--;
      renderEntries();
    }),
    next = btn('Next', () => {
      entryPage++;
      renderEntries();
    });
  prior.disabled = entryPage === 0;
  next.disabled = entryPage === pages - 1;
  txNav.replaceChildren(
    prior,
    make('span', `${tx.length} transactions · Page ${entryPage + 1} / ${pages}`),
    next
  );
  table(
    el('entry-list'),
    ['Date', 'Description', 'Account', 'Type', 'Category', 'Amount', 'Status', 'Action'],
    tx.slice(entryPage * 100, (entryPage + 1) * 100).map((e) => {
      const descCell = make('span', e.description);
      if (e.note) {
        const noteIcon = make('span', ' 📝', 'note-icon');
        noteIcon.title = e.note;
        descCell.append(noteIcon);
      }
      return [
        e.date,
        descCell,
        d.names.get(e.accountId),
        e.kind,
        e.category,
        money(e.deltaMinor, e.currency),
        btn(e.cleared ? 'Cleared' : 'Pending', async () => {
          await mutate((x) => markCleared(x, e.id, !e.cleared), 'Transaction status updated.');
        }),
        rowActions(e),
      ];
    })
  );
  if (!tx.length && (search || accountFilter || state))
    empty(el('entry-list'), 'No transactions match your search or filters.');
  el('undo').disabled = !undo.length;
}
function rowActions(e) {
  const cell = make('span', '', 'row-actions');
  if (e.kind !== 'transfer') {
    const edit = btn('Edit', () => startEdit(e.id));
    edit.setAttribute('aria-label', `Edit ${e.description}`);
    cell.append(edit);
  }
  const del = btn('Delete', async () => {
    if (
      !confirm(
        e.kind === 'transfer' ? 'Delete both sides of this transfer?' : 'Delete this transaction?'
      )
    )
      return;
    if (editing === e.id) endEdit();
    undo = await mutate((x) => {
      const rows = removeEntries(x, [e.id]);
      // A deleted SimpleFIN row is remembered, so the next sync does not bring it back.
      rememberRemoved(x, rows);
      return rows;
    }, 'Deleted. Undo is available until you make another change or reload.');
    el('undo').disabled = false;
  });
  del.setAttribute('aria-label', `Delete ${e.description}`);
  cell.append(del);
  return cell;
}
/** Load an entry into the entry form. Saving then updates it in place instead of adding a new one. */
function startEdit(id) {
  const e = w.entries.find((x) => x.id === id);
  assert(e && e.kind !== 'transfer', 'Transaction not found');
  openEditor('entry-editor');
  editing = id;
  const form = el('entry-form'),
    field = (n) => form.elements.namedItem(n),
    acct = field('accountId');
  if (![...acct.options].some((o) => o.value === e.accountId)) {
    const a = account(w, e.accountId);
    acct.append(new Option(`${a.name} · ${a.currency} (archived)`, a.id));
  }
  for (const [k, v] of Object.entries({
    accountId: e.accountId,
    kind: e.kind,
    date: e.date,
    description: e.description,
    amount: decimal(Math.abs(e.deltaMinor), e.currency),
    category: e.category,
    splits: (e.splits ?? [])
      .map((sp) => `${sp.category}, ${decimal(sp.amountMinor, e.currency)}`)
      .join('\n'),
    note: e.note ?? '',
  }))
    field(k).value = v;
  const locked = !!e.cleared;
  acct.disabled = locked;
  field('date').readOnly = locked;
  field('amount').readOnly = locked;
  el('entry-editor').querySelector('summary').textContent = 'Edit transaction';
  form.querySelector('button[type=submit]').textContent = 'Save changes';
  el('entry-edit-note').hidden = !locked;
  el('cancel-edit').hidden = false;
  el('entry-editor').scrollIntoView({ block: 'nearest' });
  field('description').focus();
}
function endEdit() {
  editing = undefined;
  const form = el('entry-form'),
    field = (n) => form.elements.namedItem(n);
  form.elements.namedItem('accountId').disabled = false;
  field('date').readOnly = false;
  field('amount').readOnly = false;
  for (const n of ['description', 'amount', 'splits', 'note']) field(n).value = '';
  field('category').value = 'Uncategorized';
  field('kind').value = 'expense';
  field('date').value = localDay();
  el('entry-editor').querySelector('summary').textContent = 'New transaction';
  form.querySelector('button[type=submit]').textContent = 'Save transaction';
  el('entry-edit-note').hidden = true;
  el('cancel-edit').hidden = true;
  renderShared();
}
function renderBudget() {
  table(
    el('budget-list'),
    ['Category', 'Currency', 'Planned', 'Actual', 'Remaining'],
    budgetRows(w, el('budget-month').value || localDay().slice(0, 7)).map((b) => [
      b.category,
      b.currency,
      money(b.limitMinor, b.currency),
      money(b.spentMinor, b.currency),
      money(b.remainingMinor, b.currency),
    ])
  );
}
let inbox = {
  folder: undefined,
  files: [],
  source: undefined,
  scanning: false,
  plannedFor: undefined,
};
const kb = (n) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
async function scanInbox(files, source) {
  inbox.scanning = true;
  renderInbox();
  try {
    inbox.files = await inboxStatus(pickFiles(files), w.statements);
    inbox.source = source;
    inbox.plannedFor = undefined;
  } finally {
    inbox.scanning = false;
    refreshInbox();
  }
  return inbox.files.filter((x) => x.status === 'new').length;
}
async function scanFolder(request) {
  if (!inbox.folder) return undefined;
  const state = await folderPermission(inbox.folder, request);
  if (state !== 'granted') {
    renderInbox(state);
    return undefined;
  }
  return scanInbox(await listFolder(inbox.folder), inbox.folder.name);
}
/** The import this exact file produced, if it is still in the ledger. */
const liveBatch = (x, hash) =>
  hash ? (x.statements ?? []).findLast((b) => !b.rolledBack && b.sha256 === hash) : undefined;
const refreshInbox = () => {
  for (const s of sections) if (s[1] === renderInbox || s[1] === renderNudge) dirty.add(s);
  flush();
};
/**
 * Works out, for each new file, whether it can be imported with one button (see planImport). Plans are
 * tied to the workspace snapshot they were made against and redone whenever it changes, because both
 * duplicate detection and the remembered account depend on what has been imported so far.
 */
let planningFor,
  planRun = 0;
function ensurePlans() {
  if (inbox.plannedFor === w || planningFor === w || !inbox.files.length) return;
  const target = w,
    files = inbox.files,
    run = ++planRun; // a newer run makes this one stop without touching anything
  planningFor = target;
  void (async () => {
    const plans = new Map();
    let budget = 25;
    for (const x of files) {
      if (x.status === 'too-large' || x.status === 'empty' || liveBatch(target, x.hash)) continue;
      if (/\.pdf$/i.test(x.file.name))
        plans.set(x, { ready: false, reason: 'PDFs are always reviewed row by row' });
      else if (budget-- <= 0) plans.set(x, { ready: false, reason: 'Review to import' });
      else
        try {
          plans.set(
            x,
            await planImport(target, new Uint8Array(await x.file.arrayBuffer()), x.file.name)
          );
        } catch (e) {
          plans.set(x, {
            ready: false,
            reason:
              e instanceof Error && e.message.length <= 120
                ? e.message
                : 'Could not be read automatically',
          });
        }
      if (run !== planRun) return;
    }
    if (run !== planRun) return;
    planningFor = undefined;
    if (w !== target || inbox.files !== files) {
      ensurePlans();
      return;
    }
    for (const x of files) x.plan = plans.get(x);
    inbox.plannedFor = target;
    refreshInbox();
  })();
}
async function quickImport(x) {
  const plan = x.plan;
  assert(
    plan?.ready && (plan.lines.length || plan.matched) && inbox.plannedFor === w,
    'This file needs another look. Select Review.'
  );
  const learn = document.querySelector('#import-form [name=learnCategories]').checked;
  const p = learn
    ? {
        ...plan.prepared,
        preview: {
          ...plan.prepared.preview,
          rows: suggestCategories(w, plan.prepared.preview.rows),
        },
      }
    : plan.prepared;
  const left = plan.duplicates
    ? ` ${count(plan.duplicates, 'row')} already in your ledger ${plan.duplicates === 1 ? 'was' : 'were'} left out.`
    : '';
  await mutate(
    (d) => commitStatement(d, p, plan.lines),
    !plan.lines.length
      ? `Nothing new in ${x.file.name}. ${byHandNote(plan.matched)}`
      : `${count(plan.lines.length, 'transaction')} imported into “${derived(w).names.get(plan.accountId)}” from ${x.file.name}.${left} Undo import is next to the file.`
  );
}
/** What an import says about transactions that were added by hand before the bank listed them. */
const byHandNote = (n) =>
  `${count(n, 'transaction')} you added by hand ${n === 1 ? 'has its' : 'have their'} bank row now.`;
async function undoImported(x, batch) {
  if (
    !confirm(
      batch.selected
        ? `Remove the ${count(batch.selected, 'transaction')} imported from ${x.file.name}?`
        : `List ${x.file.name} as new again? No transaction is removed.`
    )
  )
    return;
  await mutate(
    (d) => undoStatement(d, batch.id),
    `Import of ${x.file.name} undone. The file is listed as new again.`
  );
}
/** One inbox file → what to show and do. `waiting` marks files that still need the user. */
function inboxRow(x) {
  const name = x.file.name;
  const named = (b, label) => {
    b.setAttribute('aria-label', `${label} ${name}`);
    return b;
  };
  const review = (label = 'Review') =>
    named(
      btn(label, () => {
        navigate('imports');
        loadIntoImport(x.file);
      }),
      label
    );
  if (x.status === 'too-large')
    return {
      chip: 'Too large',
      tone: 'warn',
      detail: 'Over the size limit for this file type',
      actions: [],
    };
  if (x.status === 'empty') return { chip: 'Empty file', tone: 'warn', detail: '', actions: [] };
  const batch = liveBatch(w, x.hash);
  if (batch)
    return {
      chip: 'Imported',
      tone: 'done',
      detail:
        batch.selected || !batch.matched
          ? `${count(batch.selected, 'transaction')} in ${derived(w).names.get(batch.accountId) ?? 'a removed account'}`
          : byHandNote(batch.matched),
      actions: [
        named(
          btn('Undo import', () => undoImported(x, batch)),
          'Undo import of'
        ),
        review('Review again'),
      ],
    };
  const plan = inbox.plannedFor === w ? x.plan : undefined;
  if (!plan)
    return { chip: 'New', tone: 'new', detail: 'Checking…', actions: [review()], waiting: true };
  if (plan.ready && plan.lines.length) {
    const go = named(
      btn(`Import ${count(plan.lines.length, 'transaction')}`, () => quickImport(x)),
      `Import ${count(plan.lines.length, 'transaction')} from`
    );
    go.className = 'primary';
    return {
      chip: 'Ready',
      tone: 'ready',
      detail: `For ${derived(w).names.get(plan.accountId)}${plan.duplicates ? ` · ${plan.duplicates} already in your ledger` : ''}`,
      actions: [go, review()],
      waiting: true,
    };
  }
  if (plan.ready)
    return {
      chip: 'Nothing new',
      tone: 'done',
      detail: `All ${count(plan.duplicates, 'row')} are already in your ledger${plan.matched ? `, ${plan.matched} added by hand` : ''}`,
      // Recorded, so that a later, equal purchase is not taken for one of these.
      actions: plan.matched
        ? [
            named(
              btn('Mark as imported', () => quickImport(x)),
              'Mark as imported:'
            ),
            review(),
          ]
        : [review()],
    };
  return {
    chip: 'Needs review',
    tone: 'review',
    detail: plan.reason,
    actions: [review()],
    waiting: true,
  };
}
const chip = (text, tone) => make('span', text, `chip chip-${tone}`);
function stack(main, detail) {
  const d = make('div', '', 'stack');
  d.append(main);
  if (detail) d.append(make('small', detail));
  return d;
}
function renderInbox(permission) {
  ensurePlans();
  el('inbox-choose').hidden = !folderSupported();
  el('inbox-choose').textContent = inbox.folder ? 'Change folder' : 'Choose folder';
  el('inbox-scan').hidden = !inbox.folder;
  el('inbox-forget').hidden = !inbox.folder;
  el('inbox-unsupported').hidden = folderSupported();
  const where = el('inbox-where');
  const folderNote =
    permission === 'prompt'
      ? ' Select Check for new files to allow reading it again.'
      : permission === 'denied'
        ? ' Reading was not allowed; choose the folder again.'
        : '';
  where.textContent = inbox.scanning
    ? 'Checking files…'
    : inbox.source === 'picked'
      ? `Files you picked: ${inbox.files.length}.${inbox.folder ? ` Select Check for new files to go back to “${inbox.folder.name}”.` : ''}`
      : inbox.folder
        ? `Watching folder “${inbox.folder.name}”.${folderNote}`
        : 'No folder chosen yet.';
  const root = el('inbox-list');
  if (!inbox.files.length) {
    empty(
      root,
      inbox.folder || inbox.source
        ? 'No CSV, TSV, Excel, OFX, QFX or PDF statements found.'
        : 'New statements will be listed here. You can also drop files anywhere in FlowFinance.'
    );
    return;
  }
  const rows = inbox.files.map((x) => [x, inboxRow(x)]);
  const fresh = rows.filter(([, r]) => r.waiting).length;
  table(
    root,
    ['File', 'Status', 'Action'],
    rows.map(([x, r]) => {
      const actions = make('span', '', 'row-actions');
      actions.append(...r.actions);
      return [
        stack(
          make('strong', x.file.name),
          `${new Date(x.file.lastModified).toISOString().slice(0, 10)} · ${kb(x.file.size)}`
        ),
        stack(chip(r.chip, r.tone), r.detail),
        r.actions.length ? actions : '',
      ];
    })
  );
  root.prepend(
    make(
      'p',
      fresh ? `${count(fresh, 'new statement')} to review.` : 'Everything here has been imported.'
    )
  );
}
/** Overview: statements waiting in the inbox, with the same one-button import. Hidden when there is nothing to do. */
function renderNudge() {
  ensurePlans();
  const waiting = inbox.files.map((x) => [x, inboxRow(x)]).filter(([, r]) => r.waiting);
  el('inbox-nudge').hidden = !waiting.length;
  if (!waiting.length) return;
  el('inbox-nudge-title').textContent = `${count(waiting.length, 'new statement')} waiting`;
  const list = el('inbox-nudge-list');
  list.replaceChildren(
    ...waiting.slice(0, 3).map(([x, r]) => {
      const row = make('div', '', 'item');
      row.append(stack(make('strong', x.file.name), `${r.chip} · ${r.detail}`), r.actions[0]);
      return row;
    })
  );
  if (waiting.length > 3)
    list.append(make('p', `And ${waiting.length - 3} more in the inbox.`, 'muted'));
}
let autoPreview = false; // set by the inbox: preview straight away when the destination account is remembered
function loadIntoImport(file) {
  const input = document.querySelector('#import-form [name=file]');
  autoPreview = true;
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  el('import-form').scrollIntoView({ block: 'start' });
  document.querySelector('#import-form [name=accountId]').focus(); // the file's change handler reports what was detected
}
function renderImports() {
  const batches = el('batches');
  batches.replaceChildren();
  for (const [batch, n] of derived(w).batchCounts) {
    const row = make('div', '', 'item');
    const st = (w.statements ?? []).find((b) => b.id === batch);
    row.append(
      stack(
        make('strong', st?.fileName ?? simplefinBatchLabel(batch) ?? `Batch ${batch.slice(0, 8)}`),
        `${n} ${n === 1 ? 'entry' : 'entries'}${st ? ` · imported ${st.importedAt.slice(0, 10)} into ${derived(w).names.get(st.accountId) ?? 'a removed account'}` : ''}`
      ),
      btn('Roll back', async () => {
        // A rolled-back SimpleFIN batch is not remembered, so a later sync can bring its transactions back.
        const question = batch.startsWith('sf-')
          ? `Remove these ${n} ${n === 1 ? 'entry' : 'entries'}? A rolled-back SimpleFIN import is not remembered: a later sync imports its transactions again, into the same account, if they fall within the last ${SIMPLEFIN_WINDOW_DAYS} days. To keep them out, delete them one at a time instead. A transfer you unlinked in this import is not remembered either, so after a later sync its two rows can match again.`
          : 'Remove all transactions in this import batch?';
        if (confirm(question)) await mutate((x) => undoStatement(x, batch), 'Import rolled back.');
      })
    );
    batches.append(row);
  }
  for (const st of w.statements ?? [])
    if (!st.rolledBack && st.trades && !derived(w).batchCounts.has(st.id)) {
      const row = make('div', '', 'item');
      row.append(
        stack(
          make('strong', st.fileName),
          `Trades only · imported ${st.importedAt.slice(0, 10)} into ${derived(w).names.get(st.accountId) ?? 'a removed account'}`
        ),
        btn('Roll back', async () => {
          if (confirm('Remove the trades this import added?'))
            await mutate((x) => undoStatement(x, st.id), 'Import rolled back.');
        })
      );
      batches.append(row);
    }
  if (!batches.children.length) empty(batches, 'No imported batches.');
  renderStatementRegistry();
  renderPreview();
}
function renderBudgetAlerts() {
  const root = el('budget-alerts'),
    today = localDay(),
    alerts = masked ? [] : budgetAlerts(w, today);
  root.hidden = !alerts.length;
  root.replaceChildren();
  if (!alerts.length) return;
  const head = make('div', '', 'section-head');
  const title = make('div');
  title.append(
    make('span', 'BUDGET ALERTS · THIS MONTH', 'eyebrow'),
    make(
      'h2',
      `${alerts.length} ${alerts.length === 1 ? 'budget needs' : 'budgets need'} attention`
    )
  );
  const open = btn('Open budget', () => navigate('budget'));
  head.append(title, open);
  const list = make('ul');
  for (const b of alerts) {
    const days = `${b.daysLeft} day${b.daysLeft === 1 ? '' : 's'} left this month`;
    list.append(
      make(
        'li',
        b.over
          ? `${b.category}: over budget by ${money(-b.remainingMinor, b.currency)} (${b.percent}% used) · ${days}`
          : `${b.category}: ${b.percent}% used, ${money(b.remainingMinor, b.currency)} left · ${days}`,
        b.over ? 'negative' : ''
      )
    );
  }
  root.append(head, list);
}
function renderSignalSummary() {
  if (masked) {
    el('signal-summary').textContent = 'Financial signals hidden by privacy mode.';
    return;
  }
  const signals = insights(w, localDay()),
    attention = signals.filter((i) => i.kind === 'attention').length;
  el('signal-summary').textContent = signals.length
    ? `${attention} attention · ${signals.length - attention} review or progress signals. Explore the evidence.`
    : 'No signals from current records. Explore your cash outlook.';
}
function renderPreview() {
  const root = el('preview');
  const summary = el('import-summary');
  const nav = el('import-pagination');
  // A file of only buys and sells, or of purchases that were added by hand, can be imported with no row selected.
  const nothingToImport = () =>
    !preview ||
    !(
      chosen.size ||
      preview.rows.some(
        (r) =>
          (r.entry && r.trade && typeof r.trade === 'object') ||
          (r.duplicateReason === 'by-hand' && !r.hand.tied)
      )
    );
  el('commit-import').disabled = nothingToImport();
  el('commit-import').hidden = !preview;
  summary.replaceChildren();
  nav.replaceChildren();
  if (!preview) {
    root.replaceChildren();
    return;
  }
  const rows = preview.rows;
  const errors = rows.filter((r) => r.error).length,
    dups = rows.filter((r) => r.duplicate).length;
  summary.append(
    make(
      'p',
      `${rows.length} records · ${errors} invalid · ${dups} duplicate candidates · ${chosen.size} selected`
    )
  );
  if (intake) {
    summary.append(make('p', `Destination account: ${account(w, preview.accountId).name}.`));
    if (intake.priorFiles.length)
      summary.append(
        make(
          'p',
          'This exact file was imported before for this account. Review carefully.',
          'negative'
        )
      );
    if (intake.overlaps.length)
      summary.append(
        make(
          'p',
          `${intake.overlaps.length} previous statement period(s) overlap. Review duplicate candidates.`
        )
      );
    if (intake.document)
      summary.append(
        make(
          'p',
          `${intake.document.method === 'text' ? "Read from the PDF's text" : intake.document.method === 'mixed' ? "Read from the PDF's text, with on-device text recognition (OCR) for scanned pages" : 'Read with on-device text recognition (OCR); check every date and amount against the statement'}${intake.document.period ? `. Statement period ${intake.document.period.from} to ${intake.document.period.to}` : ''}. Rows whose direction was guessed or whose scan was unclear are not selected.`
        )
      );
    if (intake.ofx)
      summary.append(
        make(
          'p',
          `OFX ${intake.ofx.kind === 'credit-card' ? 'credit-card' : 'bank'} statement${intake.ofx.account ? ` for the account ending ${intake.ofx.account}` : ''}${intake.ofx.period ? `, covering ${intake.ofx.period.from} to ${intake.ofx.period.to}` : ''}. Transactions already imported are recognised by the bank's transaction ID.`
        )
      );
    summary.append(
      make(
        'small',
        `File fingerprint: ${intake.meta.sha256.slice(0, 16)}… · Coverage is recorded only if every row is accepted.`
      )
    );
  }
  const learned = rows.filter((r) => r.learned).length,
    byMerchant = rows.filter((r) => r.learned?.merchant).length;
  if (learned)
    summary.append(
      make(
        'p',
        `${learned} ${learned === 1 ? 'category' : 'categories'} filled in from your own history${byMerchant ? ` (${byMerchant} by recognising the merchant under a different spelling)` : ''}. Review them below; nothing leaves this device.`
      )
    );
  const totalPages = Math.max(1, Math.ceil(rows.length / 100));
  previewPage = Math.min(previewPage, totalPages - 1);
  const refresh = () => {
    el('commit-import').disabled = nothingToImport();
    summary.querySelector('p').textContent =
      `${rows.length} records · ${errors} invalid · ${dups} duplicate candidates · ${chosen.size} selected`;
  };
  table(
    root,
    ['Select', 'Row', 'Date', 'Description', 'Category', 'Amount', 'Review'],
    rows.slice(previewPage * 100, (previewPage + 1) * 100).map((row) => {
      const check = make('input');
      check.type = 'checkbox';
      check.dataset.line = String(row.line);
      check.checked = !!row.entry && chosen.has(row.line);
      check.addEventListener('change', () => {
        if (check.checked) chosen.add(row.line);
        else chosen.delete(row.line);
        refresh();
      });
      check.disabled =
        !row.entry ||
        row.duplicateReason === 'source-conflict' ||
        row.duplicateReason === 'source-match';
      check.setAttribute('aria-label', `Import row ${row.line}`);
      return [
        check,
        String(row.line),
        row.entry?.date ?? '',
        row.entry?.description ?? '',
        row.learned
          ? `${row.entry.category} · learned from ${row.learned.count} past`
          : (row.entry?.category ?? ''),
        row.entry ? money(row.entry.deltaMinor, row.entry.currency) : '',
        row.error ??
          (row.duplicateReason === 'source-conflict'
            ? 'Source ID conflict'
            : row.duplicateReason === 'source-match'
              ? 'Source ID already imported'
              : row.duplicateReason === 'by-hand'
                ? `You added this by hand: ${row.hand.description}, ${row.hand.date}`
                : row.duplicate
                  ? 'Possible duplicate'
                  : row.hand
                    ? `Check: same amount as ${row.hand.description}, which you added on ${row.hand.date}. Not selected`
                    : row.tradeError
                      ? `Trade not read (${row.tradeError}); listed only`
                      : row.trade
                        ? 'Trade: goes to Investments, not selected as spending'
                        : row.signGuessed
                          ? 'Check: money in or out? Guessed out, not selected'
                          : row.lowConfidence
                            ? 'Check the amount: unclear scan, not selected'
                            : 'Ready'),
      ];
    })
  );
  const prev = btn('Previous', () => {
      previewPage--;
      renderPreview();
    }),
    next = btn('Next', () => {
      previewPage++;
      renderPreview();
    });
  prev.disabled = previewPage === 0;
  next.disabled = previewPage === totalPages - 1;
  nav.append(
    prev,
    make('span', `Page ${previewPage + 1} / ${totalPages}`),
    next,
    btn('Select ready rows', () => {
      chosen = new Set(rows.filter((r) => isReady(r)).map((r) => r.line));
      renderPreview();
    }),
    btn('Clear selection', () => {
      chosen.clear();
      renderPreview();
    })
  );
}
function renderStatementRegistry() {
  const root = el('statement-registry');
  const year = Number(el('coverage-year').value) || new Date().getFullYear();
  root.replaceChildren();
  if (!Number.isInteger(year) || year < 2 || year > 9999) {
    empty(root, 'Enter a valid year.');
    return;
  }
  const y = String(year).padStart(4, '0');
  table(
    root,
    ['Account', 'Confirmed days', 'Status'],
    w.accounts.map((a) => {
      const c = statementCoverage(w, a.id, y + '-01-01', y + '-12-31', derived(w).batchCounts);
      return [
        a.name,
        `${c.coveredDays} / ${c.totalDays}`,
        c.complete ? 'Confirmed full year' : c.coveredDays ? 'Partial coverage' : 'Not confirmed',
      ];
    })
  );
  const history = el('statement-sources');
  table(
    history,
    ['File', 'Account', 'Period', 'Records', 'Status'],
    (w.statements ?? [])
      .slice()
      .reverse()
      .map((b) => [
        b.fileName,
        account(w, b.accountId).name,
        b.from ? `${b.from} – ${b.to}` : 'Not declared',
        `${b.selected} / ${b.rows}`,
        b.rolledBack ? 'Rolled back' : b.coverageConfirmed ? 'User-confirmed' : 'Needs review',
      ])
  );
  const candidates = el('transfer-review');
  if (masked) {
    empty(candidates, 'Hidden by privacy mode.');
    empty(el('matched-transfers'), 'Hidden by privacy mode.');
    return;
  }
  table(
    candidates,
    ['From', 'To', 'Amount', 'Dates', 'Review'],
    transferCandidates(w).map((p) => [
      `${account(w, p.out.accountId).name} · ${p.out.description}`,
      `${account(w, p.in.accountId).name} · ${p.in.description}`,
      money(-p.out.deltaMinor, p.out.currency),
      `${p.out.date} / ${p.in.date}`,
      btn('Confirm transfer', async () => {
        if (
          confirm(
            'Confirm these are two sides of the same internal transfer? Income and spending totals will change, but account balances stay the same.'
          )
        )
          await mutate(
            (x) => matchTransfer(x, p.out.id, p.in.id),
            'Matched transfer. Both original source rows preserved.'
          );
      }),
    ])
  );
  const matched = el('matched-transfers');
  const legs = w.entries.filter((e) => e.matchedCategory !== undefined),
    incoming = new Map(legs.filter((e) => e.deltaMinor > 0).map((e) => [e.pairId, e]));
  table(
    matched,
    ['From', 'To', 'Amount', 'Dates', 'Action'],
    legs
      .filter((e) => e.deltaMinor < 0)
      .map((e) => {
        const other = incoming.get(e.pairId);
        return [
          account(w, e.accountId).name,
          account(w, other.accountId).name,
          money(-e.deltaMinor, e.currency),
          `${e.date} / ${other.date}`,
          btn('Unlink', async () => {
            if (
              confirm(
                'Restore both original classifications? They will not be matched automatically again, but you can confirm them as a transfer again under Possible internal transfers, which shows up to 100 candidates.'
              )
            )
              await mutate((x) => unmatchTransfer(x, e.pairId), 'Transfer match removed.');
          }),
        ];
      })
  );
}
function renderMigration() {
  const root = el('migration-preview');
  root.replaceChildren();
  el('commit-migration').disabled = !migration || !isPristine(w);
  if (!migration) return;
  const data = migration.data;
  root.append(make('p', `${data.accountCount} accounts · ${data.entryCount} entries`));
  for (const warning of data.warnings) root.append(make('p', warning));
  const b = balances(data.snapshot);
  for (const a of data.snapshot.accounts) {
    const row = make('div', '', 'item');
    row.append(make('span', a.name), make('strong', money(b.get(a.id), a.currency)));
    root.append(row);
  }
}
function bindForm(id, fn) {
  const form = el(id);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void run(() => fn(new FormData(form), form), form.querySelector('button[type=submit]'));
  });
}
// ── Vault / lock screen ───────────────────────────────────────────────────────

async function lockApp() {
  vaultKey = null;
  document.body.dataset.unlock = 'locked';
  lockCredit();
  quickAdd?.reset();
  if (idleLock) idleLock.stop();
  el('lock-screen').hidden = false;
  document.querySelector('.shell').hidden = true;
  el('lock-pass').value = '';
  el('lock-error').hidden = true;
  el('lock-pass').focus();
}

async function unlockApp(key) {
  vaultKey = key;
  el('lock-screen').hidden = true;
  document.querySelector('.shell').hidden = false;
  // Restore from the lock copy only into an empty store (the live data was lost). A non-empty store is the
  // newer copy, so it is kept, and the lock copy is refreshed from it instead.
  if (vaultHasData() && isPristine(w)) {
    let restored = false;
    try {
      const snap = await vaultLoad(key);
      await store.replace(snap, undefined);
      w = await store.read();
      endUndo();
      restored = true;
    } catch {
      // The copy is left as it is. Writes stay refused until a backup is restored or the lock is turned off,
      // because the next save would replace the only copy of the data.
    }
    lockCopyUnreadable = !restored;
    render();
    if (!restored) status(LOCK_COPY_PAUSED, true);
  } else {
    const failure = await refreshLockCopy();
    if (failure) status(lockCopyBehind(failure), true);
  }
  renderVaultSettings();
  if (idleLock) {
    idleLock.reset();
  } else {
    idleLock = new IdleLock(lockApp);
    for (const ev of ['click', 'keydown', 'pointerdown', 'scroll'])
      document.addEventListener(ev, () => idleLock?.reset(), { passive: true });
    idleLock.reset();
  }
  document.body.dataset.unlock = 'unlocked';
  announceDue();
}

function showLockError(text) {
  el('lock-error').textContent = text;
  el('lock-error').hidden = false;
}

function bindLockScreen() {
  if (lockScreenBound) return;
  lockScreenBound = true;
  // The lock is changed or removed through localStorage. A change made in another window reaches this one as a
  // storage event. This window still holds the old key, so it refuses changes until it is reloaded.
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== localStorage) return;
    if (event.key !== null && event.key !== VAULT_META_KEY) return;
    if (vaultChangedElsewhere) return;
    vaultChangedElsewhere = true;
    status(STALE_LOCK_TEXT, true);
    if (!el('lock-screen').hidden) showLockError(STALE_LOCK_TEXT);
    renderVaultSettings();
  });
  el('lock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (vaultChangedElsewhere) {
      showLockError(STALE_LOCK_TEXT);
      return;
    }
    const pass = el('lock-pass').value;
    const btn = el('lock-form').querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Unlocking…';
    try {
      const key = await vaultUnlock(pass);
      await unlockApp(key);
    } catch {
      el('lock-error').textContent = 'Wrong passphrase. Try again.';
      el('lock-error').hidden = false;
      el('lock-pass').value = '';
      el('lock-pass').focus();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Unlock';
    }
  });
  el('lock-destroy').addEventListener('click', async () => {
    if (
      !confirm(
        'This will permanently delete all FlowFinance V3 data in this browser. V2 data is not touched. Are you sure?'
      )
    )
      return;
    const button = el('lock-destroy');
    button.disabled = true;
    try {
      // The lock is removed last, so that data the browser could not delete is never left without it.
      const waiting = () => showLockError('Close other FlowFinance tabs to finish deleting.');
      await deleteDatabase(WORKSPACE_DB, waiting);
      await deleteDatabase(INBOX_DB, waiting);
      // Only this app's keys: V2, or another page of the same site, keeps its own settings here.
      for (const key of Object.keys(localStorage))
        if (key.startsWith('ff-v3-')) localStorage.removeItem(key);
      location.reload();
    } catch (err) {
      showLockError('Not everything was deleted. ' + describeError(err));
      button.disabled = false;
    }
  });
}

/** Take back a vault setup that did not finish: the SimpleFIN key is unwrapped, then the lock removed. */
async function undoVaultSetup(key) {
  if (simplefinVaultBound()) await simplefinUnbindVault(key);
  vaultDisable();
  vaultKey = null;
}

function bindVaultSetupModal() {
  el('vault-setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    // Key derivation takes a moment. A second submit during it would replace the first key.
    if (vaultSetupBusy) return;
    const pass = el('vault-pass-new').value;
    const confirm2 = el('vault-pass-confirm').value;
    if (pass !== confirm2) {
      el('vault-setup-error').textContent = 'Passphrases do not match.';
      el('vault-setup-error').hidden = false;
      return;
    }
    vaultSetupBusy = true;
    const submit = el('vault-setup-form').querySelector('button[type=submit]');
    if (submit) submit.disabled = true;
    let key = null;
    try {
      key = await vaultEnable(pass);
      vaultKey = key;
      const snap = enc_v.encode(JSON.stringify(w));
      await vaultSave(key, snap);
      // Upgrade any existing SimpleFIN credential to vault-bound storage.
      await simplefinBindVault(key);
      el('vault-setup-modal').hidden = true;
      if (idleLock) {
        idleLock.reset();
      } else {
        idleLock = new IdleLock(lockApp);
        for (const ev of ['click', 'keydown', 'pointerdown', 'scroll'])
          document.addEventListener(ev, () => idleLock?.reset(), { passive: true });
        idleLock.reset();
      }
      status('Vault lock enabled. App will lock after 15 minutes of inactivity.');
      renderVaultSettings();
      renderSimplefinSettings();
    } catch (err) {
      let message = describeError(err);
      if (key) {
        // Setup did not finish. Take the half-made lock back out so the user can start it again,
        // instead of finding a vault they cannot re-enable.
        try {
          await undoVaultSetup(key);
        } catch {
          message =
            'Setup did not finish, and the lock could not be removed automatically. Reload the page, unlock it, then use Disable vault lock in Settings.';
        }
      }
      el('vault-setup-error').textContent = message;
      el('vault-setup-error').hidden = false;
      // "Not now" may have closed the dialog while this ran. The status bar still shows the failure.
      if (el('vault-setup-modal').hidden) status(message, true);
    } finally {
      vaultSetupBusy = false;
      if (submit) submit.disabled = false;
    }
  });
  el('vault-setup-skip').addEventListener('click', () => {
    el('vault-setup-modal').hidden = true;
  });
}

function renderVaultSettings() {
  const enabled = vaultEnabled();
  el('vault-status').textContent = !enabled
    ? 'Not enabled — anyone who opens this browser can see your data.'
    : vaultChangedElsewhere
      ? STALE_LOCK_TEXT
      : lockCopyUnreadable
        ? 'Vault lock is active, but its encrypted copy could not be read, so changes are paused. Restore a backup, or use Disable vault lock to start over.'
        : 'Vault lock is active. App locks after 15 minutes of inactivity.';
  el('vault-enable-btn').hidden = enabled;
  el('vault-change-btn').hidden = !enabled;
  el('vault-disable-btn').hidden = !enabled;
  if (!enabled) el('vault-change-wrap').hidden = true;
}

function bindVaultSettings() {
  el('vault-enable-btn').addEventListener('click', () => {
    el('vault-setup-modal').hidden = false;
    el('vault-pass-new').focus();
  });
  el('vault-disable-btn').addEventListener('click', async () => {
    if (vaultChangedElsewhere) {
      status(STALE_LOCK_TEXT, true);
      return;
    }
    // A paused lock holds the only copy of the data, so the confirmation must say that it goes.
    const question = lockCopyUnreadable
      ? 'The encrypted lock copy on this device cannot be read, and it may hold your only copy of the data. Turning off the lock deletes it. Continue?'
      : 'Disable the vault lock? The app will open without a passphrase, and the encrypted copy kept for the lock will be deleted. Your data stays in this browser.';
    if (!confirm(question)) return;
    // Unwrap the SimpleFIN key first. If that fails the lock stays on, because removing it now would leave
    // the key unreadable.
    try {
      if (vaultKey) await simplefinUnbindVault(vaultKey);
    } catch (err) {
      status('The lock was not removed. ' + describeError(err), true);
      return;
    }
    vaultDisable();
    vaultKey = null;
    lockCopyUnreadable = false;
    if (idleLock) {
      idleLock.stop();
      idleLock = null;
    }
    status('Vault lock removed.');
    renderVaultSettings();
    renderSimplefinSettings();
  });
  el('vault-change-btn').addEventListener('click', () => {
    el('vault-change-wrap').hidden = false;
    el('vault-change-form').querySelector('[name=current]').focus();
  });
  el('vault-change-cancel').addEventListener('click', () => {
    el('vault-change-wrap').hidden = true;
    el('vault-change-form').reset();
  });
  el('vault-change-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    // Key derivation takes a moment. A second submit during it would repeat the change with stale values.
    if (vaultChangeBusy) return;
    if (vaultChangedElsewhere) {
      status(STALE_LOCK_TEXT, true);
      return;
    }
    const fd = new FormData(el('vault-change-form'));
    const current = fd.get('current'),
      next = fd.get('new'),
      confirm2 = fd.get('confirm');
    if (next !== confirm2) {
      status('New passphrases do not match.', true);
      return;
    }
    const problem = vaultPassphraseProblem(next);
    if (problem) {
      status(problem, true);
      return;
    }
    // Changing the passphrase rewrites the lock copy from the live ledger. That must not replace a copy
    // that could not be read.
    if (lockCopyUnreadable) {
      status(LOCK_COPY_PAUSED, true);
      return;
    }
    vaultChangeBusy = true;
    const submit = el('vault-change-form').querySelector('button[type=submit]');
    submit.disabled = true;
    try {
      let currentKey;
      try {
        currentKey = await vaultUnlock(current);
      } catch {
        status('Current passphrase is wrong.', true);
        return;
      }
      let newKey;
      try {
        // Queued behind any lock-copy write already waiting, so none of them uses the old key afterwards.
        newKey = await queueLockStep(async () => {
          const key = await vaultChangePassphrase(
            currentKey,
            next,
            enc_v.encode(JSON.stringify(w))
          );
          vaultKey = key;
          return key;
        });
      } catch (err) {
        // Nothing was changed: the old passphrase still opens the vault.
        status(describeError(err), true);
        return;
      }
      let rewrapError = null;
      try {
        // The SimpleFIN device key is wrapped with the vault key, so it moves to the new key too.
        await simplefinRewrap(currentKey, newKey);
      } catch (err) {
        rewrapError = err;
        simplefinClear();
      }
      el('vault-change-wrap').hidden = true;
      el('vault-change-form').reset();
      renderSimplefinSettings();
      status(
        rewrapError
          ? 'Passphrase changed. The SimpleFIN link could not be carried over, so it was removed: link it again in settings.'
          : 'Vault passphrase changed.',
        rewrapError !== null
      );
    } finally {
      vaultChangeBusy = false;
      submit.disabled = false;
    }
  });
}

/** Show the lock and hide the data until the passphrase is accepted. */
function showLockScreen() {
  el('lock-screen').hidden = false;
  document.querySelector('.shell').hidden = true;
  el('lock-pass').focus();
}

async function startupVault() {
  bindLockScreen();
  bindVaultSetupModal();
  // While locked, nothing is announced: a notification would show what the lock hides. Unlocking runs the check.
  if (vaultEnabled()) showLockScreen();
  else announceDue();
}

function renderNotifySettings() {
  const btn = el('notify-enable-btn');
  const status = el('notify-status');
  if (!notificationsSupported()) {
    status.textContent = 'Notifications are not supported in this browser.';
    btn.hidden = true;
    return;
  }
  if (notificationsGranted()) {
    status.textContent =
      'Notifications are enabled — budget alerts and upcoming bills will appear as browser notifications.';
    btn.textContent = 'Send a test notification';
    btn.hidden = false;
  } else if (Notification.permission === 'denied') {
    status.textContent =
      'Notifications are blocked. Allow them in your browser site settings, then reload.';
    btn.hidden = true;
  } else {
    status.textContent =
      'Get browser notifications for budget overruns and upcoming recurring bills.';
    btn.textContent = 'Enable notifications';
    btn.hidden = false;
  }
}

function bindNotifySettings() {
  const btn = el('notify-enable-btn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    if (notificationsGranted()) {
      // Test notification
      const { notify } = await import('./notify.js');
      const shown = await notify('FlowFinance', {
        body: 'Notifications are working!',
        tag: 'ff-test',
      });
      if (!shown)
        el('notify-status').textContent =
          'This browser did not accept the test notification. Reload the page and try again.';
      return;
    }
    const granted = await requestNotificationPermission();
    renderNotifySettings();
    if (granted) announceDue();
  });
}

function renderSimplefinSettings() {
  const wrap = el('simplefin-settings');
  if (!wrap) return;
  const connected = simplefinStored();
  const vaultActive = !!vaultKey;
  const vaultWarning = el('simplefin-vault-warn');
  if (vaultWarning) {
    // Warn when storing a live bank credential without vault lock active.
    vaultWarning.hidden = vaultActive || !connected || simplefinVaultBound();
  }
  el('simplefin-status').textContent = connected
    ? simplefinVaultBound()
      ? 'Connected · vault-locked — your credential is encrypted and requires vault unlock.'
      : 'Connected — your bank accounts sync via SimpleFIN Bridge.'
    : 'Not connected. Paste a setup token from simplefin.org to link your bank accounts.';
  el('simplefin-token-wrap').hidden = connected;
  el('simplefin-sync-wrap').hidden = !connected;
  el('simplefin-disconnect-btn').hidden = !connected;
}

/** The status line after a SimpleFIN write, by what it changed. */
function simplefinWriteLabel(plan) {
  if (plan.entries.length) return 'SimpleFIN transactions imported.';
  if (plan.adopt.length) return 'SimpleFIN transactions matched.';
  if (plan.pairs.length) return 'SimpleFIN transfers matched.';
  return plan.links.length === 1 ? 'SimpleFIN account linked.' : 'SimpleFIN accounts linked.';
}

/** One plain sentence per outcome, so nothing is hidden behind "up to date". */
function describeSimplefinSync(plan, errors) {
  const n = plan.entries.length;
  const parts = [
    n ? `Imported ${n} new transaction${n === 1 ? '' : 's'}.` : 'No new transactions.',
  ];
  if (plan.duplicate) parts.push(`${plan.duplicate} already in your ledger.`);
  // A hand entry that a bank row adopts is linked to it. Any other match is an entry that already had its own source
  // id, such as a file import: it is recognised, not linked, so it is not added again.
  const adopted = plan.adopt.length;
  if (adopted) {
    const one = adopted === 1;
    parts.push(
      `${adopted} ${one ? 'transaction' : 'transactions'} you entered by hand ${one ? 'matches' : 'match'} the bank and ${one ? 'was' : 'were'} linked, not added again.`
    );
  }
  const recognised = plan.matched - adopted;
  if (recognised) {
    const one = recognised === 1;
    parts.push(
      `${recognised} ${one ? 'transaction' : 'transactions'} already in your ledger ${one ? 'matches' : 'match'} the bank and ${one ? 'was' : 'were'} not added again.`
    );
  }
  if (plan.lookalikes.length) {
    const pairs = plan.lookalikes.slice(0, 3).map((l) => `“${l.bank}” and “${l.hand}”`);
    const more = plan.lookalikes.length - pairs.length;
    parts.push(
      `Check ${pairs.join(', ')}${more ? ` and ${more} more` : ''}: the bank sent an amount you already entered by hand under another name. If they are the same purchase, delete one.`
    );
  }
  if (plan.removed) {
    const one = plan.removed === 1;
    parts.push(
      `${plan.removed} ${one ? 'transaction' : 'transactions'} you deleted earlier ${one ? 'was' : 'were'} not imported again.`
    );
  }
  if (plan.pending) {
    const one = plan.pending === 1;
    parts.push(
      `${plan.pending} pending ${one ? 'transaction' : 'transactions'} will import ${one ? 'once it posts' : 'once they post'}.`
    );
  }
  if (plan.invalid)
    parts.push(`${plan.invalid} skipped (${plan.reasons.join('; ') || 'not storable'}).`);
  if (plan.links.length)
    parts.push(
      `Linked by name: ${listNames(plan.links.map((l) => l.name))}. Later syncs match each bank account by its ID.`
    );
  if (plan.duplicateIds.length)
    parts.push(
      `Skipped, because two or more bank accounts in this reply share one ID, so their rows were not imported: ${listNames(plan.duplicateIds)}.`
    );
  if (plan.unreportedCurrency.length)
    parts.push(
      `Linked, but the bank reported no currency, so nothing was imported for: ${listNames(plan.unreportedCurrency)}.`
    );
  if (plan.missingDetails.length)
    parts.push(
      `Not linked, because a bank account is missing a name or currency, or has an ID that cannot be stored: ${listNames(plan.missingDetails)}.`
    );
  if (plan.unlinked.length)
    parts.push(
      `Not linked, because no active account has the same name and currency: ${listNames(plan.unlinked)}.`
    );
  if (plan.linkedElsewhere.length)
    parts.push(
      `Not linked, because the local account with that name and currency is already linked to a bank account: ${listNames(plan.linkedElsewhere)}.`
    );
  if (plan.archivedIds.length)
    parts.push(
      `Not linked, because its bank account ID belongs to an archived account: ${listNames(plan.archivedIds)}.`
    );
  if (plan.staleLinks.length)
    parts.push(
      `Linked accounts whose bank account is not in this reply, so nothing was imported for them: ${listNames(plan.staleLinks)}. Their links stay, because this version cannot remove a bank link.`
    );
  if (plan.currencyChanged.length)
    parts.push(
      `Skipped, because the bank account's currency no longer matches its linked account: ${listNames(plan.currencyChanged)}.`
    );
  if (plan.orphanRows)
    parts.push(
      `${plan.orphanRows} SimpleFIN ${plan.orphanRows === 1 ? 'transaction is' : 'transactions are'} in local accounts this sync did not import into.`
    );
  if (plan.bankAmbiguous.length)
    parts.push(
      `Skipped, because more than one bank account has the same name and currency: ${listNames(plan.bankAmbiguous)}.`
    );
  if (plan.ambiguous.length)
    parts.push(`Skipped, because more than one account matches: ${listNames(plan.ambiguous)}.`);
  const transfers = plan.pairs.length;
  if (transfers)
    parts.push(
      `${transfers} ${transfers === 1 ? 'transfer between your accounts was' : 'transfers between your accounts were'} matched, so ${transfers === 1 ? 'it is' : 'they are'} not counted as income or spending. Unlink a wrong match under Import, in Transfer matches.`
    );
  if (plan.ambiguousPairs) {
    const one = plan.ambiguousPairs === 1;
    parts.push(
      `${plan.ambiguousPairs} ${one ? 'transaction from this sync could be a transfer' : 'transactions from this sync could be transfers'}, but ${one ? 'it is' : 'they are'} not matched automatically, so ${one ? 'it stays' : 'they stay'} income or spending. Review ${one ? 'it' : 'them'} under Import, in Possible internal transfers. That list leaves out split and tax-reviewed rows, and expenses that have a refund.`
    );
  } else {
    // Said only when nothing from this sync is ambiguous: beside an ambiguous row it reads as a contradiction.
    const paired = new Set(plan.pairs.flatMap((p) => [p.outId, p.inId]));
    if (plan.entries.some((e) => e.kind === 'income' && !paired.has(e.id)))
      parts.push('Money in that matches no transfer is counted as income.');
  }
  parts.push(`Requests cover the last ${SIMPLEFIN_WINDOW_DAYS} days.`);
  if (errors.length) {
    const first = errors[0];
    parts.push(`SimpleFIN reported: ${first}${/[.!?]$/.test(first) ? '' : '.'}`);
    if (errors.length > 1) parts.push(`${errors.length - 1} more reported.`);
  }
  return parts.join(' ');
}
function listNames(names) {
  const shown = names.slice(0, 3).join(', ');
  return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
}

function bindSimplefinSettings() {
  const wrap = el('simplefin-settings');
  if (!wrap) return;

  // Claim token
  el('simplefin-claim-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = new FormData(e.target).get('token')?.toString().trim() ?? '';
    if (!token) return;
    el('simplefin-claim-error').textContent = '';
    el('simplefin-claim-btn').disabled = true;
    try {
      const accessUrl = await simplefinClaim(token);
      await simplefinSetUrl(accessUrl, vaultKey);
      e.target.reset();
      renderSimplefinSettings();
    } catch (err) {
      el('simplefin-claim-error').textContent = err.message;
    } finally {
      el('simplefin-claim-btn').disabled = false;
    }
  });

  // Sync now: one bridge request, then one ledger write. Nothing is guessed. A bank account that does
  // not match exactly one local account is reported, and a bad row is counted, not imported.
  el('simplefin-sync-btn')?.addEventListener('click', async () => {
    const btn = el('simplefin-sync-btn');
    const out = el('simplefin-sync-status');
    btn.disabled = true;
    out.textContent = 'Syncing…';
    try {
      const accessUrl = await simplefinGetUrl(vaultKey);
      if (!accessUrl) throw new Error('No access URL stored.');
      const since = new Date(Date.now() - SIMPLEFIN_WINDOW_DAYS * 86400000)
        .toISOString()
        .slice(0, 10);
      const sync = await simplefinSync(accessUrl, since);
      // One batch id per sync: the Imports list shows it, and Roll back removes only this sync's rows.
      const batchId = simplefinBatchId();
      let report = planSimplefinImport(w, sync, { batchId });
      if (
        report.entries.length ||
        report.adopt.length ||
        report.links.length ||
        report.pairs.length
      ) {
        // Plan again against the stored workspace, so the duplicate check sees the latest entries. The plan
        // is written in the same transaction: new rows, bank links, adopted hand entries and matched transfers.
        await mutate((ws) => {
          report = planSimplefinImport(ws, sync, { batchId });
          applySimplefinPlan(ws, report);
        }, simplefinWriteLabel(report));
      }
      out.textContent = describeSimplefinSync(report, sync.errors);
    } catch (err) {
      out.textContent = 'Sync failed: ' + describeError(err);
    } finally {
      btn.disabled = false;
    }
  });

  // Disconnect
  el('simplefin-disconnect-btn')?.addEventListener('click', () => {
    if (!confirm('Disconnect SimpleFIN? Existing imported transactions are kept.')) return;
    simplefinClear();
    renderSimplefinSettings();
  });
}

async function init() {
  store = await WorkspaceStore.open();
  store.guard = assertLockCopyWritable;
  w = await store.read();
  for (const s of document.querySelectorAll('.currency'))
    for (const c of Object.keys(CURRENCIES)) {
      const o = make('option', c);
      o.value = c;
      s.append(o);
    }
  // Optional dates start blank. They are never prefilled-then-cleared: WebKit marks a date input whose
  // value is set and then programmatically emptied as invalid, which silently blocks the form submit.
  const blankDates = new Set([
    el('decision-asof'),
    el('schedule-form').querySelector('[name=end]'),
    el('market-offer').elements.namedItem('expires'),
    ...['coverageFrom', 'coverageTo'].map((n) => el('import-form').elements.namedItem(n)),
  ]);
  for (const d of document.querySelectorAll('input[type=date]'))
    if (!blankDates.has(d)) d.value = localDay();
  el('forecast-to').value = shiftDay(localDay(), 30);
  el('forecast-to').min = localDay();
  el('forecast-to').max = shiftDay(localDay(), 3660);
  for (const m of document.querySelectorAll('input[type=month]')) m.value = localDay().slice(0, 7);
  for (const n of document.querySelectorAll('nav button')) {
    addNavIcon(n);
    n.addEventListener('click', () => {
      status('');
      navigate(n.dataset.page);
    });
  }
  for (const b of document.querySelectorAll('[data-go]'))
    b.addEventListener('click', () => {
      navigate(b.dataset.go);
      if (b.dataset.open) {
        if (b.dataset.open === 'entry-editor' && !w.accounts.some((a) => !a.archived)) {
          navigate('accounts');
          openEditor('account-editor');
          status('Add an account before recording a transaction.');
        } else openEditor(b.dataset.open);
      }
    });
  for (const b of document.querySelectorAll('[data-toggle]'))
    b.addEventListener('click', () => openEditor(b.dataset.toggle));
  bindPlanning();
  bindInvestments();
  bindIntelligence();
  bindDecisions();
  bindAnnual();
  bindTax();
  bindCredit();
  bindCreditArchive();
  bindOpportunities();
  quickAdd = bindQuickAdd({
    workspace: () => w,
    masked: () => masked,
    today: localDay,
    money,
    category,
    status,
    run,
    save: (entry, message) => mutate((x) => record(x, entry), message),
    openBudget: () => navigate('budget'),
    openTransfer(move) {
      navigate('transactions');
      const form = el('transfer-form').elements;
      for (const [name, v] of Object.entries(move))
        if (v !== undefined) form.namedItem(name).value = v;
      openEditor('transfer-editor');
    },
  });
  el('theme').addEventListener('click', () => {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('ff-v3-theme', root.dataset.theme);
  });
  el('privacy').addEventListener('click', () => {
    masked = !masked;
    if (masked) lockCredit();
    el('privacy').setAttribute('aria-pressed', String(masked));
    el('privacy').textContent = masked ? 'Show amounts' : 'Hide amounts';
    render();
  });
  for (const id of [
    'report-month',
    'all-time',
    'invest-in-nw',
    'budget-month',
    'chart-currency',
    'forecast-to',
  ])
    el(id).addEventListener('change', render);
  // Coalesce bursts of keystrokes into one list render per frame.
  let searchFrame = 0;
  el('search').addEventListener('input', () => {
    entryPage = 0;
    cancelAnimationFrame(searchFrame);
    searchFrame = requestAnimationFrame(renderEntries);
  });
  for (const id of ['filter-account', 'filter-status'])
    el(id).addEventListener('change', () => {
      entryPage = 0;
      renderEntries();
    });
  bindForm('account-form', async (f, form) => {
    const kind = value(f, 'kind'),
      c = value(f, 'currency');
    let openingMinor = minor(value(f, 'opening'), c);
    if (liability(kind)) openingMinor = -Math.abs(openingMinor);
    await mutate(
      (x) => createAccount(x, { name: value(f, 'name').trim(), kind, currency: c, openingMinor }),
      'Account created.'
    );
    form.reset();
    el('account-editor').open = false;
  });
  bindForm('entry-form', async (f, form) => {
    const current = editing && w.entries.find((e) => e.id === editing),
      a = account(w, value(f, 'accountId') || current?.accountId),
      kind = value(f, 'kind');
    const lines = value(f, 'splits').trim();
    const splits = lines
      ? lines.split('\n').map((l) => {
          const i = l.lastIndexOf(',');
          assert(i > 0, 'Use category, amount for each split');
          return {
            category: category(l.slice(0, i)),
            amountMinor: minor(l.slice(i + 1), a.currency),
          };
        })
      : undefined;
    const input = {
      accountId: a.id,
      kind,
      date: value(f, 'date'),
      description: value(f, 'description').trim(),
      amountMinor: minor(value(f, 'amount'), a.currency),
      category: category(value(f, 'category')),
      note: value(f, 'note'),
      ...(splits ? { splits } : {}),
    };
    if (editing) {
      assert(current, 'This transaction no longer exists. Nothing was changed.');
      const id = editing;
      await mutate((x) => updateEntry(x, id, input), 'Transaction updated.');
      endEdit();
    } else {
      await mutate((x) => record(x, input), 'Transaction saved.');
      for (const name of ['description', 'amount', 'splits', 'note']) {
        const field = form.elements.namedItem(name);
        field.value = '';
      }
      form.elements.namedItem('category').value = 'Uncategorized';
    }
    el('entry-editor').open = false;
  });
  el('cancel-edit').addEventListener('click', () => {
    endEdit();
    el('entry-editor').open = false;
    status('Edit cancelled. Nothing was changed.');
  });
  bindForm('transfer-form', async (f, form) => {
    const from = value(f, 'from');
    await mutate(
      (x) =>
        transfer(x, {
          from,
          to: value(f, 'to'),
          date: value(f, 'date'),
          description: value(f, 'description').trim(),
          amountMinor: minor(value(f, 'amount'), account(w, from).currency),
        }),
      'Transfer saved atomically.'
    );
    form.elements.namedItem('amount').value = '';
    el('transfer-editor').open = false;
  });
  el('undo').addEventListener(
    'click',
    () =>
      void run(async () => {
        const rows = undo;
        await mutate((x) => restoreEntries(x, rows), 'Deletion undone.');
        undo = [];
        render();
      })
  );
  bindForm('budget-form', async (f) => {
    const c = value(f, 'currency');
    await mutate(
      (x) =>
        setBudget(x, {
          month: value(f, 'month'),
          currency: c,
          category: category(value(f, 'category')),
          limitMinor: minor(value(f, 'limit'), c),
        }),
      'Budget saved.'
    );
    el('budget-month').value = value(f, 'month');
    render();
  });
  const intakeForm = el('import-form');
  for (const [profile, label] of SIGNATURES)
    intakeForm.elements.namedItem('profile').append(new Option(label, profile));
  el('coverage-year').value = String(new Date().getFullYear());
  el('coverage-year').addEventListener('change', renderStatementRegistry);
  // A required column field that is empty must be reachable: open the folded section so the browser can point at it.
  intakeForm.addEventListener(
    'invalid',
    () => {
      el('import-columns').open = true;
    },
    true
  );
  const applyMapping = (mapping) => {
    for (const name of [
      'date',
      'description',
      'amount',
      'debit',
      'credit',
      'direction',
      'category',
      'sourceId',
      'dateFormat',
      'positive',
    ])
      intakeForm.elements.namedItem(name).value = mapping[name] ?? '';
  };
  const fileAndFormat = (f) => {
    const file = f.get('file');
    assert(file instanceof File && file.size > 0, 'Choose a statement file');
    assert(
      file.size <= (/\.(pdf|png|jpe?g|webp)$/i.test(file.name) ? 20_000_000 : 5_000_000),
      /\.(pdf|png|jpe?g|webp)$/i.test(file.name)
        ? 'PDF and image statements must be under 20 MB'
        : 'CSV, TSV, Excel, OFX and QFX files must be under 5 MB'
    );
    return { file, delimiter: file.name.toLowerCase().endsWith('.tsv') ? '\t' : ',' };
  };
  el('inbox-choose').addEventListener(
    'click',
    () =>
      void run(async () => {
        let handle;
        try {
          handle = await globalThis.showDirectoryPicker({ id: 'flowfinance-inbox', mode: 'read' });
        } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') return;
          throw e;
        }
        inbox.folder = handle;
        const kept = await saveFolder(handle);
        const n = await scanFolder(true);
        status(
          `Statement inbox set to “${handle.name}”. ${n ?? 0} new ${n === 1 ? 'file' : 'files'} found.${kept ? '' : ' This browser will ask for the folder again next time.'}`
        );
      }, el('inbox-choose'))
  );
  el('inbox-scan').addEventListener(
    'click',
    () =>
      void run(async () => {
        const n = await scanFolder(true);
        if (n !== undefined)
          status(
            n
              ? `${n} new ${n === 1 ? 'statement' : 'statements'} in your inbox.`
              : 'No new statements in your inbox.'
          );
      }, el('inbox-scan'))
  );
  el('inbox-forget').addEventListener(
    'click',
    () =>
      void run(async () => {
        await forgetFolder();
        inbox = {
          folder: undefined,
          files: [],
          source: undefined,
          scanning: false,
          plannedFor: undefined,
        };
        refreshInbox();
        status('Statement inbox folder forgotten. Nothing in the folder was changed.');
      })
  );
  el('inbox-files').addEventListener(
    'change',
    (ev) =>
      void run(async () => {
        const input = ev.target;
        const n = await scanInbox([...input.files], 'picked');
        input.value = '';
        status(
          n
            ? `${n} new ${n === 1 ? 'statement' : 'statements'} to review.`
            : 'Those files have all been imported already.'
        );
      })
  );
  void (async () => {
    inbox.folder = await loadFolder();
    if (!inbox.folder) return;
    const n = await scanFolder(false).catch(() => undefined);
    if (n) status(`${count(n, 'new statement')} waiting in your inbox.`);
  })();
  // Drop a statement anywhere: one file opens in the import form, several are listed in the inbox.
  // Without this the browser would open a dropped file in place of FlowFinance.
  const overlay = el('drop-overlay');
  let dragTimer;
  // dragover repeats while a file is over the window; when it stops, the drag has left or ended. This cannot
  // get stuck the way counting enter/leave pairs can when the page re-renders under the pointer.
  const showOverlay = () => {
    overlay.hidden = currentPage === 'credit';
    clearTimeout(dragTimer);
    dragTimer = setTimeout(() => {
      overlay.hidden = true;
    }, 700);
  };
  const carriesFiles = (ev) => !!ev.dataTransfer && [...ev.dataTransfer.types].includes('Files');
  const ownInput = (ev) => ev.target instanceof HTMLInputElement && ev.target.type === 'file'; // file fields keep their normal behaviour
  const takeFiles = async (files) => {
    if (!files.length) return;
    assert(
      w.accounts.some((a) => !a.archived),
      'Add an account first, then drop your statement again.'
    );
    const usable = files.filter((f) =>
      /\.(csv|tsv|xlsx|ofx|qfx|pdf|png|jpe?g|webp)$/i.test(f.name)
    );
    assert(
      usable.length,
      `FlowFinance imports CSV, TSV, Excel (.xlsx), OFX, QFX, PDF and image statements. ${files.length === 1 ? `“${files[0].name}” is` : 'Those files are'} not one of those.`
    );
    navigate('imports');
    if (usable.length === 1) {
      loadIntoImport(usable[0]);
      return;
    }
    await scanInbox(usable, 'picked');
    const waiting = inbox.files.filter(
      (x) => !liveBatch(w, x.hash) && x.status !== 'too-large' && x.status !== 'empty'
    ).length;
    el('inbox-card').scrollIntoView({ block: 'start' });
    status(
      `${count(inbox.files.length, 'statement')} listed in your inbox, ${waiting} not imported yet.${inbox.files.length < usable.length ? ' Images are imported one at a time: drop them singly.' : ''}`
    );
  };
  window.addEventListener('dragenter', (ev) => {
    if (carriesFiles(ev)) showOverlay();
  });
  window.addEventListener('dragover', (ev) => {
    if (!carriesFiles(ev)) return;
    showOverlay();
    if (ownInput(ev)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = currentPage === 'credit' ? 'none' : 'copy';
  });
  window.addEventListener('dragleave', (ev) => {
    if (!ev.relatedTarget) {
      clearTimeout(dragTimer);
      overlay.hidden = true;
    }
  });
  window.addEventListener('drop', (ev) => {
    clearTimeout(dragTimer);
    overlay.hidden = true;
    if (!carriesFiles(ev) || ownInput(ev)) return;
    ev.preventDefault();
    if (currentPage !== 'credit') void run(() => takeFiles([...ev.dataTransfer.files]));
  });
  el('detect-columns').addEventListener(
    'click',
    () =>
      void run(async () => {
        const f = new FormData(intakeForm),
          { file } = fileAndFormat(f);
        if (isOFXFile(file.name, new Uint8Array(await file.slice(0, 4096).arrayBuffer()))) {
          status('OFX and QFX files need no column mapping. Select Preview import.');
          return;
        }
        if (
          isPDF(file.name, new Uint8Array(await file.slice(0, 8).arrayBuffer())) ||
          isImage(file.name, file.type)
        ) {
          status('PDF and image statements need no column mapping. Select Preview import.');
          return;
        }
        const table = await statementTable(new Uint8Array(await file.arrayBuffer()), file.name),
          rows = readStatement(table.text, table.delimiter);
        assert(rows[0], 'File has no header');
        const mapping = detectMapping(rows[0], value(f, 'profile'));
        preview = undefined;
        intake = undefined;
        chosen.clear();
        renderPreview();
        applyMapping(mapping);
        status(
          'Columns suggested. Verify mapping, sign convention and date format before preview.'
        );
      })
  );
  // Picking a file (directly or from the statement inbox) reads its header row and fills in the preset and columns.
  // Nothing is imported: the user still checks the form and the preview.
  intakeForm.elements.namedItem('file').addEventListener(
    'change',
    () =>
      void run(async () => {
        const auto = autoPreview;
        autoPreview = false;
        const file = intakeForm.elements.namedItem('file').files?.[0];
        if (!file || file.size === 0 || file.size > 20_000_000) return;
        // Files like this one went to a particular account before: preselect it, and say why.
        const remember = (extra = {}) => {
          const hit = suggestAccount(w, { fileName: file.name, ...extra });
          if (!hit) return '';
          intakeForm.elements.namedItem('accountId').value = hit.accountId;
          return ` Destination set to “${account(w, hit.accountId).name}”, where ${hit.reason === 'account-number' ? "this bank account's statements" : 'files with this name'} went before.`;
        };
        // The column fields fold away when there is nothing in them to check: a recognised bank layout,
        // or a format that needs no mapping. A best-effort guess stays open for the user to verify.
        const columns = (open, note) => {
          el('import-columns').open = open;
          el('import-columns-note').textContent = note;
        };
        const finish = (message, remembered, certain = true) => {
          status(message + remembered);
          if (auto && remembered && certain) intakeForm.requestSubmit();
        };
        const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
        if (isPDF(file.name, head) || isImage(file.name, file.type)) {
          const remembered = remember();
          columns(
            false,
            '· not needed for PDFs and images (Date format still sets day/month order)'
          );
          finish(
            `${file.name}: ${isPDF(file.name, head) ? 'PDF' : 'image'} statement. No column mapping needed; it is read on this device when you select Preview import. ${remembered ? 'If' : 'Check the destination account and, if'} the dates have no year, enter the statement start and end.`,
            remembered
          );
          return;
        }
        if (isOFXFile(file.name, new Uint8Array(await file.slice(0, 4096).arrayBuffer()))) {
          let remembered = '';
          try {
            const ofx = parseOFX(decodeOFX(new Uint8Array(await file.arrayBuffer())));
            remembered = remember({ sourceAccount: ofx.account, currency: ofx.currency });
          } catch {
            /* Preview import reports what is wrong with the file */
          }
          columns(false, '· not needed for OFX/QFX');
          finish(
            `${file.name}: OFX/QFX statement detected. No column mapping needed; ${remembered ? 'select Preview import.' : 'check the destination account, then select Preview import.'}`,
            remembered
          );
          return;
        }
        // The account first: a column layout is only reused for the account it was confirmed for.
        const destination = remember();
        let s;
        try {
          const table = await statementTable(new Uint8Array(await file.arrayBuffer()), file.name);
          s = suggestImport(
            readStatement(table.text, table.delimiter),
            w,
            destination ? intakeForm.elements.namedItem('accountId').value : undefined
          );
        } catch (e) {
          if (
            /\.xlsx?$/i.test(file.name) &&
            !/No matching column/.test(e instanceof Error ? e.message : '')
          ) {
            status(`${file.name}: ${describeError(e)}`, true);
            return;
          }
          columns(true, '· fill these in');
          status(
            `${file.name}: could not recognise the columns automatically. Fill in the column names below.`
          );
          return;
        }
        intakeForm.elements.namedItem('profile').value = s.profile;
        applyMapping(s.mapping);
        if (s.remembered) {
          columns(false, '· same as your last import of this layout');
          finish(
            `${file.name}: same layout as a file you imported before. Columns and date format filled in from that import; select Preview import.`,
            destination
          );
          return;
        }
        columns(
          !(s.label && s.datesCertain),
          s.label && s.datesCertain
            ? `· filled in for ${s.label}`
            : '· filled in automatically; please check'
        );
        const dates = s.datesCertain
          ? ''
          : ` Dates could be month-first or day-first; check Date format (set to ${s.mapping.dateFormat === 'dmy' ? 'DD/MM/YYYY' : s.mapping.dateFormat === 'iso' ? 'YYYY-MM-DD' : 'MM/DD/YYYY'}).`;
        const trades =
          s.profile === 'robinhood' || s.profile === 'schwab-brokerage'
            ? ' Buys and sells will be listed but not selected, because they are not spending or income.'
            : '';
        finish(
          `${file.name}: ${s.label ? `looks like a ${s.label} export` : 'columns recognised'}. Preset, columns and date format filled in; check them, then select Preview import.${dates}${trades}`,
          destination,
          s.datesCertain
        );
      })
  );
  intakeForm.addEventListener('change', () => {
    preview = undefined;
    intake = undefined;
    chosen.clear();
    renderPreview();
  });
  bindForm('import-form', async (f) => {
    const { file, delimiter } = fileAndFormat(f);
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (isPDF(file.name, head) || isImage(file.name, file.type)) {
      const from = value(f, 'coverageFrom'),
        to = value(f, 'coverageTo');
      assert(!!from === !!to, 'Enter both statement dates or neither');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let extracted;
      try {
        extracted = isPDF(file.name, head)
          ? await readPDF(bytes, (m) => status(m))
          : await readImage(file, (m) => status(m));
      } finally {
        void releaseOcr();
      }
      intake = await prepareDocument(
        w,
        bytes,
        file.name,
        value(f, 'accountId'),
        extracted,
        from ? { from, to } : undefined,
        f.has('coverageConfirmed'),
        value(f, 'dateFormat') === 'dmy' ? 'dmy' : 'mdy'
      );
      if (f.has('learnCategories'))
        intake = {
          ...intake,
          preview: { ...intake.preview, rows: suggestCategories(w, intake.preview.rows) },
        };
      preview = intake.preview;
      previewPage = 0;
      chosen = new Set(preview.rows.filter((r) => isReady(r)).map((r) => r.line));
      renderPreview();
      status(
        `${preview.rows.length} rows reviewed from ${file.name}. Check every row, then select the ones you want to import.`
      );
      return;
    }
    const mapping = {
      date: value(f, 'date'),
      description: value(f, 'description'),
      amount: value(f, 'amount'),
      debit: value(f, 'debit') || undefined,
      credit: value(f, 'credit') || undefined,
      direction: value(f, 'direction') || undefined,
      category: value(f, 'category') || undefined,
      sourceId: value(f, 'sourceId') || undefined,
      dateFormat: value(f, 'dateFormat'),
      positive: value(f, 'positive'),
    };
    const from = value(f, 'coverageFrom'),
      to = value(f, 'coverageTo');
    assert(!!from === !!to, 'Enter both statement dates or neither');
    intake = await prepareStatement(
      w,
      new Uint8Array(await file.arrayBuffer()),
      file.name,
      value(f, 'profile'),
      value(f, 'accountId'),
      mapping,
      from ? { from, to } : undefined,
      f.has('coverageConfirmed'),
      delimiter
    );
    if (f.has('learnCategories'))
      intake = {
        ...intake,
        preview: { ...intake.preview, rows: suggestCategories(w, intake.preview.rows) },
      };
    preview = intake.preview;
    previewPage = 0;
    chosen = new Set(preview.rows.filter((r) => isReady(r)).map((r) => r.line));
    renderPreview();
    status(`${preview.rows.length} rows reviewed. Select the rows you want to import.`);
  });
  el('commit-import').addEventListener(
    'click',
    () =>
      void run(async () => {
        assert(intake, 'Preview missing');
        const p = intake,
          selected = [...chosen];
        const byHandRows = p.preview.rows.filter(
          (r) => r.duplicateReason === 'by-hand' && !r.hand.tied
        ).length;
        const batch = await mutate(
          (x) => commitStatement(x, p, selected),
          selected.length || !byHandRows
            ? `${selected.length} rows imported.`
            : `Nothing new to import. ${byHandNote(byHandRows)}`
        );
        if (batch.trades)
          status(
            `${selected.length} rows imported. ${count(batch.tradesAdded, 'buy or sell', 'buys and sells')} recorded on Investments${batch.tradesAdded < batch.trades ? `; ${batch.trades - batch.tradesAdded} already there` : ''}.`
          );
      }, el('commit-import')).finally(() => renderPreview())
  );
  bindForm('migration-form', async (f) => {
    assert(
      isPristine(w),
      'Migration requires an empty V3 workspace including no ancillary records'
    );
    const file = f.get('file');
    assert(
      file instanceof File && file.size <= 20_000_000,
      'Choose a legacy JSON export under 20 MB'
    );
    const revision = w.revision;
    const data = migrateLegacy(await file.text(), {
      currency: value(f, 'currency'),
      balanceMode: value(f, 'balanceMode'),
    });
    migration = { data, revision };
    renderMigration();
    status('Review the migrated balances and limitations before importing.');
  });
  el('commit-migration').addEventListener(
    'click',
    () =>
      void run(async () => {
        assert(migration, 'Migration preview missing');
        assert(
          isPristine(w),
          'Migration requires an empty V3 workspace including no ancillary records'
        );
        if (
          !confirm(
            'Import these core records into the separate V3 database? Keep the original export.'
          )
        )
          return;
        assertLockCopyWritable();
        w = await replaceLedgerUnderLock(migration.data.snapshot, migration.revision);
        migration = undefined;
        preview = undefined;
        intake = undefined;
        undo = [];
        render();
        status('Legacy core records imported. Verify balances before use.');
      })
  );
  bindForm('backup-form', async (f) => {
    const text = await encryptBackup(await store.read(), value(f, 'pass'));
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' })),
      link = make('a');
    link.href = url;
    link.download = 'flowfinance-v3-backup.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status('Encrypted backup created.');
  });
  bindForm('restore-form', async (f) => {
    const file = f.get('file');
    assert(file instanceof File && file.size <= 28_000_000, 'Select a supported backup');
    const revision = w.revision;
    const data = await decryptBackup(await file.text(), value(f, 'pass'));
    if (
      !confirm(
        `Replace this V3 workspace with ${data.accounts.length} accounts and ${data.entries.length} entries, including replacing the credit vault?`
      )
    )
      return;
    lockCredit();
    // The restored ledger, even an empty one, replaces the lock copy first. Otherwise a later unlock could bring
    // back data the backup removed, and if the copy cannot be written the ledger is left as it was.
    w = await replaceLedgerUnderLock(data, revision);
    preview = undefined;
    intake = undefined;
    migration = undefined;
    pendingDecision = undefined;
    undo = [];
    el('undo').disabled = true;
    render();
    status('Backup authenticated and restored.');
  });
  const resetForm = el('reset-workspace');
  resetForm.hidden = document.body.dataset.preview === 'true';
  bindForm('reset-workspace', async (f) => {
    assert(
      document.body.dataset.preview !== 'true',
      'Reset is available only in the persistent application'
    );
    assert(value(f, 'confirm') === 'DELETE ALL', 'Type DELETE ALL to confirm');
    const revision = w.revision;
    if (
      !confirm(
        'Permanently remove all active V3 financial records, credit vault, tax history and decision receipts from this browser? Keep an encrypted backup first.'
      )
    )
      return;
    lockCredit();
    await store.reset(value(f, 'confirm'), revision);
    await deleteDatabase(INBOX_DB, () =>
      status('Close other FlowFinance tabs to finish deleting.', true)
    );
    // The lock copy and the SimpleFIN link describe the deleted data. Remove them too, or the next
    // unlock would restore the deleted workspace from the lock copy.
    vaultClearSnapshot();
    simplefinClear();
    allowService(false); // whoever uses this browser next is asked before their voice goes anywhere
    // Discard in-memory drafts and caches; no V2 database or downloaded file is touched.
    location.reload();
  });
  if (document.body.dataset.preview !== 'true') {
    let refreshing = false;
    const refresh = async () => {
      if (document.hidden || refreshing) return;
      refreshing = true;
      try {
        const latest = await store.read();
        if (latest.revision > w.revision) {
          discardStaleDrafts(latest);
          render();
          status('Workspace changed in another tab. Unsaved previews and undo were cleared.');
        }
      } catch (e) {
        status('Workspace refresh failed: ' + String(e), true);
      } finally {
        refreshing = false;
      }
    };
    window.addEventListener('focus', () => void refresh());
    document.addEventListener('visibilitychange', () => void refresh());
  }
  el('demo').addEventListener(
    'click',
    () =>
      void run(async () => {
        assert(isPristine(w), 'Sample requires empty workspace including no ancillary records');
        await mutate((x) => {
          assert(isPristine(x), 'Workspace is not empty');
          loadDemo(x, localDay());
        }, 'Synthetic sample workspace loaded.');
      })
  );
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}
const shiftDay = (d, n) =>
  new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
function navigate(page) {
  if (page !== 'credit') lockCredit();
  if (page !== 'overview') quickAdd?.leave();
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.page === page) {
      b.setAttribute('aria-current', 'page');
      // On a phone the tabs scroll sideways: bring the open page's tab into view.
      b.scrollIntoView({ block: 'nearest', inline: 'center' });
      el('heading').textContent = b.textContent?.trim() ?? page;
    } else b.removeAttribute('aria-current');
  }
  for (const p of document.querySelectorAll('.page')) p.hidden = p.id !== page;
  currentPage = page;
  for (const s of sections)
    if (s[0] === page && (page === 'tax' || page === 'credit' || page === 'opportunities'))
      dirty.add(s);
  flush();
  window.scrollTo(0, 0);
}
function openEditor(id) {
  if (id === 'entry-editor' && editing) endEdit();
  const d = el(id);
  d.open = true;
  d.querySelector('input,select')?.focus();
}
const svgNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}) {
  const e = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}
function addNavIcon(b) {
  const paths = {
    data: 'M12 3l8 3v6c0 4.5-3.4 7.6-8 9-4.6-1.4-8-4.5-8-9V6z M9 12l2 2 4-4',
    investments: 'M4 19h16 M6 15l4-5 4 3 5-7 M15 6h4v4',
    overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    transactions: 'M4 7h16 M4 12h16 M4 17h10',
    accounts: 'M3 6h18v14H3z M3 10h18 M15 16h3',
    budget: 'M4 20V9 M10 20V4 M16 20v-7 M22 20H2',
    recurring: 'M20 7a9 9 0 0 0-15-2L3 7 M3 3v4h4 M4 17a9 9 0 0 0 15 2l2-2 M21 21v-4h-4',
    goals: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10 M12 12h.01',
    intelligence:
      'M12 3v4 M12 17v4 M3 12h4 M17 12h4 M6 6l3 3 M15 15l3 3 M6 18l3-3 M15 9l3-3 M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6',
    decisions: 'M4 5h6v6H4z M14 13h6v6h-6z M10 8h7v5 M7 11v5h7',
    credit: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z M8 12l3 3 5-6',
    tax: 'M5 3h14v18H5z M8 7h8 M8 11h8 M8 15h5',
    reports: 'M4 20V4 M4 20h16 M7 15l4-5 4 2 5-7',
    imports: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  };
  const e = svg('svg', {
    viewBox: '0 0 24 24',
    width: 19,
    height: 19,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.6,
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
    'aria-hidden': 'true',
  });
  e.append(svg('path', { d: paths[b.dataset.icon ?? ''] ?? '' }));
  b.prepend(e);
}
function progress(root, percent) {
  const p = make('progress');
  p.max = 100;
  p.value = Math.max(0, Math.min(100, percent));
  p.setAttribute('aria-label', 'Goal progress');
  root.append(p);
}
function cashChart(month) {
  const root = el('cash-chart');
  root.replaceChildren();
  if (masked) {
    empty(root, 'Chart hidden by privacy mode.');
    return;
  }
  const c = el('chart-currency').value;
  const rows = monthlyHistory(w, month);
  const vals = rows.flatMap((r) => [r.totals.get(c)?.income ?? 0, r.totals.get(c)?.expense ?? 0]);
  if (!vals.some(Boolean)) {
    empty(root, 'No cash flow for this currency in the last six months.');
    return;
  }
  const { hi, span, ticks } = axis(Math.min(0, ...vals), Math.max(1, ...vals), 3),
    base = 18 + (170 * hi) / span;
  const chart = svg('svg', {
    viewBox: '0 0 540 224',
    role: 'img',
    'aria-label': 'Six month income and net spending chart',
  });
  for (const v of ticks) {
    const y = 18 + (170 * (hi - v)) / span;
    chart.append(svg('line', { x1: 76, x2: 530, y1: y, y2: y, class: 'chart-grid' }));
    const t = svg('text', { x: 70, y: y + 4, 'text-anchor': 'end', class: 'chart-text' });
    t.textContent = grouped(decimal(v, c));
    chart.append(t);
  }
  for (const [i, r] of rows.entries()) {
    const x = 82 + i * 74;
    const v = r.totals.get(c);
    for (const [j, n] of [v?.income ?? 0, v?.expense ?? 0].entries()) {
      const y = 18 + (170 * (hi - n)) / span;
      const bar = svg('rect', {
        x: x + j * 22,
        y: Math.min(base, y),
        width: 18,
        height: Math.max(n ? 1 : 0, Math.abs(y - base)),
        rx: 3,
        class: j ? 'bar-expense' : 'bar-income',
      });
      const title = svg('title');
      title.textContent = `${r.month} ${j ? 'net spending' : 'income'}: ${money(n, c)}`;
      bar.append(title);
      chart.append(bar);
    }
    const t = svg('text', { x: x + 20, y: 211, 'text-anchor': 'middle', class: 'chart-text' });
    t.textContent = new Date(r.month + '-15T00:00:00Z').toLocaleString('en-US', {
      month: 'short',
      timeZone: 'UTC',
    });
    chart.append(t);
  }
  root.append(chart);
}
/** Planning views span five pages; each call builds only the blocks of the visible page. */
let pricing;
function renderInvestments() {
  const names = derived(w).names;
  const totals = el('investment-totals');
  totals.replaceChildren();
  for (const [code, t] of investmentTotals(w)) {
    const tile = (label, text, note, cls = '') => {
      const m = make('div', '', 'metric');
      m.append(make('small', `${label} · ${code}`), make('strong', text, cls), make('small', note));
      totals.append(m);
    };
    tile(
      'Value',
      t.valued ? money(t.valueMinor, code) : 'Not priced',
      !t.valued
        ? 'Some positions have no price yet'
        : t.quoted
          ? 'At prices you entered'
          : 'Some at latest trade price'
    );
    tile('Cost basis', money(t.costMinor, code), `${count(t.positions, 'open position')}`);
    tile(
      'Unrealised gain',
      t.valued ? money(t.unrealizedMinor, code) : '—',
      'Value minus cost basis',
      !masked && t.valued && t.unrealizedMinor < 0 ? 'negative' : ''
    );
    tile(
      'Realised gain',
      money(t.realizedMinor, code),
      'From recorded sells',
      !masked && t.realizedMinor < 0 ? 'negative' : ''
    );
  }
  const rows = holdings(w);
  if (!rows.length)
    empty(
      el('holdings-list'),
      'No trades yet. Record one above, or import a brokerage export (Robinhood activity CSV) on Import.'
    );
  else
    table(
      el('holdings-list'),
      ['Symbol', 'Account', 'Quantity', 'Avg cost', 'Cost basis', 'Price', 'Value', 'Gain', ''],
      rows.map((h) => {
        const avg = h.qty > 0 ? money(Math.round(h.costMinor / (h.qty / 1e8)), h.currency) : '';
        const priceCell = h.price
          ? stack(
              make('span', masked ? '••••' : `${h.currency} ${priceText(h.price.priceMicro)}`),
              h.price.source === 'quote'
                ? `You entered · ${h.price.date}`
                : `Latest trade · ${h.price.date}`
            )
          : 'No price';
        const set = btn('Set price', () => {
          pricing = { symbol: h.symbol, currency: h.currency };
          renderInvestments();
          el('price-form').querySelector('[name=price]').focus();
        });
        set.setAttribute('aria-label', `Set price for ${h.symbol}`);
        const gain =
          h.qty > 0
            ? h.unrealizedMinor === undefined
              ? ''
              : make(
                  'span',
                  money(h.unrealizedMinor, h.currency),
                  masked ? '' : h.unrealizedMinor < 0 ? 'negative' : 'positive'
                )
            : stack(
                make(
                  'span',
                  money(h.realizedMinor, h.currency),
                  masked ? '' : h.realizedMinor < 0 ? 'negative' : 'positive'
                ),
                'Closed · realised'
              );
        return [
          stack(
            make('strong', h.symbol),
            h.incomplete ? 'Earlier buys missing: sold more than recorded' : ''
          ),
          names.get(h.accountId) ?? '',
          masked ? '••••' : quantityText(h.qty),
          avg,
          money(h.costMinor, h.currency),
          priceCell,
          h.qty > 0 && h.valueMinor !== undefined ? money(h.valueMinor, h.currency) : '',
          gain,
          h.qty > 0 ? set : '',
        ];
      })
    );
  const form = el('price-form');
  form.hidden = !pricing;
  if (pricing) {
    form.elements.namedItem('symbol').value = pricing.symbol;
    form.elements.namedItem('currency').value = pricing.currency;
    if (!form.elements.namedItem('date').value) form.elements.namedItem('date').value = localDay();
  }
  const trades = [...(w.investments?.trades ?? [])].sort((a, b) =>
    a.date < b.date ? 1 : a.date > b.date ? -1 : 0
  );
  if (!trades.length) empty(el('trade-list'), 'Nothing to display yet.');
  else
    table(
      el('trade-list'),
      ['Date', 'Account', 'Trade', 'Quantity', 'Total', 'Source', ''],
      trades.slice(0, 200).map((t) => {
        const del = btn('Delete', async () => {
          if (confirm(`Delete the ${t.side} of ${quantityText(t.qty)} ${t.symbol} on ${t.date}?`))
            await mutate((x) => removeTrade(x, t.id), 'Trade deleted.');
        });
        del.setAttribute('aria-label', `Delete ${t.side} ${t.symbol} ${t.date}`);
        return [
          t.date,
          names.get(t.accountId) ?? '',
          `${t.side === 'buy' ? 'Buy' : 'Sell'} ${t.symbol}`,
          masked ? '••••' : quantityText(t.qty),
          money(t.amountMinor, t.currency),
          t.batchIds ? 'Imported' : 'Entered',
          del,
        ];
      })
    );
  if (trades.length > 200)
    el('trade-list').append(
      make('p', `Showing the latest 200 of ${trades.length} trades.`, 'muted')
    );
}
function bindInvestments() {
  el('trade-form').elements.namedItem('date').value = localDay();
  bindForm('trade-form', async (f, form) => {
    const a = account(w, value(f, 'accountId'));
    const t = await mutate(
      (x) =>
        addTrade(x, {
          accountId: a.id,
          date: value(f, 'date'),
          side: value(f, 'side'),
          symbol: value(f, 'symbol'),
          quantity: value(f, 'quantity'),
          amountMinor: minor(value(f, 'total'), a.currency),
        }),
      'Trade saved.'
    );
    status(`${t.side === 'buy' ? 'Bought' : 'Sold'} ${quantityText(t.qty)} ${t.symbol} recorded.`);
    for (const n of ['symbol', 'quantity', 'total']) form.elements.namedItem(n).value = '';
  });
  bindForm('price-form', async (f) => {
    const p = {
      symbol: value(f, 'symbol'),
      currency: value(f, 'currency'),
      date: value(f, 'date'),
      price: value(f, 'price'),
    };
    pricing = undefined;
    el('price-form').elements.namedItem('price').value = '';
    await mutate((x) => setPrice(x, p), `Price for ${p.symbol} saved.`);
  });
  el('price-clear').addEventListener(
    'click',
    () =>
      void run(async () => {
        const p = pricing;
        if (!p) return;
        pricing = undefined;
        await mutate(
          (x) => clearPrice(x, p.symbol, p.currency),
          `${p.symbol} is valued at its latest trade price again.`
        );
      })
  );
  el('price-cancel').addEventListener('click', () => {
    pricing = undefined;
    renderInvestments();
  });
}
function renderPlanning() {
  const page = currentPage,
    month = reportMonth(),
    today = localDay();
  if (page === 'overview') cashChart(month);
  const due =
    page === 'overview' || page === 'recurring'
      ? upcoming(w, shiftDay(today, -30), shiftDay(today, 30))
      : [];
  for (const target of page === 'overview'
    ? ['overview-upcoming']
    : page === 'recurring'
      ? ['recurring-list']
      : []) {
    const root = el(target);
    root.replaceChildren();
    for (const u of due.slice(0, target === 'overview-upcoming' ? 5 : 100)) {
      const row = make('div', '', 'item'),
        desc = make('div');
      desc.append(
        make('strong', u.schedule.description),
        make('small', u.date + (u.date <= today ? ' · Due' : ' · Scheduled'))
      );
      row.append(desc, make('strong', money(u.deltaMinor, u.currency)));
      if (target === 'recurring-list' && u.date <= today)
        row.append(
          btn('Review & post', async () => {
            await draftDecision({
              kind: 'recurring.record',
              scheduleId: u.schedule.id,
              date: u.date,
            });
            navigate('decisions');
          })
        );
      root.append(row);
    }
    if (!root.children.length)
      empty(root, 'No unposted activity within 30 days before or after today.');
  }
  const schedules = el('schedule-list');
  if (page === 'recurring') schedules.replaceChildren();
  for (const s of page === 'recurring' ? (w.planning?.schedules ?? []) : []) {
    const row = make('div', '', 'item'),
      d = make('div');
    d.append(
      make('strong', s.description),
      make(
        'small',
        `${s.frequency} · ${s.active ? 'Active' : 'Paused'} · ${money(s.amountMinor, account(w, s.accountId).currency)}`
      )
    );
    row.append(
      d,
      btn(s.active ? 'Pause' : 'Resume', async () => {
        await mutate((x) => {
          const item = planning(x).schedules.find((i) => i.id === s.id);
          item.active = !item.active;
        }, 'Schedule updated.');
      })
    );
    schedules.append(row);
  }
  if (page === 'recurring' && !schedules.children.length)
    empty(schedules, 'Create a schedule to track regular income and bills.');
  const gs = w.planning?.goals ?? [];
  if (page === 'goals') {
    const select = el('goal-select'),
      selected = select.value;
    select.replaceChildren(...gs.map((g) => new Option(g.name, g.id)));
    if (gs.some((g) => g.id === selected)) select.value = selected;
  }
  for (const target of page === 'overview'
    ? ['overview-goals']
    : page === 'goals'
      ? ['goal-list']
      : []) {
    const root = el(target);
    root.replaceChildren();
    for (const g of gs.slice(0, target === 'overview-goals' ? 3 : gs.length)) {
      const v = goalProgress(g, today),
        card = make(target === 'goal-list' ? 'article' : 'div', '', 'goal-card');
      card.append(
        make('strong', g.name),
        make('p', `${money(v.saved, g.currency)} of ${money(g.targetMinor, g.currency)}`)
      );
      if (!masked) progress(card, v.percent);
      card.append(
        make('small', `${g.targetDate} · ${money(v.monthlyMinor, g.currency)}/month estimated`)
      );
      root.append(card);
    }
    if (!root.children.length) empty(root, 'Create a goal and track your savings allocations.');
  }
  if (page === 'overview') {
    const recent = el('recent');
    recent.replaceChildren();
    for (const e of derived(w).sorted.slice(0, 5)) {
      const row = make('div', '', 'item'),
        d = make('div');
      d.append(
        make('strong', e.description),
        make('small', `${e.date} · ${account(w, e.accountId).name}`)
      );
      row.append(
        d,
        make('strong', money(e.deltaMinor, e.currency), e.deltaMinor < 0 ? 'negative' : 'positive')
      );
      recent.append(row);
    }
    if (!recent.children.length) empty(recent, 'Your recent transactions will appear here.');
  }
  if (page === 'accounts') {
    const rec = el('reconcile-history');
    table(
      rec,
      ['Date', 'Account', 'Statement balance'],
      (w.planning?.reconciliations ?? []).map((r) => [
        r.date,
        account(w, r.accountId).name,
        money(r.statementMinor, account(w, r.accountId).currency),
      ])
    );
    reconcilePreview();
  }
  if (page !== 'reports') return;
  const to = el('forecast-to').value || shiftDay(today, 30);
  const ft = el('forecast-totals');
  ft.replaceChildren();
  if (to < today || to > shiftDay(today, 3660)) {
    empty(ft, 'Choose a date within the next 10 years.');
    el('forecast-events').replaceChildren();
  } else {
    const f = forecast(w, today, to);
    for (const [c, v] of f.ending) {
      const card = make('div', '', 'metric');
      card.append(
        make('small', `Projected net balance · ${c}`),
        make('strong', money(v, c)),
        make('small', `Today: ${money(f.opening.get(c) ?? 0, c)}`)
      );
      ft.append(card);
    }
    if (!ft.children.length) empty(ft, 'Add an account to forecast balances.');
    table(
      el('forecast-events'),
      ['Date', 'Description', 'Source', 'Change'],
      f.events.map((e) => [e.date, e.description, e.source, money(e.deltaMinor, e.currency)])
    );
  }
  table(
    el('report-history'),
    ['Month', 'Currency', 'Income', 'Net spending', 'Cash flow'],
    monthlyHistory(w, month, 12).flatMap((r) =>
      [...r.totals].map(([c, v]) => [
        r.month,
        c,
        money(v.income, c),
        money(v.expense, c),
        money(v.net, c),
      ])
    )
  );
}
function reconcilePreview() {
  const form = el('reconcile-form'),
    f = new FormData(form),
    a = w.accounts.find((a) => a.id === value(f, 'accountId')),
    d = value(f, 'date');
  el('reconcile-preview').textContent =
    a && d ? `Cleared ledger balance: ${money(balanceAt(w, a.id, d, true), a.currency)}` : '';
}
function bindPlanning() {
  el('reconcile-form').addEventListener('input', reconcilePreview);
  bindForm('reconcile-form', async (f) => {
    const a = account(w, value(f, 'accountId'));
    await mutate(
      (x) => reconcile(x, a.id, value(f, 'date'), minor(value(f, 'amount'), a.currency)),
      'Statement reconciled.'
    );
  });
  bindForm('schedule-form', async (f) => {
    const a = account(w, value(f, 'accountId'));
    await mutate(
      (x) =>
        addSchedule(x, {
          accountId: a.id,
          description: value(f, 'description').trim(),
          category: category(value(f, 'category')),
          kind: value(f, 'kind'),
          amountMinor: minor(value(f, 'amount'), a.currency),
          start: value(f, 'start'),
          end: value(f, 'end') || undefined,
          frequency: value(f, 'frequency'),
        }),
      'Schedule created.'
    );
    el('schedule-editor').open = false;
  });
  bindForm('goal-form', async (f) => {
    const c = value(f, 'currency');
    await mutate(
      (x) =>
        addGoal(x, {
          name: value(f, 'name').trim(),
          currency: c,
          targetMinor: minor(value(f, 'amount'), c),
          targetDate: value(f, 'date'),
        }),
      'Goal created.'
    );
    el('goal-editor').open = false;
  });
  bindForm('contribution-form', async (f) => {
    const g = w.planning?.goals.find((g) => g.id === value(f, 'goalId'));
    assert(g, 'Select a goal');
    await mutate(
      (x) => contribute(x, g.id, value(f, 'date'), minor(value(f, 'amount'), g.currency)),
      'Allocation recorded.'
    );
  });
  el('export-report').addEventListener(
    'click',
    () =>
      void run(() => {
        assert(!masked, 'Turn off privacy mode before exporting amounts');
        const month = el('report-month').value || localDay().slice(0, 7);
        const csv = [
          'Month,Currency,Income,Net spending,Cash flow',
          ...monthlyHistory(w, month, 12).flatMap((r) =>
            [...r.totals].map(([c, v]) =>
              [r.month, c, decimal(v.income, c), decimal(v.expense, c), decimal(v.net, c)].join(',')
            )
          ),
        ].join('\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
        const a = make('a');
        a.href = url;
        a.download = 'flowfinance-monthly-report.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })
  );
}
void init()
  .then(() => {
    bindVaultSettings();
    renderVaultSettings();
    bindNotifySettings();
    renderNotifySettings();
    showStorageNotice();
    bindSimplefinSettings();
    renderSimplefinSettings();
    return startupVault();
  })
  .catch((e) => {
    status(`Startup failed: ${describeError(e)}`, true);
    // A failed startup must not show the data without the lock. If the lock state cannot be read, lock.
    let enabled = true;
    try {
      enabled = vaultEnabled();
    } catch {
      /* unreadable storage: keep the lock shown */
    }
    if (enabled) {
      bindLockScreen();
      showLockScreen();
    }
  });
function bindIntelligence() {
  for (const id of [
    'future-days',
    'future-income',
    'future-expense',
    'future-shock',
    'future-account',
    'future-shock-day',
    'future-currency',
  ])
    el(id).addEventListener('input', () => {
      if (id === 'future-days') {
        const d = el('future-shock-day');
        d.max = el('future-days').value;
        d.value = String(Math.min(Number(d.value) || 1, Number(d.max)));
      }
      renderScenario();
    });
  for (const [id, inc, exp] of [
    ['future-reset', 0, 0],
    ['future-stress', 100, 0],
    ['future-inflation', 0, 20],
  ])
    el(id).addEventListener('click', () => {
      el('future-income').value = String(inc);
      el('future-expense').value = String(exp);
      el('future-shock').value = '0';
      renderScenario();
    });
}
function renderIntelligence() {
  const signals = insights(w, localDay());
  const root = el('future-insights');
  root.replaceChildren();
  const attention = signals.filter((i) => i.kind === 'attention').length;
  el('signal-summary').textContent = masked
    ? 'Financial signals hidden by privacy mode.'
    : signals.length
      ? `${attention} attention · ${signals.length - attention} review or progress signals. Explore the evidence.`
      : 'No signals from current records. Explore your cash outlook.';
  if (masked) empty(root, 'Signals hidden by privacy mode.');
  else if (!signals.length)
    empty(root, 'No signals from the available data. This does not establish financial health.');
  else
    for (const i of signals) {
      const item = make('div', '', 'insight');
      item.append(
        make('small', i.kind.toUpperCase(), 'signal-' + i.kind),
        make('h3', i.title),
        make('p', i.explanation)
      );
      if (i.amount !== undefined && i.currency)
        item.append(make('strong', money(i.amount, i.currency)));
      item.append(btn('Review', () => navigate(i.page)));
      root.append(item);
    }
  renderCandidates();
  renderScenario();
}
function renderScenario() {
  const c = el('future-currency').value;
  const sel = el('future-account'),
    previous = sel.value;
  sel.replaceChildren(
    ...w.accounts
      .filter(
        (a) => a.currency === c && !a.archived && ['checking', 'savings', 'cash'].includes(a.kind)
      )
      .map((a) => new Option(a.name, a.id))
  );
  if ([...sel.options].some((o) => o.value === previous)) sel.value = previous;
  const income = Number(el('future-income').value),
    expense = Number(el('future-expense').value);
  el('future-income-out').textContent = income + '%';
  el('future-expense-out').textContent = expense + '%';
  const root = el('future-metrics');
  root.replaceChildren();
  el('future-chart').replaceChildren();
  el('future-accounts').replaceChildren();
  el('future-error').textContent = '';
  el('future-overdue').textContent = '';
  if (masked) {
    empty(root, 'Scenario amounts hidden by privacy mode.');
    return;
  }
  try {
    const s = simulate(w, localDay(), {
      currency: c,
      days: Number(el('future-days').value),
      incomeCutPct: income,
      expenseRisePct: expense,
      shockMinor: minor(el('future-shock').value, c),
      shockDay: Number(el('future-shock-day').value),
      shockAccountId: sel.value,
    });
    if (!s.paths.length) {
      empty(root, 'Create a cash, checking or savings account in this currency.');
      return;
    }
    for (const [label, n] of [
      ['Scheduled ending', s.ending.baseline],
      ['Scenario ending', s.ending.stress],
      ['Lowest cash point', s.minimum],
    ]) {
      const card = make('div', '', 'metric');
      card.append(make('small', label), make('strong', money(n, c), n < 0 ? 'negative' : ''));
      root.append(card);
    }
    futureChart(s.points, c);
    el('future-overdue').textContent = s.overdue
      ? `${s.overdue} unposted cash-account occurrences in the past 30 days are excluded. Review them separately.`
      : 'No unposted cash-account occurrences found in the past 30 days.';
    table(
      el('future-accounts'),
      ['Cash account', 'Scenario minimum', 'Scenario ending', 'First negative day'],
      s.paths.map((p) => [
        p.name,
        money(p.minimum, c),
        money(p.ending, c),
        p.firstBelowZero ?? 'None in model',
      ])
    );
  } catch (e) {
    el('future-error').textContent = e instanceof Error ? e.message : String(e);
  }
}
function futureChart(points, c) {
  const { hi, span, ticks } = axis(
    Math.min(0, ...points.flatMap((p) => [p.baseline, p.stress])),
    Math.max(1, ...points.flatMap((p) => [p.baseline, p.stress])),
    4
  );
  const chart = svg('svg', {
    viewBox: '0 0 640 260',
    role: 'img',
    'aria-label': 'Scheduled baseline and stress scenario cash projection',
  });
  const x = (i) => 100 + (i * 525) / (points.length - 1),
    y = (n) => 20 + ((hi - n) * 200) / span;
  for (const v of ticks) {
    const yy = y(v),
      t = svg('text', { x: 94, y: yy + 4, 'text-anchor': 'end', class: 'chart-text' });
    t.textContent = grouped(decimal(v, c));
    chart.append(svg('line', { x1: 100, x2: 625, y1: yy, y2: yy, class: 'chart-grid' }), t);
  }
  chart.append(svg('line', { x1: 100, x2: 625, y1: y(0), y2: y(0), class: 'zero-line' }));
  for (const key of ['baseline', 'stress']) {
    chart.append(
      svg('polyline', {
        points: points.map((p, i) => `${x(i)},${y(p[key])}`).join(' '),
        fill: 'none',
        class: 'future-' + key,
        'stroke-width': 2.5,
        'stroke-linejoin': 'round',
      })
    );
  }
  for (const i of [0, Math.floor((points.length - 1) / 2), points.length - 1]) {
    const t = svg('text', {
      x: x(i),
      y: 247,
      'text-anchor': i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle',
      class: 'chart-text',
    });
    t.textContent = points[i].date;
    chart.append(t);
  }
  el('future-chart').append(chart);
}
function renderCandidates() {
  const root = el('future-candidates');
  root.replaceChildren();
  if (masked) {
    empty(root, 'Candidates hidden by privacy mode.');
    return;
  }
  const rows = recurringCandidates(w, localDay());
  if (!rows.length) {
    empty(
      root,
      'No consistent recurring patterns found yet. Three or more matching dated expenses are required.'
    );
    return;
  }
  for (const r of rows) {
    const item = make('div', '', 'insight');
    item.append(
      make('small', `${r.cadence.toUpperCase()} · ${r.count} OBSERVATIONS`),
      make('h3', r.merchant),
      make(
        'p',
        `${account(w, r.accountId).name} · ${r.nextDate < localDay() ? `expected ${r.nextDate}, not seen yet` : `estimated next ${r.nextDate}`} · ${money(r.lastAmountMinor, r.currency)}`
      )
    );
    if (r.priceChangeMinor > 0)
      item.append(
        make(
          'p',
          `Latest charge is ${money(r.priceChangeMinor, r.currency)} above the earlier lower median. Review before assuming a price change.`
        )
      );
    const evidence = make('details');
    evidence.append(make('summary', 'View transaction evidence'));
    for (let i = 0; i < r.dates.length; i++)
      evidence.append(make('p', `${r.dates[i]} · ${money(r.amounts[i], r.currency)}`));
    item.append(
      evidence,
      btn('Draft schedule', () => {
        navigate('recurring');
        const form = el('schedule-form');
        for (const [key, v] of Object.entries({
          description: r.merchant,
          accountId: r.accountId,
          kind: 'expense',
          category: r.category,
          amount: decimal(r.lastAmountMinor, r.currency),
          start: r.nextDate > localDay() ? r.nextDate : localDay(),
          frequency: r.cadence,
          end: '',
        })) {
          const field = form.elements.namedItem(key);
          field.value = v;
        }
        openEditor('schedule-editor');
        status('Draft only. Verify the date, amount and frequency before saving.');
      })
    );
    root.append(item);
  }
}
async function draftDecision(command) {
  assert(!masked, 'Turn off privacy mode before preparing a decision');
  const current = await store.read();
  const p = await propose(current, command, localDay());
  assert(w.revision === current.revision, 'Workspace changed; refresh before reviewing');
  pendingDecision = p;
  renderDecisions();
  status('Isolated branch evaluated. No financial records changed.');
}
function renderDecisions() {
  const options = w.budgets.map(
    (b) => new Option(masked ? 'Hidden budget' : `${b.month} · ${b.category} · ${b.currency}`, b.id)
  );
  for (const id of ['decision-from', 'decision-to']) {
    const select = el(id),
      old = select.value;
    select.replaceChildren(
      new Option('Select budget', ''),
      ...options.map((o) => o.cloneNode(true))
    );
    select.value = old;
  }
  const root = el('decision-due');
  root.replaceChildren();
  if (masked) empty(root, 'Hidden by privacy mode.');
  else
    for (const u of dueCandidates(w, localDay()).slice(0, 30)) {
      const item = make('div', '', 'item'),
        d = make('div');
      d.append(
        make('strong', u.schedule.description),
        make('small', `${u.date} · ${account(w, u.schedule.accountId).name}`)
      );
      item.append(
        d,
        make('strong', money(u.deltaMinor, u.currency)),
        btn('Review', () =>
          draftDecision({ kind: 'recurring.record', scheduleId: u.schedule.id, date: u.date })
        )
      );
      root.append(item);
    }
  if (!root.children.length) empty(root, 'No unposted due occurrences in the last 30 days.');
  const box = el('decision-proposal');
  box.replaceChildren();
  if (pendingDecision && pendingDecision.revision !== w.revision) pendingDecision = undefined;
  const p = pendingDecision;
  if (masked) empty(box, 'Hidden by privacy mode.');
  else if (!p) empty(box, 'Choose an action to compare before and after.');
  else {
    box.append(
      make(
        'h3',
        p.command.kind === 'budget.reallocate'
          ? 'Budget allocation change'
          : 'Record verified recurring activity'
      ),
      make(
        'p',
        p.command.kind === 'budget.reallocate'
          ? 'Changes planned allocations only.'
          : 'Records a confirmed occurrence dated ' +
              p.command.date +
              '. Does not initiate a payment.'
      ),
      make(
        'small',
        `Revision ${p.revision} · Review until ${new Date(p.expires).toLocaleTimeString()}`
      )
    );
    for (const i of p.impact) {
      const item = make('div', '', 'decision-impact');
      item.append(
        make('strong', i.label),
        make('div', `${money(i.before, i.currency)} → ${money(i.after, i.currency)}`)
      );
      box.append(item);
    }
    const actions = make('div', '', 'preset-row');
    actions.append(
      btn('Reject', () => {
        pendingDecision = undefined;
        renderDecisions();
        status('Proposal discarded.');
      }),
      btn(
        p.command.kind === 'budget.reallocate'
          ? 'Authorize allocation'
          : 'Confirm verified & record',
        async () => {
          assert(!masked && pendingDecision?.digest === p.digest, 'Proposal no longer selected');
          if (
            p.command.kind === 'recurring.record' &&
            !confirm(
              'Confirm this occurrence actually happened and is not already recorded in your ledger. No bank payment will be initiated.'
            )
          )
            return;
          const base = await store.read(),
            prepared = await prepareApproval(base, p, p.digest);
          const result = await store.mutate((x) => prepared.applyTo(x), p.revision);
          w = result.workspace;
          endUndo();
          pendingDecision = undefined;
          preview = undefined;
          intake = undefined;
          migration = undefined;
          render();
          statusAfterSave(
            await refreshLockCopy(),
            'Authorized action committed with receipt #' + prepared.receipt.seq + '.'
          );
        }
      )
    );
    box.append(actions);
  }
  const log = el('decision-log');
  if (masked) empty(log, 'Hidden by privacy mode.');
  else
    table(
      log,
      ['Receipt', 'Approved at', 'Action', 'Impact', 'Digest'],
      (el('decision-asof').value
        ? decisionsAsOf(w, new Date(el('decision-asof').value + 'T23:59:59.999').getTime())
        : [...(w.receipts ?? [])]
      )
        .reverse()
        .map((r) => [
          String(r.seq),
          new Date(r.acceptedAt).toLocaleString(),
          r.proposal.command.kind,
          r.proposal.impact
            .map(
              (i) =>
                i.label + ': ' + money(i.before, i.currency) + ' → ' + money(i.after, i.currency)
            )
            .join(' | '),
          r.hash.slice(0, 16) + '…',
        ])
    );
  el('decision-chain').textContent = masked
    ? 'Hidden by privacy mode.'
    : `${w.receipts?.length ?? 0} committed receipts. Select Verify chain to check hashes.`;
}
function renderEvidence() {
  const root = el('evidence-results');
  root.replaceChildren();
  if (masked) {
    empty(root, 'Evidence hidden by privacy mode.');
    return;
  }
  const q = el('evidence-text').value.trim();
  if (!q) {
    empty(root, 'Search exact words in descriptions, categories, notes or account names.');
    return;
  }
  try {
    if (evidenceWorkspace !== w) {
      evidenceIndex = new EvidenceIndex(w);
      evidenceWorkspace = w;
    }
    const r = evidenceIndex.search({ text: q, limit: 50 });
    root.append(
      make(
        'p',
        `${r.total} matching records · ${r.examined} candidates inspected of ${r.population} records · newest first`
      )
    );
    const details = make('div', '', 'table-wrap');
    table(
      details,
      ['Date', 'Description', 'Account', 'Amount'],
      r.results.map((e) => [
        e.date,
        e.description,
        account(w, e.accountId).name,
        money(e.deltaMinor, e.currency),
      ])
    );
    root.append(details);
  } catch (e) {
    empty(root, e instanceof Error ? e.message : String(e));
  }
}
function bindDecisions() {
  el('decision-asof').addEventListener('change', renderDecisions);
  el('evidence-text').addEventListener('input', renderEvidence);
  bindForm('decision-budget', async (f) => {
    const from = w.budgets.find((b) => b.id === value(f, 'from'));
    assert(from, 'Select source budget');
    await draftDecision({
      kind: 'budget.reallocate',
      from: from.id,
      to: value(f, 'to'),
      amountMinor: minor(value(f, 'amount'), from.currency),
    });
  });
  el('decision-verify').addEventListener(
    'click',
    () =>
      void run(async () => {
        assert(!masked, 'Turn off privacy mode to verify and show the anchor');
        const current = await store.read(),
          expected = el('decision-anchor').value.trim();
        const r = await verifyReceipts(current, expected || undefined);
        el('decision-chain').textContent = `Verified ${r.count} receipts. Head: ${r.head}`;
      })
  );
}
let annualEvidenceIds = [],
  annualKey;
function annualOptions() {
  return {
    year: Number(el('annual-year').value),
    code: el('annual-currency').value,
    group: el('annual-group').value,
    accountId: el('annual-account').value,
  };
}
function renderAnnual() {
  const select = el('annual-account'),
    old = select.value;
  select.replaceChildren(
    new Option('All accounts', ''),
    ...w.accounts.map((a) => new Option(a.name, a.id))
  );
  if ([...select.options].some((o) => o.value === old)) select.value = old;
  const opts = annualOptions();
  const root = el('annual-rows'),
    coverage = el('annual-coverage'),
    evidence = el('annual-evidence'),
    suggestions = el('annual-suggestions'),
    history = el('annual-history');
  coverage.replaceChildren();
  if (masked) {
    for (const e of [root, evidence, suggestions, history]) empty(e, 'Hidden by privacy mode.');
    return;
  }
  let r;
  try {
    r = annualComparison(w, opts.year, localDay(), opts.code, opts.group, opts.accountId);
  } catch {
    empty(root, 'Select a valid year and currency.');
    empty(evidence, 'No selection.');
    empty(suggestions, 'No selection.');
    empty(history, 'No selection.');
    return;
  }
  for (const [label, c, p] of [
    ['Selected year', r.current, r.periods.current],
    ['Prior year', r.previous, r.periods.previous],
  ]) {
    const card = make('div', '', 'metric');
    card.append(
      make('small', label + ' · ' + p.from + ' to ' + p.to),
      make('strong', c.count ? `${c.count} records` : 'No records'),
      make(
        'small',
        c.count
          ? `${c.observedMonths} months observed · ${c.first} to ${c.last}`
          : 'Import statements to compare'
      )
    );
    const scope = w.accounts.filter(
      (a) => a.currency === opts.code && (!opts.accountId || a.id === opts.accountId)
    );
    const confirmed = scope.filter((a) => statementCoverage(w, a.id, p.from, p.to).complete).length;
    card.append(
      make(
        'small',
        `${confirmed} / ${scope.length} accounts have user-confirmed full-period statement coverage`
      )
    );
    coverage.append(card);
  }
  const show = (n, observed) =>
    n === undefined
      ? observed
        ? money(0, opts.code) + ' recorded'
        : 'No data'
      : money(n, opts.code);
  table(
    root,
    [
      opts.group === 'merchant' ? 'Merchant' : 'Category',
      'Selected year',
      'Prior year',
      'Recorded change',
      'Evidence',
    ],
    r.rows.map((row) => [
      row.key,
      show(row.current?.net, r.current.count),
      show(row.previous?.net, r.previous.count),
      row.delta === null
        ? 'Insufficient data'
        : (row.delta > 0 ? '+' : '') + money(row.delta, opts.code),
      btn('View records', () => {
        annualKey = row.key;
        annualEvidenceIds = [...(row.current?.ids ?? []), ...(row.previous?.ids ?? [])];
        renderAnnual();
      }),
    ])
  );
  if (annualKey !== undefined) {
    const key = annualKey;
    table(
      history,
      ['Year · ' + key, 'Recorded net spending', 'Observed months', 'Records in scope'],
      annualTimeline(w, opts.year, localDay(), opts.code, opts.group, key, opts.accountId).map(
        (r) => [
          String(r.year),
          r.net === null ? 'No data' : money(r.net, opts.code),
          String(r.observedMonths),
          String(r.records),
        ]
      )
    );
  } else empty(history, 'Select a merchant or category to view ten years of comparable history.');
  const byId = new Map(w.entries.map((e) => [e.id, e]));
  table(
    evidence,
    ['Date', 'Original description', 'Category', 'Amount', 'Account'],
    annualEvidenceIds.flatMap((id) => {
      const e = byId.get(id);
      return e
        ? [
            [
              e.date,
              e.description,
              e.category,
              money(e.deltaMinor, e.currency),
              account(w, e.accountId).name,
            ],
          ]
        : [];
    })
  );
  const pending = w.entries
    .filter(
      (e) =>
        e.category === 'Uncategorized' &&
        e.kind === 'expense' &&
        e.currency === opts.code &&
        (!opts.accountId || e.accountId === opts.accountId) &&
        e.date >= r.periods.current.from &&
        e.date <= r.periods.current.to
    )
    .slice(0, 100);
  table(
    suggestions,
    ['Date', 'Description', 'Suggested category', 'Evidence', 'Review'],
    pending.flatMap((e) => {
      const suggestion = suggestCategory(w, e);
      return suggestion
        ? [
            [
              e.date,
              e.description,
              suggestion.category,
              btn(`${suggestion.evidenceIds.length} matching records`, () => {
                annualKey = undefined;
                annualEvidenceIds = suggestion.evidenceIds;
                renderAnnual();
              }),
              btn('Apply category', async () => {
                await mutate((x) => {
                  const target = x.entries.find((t) => t.id === e.id);
                  assert(target, 'Record missing');
                  const fresh = suggestCategory(x, target);
                  assert(
                    fresh?.category === suggestion.category,
                    'Suggestion changed; review again'
                  );
                  target.category = suggestion.category;
                }, 'Category updated by your approval.');
              }),
            ],
          ]
        : [];
    })
  );
}
function bindAnnual() {
  const sample = el('annual-sample');
  if (document.body.dataset.preview === 'true') {
    sample.hidden = false;
    sample.addEventListener(
      'click',
      () =>
        void run(async () => {
          const a = w.accounts.find((a) => a.name === 'Sample checking');
          assert(a, 'Requires synthetic sample workspace');
          await mutate(
            (x) => addAnnualSample(x, localDay(), a.id),
            'Ten years of synthetic merchant history loaded.'
          );
          sample.disabled = true;
        }, sample)
    );
  }
  const year = el('annual-year');
  year.value = localDay().slice(0, 4);
  year.max = year.value;
  for (const id of ['annual-year', 'annual-currency', 'annual-account', 'annual-group'])
    el(id).addEventListener('change', () => {
      annualEvidenceIds = [];
      annualKey = undefined;
      renderAnnual();
    });
  el('annual-export').addEventListener(
    'click',
    () =>
      void run(() => {
        assert(!masked, 'Turn off privacy mode before exporting');
        const o = annualOptions();
        const csv = annualCSV(w, o.year, localDay(), o.code, o.group, o.accountId);
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
        const a = make('a');
        a.href = url;
        a.download = `flowfinance-${o.year}-${o.group}-comparison.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })
  );
}
let taxPage = 0,
  taxAll = false,
  taxEntryId = '',
  taxDraftKey = '';
function taxOptions() {
  return {
    year: Number(el('tax-year').value),
    code: el('tax-currency').value,
    accountId: el('tax-account').value,
  };
}
function renderTax() {
  const select = el('tax-account'),
    old = select.value,
    code = el('tax-currency').value;
  select.replaceChildren(
    new Option('All accounts', ''),
    ...w.accounts.filter((a) => a.currency === code).map((a) => new Option(a.name, a.id))
  );
  if ([...select.options].some((o) => o.value === old)) select.value = old;
  const roots = [
    'tax-metrics',
    'tax-progress',
    'tax-coverage',
    'tax-queue',
    'tax-pages',
    'tax-evidence',
    'tax-history',
    'tax-categories',
  ];
  const form = el('tax-form');
  for (const id of ['tax-export', 'tax-summary-export', 'tax-coverage-export'])
    el(id).disabled = masked;
  if (masked) {
    for (const id of roots) empty(el(id), 'Hidden by privacy mode.');
    el('tax-period').textContent = '';
    el('tax-queue-summary').textContent = '';
    el('tax-search').value = '';
    form.reset();
    form.hidden = true;
    taxDraftKey = '';
    return;
  }
  let r;
  try {
    const o = taxOptions();
    r = taxReport(w, o.year, localDay(), o.code, o.accountId);
  } catch (e) {
    for (const id of roots) el(id).replaceChildren();
    el('tax-period').textContent = e instanceof Error ? e.message : String(e);
    form.hidden = true;
    taxDraftKey = '';
    return;
  }
  const s = r.summary;
  el('tax-period').textContent =
    `${r.period.from} to ${r.period.to} · Recorded expenses and refunds only · ${s.count} eligible records`;
  const metrics = el('tax-metrics');
  metrics.replaceChildren();
  for (const [label, n] of [
    ['Net recorded spending', s.net],
    ['Reviewed business allocation', s.business],
    ['Reviewed personal allocation', s.personal],
    ['Unreviewed net', s.unreviewed],
    ['Gross expenses', s.gross],
    ['Refunds received', s.refunds],
  ]) {
    const card = make('div', '', 'metric');
    card.append(make('small', label), make('strong', money(n, code)));
    metrics.append(card);
  }
  const progress = make('progress');
  progress.max = Math.max(1, s.count);
  progress.value = s.reviewed;
  progress.setAttribute('aria-label', 'Reviewed transaction count');
  el('tax-progress').replaceChildren(
    make(
      'p',
      `${s.reviewed} of ${s.count} records reviewed · ${s.count - s.reviewed} remaining`,
      'tax-progress-label'
    ),
    progress
  );
  table(
    el('tax-coverage'),
    ['Account', 'Statement coverage', 'Status'],
    r.accounts.map((a) => [
      a.name,
      `${a.coveredDays} / ${a.totalDays} days`,
      a.complete ? 'User-confirmed' : 'Incomplete or unconfirmed',
    ])
  );
  const selected = new Map();
  const apply = btn('Accept selected suggestions', async () => {
    assert(!masked, 'Disable privacy mode before reviewing');
    const rows = [...selected.values()];
    assert(rows.length, 'Select suggestions first');
    if (
      confirm(
        `Save ${rows.length} displayed business/personal allocation suggestion(s)? This does not change the ledger or claim deductions.`
      )
    )
      await mutate(
        (x) => acceptTaxSuggestions(x, rows),
        `${rows.length} allocations reviewed. Ledger unchanged.`
      );
  });
  apply.disabled = true;
  const q = el('tax-search').value.trim().toLowerCase(),
    queue = r.rows.filter(
      (x) =>
        (taxAll || !x.review) &&
        (!q || `${x.entry.description} ${x.entry.category}`.toLowerCase().includes(q))
    );
  const pages = Math.max(1, Math.ceil(queue.length / 25));
  taxPage = Math.min(taxPage, pages - 1);
  el('tax-queue-summary').textContent =
    `${queue.length} matching ${taxAll ? 'records' : 'unreviewed records'} · Transfers and income excluded`;
  el('tax-show-all').textContent = taxAll ? 'Show unreviewed' : 'Show all';
  table(
    el('tax-queue'),
    ['Select suggestion', 'Date / merchant', 'Net expense', 'Review'],
    queue.slice(taxPage * 25, (taxPage + 1) * 25).map((x) => {
      const label = make('div');
      label.append(
        make('strong', x.entry.description),
        make(
          'small',
          `${x.entry.date} · ${x.entry.category}${x.entry.kind === 'refund' ? ' · Refund' : ''}`
        )
      );
      const suggestion = make('div');
      if (x.suggestion) {
        const s = x.suggestion;
        const check = make('input');
        check.type = 'checkbox';
        check.setAttribute('aria-label', `Select suggestion for ${x.entry.description}`);
        check.addEventListener('change', () => {
          if (check.checked)
            selected.set(x.entry.id, {
              entryId: x.entry.id,
              basis: taxBasis(x.entry),
              businessMinor: s.businessMinor,
              purpose: s.purpose,
            });
          else selected.delete(x.entry.id);
          apply.disabled = !selected.size;
          apply.textContent = selected.size
            ? `Accept ${selected.size} selected suggestions`
            : 'Accept selected suggestions';
        });
        const lab = make('label');
        lab.append(
          check,
          make('small', `${money(s.businessMinor, code)} business · ${s.purpose || 'Personal'}`)
        );
        suggestion.append(lab);
      }
      return [
        suggestion,
        label,
        money(x.net, code),
        btn(
          x.review
            ? 'Edit review'
            : x.stale
              ? 'Review changed record'
              : x.suggestion
                ? 'Review suggestion'
                : 'Review',
          () => {
            taxEntryId = x.entry.id;
            taxDraftKey = '';
            renderTax();
            el('tax-review-panel').scrollIntoView({ block: 'nearest' });
          }
        ),
      ];
    })
  );
  const prev = btn('Previous', () => {
      taxPage--;
      renderTax();
    }),
    next = btn('Next', () => {
      taxPage++;
      renderTax();
    });
  prev.disabled = taxPage === 0;
  next.disabled = taxPage === pages - 1;
  el('tax-pages').replaceChildren(
    prev,
    make('span', `Page ${taxPage + 1} of ${pages}`),
    next,
    apply
  );
  const current = r.rows.find((x) => x.entry.id === taxEntryId);
  const evidence = el('tax-evidence'),
    history = el('tax-history');
  history.replaceChildren();
  if (!current) {
    empty(evidence, 'Select an expense or refund to review.');
    form.hidden = true;
    taxDraftKey = '';
  } else {
    const e = current.entry,
      key = taxBasis(e) + '|' + (current.review?.id ?? '');
    evidence.replaceChildren(
      make('h3', e.description),
      make(
        'p',
        `${e.date} · ${account(w, e.accountId).name} · ${money(Math.abs(e.deltaMinor), e.currency)} ${e.kind}`
      ),
      make(
        'small',
        e.batchId
          ? `Source batch ${e.batchId} · row ${e.sourceRow ?? 'unknown'}`
          : 'Manual or legacy record'
      )
    );
    if (e.splits)
      evidence.append(
        make('p', 'Split transaction: this review allocates the whole record, not each category.')
      );
    if (e.kind === 'refund')
      evidence.append(
        make(
          'p',
          e.refundOf
            ? `Linked expense: ${e.refundOf}. Review refund allocation separately.`
            : 'Unlinked refund. Confirm business or personal treatment separately.'
        )
      );
    if (current.stale)
      evidence.append(
        make(
          'p',
          'Financial details changed. Previous allocation is no longer counted.',
          'negative'
        )
      );
    if (current.suggestion) {
      evidence.append(
        make(
          'p',
          `Prior reviewed expenses suggest ${money(current.suggestion.businessMinor, code)} business allocation (${current.suggestion.evidenceIds.length} earlier record(s)). Review before applying.`
        )
      );
      const detail = make('details'),
        summary = make('summary', 'Show earlier evidence');
      detail.append(summary);
      const evidenceIds = new Set(current.suggestion.evidenceIds);
      for (const x of w.entries.filter((x) => evidenceIds.has(x.id)).slice(0, 25))
        detail.append(
          make(
            'p',
            `${x.date} · ${x.description} · ${money(-x.deltaMinor, x.currency)} · ID ${x.id}`,
            'model-note'
          )
        );
      evidence.append(detail);
    }
    form.hidden = false;
    el('tax-suggestion').hidden = !current.suggestion;
    const remember = form.elements.namedItem('remember');
    remember.disabled = e.kind === 'refund' || !!e.splits;
    if (key !== taxDraftKey) {
      form.reset();
      form.elements.namedItem('amount').value = current.review
        ? decimal(current.review.businessMinor, code)
        : '';
      form.elements.namedItem('purpose').value = current.review?.purpose ?? '';
      form.elements.namedItem('reference').value = current.review?.reference ?? '';
      remember.checked = !!current.review?.remember && !remember.disabled;
      taxDraftKey = key;
    }
    taxRemainder();
    const reviews = (w.tax?.reviews ?? [])
      .filter((t) => t.entryId === e.id)
      .slice(-5)
      .reverse();
    if (reviews.length) {
      history.append(
        make('h3', 'Review history'),
        ...reviews.map((t) =>
          make(
            'p',
            `${t.reviewedAt.slice(0, 10)} · ${money(t.businessMinor, JSON.parse(t.basis)[2])} business · ${t.basis === taxBasis(e) ? 'Matching record' : 'Earlier version'}`,
            'model-note'
          )
        )
      );
    }
  }
  table(
    el('tax-categories'),
    ['Category', 'Net recorded', 'Business', 'Personal', 'Unreviewed'],
    [...r.categories]
      .sort((a, b) => b[1].net - a[1].net)
      .map(([k, t]) => [
        k,
        money(t.net, code),
        money(t.business, code),
        money(t.personal, code),
        money(t.unreviewed, code),
      ])
  );
}
function taxRemainder() {
  const e = w.entries.find((x) => x.id === taxEntryId),
    f = el('tax-form');
  if (!e || f.hidden) return;
  try {
    const n = minor(f.elements.namedItem('amount').value, e.currency);
    assert(n >= 0 && n <= Math.abs(e.deltaMinor), 'Amount outside transaction');
    el('tax-remainder').textContent =
      `Personal portion: ${money(Math.abs(e.deltaMinor) - n, e.currency)}`;
  } catch {
    el('tax-remainder').textContent = 'Enter a valid business amount within the transaction total.';
  }
}
function bindTax() {
  const y = el('tax-year');
  y.value = localDay().slice(0, 4);
  y.max = y.value;
  for (const id of ['tax-year', 'tax-currency', 'tax-account'])
    el(id).addEventListener('change', () => {
      taxPage = 0;
      taxEntryId = '';
      taxDraftKey = '';
      renderTax();
    });
  el('tax-search').addEventListener('input', () => {
    taxPage = 0;
    renderTax();
  });
  el('tax-show-all').addEventListener('click', () => {
    taxAll = !taxAll;
    taxPage = 0;
    renderTax();
  });
  const f = el('tax-form');
  f.addEventListener('input', taxRemainder);
  for (const [id, all] of [
    ['tax-personal', false],
    ['tax-business', true],
  ])
    el(id).addEventListener('click', () => {
      const e = w.entries.find((x) => x.id === taxEntryId);
      if (!e || masked) return;
      f.elements.namedItem('amount').value = decimal(all ? Math.abs(e.deltaMinor) : 0, e.currency);
      taxRemainder();
    });
  el('tax-suggestion').addEventListener('click', () => {
    if (masked) return;
    const o = taxOptions(),
      s = taxReport(w, o.year, localDay(), o.code, o.accountId).rows.find(
        (x) => x.entry.id === taxEntryId
      )?.suggestion;
    if (!s) return;
    f.elements.namedItem('amount').value = decimal(s.businessMinor, o.code);
    f.elements.namedItem('purpose').value = s.purpose;
    taxRemainder();
  });
  bindForm('tax-form', async (data) => {
    assert(!masked, 'Disable privacy mode before reviewing');
    const e = w.entries.find((x) => x.id === taxEntryId);
    assert(e, 'Transaction missing');
    const id = e.id,
      basis = taxBasis(e),
      amount = minor(value(data, 'amount'), e.currency);
    await mutate(
      (x) =>
        reviewTax(
          x,
          id,
          amount,
          value(data, 'purpose'),
          value(data, 'reference'),
          data.has('remember') && e.kind === 'expense' && !e.splits,
          basis
        ),
      'Reviewed allocation saved. Ledger unchanged.'
    );
  });
  for (const [id, exporter, suffix] of [
    ['tax-export', taxCSV, 'detail'],
    ['tax-summary-export', taxSummaryCSV, 'summary'],
    ['tax-coverage-export', taxCoverageCSV, 'coverage'],
  ])
    el(id).addEventListener(
      'click',
      () =>
        void run(() => {
          assert(!masked, 'Turn off privacy mode before exporting');
          const o = taxOptions(),
            csv = exporter(w, o.year, localDay(), o.code, o.accountId);
          const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })),
            a = make('a');
          a.href = url;
          a.download = `flowtax-${o.year}-${o.code}-${suffix}.csv`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        })
    );
}
/** Id of a report just archived, selected on the next render. */
let creditPick = null;
let creditSession,
  creditData,
  creditCipher,
  creditEpoch = 0,
  creditBusy = false;
let creditTimer;
function creditTouch() {
  clearTimeout(creditTimer);
  if (creditSession)
    creditTimer = setTimeout(() => {
      lockCredit();
      renderCredit();
    }, 5 * 60_000);
}
function lockCredit() {
  creditEpoch++;
  creditSession = undefined;
  creditData = undefined;
  creditCipher = undefined;
  clearTimeout(creditTimer);
  for (const id of [
    'credit-unlock',
    'credit-restore-vault',
    'credit-report-form',
    'credit-observation',
    'credit-inquiry',
    'credit-case',
    'credit-case-update',
  ]) {
    const f = el(id);
    f?.reset();
  }
  for (const id of [
    'credit-freshness',
    'credit-reports',
    'credit-details',
    'credit-differences',
    'credit-cases',
    'credit-selected',
    'credit-from',
    'credit-to',
    'credit-case-id',
  ])
    el(id)?.replaceChildren();
  if (el('credit-workspace')) el('credit-workspace').hidden = true;
}
function creditGuard() {
  assert(
    !masked &&
      !el('credit').hidden &&
      creditSession &&
      creditData &&
      creditCipher === w.credit?.ciphertext,
    'Unlock the credit vault first'
  );
  return { session: creditSession, data: creditData };
}
async function creditChange(fn, msg) {
  const { session, data } = creditGuard();
  assert(!creditBusy, 'Another credit operation is running');
  creditBusy = true;
  const epoch = creditEpoch,
    revision = w.revision;
  try {
    const copy = structuredClone(data);
    fn(copy);
    const envelope = await sealCredit(copy, session);
    assert(
      epoch === creditEpoch && !masked && !el('credit').hidden,
      'Vault locked; no changes saved'
    );
    const result = await store.mutate((x) => {
      x.credit = envelope;
    }, revision);
    w = result.workspace;
    endUndo();
    if (epoch === creditEpoch) {
      creditData = copy;
      creditCipher = envelope.ciphertext;
      creditTouch();
    }
    render();
    statusAfterSave(await refreshLockCopy(), msg);
  } finally {
    creditBusy = false;
  }
}
function creditDownload(bytes, name) {
  const url = URL.createObjectURL(bytes),
    a = make('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function creditSelect(id, rows) {
  const s = el(id),
    old = s.value;
  s.replaceChildren(...rows.map(([v, label]) => new Option(label, v)));
  if (rows.some(([v]) => v === old)) s.value = old;
}
function renderCredit() {
  if (creditSession && (creditCipher !== w.credit?.ciphertext || masked)) lockCredit();
  const active = !!creditData && !masked;
  el('credit-export-vault').hidden = !w.credit || masked;
  el('credit-delete-locked').hidden = !w.credit || masked || active;
  el('credit-restore-vault').hidden = masked || active;
  el('credit-workspace').hidden = !active;
  el('credit-lock').hidden = !active;
  el('credit-unlock').hidden = active || masked;
  el('credit-open').textContent = w.credit ? 'Unlock vault' : 'Create vault';
  el('credit-vault-heading').textContent = active
    ? 'Credit vault unlocked'
    : w.credit
      ? 'Credit vault locked'
      : 'Create your credit vault';
  el('credit-vault-note').textContent = masked
    ? 'Hidden by privacy mode'
    : active
      ? 'Auto-locks on navigation, tab hiding or five minutes of inactivity.'
      : 'Credit PDFs and reviewed records are encrypted at rest.';
  if (!active) return;
  const d = creditData;
  el('credit-refresh').elements.namedItem('days').value = String(d.refreshDays);
  const freshness = el('credit-freshness');
  freshness.replaceChildren();
  for (const r of refreshStatus(d, localDay())) {
    const card = make('div', '', 'metric');
    card.append(
      make('small', r.bureau),
      make('strong', r.last ?? 'No history'),
      make('span', r.reminder ? 'Review reminder due' : `Next reminder ${r.due}`, 'model-note')
    );
    freshness.append(card);
  }
  const rs = [...d.reports].sort(
    (a, b) => b.date.localeCompare(a.date) || a.bureau.localeCompare(b.bureau)
  );
  const opts = rs.map((r) => [r.id, `${r.bureau} · ${r.date}`]);
  for (const id of ['credit-selected', 'credit-from', 'credit-to']) creditSelect(id, opts);
  // A report just archived becomes the one evidence goes to and the newer side of the comparison.
  if (creditPick && rs.some((r) => r.id === creditPick)) {
    el('credit-selected').value = creditPick;
    el('credit-to').value = creditPick;
  }
  creditPick = null;
  // Compare two different reports by default: the oldest against the one chosen as newer.
  if (rs.length > 1 && el('credit-from').value === el('credit-to').value)
    el('credit-from').value = rs.findLast((r) => r.id !== el('credit-to').value).id;
  const report = rs.find((r) => r.id === el('credit-selected').value);
  table(
    el('credit-reports'),
    ['Report', 'Evidence', 'Review', 'Action'],
    rs.map((r) => [
      `${r.bureau} · ${r.date}`,
      r.pdf ? 'PDF archived' : 'Manual only',
      btn(`${r.observations.length} accounts`, () => {
        el('credit-selected').value = r.id;
        renderCreditDetails();
      }),
      btn('Delete', async () => {
        if (
          confirm(
            'Delete this credit report, its observations and linked disputes from the active vault?'
          )
        )
          await creditChange((x) => removeReport(x, r.id), 'Report removed.');
      }),
    ])
  );
  if (!report) empty(el('credit-details'), 'Archive a report to record reviewed evidence.');
  renderCreditDetails();
  renderCreditComparison();
  table(
    el('credit-cases'),
    ['Report / page', 'Issue', 'Status / reminder', 'Draft'],
    d.cases.map((c) => {
      const r = d.reports.find((r) => r.id === c.reportId);
      return [
        `${r.bureau} ${r.date} · p.${c.page}`,
        c.issue,
        `${c.state}${c.state === 'sent' && c.dueOn ? ` · ${c.dueOn <= localDay() ? 'Follow-up due ' : 'Follow up '}${c.dueOn}` : ''}`,
        btn('Download draft', () => {
          creditGuard();
          creditDownload(
            new Blob([disputeDraft(d, c.id)], { type: 'text/plain' }),
            'flowcredit-dispute-draft.txt'
          );
        }),
      ];
    })
  );
  creditSelect(
    'credit-case-id',
    d.cases.filter((c) => c.state !== 'resolved').map((c) => [c.id, c.issue.slice(0, 80)])
  );
  el('credit-case').hidden = !report;
  el('credit-case-update').hidden = !d.cases.some((c) => c.state !== 'resolved');
}
function renderCreditDetails() {
  if (!creditData || masked) return;
  const r = creditData.reports.find((r) => r.id === el('credit-selected').value);
  el('credit-observation').hidden = !r;
  el('credit-inquiry').hidden = !r;
  el('credit-case').hidden = !r;
  const root = el('credit-details');
  root.replaceChildren();
  if (!r) {
    empty(root, 'Select a report.');
    return;
  }
  const u = utilization(r);
  root.append(
    make('p', `${r.bureau} · report ${r.date} · imported ${r.importedAt}`),
    make(
      'p',
      u.percent === null
        ? 'Utilization unknown'
        : `Recorded revolving utilization: ${u.percent.toFixed(1)}% (${u.known} known accounts; ${u.unknown} missing data)`,
      'model-note'
    ),
    make(
      'p',
      'Observed accounts only. Not a credit score or complete bureau utilization.',
      'model-note'
    )
  );
  if (r.pdf) {
    const pdf = r.pdf;
    root.append(
      make('p', `SHA-256: ${pdf.sha256}`, 'credit-digest'),
      btn('Download original PDF', async () => {
        creditGuard();
        const epoch = creditEpoch;
        const bytes = await recoverPDF(pdf);
        assert(epoch === creditEpoch, 'Vault locked');
        creditDownload(new Blob([bytes], { type: 'application/pdf' }), 'flowcredit-original.pdf');
      })
    );
  }
  const obs = make('div', '', 'table-wrap');
  table(
    obs,
    ['Alias', 'As of', 'Balance / limit', 'Status', 'Page', 'Action'],
    r.observations.map((o) => [
      o.alias,
      o.asOf,
      `${o.balanceMinor === null ? 'Unknown' : money(o.balanceMinor, 'USD')} / ${o.limitMinor === null ? 'Unknown' : money(o.limitMinor, 'USD')}`,
      o.status,
      String(o.page),
      btn('Remove', async () => {
        if (confirm('Remove this reviewed observation? Original PDF remains unchanged.'))
          await creditChange(
            (d) => removeObservation(d, r.id, o.alias),
            'Observation removed. Enter corrected details if needed.'
          );
      }),
    ])
  );
  root.append(obs);
  const iq = make('div', '', 'table-wrap');
  table(
    iq,
    ['Hard inquiry', 'Date', 'Page', 'Action'],
    r.inquiries.map((i) => [
      i.alias,
      i.date,
      String(i.page),
      btn('Remove', async () => {
        if (confirm('Remove this inquiry observation?'))
          await creditChange(
            (d) => removeInquiry(d, r.id, i.alias, i.date),
            'Inquiry observation removed.'
          );
      }),
    ])
  );
  root.append(iq);
  const f = el('credit-observation');
  f.elements.namedItem('asOf').value = r.date;
  f.elements.namedItem('asOf').max = r.date;
  const i = el('credit-inquiry');
  i.elements.namedItem('date').value = r.date;
  i.elements.namedItem('date').max = r.date;
}
function renderCreditComparison() {
  if (!creditData || masked) return;
  const a = creditData.reports.find((r) => r.id === el('credit-from').value),
    b = creditData.reports.find((r) => r.id === el('credit-to').value);
  const root = el('credit-differences');
  if (!a || !b || a.id === b.id) {
    empty(root, 'Choose two different reports.');
    return;
  }
  const diffs = compareReports(a, b);
  if (!diffs.length) {
    empty(root, 'No differences in entered observations. This is not proof of identical reports.');
    return;
  }
  table(
    root,
    ['Account / inquiry', 'Field', 'Baseline / page', 'Comparison / page'],
    diffs.map((x) => [
      x.alias,
      x.field,
      `${x.before} · p.${x.beforePage ?? '—'}`,
      `${x.after} · p.${x.afterPage ?? '—'}`,
    ])
  );
}
function bindCredit() {
  const previewMode = document.body.dataset.preview === 'true';
  el('credit-sample-wrap').hidden = !previewMode;
  el('credit-lock').addEventListener('click', () => {
    lockCredit();
    renderCredit();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      lockCredit();
      renderCredit();
    }
  });
  for (const event of ['pointerdown', 'keydown']) el('credit').addEventListener(event, creditTouch);
  bindForm('credit-unlock', async (f, form) => {
    assert(!masked && !el('credit').hidden, 'Credit vault is hidden');
    assert(!creditBusy, 'Another credit operation is running');
    creditBusy = true;
    const epoch = creditEpoch,
      revision = w.revision,
      old = w.credit;
    try {
      const pass = value(f, 'pass');
      form.reset();
      if (old) {
        const opened = await openCredit(old, pass);
        assert(
          epoch === creditEpoch && !el('credit').hidden && w.credit?.ciphertext === old.ciphertext,
          'Vault changed or locked'
        );
        creditSession = opened.session;
        creditData = opened.data;
        creditCipher = old.ciphertext;
      } else {
        const session = await newCreditSession(pass),
          data = emptyCredit(),
          envelope = await sealCredit(data, session);
        assert(epoch === creditEpoch && !el('credit').hidden, 'Vault locked');
        w = (
          await store.mutate((x) => {
            x.credit = envelope;
          }, revision)
        ).workspace;
        endUndo();
        if (epoch === creditEpoch) {
          creditSession = session;
          creditData = data;
          creditCipher = envelope.ciphertext;
        }
      }
      creditTouch();
      render();
      statusAfterSave(await refreshLockCopy(), 'Credit vault ready.');
    } finally {
      creditBusy = false;
    }
  });
  bindForm('credit-refresh', async (f) => {
    await creditChange((d) => {
      d.refreshDays = Number(value(f, 'days'));
    }, 'Refresh interval saved.');
  });
  bindForm('credit-report-form', async (f, form) => {
    creditGuard();
    const epoch = creditEpoch;
    const file = f.get('pdf');
    assert(
      !previewMode || !(file instanceof File && file.size),
      'Do not import private documents into the portable demo'
    );
    let pdf;
    if (file instanceof File && file.size) {
      assert(file.size <= 2_000_000, 'PDF exceeds 2 MB');
      pdf = await archivePDF(new Uint8Array(await file.arrayBuffer()));
    }
    assert(epoch === creditEpoch, 'Vault locked');
    await creditChange((d) => {
      creditPick = addReport(d, {
        bureau: value(f, 'bureau'),
        date: value(f, 'date'),
        importedAt: localDay(),
        pdf,
      }).id;
    }, 'Report archived. Enter reviewed evidence next.');
    form.reset();
    form.elements.namedItem('date').value = localDay();
  });
  el('credit-selected').addEventListener('change', renderCreditDetails);
  for (const id of ['credit-from', 'credit-to'])
    el(id).addEventListener('change', renderCreditComparison);
  const selected = () => el('credit-selected').value;
  const amount = (f, k) => (value(f, k).trim() ? minor(value(f, k), 'USD') : null);
  bindForm('credit-observation', async (f, form) => {
    await creditChange(
      (d) =>
        addObservation(d, selected(), {
          alias: value(f, 'alias').trim(),
          kind: value(f, 'kind'),
          status: value(f, 'status'),
          balanceMinor: amount(f, 'balance'),
          limitMinor: amount(f, 'limit'),
          asOf: value(f, 'asOf'),
          page: Number(value(f, 'page')),
        }),
      'Reviewed account saved.'
    );
    form.reset();
    renderCreditDetails();
  });
  bindForm('credit-inquiry', async (f, form) => {
    await creditChange(
      (d) =>
        addInquiry(d, selected(), {
          alias: value(f, 'alias').trim(),
          date: value(f, 'date'),
          page: Number(value(f, 'page')),
        }),
      'Inquiry recorded.'
    );
    form.reset();
    renderCreditDetails();
  });
  bindForm('credit-case', async (f, form) => {
    await creditChange((d) => {
      addCase(
        d,
        selected(),
        Number(value(f, 'page')),
        value(f, 'issue').trim(),
        value(f, 'requested').trim()
      );
    }, 'Dispute draft created; nothing sent.');
    form.reset();
  });
  bindForm('credit-case-update', async (f) => {
    await creditChange(
      (d) =>
        updateCase(
          d,
          value(f, 'id'),
          value(f, 'state'),
          value(f, 'sentOn'),
          value(f, 'dueOn') || undefined
        ),
      'Dispute status saved.'
    );
  });
  el('credit-purge').addEventListener(
    'click',
    () =>
      void run(async () => {
        creditGuard();
        assert(!creditBusy, 'Credit operation in progress');
        if (
          !confirm(
            'Permanently remove the active encrypted credit vault? Export a backup first if needed.'
          )
        )
          return;
        lockCredit();
        await mutate((x) => {
          delete x.credit;
        }, 'Active credit vault deleted.');
      })
  );
  el('credit-sample').addEventListener(
    'click',
    () =>
      void run(async () => {
        assert(previewMode, 'Synthetic preview only');
        await creditChange((d) => {
          assert(!d.reports.length, 'Sample requires empty vault');
          const today = localDay(),
            earlier = shiftDay(today, -90);
          const a = addReport(d, { bureau: 'Experian', date: earlier, importedAt: today }),
            b = addReport(d, { bureau: 'Experian', date: today, importedAt: today }),
            c = addReport(d, { bureau: 'Equifax', date: today, importedAt: today });
          for (const [r, n] of [
            [a, 180000],
            [b, 80000],
            [c, 120000],
          ])
            addObservation(d, r.id, {
              alias: 'Sample card 1234',
              kind: 'revolving',
              balanceMinor: n,
              limitMinor: 500000,
              status: 'current',
              page: 2,
              asOf: r.date,
            });
          addInquiry(d, b.id, { alias: 'Sample lender', date: today, page: 5 });
        }, 'Synthetic reports loaded.');
      })
  );
}
function bindCreditArchive() {
  el('credit-export-vault').addEventListener(
    'click',
    () =>
      void run(() => {
        assert(w.credit && !masked, 'No credit vault available');
        creditDownload(
          new Blob([JSON.stringify(w.credit)], { type: 'application/json' }),
          'flowcredit-encrypted-vault.json'
        );
      })
  );
  el('credit-delete-locked').addEventListener(
    'click',
    () =>
      void run(async () => {
        assert(w.credit && !masked && !creditBusy, 'Credit vault unavailable');
        if (
          !confirm(
            'Delete the locked active vault? This cannot recover your passphrase. Old exports remain.'
          )
        )
          return;
        lockCredit();
        await mutate((x) => {
          delete x.credit;
        }, 'Active credit vault deleted.');
      })
  );
  bindForm('credit-restore-vault', async (f, form) => {
    assert(!masked && !el('credit').hidden && !creditBusy, 'Credit vault unavailable');
    assert(
      document.body.dataset.preview !== 'true',
      'Do not import private archives into the portable demo'
    );
    const file = f.get('file');
    assert(
      file instanceof File && file.size <= 11_000_000,
      'Select an encrypted credit vault under 11 MB'
    );
    const revision = w.revision,
      epoch = creditEpoch;
    creditBusy = true;
    try {
      const envelope = JSON.parse(await file.text());
      await openCredit(envelope, value(f, 'pass'));
      form.reset();
      assert(epoch === creditEpoch && !el('credit').hidden, 'Vault changed or locked');
      if (!confirm('Replace the active credit archive with this authenticated archive?')) return;
      w = (
        await store.mutate((x) => {
          x.credit = envelope;
        }, revision)
      ).workspace;
      endUndo();
      lockCredit();
      render();
      statusAfterSave(
        await refreshLockCopy(),
        'Encrypted credit archive restored. Unlock with its original passphrase.'
      );
    } finally {
      creditBusy = false;
      form.reset();
    }
  });
}
// Public offer terms are user-reviewed snapshots; simulations never mutate ledger balances.
function marketLink(label, href) {
  const a = make('a', label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function renderOpportunities() {
  const root = el('market-results'),
    panel = el('market-private');
  panel.hidden = masked;
  el('market-mask').hidden = !masked;
  if (masked) {
    root.replaceChildren();
    return;
  }
  const form = el('market-scenario'),
    f = new FormData(form);
  const state = w.opportunities ?? emptyOpportunities();
  const accountSelect = el('market-account'),
    oldAccount = accountSelect.value;
  accountSelect.replaceChildren(
    new Option('Select USD cash account', ''),
    ...w.accounts
      .filter(
        (a) =>
          !a.archived && a.currency === 'USD' && ['checking', 'savings', 'cash'].includes(a.kind)
      )
      .map((a) => new Option(a.name, a.id))
  );
  accountSelect.value = oldAccount;
  try {
    const scenario = {
      balanceMinor: minor(value(f, 'balance'), 'USD'),
      reserveMinor: minor(value(f, 'reserve'), 'USD'),
      currentBps: minor(value(f, 'rate'), 'USD'),
      days: Number(value(f, 'days')),
      eligibleDepositMinor: minor(value(f, 'deposit'), 'USD'),
      conditions: value(f, 'conditions'),
    };
    const rows = state.offers
      .filter((o) => !el('market-saved-only').checked || state.saved.includes(o.id))
      .map((o) => ({ o, r: compareOffer(o, scenario, localDay()) }));
    el('market-available').textContent =
      `Scenario cash above reserve: ${money(Math.max(0, scenario.balanceMinor - scenario.reserveMinor), 'USD')}. Estimates before tax; not an instruction to move funds.`;
    root.replaceChildren();
    for (const { o, r } of rows) {
      const card = make('article', '', 'market-card'),
        header = make('div', '', 'item');
      const label = make('div');
      label.append(make('small', `${o.provider} · ${r.state.toUpperCase()}`), make('h3', o.name));
      header.append(label, make('strong', `${(o.apyBps / 100).toFixed(2)}% APY`, 'market-rate'));
      card.append(
        header,
        make(
          'p',
          `Reviewed ${o.observed}${o.expires ? ' · offer expiry ' + o.expires : ''} · ${r.liquidity}`,
          'muted'
        ),
        make('p', o.notes || 'Check full provider terms, insurance and eligibility.', 'muted')
      );
      const metrics = make('div', '', 'market-metrics');
      for (const [name, n] of [
        ['Gross interest', r.interest],
        ['Fees & penalty', r.fee + r.penalty],
        ['Bonus counted', r.bonus],
        ['Difference vs current', r.incremental],
        ['If eligible bonus paid', r.conditionalIncremental],
      ]) {
        const metric = make('div');
        metric.append(
          make('small', name),
          make('strong', n === null ? 'Unknown' : money(n, 'USD'))
        );
        metrics.append(metric);
      }
      card.append(metrics);
      if (r.reason) card.append(make('p', r.reason, 'error'));
      if (r.state !== 'reviewed')
        card.append(
          make('p', 'Not a current verified offer. Recheck terms before acting.', 'muted')
        );
      const actions = make('div', '', 'market-actions');
      if (!o.sample) actions.append(marketLink('Original terms ↗', o.source));
      actions.append(
        btn(
          state.saved.includes(o.id) ? 'Remove from shortlist' : 'Save to shortlist',
          async () => {
            await mutate((x) => toggleSaved(x, o.id), 'Shortlist updated.');
          }
        ),
        btn('Delete snapshot', async () => {
          if (confirm('Delete this saved offer snapshot?'))
            await mutate((x) => removeOffer(x, o.id), 'Snapshot removed.');
        })
      );
      card.append(actions);
      root.append(card);
    }
    if (!rows.length) empty(root, 'Add a reviewed offer or load illustrative examples.');
  } catch (e) {
    empty(root, e instanceof Error ? e.message : String(e));
  }
  const filings = state.filings.slice(0, 100);
  el('market-filings-date').textContent = state.filingsAsOf
    ? `Most recent user-supplied snapshot: ${state.filingsAsOf} · ${state.filings.length} relevant filings · Showing up to 100. No listing or availability confirmation.`
    : 'No SEC snapshot loaded.';
  table(
    el('market-filings'),
    ['Issuer', 'Filing date', 'Snapshot date', 'Form', 'Evidence stage', 'Source'],
    filings.map((f) => [
      f.issuer,
      f.date,
      f.observed ?? 'Unknown',
      f.form,
      f.stage,
      marketLink('SEC filing ↗', f.source),
    ])
  );
  el('market-auctions-date').textContent = state.auctionsAsOf
    ? `User-supplied snapshot: ${state.auctionsAsOf} · ${state.auctions.length} auction rows · Showing up to 100. Historical results, not APY or an executable quote.`
    : 'No Treasury snapshot loaded.';
  table(
    el('market-auctions'),
    ['Auction date', 'Security', 'Term', 'High investment rate', 'Source'],
    state.auctions
      .slice(0, 100)
      .map((a) => [
        a.date,
        a.type,
        a.term,
        a.rate === null ? 'Not reported' : a.rate + '%',
        marketLink('Treasury data ↗', a.source),
      ])
  );
}
function bindOpportunities() {
  el('market-scenario').addEventListener('submit', (e) => e.preventDefault());
  el('market-scenario').addEventListener('input', renderOpportunities);
  el('market-use-account').addEventListener(
    'click',
    () =>
      void run(() => {
        assert(!masked, 'Privacy mode enabled');
        const id = el('market-account').value;
        const a = account(w, id);
        assert(
          !a.archived && a.currency === 'USD' && ['checking', 'savings', 'cash'].includes(a.kind),
          'Select an active USD cash account'
        );
        el('market-scenario').elements.namedItem('balance').value = decimal(
          Math.max(0, balances(w).get(id) ?? 0),
          'USD'
        );
        renderOpportunities();
      })
  );
  el('market-saved-only').addEventListener('change', renderOpportunities);
  const sample = el('market-sample');
  sample.addEventListener(
    'click',
    () =>
      void run(async () => {
        assert(!w.opportunities?.offers.some((o) => o.sample), 'Examples already loaded');
        await mutate((x) => loadSampleOffers(x, localDay()), 'Illustrative offers loaded.');
      })
  );
  bindForm('market-offer', async (f, form) => {
    const number = (k) => Number(value(f, k) || '0');
    const dollars = (k) => minor(value(f, k) || '0', 'USD');
    const optional = (k) => (value(f, k).trim() ? dollars(k) : null);
    await mutate(
      (x) =>
        saveOffer(x, {
          provider: value(f, 'provider').trim(),
          name: value(f, 'name').trim(),
          kind: value(f, 'kind'),
          source: value(f, 'source').trim(),
          observed: value(f, 'observed'),
          expires: value(f, 'expires') || null,
          apyBps: dollars('apy'),
          afterBps: optional('after'),
          promoDays: number('promo'),
          capMinor: optional('cap'),
          feeMinor: dollars('fee'),
          bonusMinor: dollars('bonus'),
          depositMinor: dollars('deposit'),
          holdDays: number('hold'),
          termDays: number('term'),
          penaltyMinor: optional('penalty'),
          notes: value(f, 'notes'),
          sample: false,
        }),
      'User-reviewed offer saved.'
    );
    form.reset();
    form.elements.namedItem('observed').value = localDay();
  });
  bindForm('market-data', async (f, form) => {
    const file = f.get('file');
    assert(file instanceof File && file.size <= 5_000_000, 'Choose a JSON file under 5 MB');
    const data = JSON.parse(await file.text()),
      asOf = value(f, 'observed');
    assert(asOf <= localDay(), 'Snapshot date is in the future');
    const type = value(f, 'type');
    if (type === 'sec') {
      const rows = readSEC(data);
      await mutate((x) => {
        const s = (x.opportunities ??= emptyOpportunities());
        const map = new Map(s.filings.map((r) => [r.id, r]));
        for (const r of rows) {
          assert(r.date <= asOf, 'Filing date exceeds snapshot date');
          const old = map.get(r.id);
          if (!old?.observed || old.observed <= asOf) map.set(r.id, { ...r, observed: asOf });
        }
        s.filings = [...map.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 1000);
        s.filingsAsOf = [s.filingsAsOf ?? asOf, asOf].sort().at(-1);
      }, `${rows.length} relevant SEC filings imported.`);
    } else {
      assert(type === 'treasury', 'Unknown catalog type');
      const rows = readTreasury(data);
      assert(
        rows.every((r) => r.date <= asOf),
        'Auction date exceeds snapshot date'
      );
      await mutate((x) => {
        const s = (x.opportunities ??= emptyOpportunities());
        s.auctions = rows;
        s.auctionsAsOf = asOf;
      }, `${rows.length} Treasury auction rows imported.`);
    }
    form.reset();
    form.elements.namedItem('observed').value = localDay();
  });
}
