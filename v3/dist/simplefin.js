/**
 * SimpleFIN Bridge integration for FlowFinance V3.
 *
 * Users subscribe directly to SimpleFIN (~$1.50/month at simplefin.org).
 * FlowFinance never sees bank credentials — the user generates a one-time
 * setup token on the SimpleFIN site and pastes it here once.
 *
 * Data flows: User's browser → bridge.simplefin.org → FlowFinance (local only).
 * No FlowFinance server is involved. No credentials leave the user's device.
 *
 * SimpleFIN Bridge spec: https://www.simplefin.org/protocol.html
 */

const SF_KEY = 'ff-v3-simplefin-url'; // localStorage: base64url of access URL (optionally vault-encrypted)

// --- Storage helpers (plain; vault layer wraps these in app.js) ---

export function simplefinStored() {
  return !!localStorage.getItem(SF_KEY);
}

export function simplefinGetUrl() {
  const raw = localStorage.getItem(SF_KEY);
  return raw ? atob(raw) : null;
}

export function simplefinSetUrl(accessUrl) {
  localStorage.setItem(SF_KEY, btoa(accessUrl));
}

export function simplefinClear() {
  localStorage.removeItem(SF_KEY);
}

/**
 * Exchange a one-time setup token for a permanent access URL.
 * Returns the access URL string.
 * @param {string} setupToken  The token from simplefin.org/token
 */
export async function simplefinClaim(setupToken) {
  const decoded = atob(setupToken.trim());
  const resp = await fetch(decoded, { method: 'POST' });
  if (!resp.ok) throw new Error(`SimpleFIN claim failed: ${resp.status} ${resp.statusText}`);
  const url = (await resp.text()).trim();
  if (!url.startsWith('https://')) throw new Error('Unexpected access URL from SimpleFIN.');
  return url;
}

/**
 * Fetch the account list from SimpleFIN Bridge.
 * @param {string} accessUrl
 * @returns {Promise<Array<{id,name,currency,balance,balanceDate}>>}
 */
export async function simplefinAccounts(accessUrl) {
  const url = new URL('/accounts', accessUrl);
  const resp = await fetch(url.toString(), { headers: basicAuthHeaders(accessUrl) });
  if (resp.status === 403)
    throw new Error(
      'SimpleFIN access denied — your token may have expired. Re-enter it in settings.'
    );
  if (!resp.ok) throw new Error(`SimpleFIN accounts failed: ${resp.status}`);
  const data = await resp.json();
  return (data['accounts'] ?? []).map((a) => ({
    id: a['id'],
    name: a['name'] ?? 'Unnamed',
    currency: (a['currency'] ?? 'USD').toUpperCase(),
    balance: a['balance'],
    balanceDate: a['balance-date'],
    org: a['org']?.['name'] ?? '',
  }));
}

/**
 * Fetch transactions for one account since `startDate` (YYYY-MM-DD).
 * @param {string} accessUrl
 * @param {string} accountId   SimpleFIN account id
 * @param {string} startDate   ISO date string YYYY-MM-DD
 * @returns {Promise<Array<{id,posted,amount,description,memo}>>}
 */
export async function simplefinTransactions(accessUrl, accountId, startDate) {
  const url = new URL('/accounts', accessUrl);
  url.searchParams.set(
    'start-date',
    String(Math.floor(new Date(startDate + 'T00:00:00Z').getTime() / 1000))
  );
  const resp = await fetch(url.toString(), { headers: basicAuthHeaders(accessUrl) });
  if (!resp.ok) throw new Error(`SimpleFIN transactions failed: ${resp.status}`);
  const data = await resp.json();
  const account = (data['accounts'] ?? []).find((a) => a['id'] === accountId);
  if (!account) return [];
  return (account['transactions'] ?? []).map((t) => ({
    id: t['id'],
    posted: isoFromUnix(t['posted']),
    amount: t['amount'],
    description: (t['description'] ?? '').trim(),
    memo: (t['memo'] ?? '').trim(),
  }));
}

// --- Helpers ---

/** Build Basic Auth headers from an access URL that embeds credentials. */
function basicAuthHeaders(accessUrl) {
  const u = new URL(accessUrl);
  if (!u.username) return {};
  const creds = btoa(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`);
  return { Authorization: `Basic ${creds}` };
}

function isoFromUnix(unix) {
  return new Date(Number(unix) * 1000).toISOString().slice(0, 10);
}
