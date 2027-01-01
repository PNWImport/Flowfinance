/**
 * Warns where the browser may delete the workspace by itself. WebKit removes a site's stored data after
 * 7 days of browser use without a visit; apps on the iPhone or iPad Home Screen are exempt, but keep their
 * own storage, so they start empty. Sources: https://webkit.org/tracking-prevention/ and
 * https://bugs.webkit.org/show_bug.cgi?id=181849
 */
const DISMISSED = 'ff-v3-storage-notice';

/** The advice for this browser as { title, text }, or null where no such rule applies. */
export function storageAdvice({ vendor, touchPoints, installed }) {
  // Every browser on iPhone and iPad runs on WebKit and reports Apple as the vendor, as Safari does on a Mac.
  if (!/^Apple/.test(vendor ?? '') || installed) return null;
  if (touchPoints > 1)
    return {
      title: 'Add FlowFinance to your Home Screen',
      text:
        'Browsers on iPhone and iPad can delete this site’s data after 7 days of use without a visit. ' +
        'Home Screen apps are exempt: tap Share, then Add to Home Screen, and use FlowFinance from there. ' +
        'It starts empty there. If you have already entered data, download a backup here first and restore it there.',
    };
  return {
    title: 'Safari can delete your data',
    text:
      'Safari deletes this site’s data after 7 days of use without a visit. Open FlowFinance at least ' +
      'once a week, and keep an encrypted backup.',
  };
}

const currentAdvice = () =>
  storageAdvice({
    vendor: navigator.vendor,
    touchPoints: navigator.maxTouchPoints,
    installed: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches,
  });

/** Fills the Overview card, which can be dismissed, and the note under Backup & data, which stays. */
export function showStorageNotice() {
  const advice = currentAdvice();
  if (!advice) return;
  const card = document.getElementById('storage-notice'),
    note = document.getElementById('storage-note');
  card.querySelector('h2').textContent = advice.title;
  card.querySelector('p').textContent = advice.text;
  note.textContent = advice.text;
  note.hidden = false;
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(DISMISSED) === '1';
  } catch {
    /* storage blocked: show it */
  }
  card.hidden = dismissed;
  document.getElementById('storage-notice-dismiss').addEventListener('click', () => {
    card.hidden = true;
    try {
      localStorage.setItem(DISMISSED, '1');
    } catch {
      /* storage blocked: it returns next time */
    }
  });
}
