// Speech input against a made-up browser: every tap must end in one result, whatever the browser does or fails to do.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  allowService,
  canRunOnDevice,
  download,
  joinResults,
  listen,
  onDevice,
  serviceAllowed,
  voiceLanguage,
  voiceMode,
  voiceProblem,
} from '../../v3/dist/voice.js';

const heard = (...texts) => ({ results: texts.map((transcript) => [{ transcript }]) });
let rec; // the recognition made last
function fakeBrowser({
  script = () => {},
  available,
  install,
  microphone = 'granted',
  ...nav
} = {}) {
  class Fake {
    log = [];
    constructor() {
      rec = this;
    }
    start() {
      this.log.push('start');
      script(this);
    }
    stop() {
      this.log.push('stop');
      this.onstop?.();
    }
    abort() {
      this.log.push('abort');
    }
  }
  if (available) {
    Fake.available = available;
    Fake.install = install;
    Object.defineProperty(Fake.prototype, 'processLocally', { value: false, writable: true });
  }
  globalThis.webkitSpeechRecognition = Fake;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      maxTouchPoints: 0,
      permissions: { query: async () => ({ state: microphone }) },
      ...nav,
    },
  });
  globalThis.matchMedia = () => ({ matches: nav.maxTouchPoints > 0 });
}
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
beforeEach(() => {
  const stored = new Map();
  globalThis.localStorage = {
    getItem: (k) => stored.get(k) ?? null,
    setItem: (k, v) => stored.set(k, String(v)),
    removeItem: (k) => stored.delete(k),
  };
});
afterEach(() => {
  delete globalThis.webkitSpeechRecognition;
  delete globalThis.SpeechRecognition;
  delete globalThis.matchMedia;
  delete globalThis.localStorage;
  if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator);
});

/** Listens with short limits and resolves to everything that was reported, a little after the first outcome. */
const SHORT = { ask: 60, start: 30, silence: 30, pause: 30, total: 200, end: 20 };
const outcome = (options = {}) =>
  new Promise((done) => {
    const calls = [];
    const end = (kind) => (value) => {
      calls.push([kind, value]);
      if (calls.length === 1) setTimeout(() => done(calls), 80);
    };
    const handle = listen({
      lang: 'en-US',
      onText: () => {},
      onDone: end('done'),
      onError: end('error'),
      limits: SHORT,
      ...options,
    });
    options.withHandle?.(handle);
  });

test('a sentence is reported once, with the live text on the way', async () => {
  const live = [];
  fakeBrowser({
    script: (r) =>
      setTimeout(() => {
        r.onstart();
        r.onresult(heard('I spent'));
        r.onresult(heard("I spent $150 at Lowe's"));
        r.onend();
        r.onend();
      }),
  });
  assert.deepEqual(await outcome({ onText: (t) => live.push(t) }), [
    ['done', "I spent $150 at Lowe's"],
  ]);
  assert.deepEqual(live, ['I spent', "I spent $150 at Lowe's"]);
  assert.deepEqual([rec.lang, rec.continuous, rec.interimResults], ['en-US', false, true]);
  assert.equal(rec.processLocally, undefined, 'the service is used unless told otherwise');
  assert.equal(rec.log.at(-1), 'abort', 'the microphone is closed');
});

test('a browser that goes quiet or never reports the end still gives the sentence', async () => {
  fakeBrowser({
    script: (r) =>
      setTimeout(() => {
        r.onstart();
        r.onresult(heard('coffee 4 dollars'));
      }),
  });
  assert.deepEqual(await outcome(), [['done', 'coffee 4 dollars']]);
  assert.deepEqual(rec.log, ['start', 'stop', 'abort']);
});

test('Stop ends at once with what the browser makes of it', async () => {
  fakeBrowser({
    script: (r) => {
      r.onstop = () => {
        r.onresult(heard('spent 20 at Target'));
        r.onend();
      };
      setTimeout(() => {
        r.onstart();
        r.onresult(heard('spent 20 at'));
      });
    },
  });
  const calls = await outcome({
    limits: { ...SHORT, pause: 5000 },
    withHandle: (h) => setTimeout(h.stop, 20),
  });
  assert.deepEqual(calls, [['done', 'spent 20 at Target']]);
});

test('errors are reported once, and half a sentence is never used', async () => {
  for (const code of ['not-allowed', 'network', 'audio-capture', 'aborted']) {
    fakeBrowser({
      script: (r) =>
        setTimeout(() => {
          r.onstart();
          r.onresult(heard('I spent $15'));
          r.onerror({ error: code });
          r.onend();
        }),
    });
    assert.deepEqual(await outcome(), [['error', code]]);
  }
});

test('silence, a refusal and a browser that never answers all end in an error', async () => {
  fakeBrowser({ script: (r) => setTimeout(() => r.onstart()) });
  assert.deepEqual(await outcome(), [['error', 'no-speech']]);
  fakeBrowser({ script: () => {} });
  assert.deepEqual(await outcome(), [['error', 'no-answer']]);
  fakeBrowser({
    script: () => {
      throw new DOMException('no', 'InvalidStateError');
    },
  });
  assert.deepEqual(await outcome(), [['error', 'service-not-allowed']]);
  for (const code of ['no-speech', 'no-answer', 'network', 'something-new'])
    assert.match(voiceProblem(code), /\. You can also type it\.$/);
});

