/**
 * Browser notifications for FlowFinance V3.
 *
 * Surfaces budget alerts and upcoming recurring bills using the Notification API.
 * Everything runs on-device — no push server required. Requires the user to grant
 * notification permission; silently does nothing when denied or not supported.
 */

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

/**
 * Show a browser notification. No-op when permission is not granted.
 * @param {string} title
 * @param {object} opts  - body, tag, icon (optional)
 */
export function notify(title, opts = {}) {
  if (!notificationsGranted()) return;
  try {
    const n = new Notification(title, {
      icon: '/v3/icon-192.png',
      badge: '/v3/icon-192.png',
      ...opts,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Notifications may throw in some contexts (e.g. insecure origin in tests).
  }
}

/**
 * Run the daily notification check: budget-over-limit alerts + bills due today or overdue.
 * Call once on app open and once when the workspace changes.
 */
export function runNotificationCheck(w, today) {
  if (!notificationsGranted()) return;

  // --- Budget alerts ---
  const month = today.slice(0, 7);
  for (const b of w.budgets ?? []) {
    if (b.month !== month) continue;
    // Compute actual spend from entries
    const spent = (w.entries ?? [])
      .filter(
        (e) =>
          e.date >= month + '-01' &&
          e.date <= today &&
          e.accountId &&
          e.category === b.category &&
          e.kind === 'expense'
      )
      .reduce((sum, e) => sum + Math.abs(e.deltaMinor), 0);
    if (spent >= b.limitMinor && b.limitMinor > 0) {
      const over = spent - b.limitMinor;
      notify(`Budget: ${b.category}`, {
        body:
          over > 0
            ? `Over budget by ${(over / 100).toFixed(2)} ${b.currency}`
            : `Reached budget limit for ${b.category}`,
        tag: `budget-${b.id}-${month}`,
      });
    }
  }

  // --- Recurring bills due today or overdue ---
  for (const s of w.planning?.schedules ?? []) {
    if (s.kind !== 'expense') continue;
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
    // Check if already recorded
    const recorded = (w.entries ?? []).some(
      (e) => e.date === last && e.description === s.description && e.accountId === s.accountId
    );
    if (!recorded) {
      const amount = s.amountMinor / 100;
      notify(`Bill due: ${s.description}`, {
        body: `${last <= today ? (last < today ? 'Overdue since ' + last : 'Due today') : 'Due ' + last} · ${amount.toFixed(2)} ${(w.accounts ?? []).find((a) => a.id === s.accountId)?.currency ?? ''}`,
        tag: `recurring-${s.id}-${last}`,
      });
    }
  }
}
