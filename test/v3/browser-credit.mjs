// Real-browser checks for the FlowCredit page: utilization, report comparison, freshness reminders,
// dispute lifecycle, encrypted vault export/restore and the lock paths.
// Run: node test/v3/browser-credit.mjs [name filter]
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createSuite,
  assert,
  go,
  expectStatus,
  act,
  today,
  download,
  storedWorkspace,
} from './harness.mjs';

const { scenario, finish } = await createSuite();
const text = (page, sel) => page.locator(sel).innerText();
const PASS = 'credit-passphrase-one';
const OTHER = 'credit-passphrase-two';

async function openVault(page, pass = PASS, re = /credit vault ready/) {
  await go(page, 'credit');
  await page.fill('#credit-unlock [name=pass]', pass);
  await act(page, () => page.click('#credit-open'), re);
}

async function addReport(page, bureau, date) {
  await page.selectOption('#credit-report-form [name=bureau]', bureau);
  await page.fill('#credit-report-form [name=date]', date);
  await act(page, () => page.click('#credit-report-form button[type=submit]'), /report archived/);
  await page.waitForSelector('#credit-observation:not([hidden])');
}

async function addAccount(page, o) {
  await page.fill('#credit-observation [name=alias]', o.alias);
  await page.selectOption('#credit-observation [name=kind]', o.kind ?? 'revolving');
  await page.selectOption('#credit-observation [name=status]', o.status ?? 'current');
  await page.fill('#credit-observation [name=balance]', o.balance ?? '');
  await page.fill('#credit-observation [name=limit]', o.limit ?? '');
  if (o.asOf) await page.fill('#credit-observation [name=asOf]', o.asOf);
  await page.fill('#credit-observation [name=page]', String(o.page ?? 1));
  await act(
    page,
    () => page.click('#credit-observation button[type=submit]'),
    o.expect ?? /reviewed account saved/,
    { error: !!o.expect }
  );
}

async function addInquiry(page, alias, date, pg = 1) {
  await page.fill('#credit-inquiry [name=alias]', alias);
  await page.fill('#credit-inquiry [name=date]', date);
  await page.fill('#credit-inquiry [name=page]', String(pg));
  await act(page, () => page.click('#credit-inquiry button[type=submit]'), /inquiry recorded/);
}

async function selectReport(page, label) {
  await page.selectOption('#credit-selected', { label });
}

const utilLine = (page) => page.locator('#credit-details p.model-note').first().innerText();

/** Rows of a rendered table as arrays of cell texts. */
const cells = (page, sel) =>
  page.$$eval(`${sel} tbody tr`, (trs) =>
    trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()))
  );

// ---------------------------------------------------------------- Review & utilization

await scenario(
  'credit: utilization counts open revolving accounts only; removing evidence updates it',
  async (page) => {
    await openVault(page);
    const date = await today(page, -3);
    await addReport(page, 'TransUnion', date);
    assert(
      (await utilLine(page)) === 'Utilization unknown',
      `empty report should read unknown: ${await utilLine(page)}`
    );
    await addAccount(page, {
      alias: 'Blue card 1111',
      balance: '300.00',
      limit: '1000.00',
      page: 2,
    });
    await addAccount(page, { alias: 'Red card 2222', balance: '1,200.50', limit: '3000' });
    await addAccount(page, {
      alias: 'Old card 3333',
      status: 'closed',
      balance: '900',
      limit: '1000',
    });
    await addAccount(page, {
      alias: 'Car loan 4444',
      kind: 'installment',
      balance: '9000',
      limit: '10000',
    });
    await addAccount(page, { alias: 'Store card 5555', limit: '500' });
    // (300 + 1200.50) / (1000 + 3000) = 37.5125%
    assert(
      (await utilLine(page)) ===
        'Recorded revolving utilization: 37.5% (2 known accounts; 1 missing data)',
      `utilization line wrong: ${await utilLine(page)}`
    );
    const obs = await cells(page, '#credit-details .table-wrap:nth-of-type(1)');
    const red = obs.find((r) => r[0] === 'Red card 2222');
    assert(red && red[2] === 'USD 1,200.50 / USD 3,000.00', `balance/limit cell: ${red}`);
    const store = obs.find((r) => r[0] === 'Store card 5555');
    assert(store && store[2] === 'Unknown / USD 500.00', `unknown balance cell: ${store}`);
    assert(obs.find((r) => r[0] === 'Blue card 1111')?.[4] === '2', 'evidence page not shown');

    // Full account numbers and duplicate nicknames are refused.
    await addAccount(page, {
      alias: 'Card 4111111111111111',
      balance: '1',
      limit: '2',
      expect: /Use a nickname or masked suffix/,
    });
    await addAccount(page, {
      alias: 'blue CARD 1111',
      balance: '1',
      limit: '2',
      expect: /Duplicate account alias/,
    });

    // Remove the larger card: 300 / 1000 = 30.0%.
    const row = page.locator('#credit-details tr', { hasText: 'Red card 2222' });
    await act(
      page,
      () => row.getByRole('button', { name: 'Remove' }).click(),
      /Observation removed/
    );
    assert(
      (await utilLine(page)) ===
        'Recorded revolving utilization: 30.0% (1 known accounts; 1 missing data)',
      `utilization after removal: ${await utilLine(page)}`
    );

    // Inquiry add then remove.
    await addInquiry(page, 'Lender A', await today(page, -20), 4);
    assert(/Lender A/.test(await text(page, '#credit-details')), 'inquiry not listed');
    await act(
      page,
      () =>
        page
          .locator('#credit-details tr', { hasText: 'Lender A' })
          .getByRole('button', { name: 'Remove' })
          .click(),
      /Inquiry observation removed/
    );
    assert(!/Lender A/.test(await text(page, '#credit-details')), 'inquiry still listed');

    // Timeline shows the account count; persisted across lock/unlock.
    await page.click('#credit-lock');
    assert(!(await page.locator('#credit-workspace').isVisible()), 'lock button did not lock');
    assert(
      (await text(page, '#credit-vault-heading')) === 'Credit vault locked',
      'heading after lock'
    );
    await openVault(page);
    assert(
      (await cells(page, '#credit-reports'))[0].join('|') ===
        `TransUnion · ${date}|Manual only|4 accounts|Delete`,
      `timeline row: ${JSON.stringify(await cells(page, '#credit-reports'))}`
    );
  }
);

