// Quick add in a real browser: a spoken or typed sentence becomes a draft to approve, edit or deny.
// The browser's speech recognition is played by the test, so every answer it can give is covered without a microphone.
// Run: node test/v3/browser-quickadd.mjs [name filter]
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  act,
  assert,
  createSuite,
  expectStatus,
  fakeSpeech,
  listening,
  go,
  loadDemo,
  storedWorkspace,
} from './harness.mjs';

// The sample workspace puts its entries on this day, a Friday.
const { scenario, finish } = await createSuite({ now: new Date('2027-01-15T12:00:00') });
const PASS = 'correct horse battery staple';

/** Loads the app again with `script` in place first, and then the sample workspace. */
async function start(page, script, arg) {
  if (script) {
    await page.addInitScript(script, arg);
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
  }
  await loadDemo(page);
  await page.waitForSelector('#quick-add:not([hidden])');
}
const text = (page, selector) =>
  page.$eval(selector, (e) => e.textContent.replace(/\s+/g, ' ').trim());
const shown = (page, selector) => page.isVisible(selector);
const same = (got, want, what) =>
  assert(
    JSON.stringify(got) === JSON.stringify(want),
    `${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`
  );
/** The draft's rows by name, such as { Category: 'Food a guess from “Groceries”' }. */
const facts = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('#quick-facts dt')].map((name) => [
        name.textContent,
        name.nextElementSibling.textContent,
      ])
    )
  );
async function type(page, sentence) {
  await page.fill('#quick-text', sentence);
  await page.press('#quick-text', 'Enter');
  await page.waitForSelector('#quick-draft:not([hidden])');
}
/** The card is drawn once per frame, so a read right after typing into it waits for that frame. */
const drawn = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
const log = (page) => page.evaluate(() => window.__voice.log.splice(0));
const hears = (page, heard) =>
  page.evaluate((t) => window.__voice.open.onresult({ results: [[{ transcript: t }]] }), heard);
const falls = (page) => page.evaluate(() => window.__voice.open.onend());
const fails = (page, error) =>
  page.evaluate((e) => window.__voice.open.onerror({ error: e }), error);
const hint = (page, re) =>
  page.waitForFunction(
    (r) => new RegExp(r).test(document.getElementById('quick-hint').textContent),
    re.source
  );
const focused = (page) =>
  page.evaluate(() => document.activeElement.id || document.activeElement.name);

await scenario(
  'a typed sentence: nothing is saved before Approve, and Deny saves nothing',
  async (page) => {
    await start(page);
    const before = await storedWorkspace(page);
    await type(page, 'I spent $150 at Lowe’s');
    same(await text(page, '#quick-draft-title'), 'Spent USD 150.00 · Lowe’s', 'title');
    same(
      await facts(page),
      {
        Category: 'Home improvement a guess from “Lowe’s”',
        Account: 'Sample credit card same as your last one',
        Date: 'Today 2027-01-15',
        Budget: 'No USD budget for Home improvement in January',
        'Your words': '“I spent $150 at Lowe’s”',
      },
      'the draft'
    );
    same(await focused(page), 'quick-draft-title', 'focus');
    assert(!(await shown(page, '#quick-fields')), 'the fields are open before Edit');
    await page.click('#quick-deny');
    await hint(page, /^Denied\. Nothing was saved\.$/);
    assert(!(await shown(page, '#quick-draft')), 'the draft is still there after Deny');
    same((await storedWorkspace(page)).revision, before.revision, 'revision after Deny');

    await type(page, 'I spent $150 at Lowe’s');
    // While it is saved, nothing else can be pressed: Deny would say that nothing was saved.
    const during = () =>
      page.$$eval('#quick-edit, #quick-deny, #quick-review', (all) => all.map((b) => b.disabled));
    same(await during(), [false, false, false], 'before Approve');
    await page.evaluate(() => {
      const card = document.getElementById('quick-draft');
      card.addEventListener(
        'submit',
        () => setTimeout(() => (window.__during = document.getElementById('quick-deny').disabled)),
        { once: true }
      );
    });
    await page.focus('#quick-approve');
    await act(page, () => page.keyboard.press('Enter'), /^Transaction saved\.$/);
    assert(!(await shown(page, '#quick-draft')), 'the draft is still there after Approve');
    same(await page.evaluate(() => window.__during), true, 'Deny during the save');
    same(await during(), [false, false, false], 'after Approve');
    same(await focused(page), 'quick-text', 'focus after typing');
    const added = (await storedWorkspace(page)).entries.slice(before.entries.length);
    same(added.length, 1, 'new entries');
    const [e] = added;
    const card = before.accounts.find((a) => a.name === 'Sample credit card').id;
    same(
      [e.accountId, e.date, e.description, e.deltaMinor, e.category, e.kind],
      [card, '2027-01-15', 'Lowe’s', -15000, 'Home improvement', 'expense'],
      'the saved entry'
    );
  }
);

