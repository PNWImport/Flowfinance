/**
 * Statement inbox: a folder the user picks once (File System Access API, Chromium browsers), or a
 * one-off multi-file pick elsewhere. Files are only read, never written, moved or deleted. The folder
 * handle is kept in its own IndexedDB database so the workspace schema is untouched.
 */
export const INBOX_EXTENSIONS = /\.(csv|tsv|xlsx|ofx|qfx|pdf)$/i;
export const MAX_INBOX_FILES = 200;
export const MAX_FILE_BYTES = 5_000_000;
export const MAX_PDF_BYTES = 20_000_000;
export const INBOX_DB = 'flowfinance-v3-inbox';
const STORE = 'handles', KEY = 'folder';
export const folderSupported = () => typeof globalThis.showDirectoryPicker === 'function';
function open() {
    return new Promise((resolve, reject) => {
        const r = indexedDB.open(INBOX_DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}
async function tx(mode, fn) {
    const db = await open();
    try {
        return await new Promise((resolve, reject) => {
            const t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE));
            t.oncomplete = () => resolve(req?.result);
            t.onerror = t.onabort = () => reject(t.error);
        });
    }
    finally {
        db.close();
    }
}
/** Best effort: a browser that cannot store handles simply forgets the folder on reload. */
export async function saveFolder(handle) {
    try {
        await tx('readwrite', s => s.put(handle, KEY));
        return true;
    }
    catch {
        return false;
    }
}
export async function loadFolder() {
    try {
        return (await tx('readonly', s => s.get(KEY))) ?? undefined;
    }
    catch {
        return undefined;
    }
}
export async function forgetFolder() {
    try {
        await tx('readwrite', s => s.delete(KEY));
    }
    catch { /* nothing stored */ }
}
/** 'granted' | 'prompt' | 'denied'. Asking (request = true) needs a user gesture. */
export async function folderPermission(handle, request = false) {
    const opts = { mode: 'read' };
    let state = typeof handle.queryPermission === 'function' ? await handle.queryPermission(opts) : 'granted';
    if (state === 'prompt' && request && typeof handle.requestPermission === 'function')
        state = await handle.requestPermission(opts);
    return state;
}
/** Top-level statement files in the folder, newest first, capped. Sub-folders are not read. */
export async function listFolder(handle) {
    const files = [];
    for await (const entry of handle.values()) {
        if (entry.kind === 'file' && INBOX_EXTENSIONS.test(entry.name))
            files.push(await entry.getFile());
    }
    return pickFiles(files);
}
export function pickFiles(files) {
    return [...files].filter(f => INBOX_EXTENSIONS.test(f.name)).sort((a, b) => b.lastModified - a.lastModified || a.name.localeCompare(b.name)).slice(0, MAX_INBOX_FILES);
}
export async function sha256(file) {
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), x => x.toString(16).padStart(2, '0')).join('');
}
/** Annotates files with their fingerprint and whether a live (not rolled back) statement batch already holds them. */
export async function inboxStatus(files, statements = []) {
    const imported = new Map((statements ?? []).filter(b => !b.rolledBack).map(b => [b.sha256, b]));
    const out = [];
    for (const file of files) {
        if (file.size === 0 || file.size > (/\.pdf$/i.test(file.name) ? MAX_PDF_BYTES : MAX_FILE_BYTES)) {
            out.push({ file, status: file.size ? 'too-large' : 'empty' });
            continue;
        }
        const hash = await sha256(file);
        out.push({ file, hash, status: imported.has(hash) ? 'imported' : 'new', batch: imported.get(hash) });
    }
    return out;
}
