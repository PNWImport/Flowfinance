import { replaceWorkspace, resetWorkspace } from './lifecycle.js';
import { assert, emptyWorkspace, validate } from './domain.js';
/** Delete a whole database. Resolves when it is gone. A page that still has it open holds the deletion up:
 * `onBlocked` is called then, and the promise settles once that page lets go. */
export function deleteDatabase(name, onBlocked) {
    return new Promise((resolve, reject) => {
        const r = indexedDB.deleteDatabase(name);
        r.onsuccess = () => resolve();
        r.onerror = () => reject(r.error);
        r.onblocked = () => onBlocked?.();
    });
}
export const WORKSPACE_DB = 'FlowFinanceV3Development';
/** One versioned workspace record; every write uses a single read-write IDB transaction.
 * No legacy database is opened. Completion is acknowledged only on commit. */
export class WorkspaceStore {
    db;
    /** Runs before every ordinary write and may throw to refuse it. The app uses this to pause writes while
     * the encrypted lock copy cannot be read. Restore and reset are explicit replacements and skip it. */
    guard = null;
    constructor(db) {
        this.db = db;
    }
    static open(name = WORKSPACE_DB) {
        return new Promise((resolve, reject) => {
            const r = indexedDB.open(name, 1);
            let blocked = false;
            r.onupgradeneeded = () => { const s = r.result.createObjectStore('workspace'); s.add(emptyWorkspace(), 'current'); };
            r.onerror = () => reject(r.error);
            r.onblocked = () => { blocked = true; reject(new Error('Close other tabs before upgrading')); };
            r.onsuccess = () => { if (blocked) {
                r.result.close();
                return;
            } r.result.onversionchange = () => r.result.close(); resolve(new WorkspaceStore(r.result)); };
        });
    }
    close() { this.db.close(); }
    read() {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction('workspace', 'readonly');
            const r = tx.objectStore('workspace').get('current');
            let value;
            let error;
            r.onsuccess = () => { try {
                value = r.result;
                validate(value);
            }
            catch (e) {
                error = e;
                tx.abort();
            } };
            tx.oncomplete = () => resolve(value);
            tx.onabort = () => reject(error ?? tx.error ?? new Error('Read aborted'));
            tx.onerror = () => { };
        });
    }
    /** Ordinary write: the guard runs first, and a refusal rejects without touching the database. */
    mutate(fn, expectedRevision) {
        if (this.guard) {
            try {
                this.guard();
            }
            catch (e) {
                return Promise.reject(e);
            }
        }
        return this.commit(fn, expectedRevision);
    }
    /** Mutation must be synchronous. No awaits inside the transaction. */
    commit(fn, expectedRevision) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction('workspace', 'readwrite');
            const store = tx.objectStore('workspace');
            const r = store.get('current');
            let error;
            let value;
            let result;
            r.onsuccess = () => { try {
                value = r.result;
                validate(value);
                assert(expectedRevision === undefined || value.revision === expectedRevision, 'Data changed in another operation. Reload and retry.');
                const revision = value.revision;
                result = fn(value);
                if (result && typeof result.then === 'function') {
                    void Promise.resolve(result).catch(() => { });
                    throw new Error('Async mutation is not supported');
                }
                assert(value.revision === revision, 'Mutation must not alter revision');
                value.revision++;
                validate(value);
                store.put(value, 'current');
            }
            catch (e) {
                error = e;
                tx.abort();
            } };
            tx.oncomplete = () => resolve({ workspace: value, result });
            tx.onabort = () => reject(error ?? tx.error ?? new Error('Write aborted'));
            tx.onerror = () => { };
        });
    }
    replace(snapshot, expectedRevision) { const copy = structuredClone(snapshot); validate(copy); return this.commit(w => replaceWorkspace(w, copy), expectedRevision); }
    reset(confirmation, expectedRevision) { return this.commit(w => resetWorkspace(w, confirmation), expectedRevision); }
}