await scenario(
  'Edit: the summary follows the fields, and Approve saves what the card shows',
  async (page) => {
    await start(page);
    const before = await storedWorkspace(page);
    await type(page, 'spent 45 on groceries at Safeway yesterday');
    await page.click('#quick-edit');
    const field = (name) => page.locator(`#quick-draft [name=${name}]`);
    same(
      await Promise.all(
        ['amount', 'description', 'category', 'date', 'kind', 'note'].map((n) =>
          field(n).inputValue()
        )
      ),
      ['45.00', 'Safeway', 'Food', '2027-01-14', 'expense', 'Groceries'],
      'the fields'
    );
    await field('amount').fill('52.30');
    await field('description').fill('Safeway Ballard');
    await field('accountId').selectOption({ label: 'Sample checking · USD' });
    await field('category').fill('transportation');
    await field('note').fill('Bus card');
    await drawn(page);
    same(await text(page, '#quick-draft-title'), 'Spent USD 52.30 · Safeway Ballard', 'title');
    // An existing category keeps its spelling, and its budget is the one shown.
    same((await facts(page)).Budget, 'USD 186.00 left in January, USD 133.70 after this', 'budget');

    // An amount that is not one is refused, and the draft stays open.
    await field('amount').fill('12.345');
    await act(page, () => page.click('#quick-approve'), /amount|decimal/, { error: true });
    same(
      (await storedWorkspace(page)).revision,
      before.revision,
      'revision after a refused amount'
    );
    await field('amount').fill('52.30');
    await act(
      page,
      () => page.click('#quick-approve'),
      /^Transaction saved\. Transportation has USD 133\.70 left for January\.$/
    );
    const e = (await storedWorkspace(page)).entries.at(-1);
    const checking = before.accounts.find((a) => a.name === 'Sample checking').id;
    same(
      [e.accountId, e.date, e.description, e.deltaMinor, e.category, e.note],
      [checking, '2027-01-14', 'Safeway Ballard', -5230, 'Transportation', 'Bus card'],
      'the saved entry'
    );
  }
);

await scenario(
  'a sentence that comes in while the last one is being saved is kept',
  async (page) => {
    await start(page);
    await type(page, 'spent 45 on groceries at Safeway');
    await act(
      page,
      () =>
        page.evaluate(() => {
          document.getElementById('quick-approve').click();
          document.getElementById('quick-text').value = 'paid 60 for gas at Shell';
          document.getElementById('quick-form').requestSubmit();
        }),
      /^Transaction saved\. Food/
    );
    same(await text(page, '#quick-draft-title'), 'Spent USD 60.00 · Shell', 'the next draft');
    await act(page, () => page.click('#quick-approve'), /^Transaction saved\. Transportation/);
    same(
      (await storedWorkspace(page)).entries.slice(-2).map((e) => e.deltaMinor),
      [-4500, -6000],
      'the saved amounts'
    );
  }
);

await scenario(
  'the budget: what is left before and after, and the Budget page agrees',
  async (page) => {
    await start(page);
    await type(page, 'spent 45 on groceries at Safeway from checking');
    same(
      (await facts(page)).Budget,
      'USD 414.55 left in January, USD 369.55 after this',
      'budget in the draft'
    );
    const totals = () => text(page, '#totals');
    assert((await totals()).includes('USD 1,615.44'), 'net spending before: ' + (await totals()));
    await act(
      page,
      () => page.click('#quick-approve'),
      /^Transaction saved\. Food has USD 369\.55 left for January\.$/
    );
    assert((await totals()).includes('USD 1,660.44'), 'net spending after: ' + (await totals()));
    await type(page, 'spent 400 on groceries at Safeway');
    same(await text(page, '#status'), '', '"Transaction saved" next to a draft that is not');
    same(
      (await facts(page)).Budget,
      'USD 369.55 left in January; this goes USD 30.45 over',
      'over budget'
    );
    await act(
      page,
      () => page.click('#quick-approve'),
      /^Transaction saved\. Food is USD 30\.45 over budget for January\.$/
    );
    await go(page, 'budget');
    const row = await page.$$eval('#budget-list tr', (rows) =>
      rows.map((r) => r.textContent).find((t) => t.startsWith('Food'))
    );
    assert(/USD -30\.45$/.test(row), 'the Budget page shows another number: ' + row);
    // The same purchase again is pointed out, and can still be saved.
    await go(page, 'overview');
    await type(page, 'spent 400 at Safeway');
    same(
      await text(page, '#quick-twin'),
      'You may have this already: Safeway, USD 400.00 on 2027-01-15.',
      'the warning'
    );
  }
);

