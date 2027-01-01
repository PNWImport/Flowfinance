/**
 * Browser notifications for FlowFinance V3.
 *
 * Surfaces budget alerts and upcoming recurring bills using the Notification API.
 * Everything runs on-device — no push server required. Requires the user to grant
 * notification permission; silently does nothing when denied or not supported.
 */
import { decimal, report } from './domain.js';

/** Request notification permission. Returns true if granted. */
export async function requestNotificationPermission() {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  const result = await Notification.requestPermission();
  return result === 'granted';
}

export function notificationsSupported() {
  return 'Notification' in window;
}

export function notificationsGranted() {
  return 'Notification' in window && Notification.permission === 'granted';
}

/** How long to wait for the service worker, which is still installing on a first visit. */
const WORKER_WAIT = 10_000;

/**
 * Show a browser notification. No-op when permission is not granted.
 * Chrome on Android refuses `new Notification()` in a page and shows notifications only through the
 * service worker, so that is the second way tried. A click is then handled in sw.js.
 * @param {string} title
 * @param {object} opts  - body, tag, icon (optional)
 * @returns {Promise<boolean>} whether the browser accepted the notification
 */
export async function notify(title, opts = {}) {
  if (!notificationsGranted()) return false;
  const options = { icon: './icon.svg', ...opts };
  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch {
    // Fall through to the service worker.
  }
  const worker = globalThis.navigator?.serviceWorker;
  if (!worker) return false;
  let timer;
  try {
    const registration = await Promise.race([
      worker.ready,
      new Promise((resolve) => (timer = setTimeout(resolve, WORKER_WAIT))),
    ]);
    if (!registration) return false;
    await registration.showNotification(title, options);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run the daily notification check: budget-over-limit alerts + bills due today or overdue.
 * Call once on app open and once when the workspace changes.
 */
export function runNotificationCheck(w, today) {
  if (!notificationsGranted()) return;

  // --- Budget alerts ---
  // Net spending from the same report the Budget page uses: one currency, splits by part, refunds deducted.
  const month = today.slice(0, 7);
  const totals = report({ entries: w.entries ?? [] }, { from: month + '-01', to: today });
  for (const b of w.budgets ?? []) {
    if (b.month !== month) continue;
    const spent = totals.get(b.currency)?.categories.get(b.category) ?? 0;
    if (spent >= b.limitMinor && b.limitMinor > 0) {
      const over = spent - b.limitMinor;
      notify(`Budget: ${b.category}`, {
        body:
          over > 0
            ? `Over budget by ${decimal(over, b.currency)} ${b.currency}`
            : `Reached budget limit for ${b.category}`,
        tag: `budget-${b.id}-${month}`,
      });
    }
  }

  // --- Recurring bills due today or overdue ---
  for (const s of w.planning?.schedules ?? []) {
    if (s.kind !== 'expense' || s.active === false) continue;
    const acct = (w.accounts ?? []).find((a) => a.id === s.accountId);
    if (acct?.archived) continue;
    // Check if there is an upcoming occurrence on or before today that has not been recorded
    const dueDate = s.start <= today ? s.start : null;
    if (!dueDate) continue;
    // Find the most recent occurrence on or before today
    // Each occurrence is counted from the start date and clamped to the month's last day, so a
    // bill on the 31st falls on Feb 28/29, Apr 30 and so on, and returns to the 31st after.
    const start = new Date(s.start + 'T00:00:00Z');
    const todayDate = new Date(today + 'T00:00:00Z');
    const nth = (k) => {
      if (s.frequency === 'weekly') return new Date(start.getTime() + k * 7 * 86400000);
      const months = s.frequency === 'monthly' ? k : s.frequency === 'yearly' ? 12 * k : null;
      if (months === null) return k === 0 ? start : null;
      const y = start.getUTCFullYear();
      const m = start.getUTCMonth() + months;
      const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      return new Date(Date.UTC(y, m, Math.min(start.getUTCDate(), lastDay)));
    };
    let last = null;
    for (let k = 0; ; k++) {
      const d = nth(k);
      if (!d || d > todayDate) break;
      last = d.toISOString().slice(0, 10);
    }
    if (!last || (s.end && last > s.end)) continue;
    // Recorded from the schedule (which survives a rename), or typed in by hand
    const recorded = (w.entries ?? []).some(
      (e) =>
        e.sourceId === `recurring:${s.id}:${last}` ||
        (e.date === last && e.description === s.description && e.accountId === s.accountId)
    );
    if (!recorded) {
      const amount = acct
        ? decimal(s.amountMinor, acct.currency)
        : (s.amountMinor / 100).toFixed(2);
      notify(`Bill due: ${s.description}`, {
        body: `${last <= today ? (last < today ? 'Overdue since ' + last : 'Due today') : 'Due ' + last} · ${amount} ${acct?.currency ?? ''}`,
        tag: `recurring-${s.id}-${last}`,
      });
    }
  }
}
