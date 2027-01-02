import { alreadyThere, budgetEffect, draftEntry } from './quickadd.js';
import { answerQuestion } from './quickask.js';
import { decimal, minor } from './domain.js';
import {
  allowService,
  canRunOnDevice,
  download,
  listen,
  onDevice,
  serviceAllowed,
  voiceLanguage,
  voiceMode,
  voiceProblem,
} from './voice.js';

/**
 * The Quick add card on the Overview: one spoken or typed sentence becomes a draft, and the draft waits for Approve,
 * Edit or Deny. Nothing reaches the ledger before Approve, and Approve saves exactly what the card shows. A question
 * gets an answer from the ledger instead.
 */
const el = (id) => document.getElementById(id);
const make = (tag, text = '', cls = '') => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const DIRECTION = { expense: 'Spent', income: 'Received', refund: 'Refund of' };
/** The page that fits a sentence that is not a purchase. */
const OPEN = { transfer: 'Open Move money', budget: 'Open Budget' };
const dayBefore = (day) => {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};
const inWords = (day, format) =>
  new Date(day + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...format });

/**
 * @param app what the card needs from the page: workspace(), masked(), today(), money(minor, currency),
 *   category(name), status(text), save(entry, message), run(fn, button), openTransfer(move), openBudget()
 */