await scenario('an unclear sentence: the card asks instead of guessing', async (page) => {
  await start(page);
  const before = await storedWorkspace(page);
  await type(page, 'spent twelve fifty at Starbucks');
  same(await text(page, '#quick-draft-title'), 'Spent (amount?) · Starbucks', 'title');
  assert((await text(page, '#quick-problems')).includes('amount'), 'the card does not say why');
  same(await focused(page), 'amount', 'focus');
  same((await facts(page)).Budget, 'USD 414.55 left in January', 'budget without an amount');
  await page.click('#quick-approve');
  assert(
    await page.$eval('#quick-draft [name=amount]', (f) => f.validity.valueMissing),
    'Approve did not ask for the amount'
  );
  same((await storedWorkspace(page)).revision, before.revision, 'revision without an amount');
  await page.fill('#quick-draft [name=amount]', '12.50');
  await act(page, () => page.press('#quick-draft [name=amount]', 'Enter'), /^Transaction saved\./);
  same((await storedWorkspace(page)).entries.at(-1).deltaMinor, -1250, 'the saved amount');
});

await scenario('moving money and changing a budget open the page for it', async (page) => {
  await start(page);
  const before = await storedWorkspace(page);
  await type(page, 'transfer 200 from checking to savings');
  same(
    await text(page, '#quick-draft-title'),
    'Move USD 200.00 from Sample checking to Sample savings?',
    'title'
  );
  assert(!(await shown(page, '#quick-approve')), 'a transfer can be approved as spending');
  await page.click('#quick-go');
  await page.waitForSelector('#transactions:not([hidden]) #transfer-form');
  await act(page, () => page.click('#transfer-form button[type=submit]'), /transfer/);
  const after = await storedWorkspace(page);
  const delta = (name) => {
    const id = after.accounts.find((a) => a.name === name).id;
    return after.entries
      .slice(before.entries.length)
      .filter((e) => e.accountId === id)
      .map((e) => [e.deltaMinor, e.date]);
  };
  same(
    [delta('Sample checking'), delta('Sample savings')],
    [[[-20000, '2027-01-15']], [[20000, '2027-01-15']]],
    'the transfer'
  );

  await go(page, 'overview');
  await type(page, 'set my food budget to 400');
  same(await text(page, '#quick-draft-title'), 'Change a budget?', 'title');
  assert(!(await shown(page, '#quick-approve')), 'a budget can be approved as spending');
  await page.click('#quick-go');
  await page.waitForSelector('#budget:not([hidden])');

  // A day that is not clear is asked there as well, and not taken as today.
  await go(page, 'overview');
  await type(page, 'transfer 50 from checking to savings last week');
  await page.click('#quick-go');
  await page.waitForSelector('#transactions:not([hidden]) #transfer-form');
  same(
    await page.$eval('#transfer-form', (f) => [f.elements.amount.value, f.elements.date.value]),
    ['50.00', ''],
    'the amount and the day'
  );

  // The user knows better.
  await go(page, 'overview');
  await type(page, 'transfer 200 from checking to savings');
  await page.click('#quick-edit');
  assert(await shown(page, '#quick-approve'), 'it cannot be saved as a purchase');
  assert(!(await shown(page, '#quick-go')), 'two main buttons');
  assert(!(await shown(page, '#quick-problems')), 'the remark about a transfer is still there');
  await page.fill('#quick-draft [name=description]', 'Wire service fee');
  await act(page, () => page.click('#quick-approve'), /^Transaction saved\./);
});