// ---------------------------------------------------------------- Compare

await scenario(
  'credit: comparing two reports lists balance, status and inquiry differences',
  async (page) => {
    await openVault(page);
    const older = await today(page, -60),
      newer = await today(page, -2),
      inq = await today(page, -10);
    await addReport(page, 'Experian', older);
    await addAccount(page, { alias: 'Card A 1234', balance: '500.00', limit: '2000.00', page: 3 });
    await addAccount(page, { alias: 'Card B 9999', balance: '10', limit: '100' });
    await addReport(page, 'Experian', newer);
    await selectReport(page, `Experian · ${newer}`);
    await addAccount(page, {
      alias: 'card a 1234',
      balance: '200.00',
      limit: '2000.00',
      status: 'late',
      asOf: older,
      page: 4,
    });
    await addInquiry(page, 'New lender', inq, 6);

    await page.selectOption('#credit-from', { label: `Experian · ${older}` });
    await page.selectOption('#credit-to', { label: `Experian · ${newer}` });
    const diffs = await cells(page, '#credit-differences');
    const want = [
      ['card a 1234', 'balanceMinor', 'USD 500.00 · p.3', 'USD 200.00 · p.4'],
      ['card a 1234', 'status', 'current · p.3', 'late · p.4'],
      ['Card B 9999', 'Presence', 'Observed · p.1', 'Not observed · p.—'],
      ['New lender', `Inquiry ${inq}`, 'Not observed · p.—', 'Observed · p.6'],
    ];
    for (const w of want)
      assert(
        diffs.some((d) => d.join('|') === w.join('|')),
        `missing diff ${w.join('|')}; got ${JSON.stringify(diffs)}`
      );
    assert(diffs.length === want.length, `unexpected diffs: ${JSON.stringify(diffs)}`);

    // Same report on both sides.
    const ids = await page.$$eval('#credit-to option', (o) => o.map((x) => x.value));
    await page.selectOption('#credit-to', ids[1]);
    assert(
      (await text(page, '#credit-differences')) === 'Choose two different reports.',
      'same-report comparison message'
    );

    // Picking a report from the timeline selects it for review.
    await page
      .locator('#credit-reports tr', { hasText: older })
      .getByRole('button', { name: '2 accounts' })
      .click();
    assert(
      /Experian · report .* · imported/.test(await text(page, '#credit-details')) &&
        (await text(page, '#credit-details')).includes(`report ${older}`),
      'timeline button did not select the older report'
    );
    assert(
      (await page.inputValue('#credit-observation [name=asOf]')) === older,
      'as-of default should be the report date'
    );
  }
);