export function bindQuickAdd(app) {
  const text = el('quick-text'),
    speak = el('quick-speak'),
    consent = el('quick-consent'),
    card = el('quick-draft'),
    fields = el('quick-fields'),
    field = (name) => card.elements.namedItem(name);
  let question, // the question whose answer is shown
    draft, // what draftEntry returned, while it waits for the user
    session, // the open microphone
    spoken = false, // how the last sentence came in
    turn = 0; // goes up when whatever was being waited for no longer matters

  const hint = (message, error = false) => {
    el('quick-hint').textContent = message;
    el('quick-hint').classList.toggle('error', error);
  };
  /** All of a part if it fits on the screen, and its heading in any case. */
  const reveal = (part) => {
    for (const e of [part, part.querySelector('h2, h3')]) e.scrollIntoView({ block: 'nearest' });
  };
  /** Back to the start: to the text box after typing, unless that opens a phone's keyboard, and else to Speak. */
  const rest = () => {
    reveal(el('quick-form'));
    const typing = !spoken && !matchMedia('(pointer: coarse)').matches;
    (speak.hidden || typing ? text : speak).focus({ preventScroll: true });
  };

  // ── Listening ──
  function quiet() {
    turn++;
    session?.cancel();
    session = undefined;
    speak.removeAttribute('data-listening');
    speak.querySelector('span').textContent = 'Speak';
    consent.hidden = true;
  }
  function renderService() {
    el('quick-service-on').hidden = voiceMode() !== 'speech' || !serviceAllowed();
  }
  function begin(lang, local) {
    speak.dataset.listening = '';
    speak.querySelector('span').textContent = 'Stop';
    hint(
      `Listening${local ? ' on this device' : ''}… Say what you spent, or ask about your money.`
    );
    rest();
    session = listen({
      lang,
      local,
      onText: (heard) => {
        text.value = heard;
      },
      onDone: (heard) => {
        quiet();
        text.value = heard.slice(0, text.maxLength);
        // What was cut off could be the amount, so no draft is made from it.
        if (heard.length > text.maxLength)
          hint(
            'That was too long to read at once. Shorten it, or say one purchase at a time.',
            true
          );
        else review();
      },
      onError: (code) => {
        quiet();
        if (local && ['language-not-supported', 'service-not-allowed'].includes(code))
          ask(undefined, 'This device could not do it after all.');
        else hint(voiceProblem(code), true);
      },
    });
  }
  async function start() {
    spoken = true;
    if (voiceMode() === 'keyboard') {
      text.focus();
      hint('Tap the microphone on your keyboard, speak, then tap Review.');
      return;
    }
    quiet();
    hint('One moment…');
    const mine = turn,
      lang = voiceLanguage();
    // Safari opens the microphone only inside the tap itself, so nothing is awaited where there is nothing to check.
    const device = canRunOnDevice() ? await onDevice(lang) : undefined;
    if (mine !== turn) return;
    if (document.hidden) return hint('');
    if (device?.state === 'available') begin(device.lang, true);
    else if (serviceAllowed()) begin(lang, false);
    else ask(device);
  }
  /** Asked once: the recording would leave the device. */
  function ask(
    device,
    message = device?.state === 'downloading' ? 'English is still downloading.' : ''
  ) {
    const canLoad = device?.state === 'downloadable' || device?.state === 'downloading';
    el('quick-consent-device').hidden = !canLoad;
    el('quick-download').hidden = !canLoad;
    el('quick-download').dataset.lang = device?.lang ?? '';
    el('quick-service').classList.toggle('primary', !canLoad);
    consent.hidden = false;
    hint(message);
    reveal(consent);
    el('quick-consent-title').focus({ preventScroll: true });
  }
  speak.addEventListener('click', () => (session ? session.stop() : void start()));
  el('quick-service').addEventListener('click', () => {
    allowService(true);
    renderService();
    consent.hidden = true;
    begin(voiceLanguage(), false);
  });
  el('quick-download').addEventListener('click', async () => {
    consent.hidden = true;
    rest();
    const mine = ++turn;
    hint('Downloading English for this device. It can take a few minutes; you can type meanwhile.');
    const ready = await download(el('quick-download').dataset.lang);
    if (mine !== turn) return;
    hint(
      ready
        ? 'Ready. Tap Speak: your voice now stays on this device.'
        : 'The download did not work. Tap Speak to choose again, or type it.',
      !ready
    );
  });
  el('quick-not-now').addEventListener('click', () => {
    consent.hidden = true;
    hint('Nothing was sent. You can type it instead.');
    text.focus();
  });
  el('quick-service-off').addEventListener('click', () => {
    quiet();
    allowService(false);
    renderService();
    hint('Turned off. Speak asks again before it sends anything.');
    rest();
  });
  // The microphone never stays open behind another tab or app.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && session) {
      quiet();
      hint('Stopped listening. Tap Speak to try again.');
    }
  });

  // ── The draft ──
  const accounts = () => app.workspace().accounts.filter((a) => !a.archived);
  const accountOf = (id) => app.workspace().accounts.find((a) => a.id === id);
  function fillAccounts() {
    const select = field('accountId'),
      old = select.value;
    select.replaceChildren(
      new Option('Choose an account', ''),
      ...accounts().map((a) => new Option(`${a.name} · ${a.currency}`, a.id))
    );
    select.value = accounts().some((a) => a.id === old) ? old : '';
  }
  /** What Approve would save. While editing that is what the fields say; a field that is not usable is undefined. */
  function current() {
    if (fields.hidden) return { ...draft.entry, category: app.category(draft.entry.category) };
    const currency = accountOf(field('accountId').value)?.currency;
    let amountMinor;
    try {
      amountMinor = minor(field('amount').value, currency);
    } catch {
      /* not an amount yet */
    }
    const note = field('note').value.trim();
    return {
      accountId: field('accountId').value || undefined,
      kind: field('kind').value,
      date: field('date').value || undefined,
      description: field('description').value.trim(),
      amountMinor: amountMinor > 0 ? amountMinor : undefined,
      category: app.category(field('category').value),
      ...(note ? { note } : {}),
    };
  }
  function summary() {
    const entry = current(),
      today = app.today(),
      account = accountOf(entry.accountId),
      currency = account?.currency ?? draft.currency,
      untouched = fields.hidden,
      fact = (name, value, why, cls) => {
        if (!value) return [];
        const dd = make('dd', value, cls);
        if (why) dd.append(' ', make('small', why));
        return [make('dt', name), dd];
      };
    const amount = entry.amountMinor ? app.money(entry.amountMinor, currency) : '(amount?)';
    const heard = fact('Your words', app.masked() ? 'Hidden by privacy mode' : `“${draft.heard}”`);
    el('quick-twin').hidden = true;
    if (draft.go && untouched) {
      const name = (way, id) => (accountOf(id) ? ` ${way} ${accountOf(id).name}` : '');
      el('quick-draft-title').textContent =
        draft.go === 'budget'
          ? 'Change a budget?'
          : `Move ${entry.amountMinor ? amount : 'money'}${name('from', draft.move?.from)}${name('to', draft.move?.to)}?`;
      el('quick-facts').replaceChildren(...heard);
      return;
    }
    el('quick-draft-title').textContent =
      `${DIRECTION[entry.kind]} ${amount} · ${entry.description || '(what for?)'}`;
    const effect = budgetEffect(app.workspace(), entry, currency);
    const month = entry.date && inWords(entry.date, { month: 'long' });
    const budget =
      entry.kind === 'income' || !entry.date || !entry.category
        ? ''
        : !effect
          ? `No ${currency} budget for ${entry.category} in ${month}`
          : effect.after === undefined
            ? `${app.money(effect.before, currency)} left in ${month}`
            : effect.after < 0
              ? `${app.money(effect.before, currency)} left in ${month}; this goes ${app.money(-effect.after, currency)} over`
              : `${app.money(effect.before, currency)} left in ${month}, ${app.money(effect.after, currency)} after this`;
    el('quick-facts').replaceChildren(
      ...(untouched
        ? [
            ...fact('Category', entry.category, draft.why.category),
            ...fact('Account', account?.name, draft.why.account),
            ...fact(
              'Date',
              entry.date === today
                ? 'Today'
                : entry.date === dayBefore(today)
                  ? 'Yesterday'
                  : inWords(entry.date, { weekday: 'long' }),
              entry.date
            ),
            ...fact('Note', entry.note),
          ]
        : []), // the fields say these
      ...fact('Budget', budget, '', effect?.after < 0 ? 'over' : ''),
      ...heard
    );
    const twin = alreadyThere(app.workspace(), entry);
    el('quick-twin').hidden = !twin;
    el('quick-twin').textContent = twin
      ? `You may have this already: ${twin.description}, ${app.money(Math.abs(twin.deltaMinor), twin.currency)} on ${twin.date}.`
      : '';
  }
  function edit(open) {
    fields.hidden = !open;
    fields.disabled = !open; // fields that are not shown must not hold up Approve
    el('quick-edit').hidden = open;
    el('quick-edit').textContent = draft.go ? 'It was a purchase' : 'Edit';
    el('quick-approve').hidden = !open && !!draft.go;
    el('quick-go').hidden = open || !draft.go;
    el('quick-go').textContent = OPEN[draft.go] ?? '';
    el('quick-problems').hidden = !el('quick-problems').childElementCount || (open && !!draft.go);
  }
  function show() {
    const { entry, problems, go } = draft;
    fillAccounts();
    for (const [name, value] of Object.entries({
      kind: entry.kind,
      amount: entry.amountMinor ? decimal(entry.amountMinor, draft.currency) : '',
      description: entry.description,
      category: entry.category,
      accountId: entry.accountId ?? '',
      date: entry.date ?? '',
      note: entry.note ?? '',
    }))
      field(name).value = value;
    el('quick-problems').replaceChildren(...problems.map((p) => make('li', p.text)));
    edit(!go && problems.length > 0);
    summary();
    card.hidden = false;
    reveal(card);
    const first = !go && problems.find((p) => p.field)?.field;
    if (first) field(first === 'account' ? 'accountId' : first).focus();
    else el('quick-draft-title').focus({ preventScroll: true });
  }
  /** Worked out again after every change, so that an answer never stays on screen when it is no longer true. */
  function showAnswer() {
    const {
      title,
      facts,
      note = '',
    } = answerQuestion(app.workspace(), question, app.today(), app.money);
    el('quick-answer-title').textContent = title;
    el('quick-answer-facts').replaceChildren(
      ...facts.flatMap(([name, value]) => [make('dt', name), make('dd', value)])
    );
    el('quick-answer-note').textContent = note;
  }
  /** Leaves nothing of the draft or the answer behind, on screen or in memory. */
  function drop() {
    question = undefined;
    el('quick-answer').hidden = true;
    for (const id of ['quick-answer-title', 'quick-answer-facts', 'quick-answer-note'])
      el(id).replaceChildren();
    draft = undefined;
    card.hidden = true;
    card.reset();
    field('accountId').replaceChildren();
    for (const id of ['quick-draft-title', 'quick-facts', 'quick-problems', 'quick-twin'])
      el(id).replaceChildren();
  }
  function review() {
    if (!text.value.trim()) return;
    const sentence = text.value;
    drop();
    text.value = '';
    hint('');
    app.status(''); // "Transaction saved" is about the last one, and this one is not saved
    if (answerQuestion(app.workspace(), sentence, app.today(), app.money)) {
      question = sentence;
      showAnswer();
      el('quick-answer').hidden = false;
      reveal(el('quick-answer'));
      el('quick-answer-title').focus({ preventScroll: true });
      return;
    }
    draft = draftEntry(app.workspace(), sentence, app.today());
    show();
  }
  el('quick-form').addEventListener('submit', (e) => {
    e.preventDefault();
    quiet();
    spoken = false;
    review();
  });
  card.addEventListener('submit', (e) => {
    e.preventDefault();
    void app.run(async () => {
      const saving = draft,
        entry = current(),
        { currency } = accountOf(entry.accountId);
      if (!fields.hidden) entry.amountMinor = minor(field('amount').value, currency); // says what is wrong with it
      const effect = budgetEffect(app.workspace(), entry, currency);
      const left =
        effect &&
        (effect.after < 0
          ? `is ${app.money(-effect.after, currency)} over budget`
          : `has ${app.money(effect.after, currency)} left`);
      const others = ['quick-edit', 'quick-deny', 'quick-review', 'quick-speak'].map(el);
      for (const button of others) button.disabled = true; // Deny must not say "Nothing was saved" meanwhile
      try {
        await app.save(
          entry,
          effect
            ? `Transaction saved. ${effect.category} ${left} for ${inWords(entry.date, { month: 'long' })}.`
            : 'Transaction saved.'
        );
      } finally {
        for (const button of others) button.disabled = false;
      }
      if (draft !== saving) return; // locked meanwhile
      drop();
      rest();
    }, el('quick-approve'));
  });
  let frame = 0; // one summary per frame, however fast the typing
  card.addEventListener('input', () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (draft) summary();
    });
  });
  el('quick-edit').addEventListener('click', () => {
    edit(true);
    summary();
    field('description').focus();
  });
  el('quick-deny').addEventListener('click', () => {
    drop();
    hint('Denied. Nothing was saved.');
    rest();
  });
  el('quick-answer-done').addEventListener('click', () => {
    drop();
    rest();
  });
  el('quick-go').addEventListener('click', () => {
    const { go, move, entry, currency } = draft;
    drop();
    if (go === 'budget') app.openBudget();
    else
      app.openTransfer({
        ...move,
        date: entry.date ?? '', // a day that was not clear is asked there as well
        amount: entry.amountMinor ? decimal(entry.amountMinor, currency) : '',
      });
  });

  if (voiceMode() === 'none') {
    speak.hidden = true;
    el('quick-review').classList.add('primary');
    el('quick-label').textContent = 'Type what you spent, or ask';
  }
  return {
    /** Runs after every change of the ledger and of privacy mode. */
    render() {
      el('quick-add').hidden = !accounts().length;
      renderService();
      if (el('quick-add').hidden) this.reset();
      if (question) showAnswer();
      if (!draft) return;
      fillAccounts();
      if (draft.entry.accountId && !accounts().some((a) => a.id === draft.entry.accountId)) {
        drop();
        hint('The account of that draft is gone. Say or type it again.');
      } else summary();
    },
    /** Leaving the page closes the microphone. The draft stays. */
    leave() {
      if (session || !consent.hidden) hint('');
      quiet();
    },
    /** Locking and deleting leave nothing behind. */
    reset() {
      quiet();
      drop();
      text.value = '';
      hint('');
    },
  };
}