await scenario(
  'voice on the device: one tap, one sentence, one draft, no question',
  async (page) => {
    await start(page, fakeSpeech, { device: 'available' });
    await page.click('#quick-speak');
    await listening(page);
    same(await text(page, '#quick-speak'), 'Stop', 'the button while listening');
    await hint(page, /^Listening on this device… /);
    same(await log(page), ['device en-US'], 'what the browser was asked');
    assert(!(await shown(page, '#quick-consent')), 'asked about a service that is not used');
    await hears(page, 'I spent 45');
    same(await page.inputValue('#quick-text'), 'I spent 45', 'the live words');
    await hears(page, 'I spent $45 on groceries at Safeway');
    await falls(page);
    await page.waitForSelector('#quick-draft:not([hidden])');
    same(await text(page, '#quick-draft-title'), 'Spent USD 45.00 · Safeway', 'title');
    same(await text(page, '#quick-speak'), 'Speak', 'the button afterwards');
    same(await page.inputValue('#quick-text'), '', 'the text box afterwards');
    same(await log(page), ['abort'], 'the microphone is closed');

    // Saying it again replaces the draft. Stop ends the sentence early.
    await page.click('#quick-speak');
    await listening(page);
    await hears(page, 'I spent $54 on groceries at Safeway');
    await page.click('#quick-speak');
    await page.waitForFunction(
      () => document.getElementById('quick-draft-title').textContent === 'Spent USD 54.00 · Safeway'
    );
    same(await log(page), ['device en-US', 'stop', 'abort'], 'the second sentence');
    await act(page, () => page.click('#quick-approve'), /^Transaction saved\./);
    same((await storedWorkspace(page)).entries.at(-1).deltaMinor, -5400, 'the saved amount');
    same(await focused(page), 'quick-speak', 'focus after speaking');
  }
);

await scenario(
  'voice through a speech service: asked first, remembered, and turned off again',
  async (page) => {
    await start(page, fakeSpeech, {});
    await page.click('#quick-speak');
    await page.waitForSelector('#quick-consent:not([hidden])');
    const panel = await text(page, '#quick-consent');
    assert(
      /recording goes to a company/.test(panel),
      'the panel does not say where the voice goes'
    );
    assert(!(await shown(page, '#quick-download')), 'a download is offered that does not exist');
    await page.click('#quick-not-now');
    await hint(page, /^Nothing was sent\./);
    same(await log(page), [], 'the browser was asked before the user agreed');
    await page.click('#quick-speak');
    await page.click('#quick-service');
    await listening(page);
    same(await log(page), ['service en-US'], 'what the browser was asked');
    await hears(page, 'coffee 5 dollars');
    await falls(page);
    await page.waitForSelector('#quick-draft:not([hidden])');
    await page.click('#quick-deny');
    await log(page);

    // What was cut off could be the amount, so there is no draft.
    await page.click('#quick-speak');
    await listening(page);
    await hears(page, `coffee 5 dollars ${'and then we talked '.repeat(20)} 12 dollars`);
    await falls(page);
    await hint(page, /^That was too long to read at once\./);
    assert(!(await shown(page, '#quick-draft')), 'a draft was made from half of the words');
    same((await page.inputValue('#quick-text')).length, 300, 'the text that is kept');
    await log(page);

    await page.reload();
    await page.waitForSelector('#quick-add:not([hidden])');
    await page.click('#quick-speak');
    await listening(page);
    same(await log(page), ['service en-US'], 'the answer was not remembered');
    await page.click('#quick-service-off');
    await hint(page, /^Turned off\./);
    same(await log(page), ['abort'], 'the microphone stays open');
    assert(!(await shown(page, '#quick-service-off')), '"Turn it off" is still there');
    await page.click('#quick-speak');
    await page.waitForSelector('#quick-consent:not([hidden])');
    same(await log(page), [], 'the browser was asked after it was turned off');

    // Deleting everything forgets the answer as well.
    await page.click('#quick-service');
    await listening(page);
    await go(page, 'data');
    await page.fill('#reset-workspace [name=confirm]', 'DELETE ALL');
    await page.click('#reset-workspace button[type=submit]');
    await page.waitForFunction(() => window.localStorage.getItem('ff-v3-voice-service') === null);
  }
);