await scenario(
  'credit: archiving a second report leaves the previous one selected for evidence',
  async (page) => {
    await openVault(page);
    await addReport(page, 'Experian', await today(page, -40));
    const newer = await today(page, -1);
    await addReport(page, 'Equifax', newer);
    // The status says "Enter reviewed evidence next", so the form should target the report just archived.
    const picked = await page.locator('#credit-selected option:checked').innerText();
    assert(
      picked === `Equifax · ${newer}`,
      `evidence form still targets "${picked}" after archiving Equifax · ${newer}`
    );
  }
);

await scenario(
  'credit: comparison defaults to the same report on both sides after a second report',
  async (page) => {
    await openVault(page);
    await addReport(page, 'Experian', await today(page, -40));
    await addReport(page, 'Experian', await today(page, -1));
    // renderCredit intends to default the baseline to the oldest report, but the selects keep their
    // first value, so both sides point at the first report and nothing is compared.
    assert(
      (await page.inputValue('#credit-from')) !== (await page.inputValue('#credit-to')),
      `both sides default to the same report: ${await text(page, '#credit-differences')}`
    );
  }
);

await scenario(
  'credit: an oversized PDF is refused before archiving',
  async (page, { scratch }) => {
    await openVault(page);
    const big = join(scratch, 'big.pdf');
    await (
      await import('node:fs/promises')
    ).writeFile(big, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2_000_100, 32)]));
    await page.fill('#credit-report-form [name=date]', await today(page, -1));
    await page.setInputFiles('#credit-report-form [name=pdf]', big);
    await act(
      page,
      () => page.click('#credit-report-form button[type=submit]'),
      /PDF exceeds 2 MB/,
      {
        error: true,
      }
    );
    assert(
      (await text(page, '#credit-reports')) === 'Nothing to display yet.',
      'oversized PDF archived a report'
    );
  }
);

await scenario('credit: identical observations report no differences', async (page) => {
  await openVault(page);
  await addReport(page, 'Equifax', await today(page, -30));
  await addAccount(page, {
    alias: 'Same card 77',
    balance: '5',
    limit: '50',
    asOf: await today(page, -31),
  });
  await addReport(page, 'TransUnion', await today(page, -1));
  await selectReport(page, `TransUnion · ${await today(page, -1)}`);
  await addAccount(page, {
    alias: 'Same card 77',
    balance: '5',
    limit: '50',
    asOf: await today(page, -31),
  });
  await page.selectOption('#credit-from', { label: `Equifax · ${await today(page, -30)}` });
  await page.selectOption('#credit-to', { label: `TransUnion · ${await today(page, -1)}` });
  assert(
    (await text(page, '#credit-differences')) ===
      'No differences in entered observations. This is not proof of identical reports.',
    `no-diff message: ${await text(page, '#credit-differences')}`
  );
});

// ---------------------------------------------------------------- Freshness

await scenario('credit: refresh reminders follow the saved interval', async (page) => {
  await openVault(page);
  const fresh = async () =>
    page.$$eval('#credit-freshness .metric', (m) =>
      m.map((c) => [...c.children].map((x) => x.textContent).join('|'))
    );
  assert(
    (await fresh()).join(';') ===
      'Experian|No history|Review reminder due;Equifax|No history|Review reminder due;TransUnion|No history|Review reminder due',
    `initial freshness: ${await fresh()}`
  );
  const date = await today(page, -10);
  await addReport(page, 'Equifax', date);
  assert(
    (await fresh())[1] === `Equifax|${date}|Review reminder due`,
    `7-day interval should be overdue: ${await fresh()}`
  );
  await page.fill('#credit-refresh [name=days]', '30');
  await act(
    page,
    () => page.click('#credit-refresh button[type=submit]'),
    /Refresh interval saved/
  );
  assert(
    (await fresh())[1] === `Equifax|${date}|Next reminder ${await today(page, 20)}`,
    `30-day reminder: ${await fresh()}`
  );
  // Survives lock, reload and unlock.
  await page.reload();
  await page.waitForSelector('nav button[data-page] svg');
  await openVault(page);
  assert((await page.inputValue('#credit-refresh [name=days]')) === '30', 'interval not persisted');
  assert(
    (await fresh())[1] === `Equifax|${date}|Next reminder ${await today(page, 20)}`,
    'reminder lost after reload'
  );
});

// ---------------------------------------------------------------- Disputes