test('while the browser asks for the microphone, it gets more time than without a question', async () => {
  const startsAfter = (ms) => (r) =>
    setTimeout(() => {
      r.onstart?.();
      r.onresult?.(heard('gum 1 dollar'));
      r.onend?.();
    }, ms);
  const limits = { ...SHORT, ask: 400, start: 30 };
  fakeBrowser({ script: startsAfter(120), microphone: 'prompt' });
  assert.deepEqual(await outcome({ limits }), [['done', 'gum 1 dollar']]);
  fakeBrowser({ script: startsAfter(120), microphone: 'granted' });
  assert.deepEqual(await outcome({ limits }), [['error', 'no-answer']]);
});

test('cancel closes the microphone and reports nothing', async () => {
  fakeBrowser({
    script: (r) =>
      setTimeout(() => {
        r.onstart();
        r.onresult(heard('spent 20'));
        setTimeout(() => r.onend(), 20);
      }),
  });
  const calls = [];
  const note = (x) => calls.push(x);
  const handle = listen({ lang: 'en-US', onDone: note, onError: note, limits: SHORT });
  setTimeout(handle.cancel, 10);
  await new Promise((r) => setTimeout(r, 120));
  handle.stop();
  assert.deepEqual(calls, []);
  assert.equal(rec.log.at(-1), 'abort');
});

test('a microphone that opens after cancel is closed again', async () => {
  fakeBrowser();
  const calls = [];
  const note = (x) => calls.push(x);
  const handle = listen({ lang: 'en-US', onDone: note, onError: note, limits: SHORT });
  handle.cancel();
  rec.log = [];
  rec.onstart();
  assert.deepEqual(rec.log, ['abort']);
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual([calls, rec.log], [[], ['abort']], 'no timer is left running');
});

test('phones that repeat each longer guess do not repeat the amount', () => {
  const join = (...texts) => joinResults(heard(...texts).results);
  assert.equal(
    join('I', 'I spent', 'I spent $20', 'I spent $20 at Target'),
    'I spent $20 at Target'
  );
  assert.equal(join('i spent $20', 'I spent $20.'), 'I spent $20.');
  assert.equal(join('I spent $20', ' at Target'), 'I spent $20 at Target');
  assert.equal(join('spent 20', '20'), 'spent 20 20', 'kept, so the reader asks');
  assert.equal(join('', '  '), '');
  assert.equal(join('x'.repeat(900)).length, 900, 'the card says when it is too long');
});

test('on the device: checked first, in the user’s English, then American', async () => {
  fakeBrowser();
  assert.equal(canRunOnDevice(), false);
  assert.deepEqual(await onDevice('en-GB'), { state: 'unavailable', lang: 'en-GB' });

  const asked = [];
  const answers = { 'en-GB': 'unavailable', 'en-US': 'downloadable' };
  fakeBrowser({
    available: async ({ langs, processLocally }) => {
      asked.push([langs[0], processLocally]);
      return answers[langs[0]];
    },
    install: async () => true,
    script: (r) => setTimeout(() => r.onend()),
  });
  assert.equal(canRunOnDevice(), true);
  assert.deepEqual(await onDevice('en-GB'), { state: 'downloadable', lang: 'en-US' });
  assert.deepEqual(asked, [
    ['en-GB', true],
    ['en-US', true],
  ]);
  assert.equal(await download('en-US'), true);
  await outcome({ local: true });
  assert.equal(rec.processLocally, true);

  fakeBrowser({ available: () => new Promise(() => {}), install: async () => false });
  assert.equal((await onDevice('en-US', 20)).state, 'unavailable', 'no answer is not a yes');
  assert.equal(await download('en-US'), false);
  fakeBrowser({
    available: async () => {
      throw new Error('policy');
    },
    install: async () => {
      throw new Error('offline');
    },
  });
  assert.equal((await onDevice('en-US')).state, 'unavailable');
  assert.equal(await download('en-US'), false);
});

test('the speech service is off until it is allowed, and can be turned off again', () => {
  assert.equal(serviceAllowed(), false);
  allowService(true);
  assert.equal(serviceAllowed(), true);
  allowService(false);
  assert.equal(serviceAllowed(), false);
  globalThis.localStorage = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
  };
  allowService(true);
  assert.equal(serviceAllowed(), false);
});

test('which way in: recognition, the keyboard’s microphone, or typing', () => {
  fakeBrowser();
  assert.equal(voiceMode(), 'speech');
  fakeBrowser({ standalone: true, maxTouchPoints: 5 });
  assert.equal(voiceMode(), 'keyboard', 'an iPhone Home Screen app');
  fakeBrowser({ maxTouchPoints: 5 });
  delete globalThis.webkitSpeechRecognition;
  assert.equal(voiceMode(), 'keyboard', 'a phone browser without recognition');
  fakeBrowser();
  delete globalThis.webkitSpeechRecognition;
  assert.equal(voiceMode(), 'none');
  assert.equal(voiceLanguage(['de-DE', 'en-GB', 'en-US']), 'en-GB');
  assert.equal(voiceLanguage(['de-DE', 'en']), 'en-US');
  assert.equal(voiceLanguage([]), 'en-US');
});