await scenario(
  'voice download: the device version is offered first, and a failed download says so',
  async (page) => {
    await start(page, fakeSpeech, { device: 'downloadable', install: false });
    await page.click('#quick-speak');
    await page.waitForSelector('#quick-download:visible');
    assert(
      /nothing you say leaves the device/.test(await text(page, '#quick-consent')),
      'the panel does not say what the download is for'
    );
    await page.click('#quick-download');
    await hint(page, /^The download did not work\./);
    same(await log(page), [], 'it started listening by itself');

    await page.evaluate(() => {
      window.SpeechRecognition.install = async () => {
        window.__voice.device = 'available';
        return true;
      };
    });
    await page.click('#quick-speak');
    await page.click('#quick-download');
    await hint(page, /^Ready\. Tap Speak/);
    same(await log(page), [], 'it started listening by itself');
    await page.click('#quick-speak');
    await listening(page);
    same(await log(page), ['device en-US'], 'what the browser was asked');

    // The device version breaks: the service is offered, never used unasked.
    await fails(page, 'language-not-supported');
    await page.waitForSelector('#quick-consent:not([hidden])');
    assert(!(await shown(page, '#quick-download')), 'the same download is offered again');
    same(await log(page), ['abort'], 'it went to the service unasked');
  }
);

await scenario(
  'voice problems: a plain reason, typed words are kept, and nothing is saved',
  async (page) => {
    await start(page, fakeSpeech, { device: 'available' });
    const before = await storedWorkspace(page);
    await page.fill('#quick-text', 'rent 1450');
    for (const [code, says] of [
      ['not-allowed', /microphone is blocked/],
      ['audio-capture', /No microphone/],
      ['no-speech', /did not hear anything/],
      ['network', /could not reach/],
      ['something-new', /stopped working/],
    ]) {
      await page.click('#quick-speak');
      await listening(page);
      await fails(page, code);
      await hint(page, new RegExp(`${says.source}.*You can also type it\\.$`));
      same(await text(page, '#quick-speak'), 'Speak', `the button after ${code}`);
      same(await page.inputValue('#quick-text'), 'rent 1450', `the typed words after ${code}`);
      assert(!(await shown(page, '#quick-draft')), `a draft after ${code}`);
    }
    // Words heard before a failure stay in the box to be checked. They may be cut off, so they are not a draft.
    await page.click('#quick-speak');
    await listening(page);
    await hears(page, 'I spent one hundred');
    await fails(page, 'network');
    await hint(page, /could not reach/);
    same(await page.inputValue('#quick-text'), 'I spent one hundred', 'the words so far');
    assert(!(await shown(page, '#quick-draft')), 'a draft from half a sentence');
    same((await storedWorkspace(page)).revision, before.revision, 'revision');
  }
);

await scenario('the microphone closes when the user goes elsewhere', async (page) => {
  await start(page, fakeSpeech, { device: 'available' });
  const open = async () => {
    await page.click('#quick-speak');
    await listening(page);
    await hears(page, 'I spent 45');
    await log(page);
  };
  await open();
  await go(page, 'budget');
  same(await log(page), ['abort'], 'another page');
  await go(page, 'overview');
  same(await text(page, '#quick-speak'), 'Speak', 'the button after coming back');
  await open();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
  });
  same(await log(page), ['abort'], 'another tab');
  await hint(page, /^Stopped listening\./);
});

await scenario('locking drops the draft, and unlocking does not bring it back', async (page) => {
  await page.clock.install({ time: new Date('2027-01-15T12:00:00') });
  await start(page);
  await go(page, 'data');
  await page.click('#vault-enable-btn');
  await page.fill('#vault-pass-new', PASS);
  await page.fill('#vault-pass-confirm', PASS);
  await page.click('#vault-setup-form button[type=submit]');
  await expectStatus(page, /Vault lock enabled/);
  await go(page, 'overview');
  await type(page, 'I spent $150 at Lowe’s');
  await page.click('#quick-edit');
  await page.clock.runFor('15:01');
  await page.waitForSelector('#lock-screen:not([hidden])');
  same(
    await page.evaluate(() => {
      const at = (id) => document.getElementById(id);
      const fields = [...at('quick-draft').elements].filter((f) => f.name && f.name !== 'kind');
      return [
        at('quick-draft').hidden,
        at('quick-draft-title').textContent + at('quick-facts').textContent,
        fields.map((f) => f.value + f.textContent).join(''),
      ];
    }),
    [true, '', ''],
    'what the card still holds'
  );
  await page.fill('#lock-pass', PASS);
  await page.click('#lock-form button[type=submit]');
  await page.waitForFunction(() => document.body.dataset.unlock === 'unlocked');
  assert(!(await shown(page, '#quick-draft')), 'the draft came back after unlocking');
  await type(page, 'I spent $20 at Lowe’s');
  await act(page, () => page.click('#quick-approve'), /^Transaction saved\./);
});