await scenario(
  'credit: dispute draft downloads, moves draft to sent to resolved, refuses skipping',
  async (page, { scratch }) => {
    await openVault(page);
    const date = await today(page, -15);
    await addReport(page, 'Experian', date);
    await page.fill('#credit-case [name=page]', '7');
    await page.fill('#credit-case [name=issue]', 'Late payment never happened');
    await page.fill('#credit-case [name=requested]', 'Mark account as current');
    await act(page, () => page.click('#credit-case button[type=submit]'), /dispute draft created/);
    let rows = await cells(page, '#credit-cases');
    assert(
      rows[0].slice(0, 3).join('|') === `Experian ${date} · p.7|Late payment never happened|draft`,
      `case row: ${JSON.stringify(rows)}`
    );

    const out = await download(
      page,
      () => page.getByRole('button', { name: 'Download draft' }).click(),
      join(scratch, 'dispute.txt')
    );
    const letter = await readFile(out, 'utf8');
    for (const s of [
      `credit report dated ${date}, page 7`,
      'Information I believe is inaccurate: Late payment never happened',
      'Requested correction: Mark account as current',
      'Experian — [verify current dispute address]',
      'Local evidence reference: No PDF archived',
    ])
      assert(letter.includes(s), `draft missing "${s}":\n${letter}`);

    // Resolving a draft that was never sent is refused.
    await page.selectOption('#credit-case-update [name=state]', 'resolved');
    await page.fill('#credit-case-update [name=sentOn]', await today(page, -5));
    await act(
      page,
      () => page.click('#credit-case-update button[type=submit]'),
      /Invalid dispute transition/,
      { error: true }
    );

    // Reminder before submission is refused.
    await page.selectOption('#credit-case-update [name=state]', 'sent');
    await page.fill('#credit-case-update [name=sentOn]', await today(page, -5));
    await page.fill('#credit-case-update [name=dueOn]', await today(page, -6));
    await act(
      page,
      () => page.click('#credit-case-update button[type=submit]'),
      /Reminder before submission/,
      { error: true }
    );

    const due = await today(page, -1);
    await page.fill('#credit-case-update [name=dueOn]', due);
    await act(
      page,
      () => page.click('#credit-case-update button[type=submit]'),
      /Dispute status saved/
    );
    rows = await cells(page, '#credit-cases');
    assert(rows[0][2] === `sent · Follow-up due ${due}`, `sent status: ${rows[0][2]}`);

    // Changing the submission date while resolving is refused.
    await page.selectOption('#credit-case-update [name=state]', 'resolved');
    await page.fill('#credit-case-update [name=sentOn]', await today(page, -4));
    await act(
      page,
      () => page.click('#credit-case-update button[type=submit]'),
      /Submission date changed/,
      { error: true }
    );
    await page.fill('#credit-case-update [name=sentOn]', await today(page, -5));
    await act(
      page,
      () => page.click('#credit-case-update button[type=submit]'),
      /Dispute status saved/
    );
    rows = await cells(page, '#credit-cases');
    assert(rows[0][2] === 'resolved', `resolved status: ${rows[0][2]}`);
    assert(
      !(await page.locator('#credit-case-update').isVisible()),
      'update form should hide once every dispute is resolved'
    );

    // Deleting the report removes its disputes too.
    await act(
      page,
      () => page.locator('#credit-reports').getByRole('button', { name: 'Delete' }).click(),
      /Report removed/
    );
    assert(
      (await text(page, '#credit-cases')) === 'Nothing to display yet.',
      'dispute survived report deletion'
    );
    assert(
      (await text(page, '#credit-reports')) === 'Nothing to display yet.',
      'report survived deletion'
    );
  }
);

await scenario('credit: a future follow-up date reads "Follow up", not due', async (page) => {
  await openVault(page);
  await addReport(page, 'Equifax', await today(page, -3));
  await page.fill('#credit-case [name=issue]', 'Wrong address');
  await page.fill('#credit-case [name=requested]', 'Remove address');
  await act(page, () => page.click('#credit-case button[type=submit]'), /dispute draft created/);
  const due = await today(page, 25);
  await page.fill('#credit-case-update [name=sentOn]', await today(page, -1));
  await page.fill('#credit-case-update [name=dueOn]', due);
  await act(
    page,
    () => page.click('#credit-case-update button[type=submit]'),
    /Dispute status saved/
  );
  assert(
    (await cells(page, '#credit-cases'))[0][2] === `sent · Follow up ${due}`,
    `future reminder: ${(await cells(page, '#credit-cases'))[0][2]}`
  );
});

// ---------------------------------------------------------------- Vault archive

