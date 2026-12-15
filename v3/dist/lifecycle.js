import { assert, emptyWorkspace, validate } from './domain.js';
/** Replacement is intentionally a complete snapshot, not a merge. Retain the
 * destination revision so stale writers cannot resurrect the previous workspace. */
export function replaceWorkspace(target, source) {
    const copy = structuredClone(source);
    validate(copy);
    const revision = target.revision;
    const record = target;
    for (const key of Object.keys(record))
        delete record[key];
    Object.assign(target, { schema: copy.schema, revision, accounts: copy.accounts, entries: copy.entries, budgets: copy.budgets });
    for (const key of ['planning', 'receipts', 'statements', 'tax', 'credit', 'opportunities', 'investments']) {
        if (copy[key] !== undefined)
            record[key] = copy[key];
    }
}
export function resetWorkspace(target, confirmation) {
    assert(confirmation === 'DELETE ALL', 'Type DELETE ALL to confirm');
    replaceWorkspace(target, emptyWorkspace());
}
/** A migration/demo must never erase ancillary data from an apparently empty ledger. */
export function isPristine(w) {
    return !w.accounts.length && !w.entries.length && !w.budgets.length &&
        Object.keys(w).every(k => ['schema', 'revision', 'accounts', 'entries', 'budgets'].includes(k) || w[k] === undefined);
}