await scenario(
  'a browser without speech recognition: typing works and Speak is not there',
  async (page) => {
    await start(page, () => {
      for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
        Object.defineProperty(window, name, { value: undefined, configurable: true });
    });
    assert(!(await shown(page, '#quick-speak')), 'Speak is shown');
    same(await text(page, '#quick-label'), 'Type what you spent, or ask', 'the heading');
    await type(page, 'paid 60 for gas at Shell');
    await act(
      page,
      () => page.click('#quick-approve'),
      /^Transaction saved\. Transportation has USD 126\.00 left for January\.$/
    );
    same(await focused(page), 'quick-text', 'focus');
  }
);

await scenario(
  'an iPhone Home Screen app: Speak leads to the keyboard’s own microphone',
  async (page) => {
    await start(page, () => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.click('#quick-speak');
    same(await focused(page), 'quick-text', 'focus');
    await hint(page, /microphone on your keyboard/);
    assert(!(await shown(page, '#quick-consent')), 'asked about a service that is not used');
  }
);

await scenario('privacy mode hides the amounts and the words of a draft', async (page) => {
  await start(page);
  await type(page, 'spent 45 on groceries at Safeway');
  await page.click('#privacy');
  same(await text(page, '#quick-draft-title'), 'Spent •••• · Safeway', 'title');
  const masked = await text(page, '#quick-draft');
  assert(!/45|414|369/.test(masked), 'an amount is visible: ' + masked);
  await act(
    page,
    () => page.click('#quick-approve'),
    /^Transaction saved\. Food has •••• left for January\.$/
  );
  await page.click('#privacy');
  await type(page, 'spent 5 on groceries at Safeway');
  same(await text(page, '#quick-draft-title'), 'Spent USD 5.00 · Safeway', 'title');
});

await scenario(
  'a purchase added by voice and then imported from the bank counts once',
  async (page, { scratch }) => {
    await start(page);
    await type(page, 'I spent $150 at Lowe’s with my credit card');
    await act(page, () => page.click('#quick-approve'), /^Transaction saved\./);
    const before = await storedWorkspace(page);
    const card = before.accounts.find((a) => a.name === 'Sample credit card').id;
    const csv = join(scratch, 'card.csv');
    await writeFile(
      csv,
      'Date,Description,Amount\n2027-01-17,LOWES #01234 SEATTLE WA,-150.00\n2027-01-17,SHELL OIL 5744,-30.00\n'
    );
    await go(page, 'imports');
    await page.setInputFiles('#import-form [name=file]', csv);
    await page.selectOption('#import-form [name=accountId]', card);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /rows reviewed/);
    await act(page, () => page.click('#commit-import'), /imported/);
    const after = await storedWorkspace(page);
    same(after.entries.length - before.entries.length, 1, 'new entries');
    same(
      after.entries.filter((e) => e.deltaMinor === -15000).map((e) => [e.description, e.date]),
      [['Lowe’s', '2027-01-15']],
      'the purchase'
    );

    // A file with nothing new is marked as imported, so the next equal purchase is not taken for this one.
    await go(page, 'overview');
    await type(page, 'I spent 4.50 at Corner Cafe with my credit card');
    await act(page, () => page.click('#quick-approve'), /^Transaction saved\./);
    const cafe = (day) => `${day},CORNER CAFE 0423,-4.50\n`;
    const files = [
      ['card two.csv', cafe('2027-01-18')],
      ['card three.csv', cafe('2027-01-18') + cafe('2027-01-19')],
    ];
    for (const [name, rows] of files)
      await writeFile(join(scratch, name), 'Date,Description,Amount\n' + rows);
    await go(page, 'imports');
    await page.setInputFiles('#import-form [name=file]', join(scratch, files[0][0]));
    await page.selectOption('#import-form [name=accountId]', card);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /1 row reviewed|1 rows reviewed/);
    assert(
      /You added this by hand: Corner Cafe, 2027-01-15/.test(await text(page, '#preview')),
      'the review does not say that it was added by hand'
    );
    const count = (await storedWorkspace(page)).entries.length;
    await act(
      page,
      () => page.click('#commit-import'),
      /^Nothing new to import\. 1 transaction you added by hand has its bank row now\.$/
    );
    same(
      (await storedWorkspace(page)).entries.length,
      count,
      'entries after a file with nothing new'
    );
    await page.setInputFiles('#import-form [name=file]', join(scratch, files[1][0]));
    await page.selectOption('#import-form [name=accountId]', card);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /2 rows reviewed/);
    await act(page, () => page.click('#commit-import'), /^1 rows? imported/);
    same((await storedWorkspace(page)).entries.length, count + 1, 'the later coffee');
  }
);