await scenario(
  'credit: export encrypted vault, delete it, restore it and unlock with its passphrase',
  async (page, { scratch }) => {
    await openVault(page);
    const date = await today(page, -8);
    await addReport(page, 'TransUnion', date);
    await addAccount(page, { alias: 'Archive card 42', balance: '12.34', limit: '100' });

    const file = await download(
      page,
      () => page.click('#credit-export-vault'),
      join(scratch, 'vault.json')
    );
    const exported = JSON.parse(await readFile(file, 'utf8'));
    assert(
      Object.keys(exported).sort().join(',') === 'ciphertext,iv,salt,version' &&
        exported.version === 1,
      `export shape: ${Object.keys(exported)}`
    );
    const raw = await readFile(file, 'utf8');
    assert(!raw.includes('Archive card') && !raw.includes('TransUnion'), 'export is readable');
    assert(
      exported.ciphertext === (await storedWorkspace(page)).credit.ciphertext,
      'export differs from the stored vault'
    );

    // Purge the unlocked vault.
    await act(page, () => page.click('#credit-purge'), /Active credit vault deleted/);
    assert((await text(page, '#credit-open')) === 'Create vault', 'purge should offer creation');
    assert((await storedWorkspace(page)).credit === undefined, 'vault still stored');
    assert(!(await page.locator('#credit-export-vault').isVisible()), 'export shown without vault');

    // A different vault, then lock and delete it while locked.
    await openVault(page, OTHER);
    await addReport(page, 'Experian', await today(page, -1));
    await page.click('#credit-lock');
    await act(page, () => page.click('#credit-delete-locked'), /Active credit vault deleted/);
    assert((await text(page, '#credit-open')) === 'Create vault', 'locked delete failed');

    // Restoring with the wrong passphrase leaves nothing behind.
    await page.setInputFiles('#credit-restore-vault [name=file]', file);
    await page.fill('#credit-restore-vault [name=pass]', OTHER);
    await act(
      page,
      () => page.click('#credit-restore-vault button[type=submit]'),
      /passphrase|decrypt|could not/i,
      { error: true }
    );
    assert((await storedWorkspace(page)).credit === undefined, 'wrong passphrase restored');

    // A file that is not a vault is refused.
    const junk = join(scratch, 'junk.json');
    await (await import('node:fs/promises')).writeFile(junk, '{"version":2}');
    await page.setInputFiles('#credit-restore-vault [name=file]', junk);
    await page.fill('#credit-restore-vault [name=pass]', PASS);
    await act(
      page,
      () => page.click('#credit-restore-vault button[type=submit]'),
      /Unknown credit data fields|Unsupported credit vault/,
      { error: true }
    );

    await page.setInputFiles('#credit-restore-vault [name=file]', file);
    await page.fill('#credit-restore-vault [name=pass]', PASS);
    await act(
      page,
      () => page.click('#credit-restore-vault button[type=submit]'),
      /Encrypted credit archive restored/
    );
    assert(
      (await text(page, '#credit-open')) === 'Unlock vault',
      'restored vault should be locked'
    );
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    await openVault(page);
    assert(
      (await cells(page, '#credit-reports'))[0][0] === `TransUnion · ${date}` &&
        /USD 12\.34 \/ USD 100\.00/.test(await text(page, '#credit-details')),
      'restored vault content wrong'
    );
  }
);

// ---------------------------------------------------------------- Locks

await scenario('credit: hiding the tab locks the vault and clears plaintext', async (page) => {
  await openVault(page);
  await addReport(page, 'Equifax', await today(page, -2));
  await addAccount(page, { alias: 'Hidden card 88', balance: '1', limit: '10' });
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
  });
  assert(!(await page.locator('#credit-workspace').isVisible()), 'tab hide did not lock');
  assert(
    !/Hidden card/.test(await page.locator('#credit').evaluate((e) => e.textContent)),
    'plaintext left after tab hide'
  );
  assert(
    (await page.$$eval('#credit-selected option', (o) => o.length)) === 0,
    'report list not cleared'
  );
  // A dispute submitted against a stale form after locking is refused.
  await page.evaluate(() => {
    const f = document.getElementById('credit-refresh');
    f.elements.namedItem('days').value = '14';
    f.requestSubmit();
  });
  await expectStatus(page, /Unlock the credit vault first/, { error: true });
});

await scenario('credit: privacy mode hides vault controls and its note says so', async (page) => {
  await openVault(page);
  await page.click('#privacy');
  assert(
    (await text(page, '#credit-vault-note')) === 'Hidden by privacy mode',
    `privacy note: ${await text(page, '#credit-vault-note')}`
  );
  for (const id of [
    'credit-unlock',
    'credit-export-vault',
    'credit-restore-vault',
    'credit-workspace',
  ])
    assert(!(await page.locator('#' + id).isVisible()), `#${id} visible in privacy mode`);
  await page.click('#privacy');
  assert(await page.locator('#credit-export-vault').isVisible(), 'export hidden after privacy off');
  assert((await text(page, '#credit-open')) === 'Unlock vault', 'privacy did not lock');
});

await finish();
