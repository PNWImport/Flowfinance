/**
 * Speech to text through the browser's own Web Speech API. Nothing is recorded or kept here.
 *
 * Some browsers can do this on the device, after a one-time download. Otherwise the browser sends the recording to a
 * speech service, which the user has to allow first (serviceAllowed). Sources:
 * https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API
 */
const ALLOWED = 'ff-v3-voice-service';
const Recognition = () => globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;

/**
 * How words can get in: 'speech' with the browser's recognition, 'keyboard' with the microphone key that phone
 * keyboards have, or 'none'. Recognition does not work in an app on the iPhone Home Screen:
 * https://bugs.webkit.org/show_bug.cgi?id=225298
 */
export function voiceMode() {
  if (navigator.standalone === true) return 'keyboard';
  if (Recognition()) return 'speech';
  return navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches
    ? 'keyboard'
    : 'none';
}

/** The sentence reader knows English only, so the user's own English is used, else American. */
export const voiceLanguage = (languages = navigator.languages ?? []) =>
  languages.find((l) => /^en-[a-z]{2}$/i.test(l)) ?? 'en-US';

export function serviceAllowed() {
  try {
    return localStorage.getItem(ALLOWED) === '1';
  } catch {
    return false; // storage blocked: ask each time
  }
}
export function allowService(yes) {
  try {
    if (yes) localStorage.setItem(ALLOWED, '1');
    else localStorage.removeItem(ALLOWED);
  } catch {
    /* storage blocked: asked again next time */
  }
}

/** False where everything goes to the speech service, so that nothing needs to be awaited before listening. */
export const canRunOnDevice = () => {
  const R = Recognition();
  return typeof R?.available === 'function' && 'processLocally' in R.prototype;
};
/**
 * @returns {Promise<{state: 'available'|'downloadable'|'downloading'|'unavailable', lang: string}>} whether speech can
 * be turned into text on this device, and the language to use there.
 */
export async function onDevice(lang, wait = 3000) {
  if (!canRunOnDevice()) return { state: 'unavailable', lang };
  for (const l of new Set([lang, 'en-US'])) {
    let timer;
    const late = new Promise((done) => (timer = setTimeout(done, wait, 'unavailable')));
    const state = await Promise.race([
      Recognition().available({ langs: [l], processLocally: true }),
      late,
    ]).catch(() => 'unavailable');
    clearTimeout(timer);
    if (['available', 'downloadable', 'downloading'].includes(state)) return { state, lang: l };
  }
  return { state: 'unavailable', lang };
}
/** Downloads the language for use on this device. It can take minutes. Resolves to true once it is ready. */
export async function download(lang) {
  try {
    return (await Recognition().install({ langs: [lang], processLocally: true })) === true;
  } catch {
    return false;
  }
}

const fold = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}$€£]+/gu, ' ')
    .trim();
/** One text from a result list. Some phones add each longer guess as a new result instead of replacing the last. */
export function joinResults(results) {
  let text = '';
  for (const result of results) {
    const part = (result[0]?.transcript ?? '').replace(/\s+/g, ' ').trim();
    if (part) text = fold(part).startsWith(fold(text)) ? part : `${text} ${part}`;
  }
  return text;
}

/** Milliseconds: to answer a permission question, to start without one, of silence, after the last word, in all. */
const LIMITS = {
  ask: 60_000,
  start: 12_000,
  silence: 10_000,
  pause: 3000,
  total: 30_000,
  end: 3000,
};

/**
 * Listens for one sentence. Ends in exactly one call of onDone(text) or onError(code), however the browser behaves,
 * and in neither after cancel(). `local` keeps the recording on the device.
 */
export function listen({ lang, local = false, onText, onDone, onError, limits = {} }) {
  const limit = { ...LIMITS, ...limits };
  const timers = {};
  const after = (name, fn, ms = limit[name]) => {
    clearTimeout(timers[name]);
    timers[name] = setTimeout(fn, ms);
  };
  let rec,
    text = '',
    settled = false;
  const settle = (report, value) => {
    if (settled) return;
    settled = true;
    for (const t of Object.values(timers)) clearTimeout(t);
    try {
      rec?.abort(); // the microphone is never left open
    } catch {
      /* already closed */
    }
    report?.(value);
  };
  const finish = () => (text ? settle(onDone, text) : settle(onError, 'no-speech'));
  const stop = () => {
    if (settled) return;
    after('end', finish); // some browsers never report the end
    try {
      rec.stop();
    } catch {
      finish();
    }
  };
  // Reported after this function returns, so the caller always has the handle first.
  const fail = (code) => queueMicrotask(() => settle(onError, code));
  const noAnswer = () => settle(onError, 'no-answer');
  try {
    rec = new (Recognition())();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    if (local) rec.processLocally = true;
    let started = false;
    rec.onstart = () => {
      if (settled) return rec.abort(); // cancelled before the microphone was open
      started = true;
      clearTimeout(timers.ask);
      clearTimeout(timers.start);
      after('silence', stop);
      after('total', stop);
    };
    rec.onresult = (e) => {
      const heard = joinResults(e.results);
      if (settled || !heard || heard === text) return;
      text = heard;
      clearTimeout(timers.silence);
      after('pause', stop);
      onText?.(text);
    };
    // What was heard before an error may be cut off in the middle of a number, so it is not used as it is.
    rec.onerror = (e) =>
      text && e.error === 'no-speech' ? finish() : settle(onError, e.error || 'unknown');
    rec.onend = finish;
    after('ask', noAnswer);
    navigator.permissions
      ?.query({ name: 'microphone' })
      .then((p) => {
        if (p.state === 'granted' && !started && !settled) after('start', noAnswer);
      })
      .catch(() => {});
    rec.start();
  } catch (e) {
    fail(e?.name === 'NotAllowedError' ? 'not-allowed' : 'service-not-allowed');
  }
  return { stop, cancel: () => settle() };
}

const PROBLEMS = {
  'no-speech': 'I did not hear anything. Tap Speak to try again.',
  'audio-capture': 'No microphone was found.',
  'not-allowed':
    'The microphone is blocked for this site. You can allow it in your browser’s site settings.',
  'service-not-allowed': 'This browser does not offer speech recognition here.',
  network: 'Your browser could not reach its speech service.',
  'language-not-supported': 'Your browser’s speech recognition does not have English.',
  'no-answer': 'Your browser did not start listening.',
  aborted: 'Listening was interrupted. Tap Speak to try again.',
};
export const voiceProblem = (code) =>
  `${PROBLEMS[code] ?? 'Speech recognition stopped working.'} You can also type it.`;