await scenario(
  'a question is answered from the ledger, by voice too, and nothing is saved',
  async (page) => {
    await start(page, fakeSpeech, { device: 'available' });
    const before = await storedWorkspace(page);
    const ask = async (sentence) => {
      await page.fill('#quick-text', sentence);
      await page.press('#quick-text', 'Enter');
      await page.waitForSelector('#quick-answer:not([hidden])');
      return text(page, '#quick-answer-title');
    };
    await type(page, 'I spent $5 at Lowe’s');
    const title = await ask('How much have I spent on groceries this month?');
    assert(!(await shown(page, '#quick-draft')), 'the draft is still there next to the answer');
    same(await focused(page), 'quick-answer-title', 'focus');
    const spent = Number(/^You spent USD ([\d,.]+) on Food in January$/.exec(title)?.[1]);
    assert(spent > 0, 'no total: ' + title);
    same((await storedWorkspace(page)).revision, before.revision, 'revision after a question');

    // Hidden amounts are hidden here as well, and a change in the ledger changes the answer.
    await page.click('#privacy');
    assert(!/\d\.\d\d/.test(await text(page, '#quick-answer')), 'an amount is visible');
    await page.click('#privacy');
    same(await text(page, '#quick-answer-title'), title, 'the answer after privacy mode');
    await page.click('#quick-answer-done');
    assert(!(await shown(page, '#quick-answer')), 'the answer is still there after Done');
    same(await focused(page), 'quick-text', 'focus after Done');

    await type(page, 'spent 10 on groceries at Safeway');
    await act(page, () => page.click('#quick-approve'), /^Transaction saved\./);
    same(
      await ask('how much did I spend on food'),
      `You spent USD ${(spent + 10).toFixed(2)} on Food in January`,
      'the answer after a purchase'
    );

    // Spoken, and one it cannot answer: no number, and no draft either.
    await page.click('#quick-speak');
    await listening(page);
    await hears(page, 'how much will I spend next month');
    await falls(page);
    await page.waitForFunction(() =>
      /can’t answer/.test(document.getElementById('quick-answer-title').textContent)
    );
    assert(!(await shown(page, '#quick-draft')), 'a question made a draft');
    same(
      (await storedWorkspace(page)).entries.length,
      before.entries.length + 1,
      'entries after the questions'
    );
  }
);

await scenario(
  'money that comes in: a gift is income, and a paycheck does not go to the credit card',
  async (page) => {
    await start(page);
    await type(page, 'Got paid $3,200 from work today');
    same(await text(page, '#quick-draft-title'), 'Received USD 3,200.00 · Paycheck', 'title');
    assert(/^Sample checking /.test((await facts(page)).Account), 'not the checking account');
    await type(page, 'I got a $50 gift from mom');
    same(await text(page, '#quick-draft-title'), 'Received USD 50.00 · Mom', 'title');
    await type(page, 'got a $50 gift from Sarah');
    assert(await shown(page, '#quick-fields'), 'a gift that could go either way is not asked');
    same(await focused(page), 'kind', 'focus');
  }
);

await scenario('markup in a sentence stays text', async (page) => {
  await start(page);
  await type(page, 'spent 20 at <img src=x onerror=alert()> Cafe');
  await page.click('#quick-edit');
  await page.fill('#quick-draft [name=description]', '<img src=x onerror=window.__xss=1>');
  await page.fill('#quick-draft [name=category]', '<b>Food</b>');
  await page.waitForFunction(() =>
    document.getElementById('quick-draft-title').textContent.includes('<img src=x')
  );
  await act(page, () => page.click('#quick-approve'), /^Transaction saved\./);
  await type(page, 'spent 20 at <b>Cafe</b>');
  same(
    await page.evaluate(() => [
      window.__xss ?? null,
      document.querySelectorAll('#quick-add img, #quick-add b, #status img').length,
    ]),
    [null, 0],
    'markup ran or was inserted'
  );
});

await finish();
