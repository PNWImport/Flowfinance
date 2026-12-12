import { verifyReceipts } from './decisions.js';
import { assert, validate } from './domain.js';
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const ITERATIONS = 600000;
const b64 = (v) => { let s = ''; for (let i = 0; i < v.length; i += 8192)
    s += String.fromCharCode(...v.subarray(i, i + 8192)); return btoa(s); };
function bytes(s, max) { assert(typeof s === 'string' && s.length <= Math.ceil(max / 3) * 4 + 4, 'Invalid backup field'); const raw = atob(s); assert(raw.length <= max, 'Backup exceeds size limit'); const out = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++)
    out[i] = raw.charCodeAt(i); return out; }
async function key(pass, salt) { assert(typeof pass === 'string' && pass.length >= 12 && pass.length <= 1024, 'Use a passphrase of 12–1024 characters'); const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']); return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
const aad = enc.encode('FlowFinance:backup:1:PBKDF2-SHA256:600000:AES-256-GCM');
export async function encryptBackup(w, pass) { validate(w); await verifyReceipts(w); const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)); const plaintext = enc.encode(JSON.stringify(w)); assert(plaintext.length <= 20_000_000, 'Workspace exceeds backup size limit'); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, await key(pass, salt), plaintext); return JSON.stringify({ format: 'FlowFinanceV3', version: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, cipher: 'AES-256-GCM', salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) }); }
export async function decryptBackup(text, pass) { assert(text.length <= 28_000_000, 'Backup exceeds size limit'); const b = JSON.parse(text); assert(b?.format === 'FlowFinanceV3' && b.version === 1 && b.kdf === 'PBKDF2-SHA256' && b.iterations === ITERATIONS && b.cipher === 'AES-256-GCM', 'Unsupported backup format'); const salt = bytes(b.salt, 16), iv = bytes(b.iv, 12), data = bytes(b.data, 20_000_016); assert(salt.length === 16 && iv.length === 12 && data.length >= 16, 'Malformed backup'); const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, await key(pass, salt), data); const w = JSON.parse(dec.decode(plain)); validate(w); await verifyReceipts(w); return w; }
