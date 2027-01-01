// Feature-page and cross-cutting end-to-end checks for V3. Run: node test/v3/browser-features.mjs [name filter]
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeXLSX } from './fixture.mjs';
import {
  createSuite,
  assert,
  go,
  expectStatus,
  act,
  today,
  loadDemo,
  open,
  download,
  storedWorkspace,
} from './harness.mjs';

const { scenario, finish } = await createSuite();
const text = (page, sel) => page.locator(sel).innerText();
const rows = (page, sel) => page.locator(`${sel} tbody tr`).count();

// ---------------------------------------------------------------- planning pages

await scenario('budget: create, update in place, tracks spending', async (page) => {
  await loadDemo(page);
  await go(page, 'budget');
  const before = await rows(page, '#budget-list');
  await page.fill('#budget-form [name=category]', 'E2E pets');
  await page.fill('#budget-form [name=limit]', '120.00');
  await page.click('#budget-form button[type=submit]');
  await expectStatus(page, /budget saved/);
  assert((await rows(page, '#budget-list')) === before + 1, 'budget row not added');
  await page.fill('#budget-form [name=category]', 'E2E pets');
  await page.fill('#budget-form [name=limit]', '150.00');
  await act(page, () => page.click('#budget-form button[type=submit]'), /budget saved/);
  assert(
    (await rows(page, '#budget-list')) === before + 1,
    'same category must update, not duplicate'
  );
  const row = await page.locator('#budget-list tr', { hasText: 'E2E pets' }).innerText();
  assert(/150\.00/.test(row) && !/120\.00/.test(row), `limit not updated: ${row}`);
  await page.fill('#budget-form [name=limit]', '-5');
  await page.click('#budget-form button[type=submit]');
  await expectStatus(page, /./, { error: true });
});

await scenario('recurring schedule and goal contribution', async (page) => {
  await loadDemo(page);
  await go(page, 'recurring');
  await open(page, 'schedule-editor');
  await page.fill('#schedule-form [name=description]', 'E2E gym');
  await page.fill('#schedule-form [name=category]', 'Health');
  await page.fill('#schedule-form [name=amount]', '35.00');
  await page.fill('#schedule-form [name=start]', await today(page, -3));
  await page.click('#schedule-form button[type=submit]');
  await expectStatus(page, /schedule created/);
  assert(/E2E gym/.test(await text(page, '#schedule-list')), 'schedule missing from list');
  assert(/E2E gym/.test(await text(page, '#recurring-list')), 'due occurrence missing');
  await go(page, 'overview');
  assert(/E2E gym/.test(await text(page, '#overview-upcoming')), 'overview upcoming is stale');

  await go(page, 'goals');
  await open(page, 'goal-editor');
  await page.fill('#goal-form [name=name]', 'E2E laptop');
  await page.fill('#goal-form [name=amount]', '2000');
  await page.fill('#goal-form [name=date]', await today(page, 200));
  await page.click('#goal-form button[type=submit]');
  await expectStatus(page, /goal created/);
  await page.selectOption('#goal-select', { label: 'E2E laptop' });
  await page.fill('#contribution-form [name=amount]', '500');
  await page.click('#contribution-form button[type=submit]');
  await expectStatus(page, /allocation recorded/);
  const card = await page.locator('#goal-list .goal-card', { hasText: 'E2E laptop' }).innerText();
  assert(/500\.00 of USD 2,000\.00/.test(card), `goal progress wrong: ${card}`);
  await page.fill('#contribution-form [name=amount]', '-900');
  await page.click('#contribution-form button[type=submit]');
  await expectStatus(page, /invalid goal allocation/, { error: true });
});

await scenario('transfer is atomic; delete removes both legs; undo restores both', async (page) => {
  await loadDemo(page);
  await go(page, 'transactions');
  const count = async () => Number((await text(page, '#entry-pagination span')).match(/^(\d+)/)[1]);
  const start = await count();
  await open(page, 'transfer-editor');
  const options = await page.$$eval('#transfer-form [name=from] option', (o) =>
    o.map((x) => [x.value, x.textContent])
  );
  await page.selectOption(
    '#transfer-form [name=from]',
    options.find((o) => /checking/i.test(o[1]))[0]
  );
  await page.selectOption(
    '#transfer-form [name=to]',
    options.find((o) => /savings/i.test(o[1]))[0]
  );
  await page.fill('#transfer-form [name=amount]', '77.77');
  await page.fill('#transfer-form [name=description]', 'E2E sweep');
  await page.click('#transfer-form button[type=submit]');
  await expectStatus(page, /transfer saved/);
  assert((await count()) === start + 2, 'transfer should add two legs');
  await page.fill('#search', 'e2e sweep');
  await page.waitForFunction(() =>
    /^2 transactions/.test(document.querySelector('#entry-pagination span').textContent)
  );
  await page
    .locator('#entry-list tbody tr')
    .first()
    .getByRole('button', { name: 'Delete' })
    .click();
  await expectStatus(page, /deleted/);
  assert((await count()) === 0, 'both legs should be removed');
  await page.click('#undo');
  await expectStatus(page, /deletion undone/);
  assert((await count()) === 2, 'undo should restore both legs');
  assert(await page.locator('#undo').isDisabled(), 'undo should be single-use');
  // Same-account transfer is rejected
  await open(page, 'transfer-editor');
  await page.selectOption(
    '#transfer-form [name=to]',
    await page.inputValue('#transfer-form [name=from]')
  );
  await page.fill('#transfer-form [name=amount]', '1');
  await page.click('#transfer-form button[type=submit]');
  await expectStatus(page, /distinct/, { error: true });
});

// ---------------------------------------------------------------- Decision Studio

await scenario(
  'decision studio: propose, reject, authorize, verify receipt chain',
  async (page) => {
    await loadDemo(page);
    await go(page, 'decisions');
    const budgets = await page.$$eval('#decision-from option', (o) =>
      o.filter((x) => x.value).map((x) => x.value)
    );
    assert(budgets.length >= 2, 'demo should provide budgets');
    const propose = async (amount) => {
      await page.selectOption('#decision-from', budgets[0]);
      await page.selectOption('#decision-to', budgets[1]);
      await page.fill('#decision-budget [name=amount]', amount);
      await page.click('#decision-budget button[type=submit]');
    };
    await propose('25.00');
    await expectStatus(page, /isolated branch evaluated/);
    assert(
      (await page.locator('#decision-proposal .decision-impact').count()) >= 2,
      'impact preview missing'
    );
    const before = await storedWorkspace(page);
    await page.getByRole('button', { name: 'Reject' }).click();
    await expectStatus(page, /proposal discarded/);
    assert(
      JSON.stringify(await storedWorkspace(page)) === JSON.stringify(before),
      'a preview or rejection must not write anything'
    );

    await propose('25.00');
    await expectStatus(page, /isolated branch evaluated/);
    await page.getByRole('button', { name: 'Authorize allocation' }).click();
    await expectStatus(page, /receipt #1/);
    assert((await rows(page, '#decision-log')) === 1, 'receipt not logged');
    const after = await storedWorkspace(page);
    const limit = (w, id) => w.budgets.find((b) => b.id === id).limitMinor;
    assert(
      limit(after, budgets[0]) === limit(before, budgets[0]) - 2500 &&
        limit(after, budgets[1]) === limit(before, budgets[1]) + 2500,
      'budgets not reallocated exactly'
    );

    await page.click('#decision-verify');
    await page.waitForFunction(() =>
      /Verified 1 receipts\. Head: [0-9a-f]{64}/.test(
        document.getElementById('decision-chain').textContent
      )
    );
    const head = (await text(page, '#decision-chain')).match(/[0-9a-f]{64}/)[0];
    await page.fill('#decision-anchor', head);
    await page.click('#decision-verify');
    await page.waitForFunction(() =>
      /Verified 1 receipts/.test(document.getElementById('decision-chain').textContent)
    );
    await page.fill('#decision-anchor', 'f'.repeat(64));
    await page.click('#decision-verify');
    await expectStatus(page, /./, { error: true }); // wrong anchor must not verify

    // Over-allocation is refused
    await page.fill('#decision-anchor', '');
    await propose('999999');
    await expectStatus(page, /./, { error: true });

    // Evidence search finds ledger rows
    await page.fill('#evidence-text', 'rent');
    await page.waitForFunction(() =>
      /rent/i.test(document.getElementById('evidence-results').textContent)
    );
  }
);

await scenario(
  'an authorized decision ends undo, so a deleted row cannot return beside its receipt',
  async (page) => {
    await loadDemo(page);
    await go(page, 'transactions');
    await page
      .locator('#entry-list tbody tr')
      .first()
      .getByRole('button', { name: 'Delete' })
      .click();
    await expectStatus(page, /Deleted\./);
    assert(
      !(await page.locator('#undo').isDisabled()),
      'undo should be available right after a deletion'
    );

    // Authorizing a decision is a committed write, so it must end undo as every other write does.
    await go(page, 'decisions');
    const budgets = await page.$$eval('#decision-from option', (o) =>
      o.filter((x) => x.value).map((x) => x.value)
    );
    assert(budgets.length >= 2, 'demo should provide budgets');
    await page.selectOption('#decision-from', budgets[0]);
    await page.selectOption('#decision-to', budgets[1]);
    await page.fill('#decision-budget [name=amount]', '25.00');
    await page.click('#decision-budget button[type=submit]');
    await expectStatus(page, /isolated branch evaluated/);
    await page.getByRole('button', { name: 'Authorize allocation' }).click();
    await expectStatus(page, /receipt #1/);

    await go(page, 'transactions');
    assert(
      await page.locator('#undo').isDisabled(),
      'an authorized decision must end undo, or the deleted row could come back beside the receipt'
    );
  }
);

await scenario(
  'decision studio: a tampered receipt chain blocks startup and backup',
  async (page) => {
    await loadDemo(page);
    await go(page, 'decisions');
    const budgets = await page.$$eval('#decision-from option', (o) =>
      o.filter((x) => x.value).map((x) => x.value)
    );
    await page.selectOption('#decision-from', budgets[0]);
    await page.selectOption('#decision-to', budgets[1]);
    await page.fill('#decision-budget [name=amount]', '10');
    await page.click('#decision-budget button[type=submit]');
    await expectStatus(page, /isolated branch evaluated/);
    await page.getByRole('button', { name: 'Authorize allocation' }).click();
    await expectStatus(page, /receipt #1/);
    // Forge the recorded impact directly in storage, as malware or a manual edit would.
    await page.evaluate(
      () =>
        new Promise((res) => {
          const r = indexedDB.open('FlowFinanceV3Development', 1);
          r.onsuccess = () => {
            const tx = r.result.transaction('workspace', 'readwrite'),
              s = tx.objectStore('workspace'),
              g = s.get('current');
            g.onsuccess = () => {
              const w = g.result;
              w.receipts[0].proposal.impact[0].after += 100;
              s.put(w, 'current');
            };
            tx.oncomplete = () => {
              r.result.close();
              res();
            };
          };
        })
    );
    await page.click('#decision-verify');
    await expectStatus(page, /./, { error: true });
    await go(page, 'data');
    await page.fill('#backup-form [name=pass]', 'e2e-passphrase-123');
    await page.click('#backup-form button[type=submit]');
    await expectStatus(page, /./, { error: true }); // must refuse to export an unverifiable history
  }
);

// ---------------------------------------------------------------- FlowTax

await scenario(
  'flowtax: review an expense, split business use, export CSVs',
  async (page, { scratch }) => {
    await loadDemo(page);
    await go(page, 'tax');
    assert((await page.locator('#tax-metrics .metric').count()) > 0, 'tax metrics missing');
    const queue = await rows(page, '#tax-queue');
    assert(queue > 0, 'review inbox empty');
    await page.locator('#tax-queue tbody tr').first().getByRole('button').last().click();
    await page.waitForSelector('#tax-form:not([hidden])');
    await page.click('#tax-business');
    const full = await page.inputValue('#tax-form [name=amount]');
    assert(Number(full) > 0, 'All business should fill the full amount');
    const half = (Number(full) / 2).toFixed(2);
    await page.fill('#tax-form [name=amount]', half);
    await page.fill('#tax-form [name=purpose]', 'E2E client "meeting", travel');
    await page.fill('#tax-form [name=reference]', '=cmd|calc'); // spreadsheet-formula bait
    await page.click('#tax-form button[type=submit]');
    await expectStatus(page, /reviewed allocation saved/);
    assert((await rows(page, '#tax-queue')) === queue - 1, 'reviewed item should leave the inbox');
    await page.click('#tax-show-all');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#tax-queue button')].some(
        (b) => b.textContent === 'Edit review'
      )
    );

    // Over-allocating beyond the expense is refused
    await page
      .locator('#tax-queue tbody tr')
      .filter({ hasText: 'Edit review' })
      .first()
      .getByRole('button', { name: 'Edit review' })
      .click();
    await page.fill('#tax-form [name=amount]', String(Number(full) * 3));
    await page.fill('#tax-form [name=purpose]', 'too much');
    await page.click('#tax-form button[type=submit]');
    await expectStatus(page, /./, { error: true });

    const detail = await readFile(
      await download(page, () => page.click('#tax-export'), join(scratch, 'tax-detail.csv')),
      'utf8'
    );
    assert(
      detail.includes('"E2E client ""meeting"", travel"'),
      'purpose not CSV-escaped in detail export'
    );
    assert(detail.includes(half), 'business amount missing from detail export');
    assert(!/(^|,)=cmd/m.test(detail), 'formula-leading cell must be neutralized in exports');
    const summary = await readFile(
      await download(
        page,
        () => page.click('#tax-summary-export'),
        join(scratch, 'tax-summary.csv')
      ),
      'utf8'
    );
    assert(
      summary.split('\n').length > 2 && summary.includes(half),
      'summary export missing business total'
    );
    await download(
      page,
      () => page.click('#tax-coverage-export'),
      join(scratch, 'tax-coverage.csv')
    );

    // Review is ledger-neutral: transactions and balances are untouched
    const w = await storedWorkspace(page);
    assert(w.tax && JSON.stringify(w.tax).includes('E2E client'), 'review not persisted');
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    await go(page, 'tax');
    await page.click('#tax-show-all');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#tax-queue button')].some(
        (b) => b.textContent === 'Edit review'
      )
    );
  }
);

// ---------------------------------------------------------------- Credit vault

await scenario(
  'credit vault: create, record evidence, auto-lock, unlock, encrypted at rest',
  async (page) => {
    const pass = 'vault-passphrase-xyz';
    const unlock = async (p) => {
      await page.fill('#credit-unlock [name=pass]', p);
      await page.click('#credit-open');
    };
    await go(page, 'credit');
    assert(
      (await text(page, '#credit-open')) === 'Create vault',
      'new workspace should offer vault creation'
    );
    await unlock(pass);
    await expectStatus(page, /credit vault ready/);
    assert(
      await page.locator('#credit-workspace').isVisible(),
      'vault workspace hidden after creation'
    );

    await page.selectOption('#credit-report-form [name=bureau]', 'Equifax');
    await page.fill('#credit-report-form [name=date]', await today(page, -10));
    await page.click('#credit-report-form button[type=submit]');
    await expectStatus(page, /report archived/);
    await page.waitForSelector('#credit-observation:not([hidden])');
    await page.fill('#credit-observation [name=alias]', 'Zephyr card 4321');
    await page.fill('#credit-observation [name=balance]', '250.00');
    await page.fill('#credit-observation [name=limit]', '1000.00');
    await page.fill('#credit-observation [name=asOf]', await today(page, -12));
    await page.click('#credit-observation button[type=submit]');
    await expectStatus(page, /reviewed account saved/);
    assert(
      /25(\.0+)?\s?%/.test(await text(page, '#credit-details')),
      `utilization should read 25%: ${await text(page, '#credit-details')}`
    );
    await page.fill('#credit-inquiry [name=alias]', 'Zephyr lender');
    await page.fill('#credit-inquiry [name=date]', await today(page, -40));
    await page.click('#credit-inquiry button[type=submit]');
    await expectStatus(page, /inquiry recorded/);
    await page.fill('#credit-case [name=issue]', 'Balance reported twice');
    await page.fill('#credit-case [name=requested]', 'Remove duplicate tradeline');
    await page.click('#credit-case button[type=submit]');
    await expectStatus(page, /dispute draft created/);
    assert(/Balance reported twice/.test(await text(page, '#credit-cases')), 'dispute not listed');

    // Encrypted at rest: nothing identifying is readable in the stored record
    const raw = JSON.stringify(await storedWorkspace(page));
    for (const secret of ['Zephyr', 'Balance reported twice', 'Equifax', pass])
      assert(!raw.includes(secret), `"${secret}" is readable in IndexedDB`);

    // Leaving the page locks the vault; plaintext leaves the DOM
    await go(page, 'overview');
    await go(page, 'credit');
    assert(
      !(await page.locator('#credit-workspace').isVisible()),
      'vault should lock on navigation'
    );
    assert(
      (await text(page, '#credit-open')) === 'Unlock vault',
      'existing vault should offer unlock'
    );
    assert(
      !/Zephyr/.test(await page.locator('#credit').evaluate((e) => e.textContent)),
      'plaintext left in DOM after lock'
    );
    await unlock('wrong-passphrase-000');
    await expectStatus(page, /incorrect passphrase/, { error: true });
    assert(
      !(await page.locator('#credit-workspace').isVisible()),
      'wrong passphrase must not unlock'
    );
    await unlock(pass);
    await expectStatus(page, /credit vault ready/);
    assert(
      /1 accounts/.test(await text(page, '#credit-reports')),
      'archived report lost after unlock'
    );

    // Privacy mode locks immediately
    await page.click('#privacy');
    assert(
      !(await page.locator('#credit-workspace').isVisible()),
      'privacy mode should lock the vault'
    );
    await page.click('#privacy');

    // Survives reload, still locked
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    await go(page, 'credit');
    assert((await text(page, '#credit-open')) === 'Unlock vault', 'vault missing after reload');
  }
);

// ---------------------------------------------------------------- Opportunities

await scenario(
  'opportunities: sample offers, scenario inputs, shortlist, offer validation',
  async (page) => {
    await go(page, 'opportunities');
    await page.click('#market-sample');
    await expectStatus(page, /illustrative offers loaded/);
    const cards = () => page.locator('#market-results > *').count();
    const n = await cards();
    assert(n >= 4, `expected sample offer cards, got ${n}`);
    const before = await text(page, '#market-results');
    await page.fill('#market-scenario [name=balance]', '50000');
    await page.waitForFunction(
      (b) => document.getElementById('market-results').innerText !== b,
      before
    );
    await page.fill('#market-scenario [name=balance]', 'abc');
    await page.waitForTimeout(100); // invalid input must not throw (the harness fails on page errors)

    await page.fill('#market-scenario [name=balance]', '10000');
    await page
      .locator('#market-results button', { hasText: /shortlist|save/i })
      .first()
      .click();
    await expectStatus(page, /shortlist updated/);
    await page.check('#market-saved-only');
    await page.waitForFunction(() => document.querySelectorAll('#market-results > *').length === 1);
    await page.uncheck('#market-saved-only');

    await page
      .locator('#opportunities details summary', { hasText: 'Add reviewed bank offer' })
      .click();
    const fill = async (source) => {
      await page.fill('#market-offer [name=provider]', 'E2E Bank');
      await page.fill('#market-offer [name=name]', 'E2E saver');
      await page.fill('#market-offer [name=source]', source);
      await page.fill('#market-offer [name=observed]', await today(page));
      await page.fill('#market-offer [name=apy]', '4.25');
      await page.click('#market-offer button[type=submit]');
    };
    await fill('http://insecure.example/offer');
    await expectStatus(page, /https/, { error: true });
    await fill('https://user:pw@bank.example/offer');
    await expectStatus(page, /https/, { error: true });
    await fill('https://bank.example/offer');
    await expectStatus(page, /offer/);
    assert(
      (await cards()) === n + 1 && /E2E saver/.test(await text(page, '#market-results')),
      'reviewed offer not listed'
    );
    const link = page.locator('#market-results a', { hasText: /source|terms|provider/i }).first();
    if (await link.count())
      assert(
        (await link.getAttribute('rel'))?.includes('noopener'),
        'external links need rel=noopener'
      );
  }
);

await scenario('reconciliation: only a matching cleared balance reconciles', async (page) => {
  await go(page, 'accounts');
  await open(page, 'account-editor');
  await page.fill('#account-form [name=name]', 'Recon checking');
  await page.fill('#account-form [name=opening]', '1000.00');
  await page.click('#account-form button[type=submit]');
  await expectStatus(page, /account created/);
  await go(page, 'transactions');
  await open(page, 'entry-editor');
  for (const [d, amt] of [
    ['Cleared rent', '400.00'],
    ['Pending fuel', '60.00'],
  ]) {
    await open(page, 'entry-editor');
    await page.fill('#entry-form [name=date]', await today(page, -2));
    await page.fill('#entry-form [name=description]', d);
    await page.fill('#entry-form [name=amount]', amt);
    await act(page, () => page.click('#entry-form button[type=submit]'), /transaction saved/);
  }
  await page
    .locator('#entry-list tr', { hasText: 'Cleared rent' })
    .getByRole('button', { name: 'Pending' })
    .click();
  await expectStatus(page, /status updated/);
  await go(page, 'accounts');
  await page.fill('#reconcile-form [name=date]', await today(page));
  await page.fill('#reconcile-form [name=amount]', '540.00'); // includes the pending row: must not match
  await act(page, () => page.click('#reconcile-form button[type=submit]'), /differs/, {
    error: true,
  });
  await page.fill('#reconcile-form [name=amount]', '600.00'); // opening 1000 - cleared 400
  await act(page, () => page.click('#reconcile-form button[type=submit]'), /statement reconciled/);
  assert(
    /Recon checking[\s\S]*600\.00/.test(await text(page, '#reconcile-history')),
    'reconciliation not recorded'
  );
});

await scenario(
  'credit vault: PDF evidence is fingerprinted, encrypted and recoverable byte-for-byte',
  async (page, { scratch }) => {
    const pdf = Buffer.from(
      '%PDF-1.4\n1 0 obj<<>>endobj\n% FF-E2E-MARKER-7731\ntrailer<<>>\n%%EOF\n'
    );
    const pdfPath = join(scratch, 'report.pdf'),
      fake = join(scratch, 'fake.pdf');
    await writeFile(pdfPath, pdf);
    await writeFile(fake, 'not really a pdf');
    await go(page, 'credit');
    await page.fill('#credit-unlock [name=pass]', 'vault-passphrase-xyz');
    await page.click('#credit-open');
    await expectStatus(page, /credit vault ready/);
    await page.fill('#credit-report-form [name=date]', await today(page, -5));
    await page.setInputFiles('#credit-report-form [name=pdf]', fake);
    await act(
      page,
      () => page.click('#credit-report-form button[type=submit]'),
      /valid PDF header/,
      { error: true }
    );
    await page.setInputFiles('#credit-report-form [name=pdf]', pdfPath);
    await act(page, () => page.click('#credit-report-form button[type=submit]'), /report archived/);
    assert(
      /PDF archived/.test(await text(page, '#credit-reports')),
      'report not marked as PDF archived'
    );
    const digest = (await text(page, '#credit-details')).match(/SHA-256: ([0-9a-f]{64})/)?.[1];
    const { createHash } = await import('node:crypto');
    assert(
      digest === createHash('sha256').update(pdf).digest('hex'),
      'displayed fingerprint is not the PDF SHA-256'
    );
    const raw = JSON.stringify(await storedWorkspace(page));
    assert(
      !raw.includes('FF-E2E-MARKER-7731') && !raw.includes(pdf.toString('base64').slice(0, 40)),
      'PDF readable at rest'
    );
    const out = await download(
      page,
      () => page.getByRole('button', { name: 'Download original PDF' }).click(),
      join(scratch, 'recovered.pdf')
    );
    assert(
      Buffer.compare(await readFile(out), pdf) === 0,
      'recovered PDF differs from the original'
    );
  }
);

await scenario(
  'opportunities: SEC and Treasury snapshots import; bad files are refused',
  async (page, { scratch }) => {
    const sec = {
      cik: '1234567',
      name: 'Example Holdings Inc',
      filings: {
        recent: {
          form: ['S-1', '10-K', 'S-1/A'],
          filingDate: ['2026-03-01', '2026-02-01', '2026-04-01'],
          accessionNumber: ['0001234567-26-000001', '0001234567-26-000002', '0001234567-26-000003'],
          primaryDocument: ['s1.htm', 'k.htm', 's1a.htm'],
        },
      },
    };
    const treasury = {
      data: [
        {
          security_type: 'Bill',
          security_term: '13-Week',
          auction_date: '2026-05-04',
          cusip: '912797AB1',
          high_investment_rate: '4.215',
        },
      ],
    };
    const files = {
      sec: join(scratch, 'sec.json'),
      tre: join(scratch, 'tre.json'),
      bad: join(scratch, 'bad.json'),
      evil: join(scratch, 'evil.json'),
    };
    await writeFile(files.sec, JSON.stringify(sec));
    await writeFile(files.tre, JSON.stringify(treasury));
    await writeFile(files.bad, '{"data": "nope"}');
    const evil = structuredClone(sec);
    evil.filings.recent.primaryDocument[0] = '../../x';
    await writeFile(files.evil, JSON.stringify(evil));
    await go(page, 'opportunities');
    const importFile = async (type, file, re, opts) => {
      await page.selectOption('#market-data [name=type]', type);
      await page.setInputFiles('#market-data [name=file]', file);
      await page.fill('#market-data [name=observed]', await today(page));
      await act(page, () => page.click('#market-data button[type=submit]'), re, opts);
    };
    await importFile('sec', files.sec, /2 relevant SEC filings imported/); // 10-K is not an offering form
    const filings = await text(page, '#market-filings');
    assert(
      /S-1\/A/.test(filings) && /S-1/.test(filings) && !/10-K/.test(filings),
      `unexpected filings: ${filings}`
    );
    const link = page.locator('#market-filings a').first();
    assert(
      /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1234567\/000123456726000003\/s1a\.htm$/.test(
        await link.getAttribute('href')
      ),
      'SEC link not built from validated parts'
    );
    assert(
      (await link.getAttribute('rel'))?.includes('noopener'),
      'external link without rel=noopener'
    );
    await importFile('sec', files.evil, /invalid SEC document reference/, { error: true }); // path traversal in a document name
    await importFile('treasury', files.tre, /1 Treasury auction rows imported/);
    assert(
      /2026-05-04\s+Bill\s+13-Week\s+4\.215%/.test(await text(page, '#market-auctions')),
      'auction row missing'
    );
    await importFile('treasury', files.bad, /invalid Treasury rows/, { error: true });
  }
);

// ---------------------------------------------------------------- V2 migration

await scenario(
  'v2 migration: preview then import into an empty workspace',
  async (page, { scratch }) => {
    const v2 = {
      version: 1,
      accounts: [
        { id: 1, name: 'Legacy checking', type: 'asset', subtype: 'checking', balance: 900 },
      ],
      transactions: [
        {
          id: 'a',
          accountId: 1,
          date: '2024-01-01',
          description: 'Legacy pay',
          amount: 1000,
          type: 'income',
          category: 'Salary',
        },
        {
          id: 'b',
          accountId: 1,
          date: '2024-01-02',
          description: 'Legacy rent',
          amount: 100,
          type: 'expense',
          category: 'Housing',
        },
      ],
    };
    const file = join(scratch, 'v2.json');
    await writeFile(file, JSON.stringify(v2));
    await go(page, 'data');
    await page.setInputFiles('#migration-form [name=file]', file);
    await page.click('#migration-form button[type=submit]');
    assert(
      await page.locator('#commit-migration').isDisabled(),
      'balance interpretation must be chosen explicitly'
    );
    await page.selectOption('#migration-form [name=balanceMode]', 'current-snapshot');
    await page.click('#migration-form button[type=submit]');
    await expectStatus(page, /review the migrated balances/);
    assert(/1/.test(await text(page, '#migration-preview')), 'preview empty');
    await page.click('#commit-migration');
    await expectStatus(page, /legacy core records imported/);
    await go(page, 'accounts');
    assert(
      /Legacy checking[\s\S]*900\.00/.test(await text(page, '#account-list')),
      'migrated balance should equal the exported snapshot'
    );
    await go(page, 'data');
    await page.setInputFiles('#migration-form [name=file]', file);
    await page.click('#migration-form button[type=submit]');
    await expectStatus(page, /empty/, { error: true }); // never merges into existing data
  }
);

// ---------------------------------------------------------------- cross-cutting

await scenario(
  'multi-tab: stale tab cannot overwrite, then catches up',
  async (page, { ctx, base, watch }) => {
    await loadDemo(page);
    const other = await ctx.newPage();
    watch(other);
    await other.goto(base);
    await other.waitForSelector('nav button[data-page] svg');
    const addExpense = async (p, description) => {
      await go(p, 'transactions');
      await open(p, 'entry-editor');
      await p.fill('#entry-form [name=description]', description);
      await p.fill('#entry-form [name=amount]', '1.00');
      await p.click('#entry-form button[type=submit]');
    };
    await addExpense(page, 'From tab one');
    await expectStatus(page, /transaction saved/);
    // Tab two still holds the old revision: its write must be refused, not merged or lost.
    await addExpense(other, 'From stale tab two');
    await expectStatus(other, /changed in another/, { error: true });
    await other.waitForFunction(() =>
      document.querySelector('#entry-list').textContent.includes('From tab one')
    );
    assert(
      !(await other.locator('#entry-list').innerText()).includes('From stale tab two'),
      'stale write leaked into the list'
    );
    // After catching up, the same edit succeeds, and tab one sees it on focus.
    await other.click('#entry-form button[type=submit]');
    await expectStatus(other, /transaction saved/);
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expectStatus(page, /changed in another tab/);
    assert(
      (await text(page, '#entry-list')).includes('From stale tab two'),
      'tab one did not refresh'
    );
    const w = await storedWorkspace(page);
    assert(
      w.entries.filter((e) => /^From /.test(e.description)).length === 2,
      'expected exactly one copy of each edit'
    );
  }
);

await scenario('untrusted text renders inert everywhere (XSS)', async (page, { scratch }) => {
  const payload = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';
  await go(page, 'accounts');
  await open(page, 'account-editor');
  await page.fill('#account-form [name=name]', `Acct ${payload}`.slice(0, 100));
  await page.click('#account-form button[type=submit]');
  await expectStatus(page, /account created/);
  const csv = join(scratch, 'xss.csv');
  await writeFile(
    csv,
    `Date,Description,Amount,Category\n${await today(page)},"${payload.replaceAll('"', '""')}",-5.00,"<b>cat</b>"\n`
  );
  await go(page, 'imports');
  await page.setInputFiles('#import-form [name=file]', csv);
  await page.fill('#import-form [name=category]', 'Category');
  await page.click('#import-form button[type=submit]');
  await expectStatus(page, /rows reviewed/);
  await page.click('#commit-import');
  await expectStatus(page, /1 rows imported/);
  const pages = await page.$$eval('nav button[data-page]', (els) => els.map((e) => e.dataset.page));
  for (const p of pages) {
    await go(page, p);
    const bad = await page.evaluate(() => ({
      flag: window.__xss,
      injected: document.querySelectorAll('main img, main script, main b').length,
    }));
    assert(
      bad.flag === undefined && bad.injected === 0,
      `markup executed or injected on ${p}: ${JSON.stringify(bad)}`
    );
  }
  await go(page, 'transactions');
  assert(
    (await text(page, '#entry-list')).includes('<img src=x'),
    'payload should be visible as literal text'
  );
});

await scenario('privacy mode masks every amount on every page', async (page) => {
  await loadDemo(page);
  await page.click('#privacy');
  assert(
    (await page.getAttribute('#privacy', 'aria-pressed')) === 'true',
    'toggle state not exposed'
  );
  const pages = await page.$$eval('nav button[data-page]', (els) => els.map((e) => e.dataset.page));
  const leaks = [];
  for (const p of pages) {
    await go(page, p);
    // Rendered output only: form inputs are the user's own typing and are excluded.
    const visible = await page.evaluate((id) => {
      const s = document.getElementById(id).cloneNode(true);
      for (const n of s.querySelectorAll('form, input, select, textarea, option')) n.remove();
      return s.innerText;
    }, p);
    const m = visible.match(/\b(USD|EUR|GBP)\s-?\d[\d,]*\.\d{2}\b/);
    if (m) leaks.push(`${p}: "${m[0]}"`);
  }
  assert(!leaks.length, 'amounts visible in privacy mode → ' + leaks.join('; '));
  await page.click('#privacy');
  await go(page, 'overview');
  assert(
    /USD\s-?\d/.test(await text(page, '#totals')),
    'amounts should return when privacy mode is off'
  );
});

await scenario('accessibility: names, landmarks, keyboard reachability', async (page) => {
  await loadDemo(page);
  const pages = await page.$$eval('nav button[data-page]', (els) => els.map((e) => e.dataset.page));
  const problems = [];
  for (const p of pages) {
    await go(page, p);
    const found = await page.evaluate((id) => {
      const out = [];
      const visible = (e) =>
        !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) && !e.closest('[hidden]');
      const root = document.getElementById(id);
      for (const c of root.querySelectorAll('input, select, textarea')) {
        if (!visible(c) || c.type === 'hidden') continue;
        const named =
          c.labels?.length ||
          c.getAttribute('aria-label') ||
          c.getAttribute('aria-labelledby') ||
          c.title;
        if (!named)
          out.push(
            `unlabelled <${c.tagName.toLowerCase()} ${c.id ? '#' + c.id : c.name ? 'name=' + c.name : ''}>`
          );
      }
      for (const b of root.querySelectorAll('button, a[href]'))
        if (visible(b) && !(b.textContent.trim() || b.getAttribute('aria-label')))
          out.push(`nameless <${b.tagName.toLowerCase()}>`);
      for (const t of root.querySelectorAll('table'))
        if (visible(t) && !t.querySelector('th[scope]')) out.push('table without header cells');
      for (const i of root.querySelectorAll('img'))
        if (!i.hasAttribute('alt')) out.push('img without alt');
      const ids = [...root.querySelectorAll('[id]')].map((e) => e.id);
      for (const d of new Set(ids.filter((x, i) => ids.indexOf(x) !== i)))
        out.push(`duplicate id #${d}`);
      return out;
    }, p);
    problems.push(...found.map((f) => `${p}: ${f}`));
  }
  assert(!problems.length, `${problems.length} issues → ${problems.slice(0, 8).join('; ')}`);
  const shell = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    main: !!document.querySelector('main#main'),
    nav: !!document.querySelector('nav[aria-label]'),
    h1: document.querySelectorAll('h1').length,
    current: document.querySelectorAll('nav [aria-current="page"]').length,
    live:
      document.getElementById('status').getAttribute('role') ||
      document.getElementById('status').getAttribute('aria-live'),
  }));
  assert(
    shell.lang && shell.main && shell.nav && shell.h1 === 1 && shell.current === 1,
    `page structure: ${JSON.stringify(shell)}`
  );
  assert(shell.live, 'status messages are not announced to screen readers');
  // Keyboard: skip link is first, and Enter on a nav button changes page
  const skip = await page.evaluate(() => {
    const first = document.querySelector('a[href], button, input, select, textarea, [tabindex]');
    first.focus();
    const r = first.getBoundingClientRect();
    return {
      isSkip: first.classList.contains('skip'),
      target: first.getAttribute('href'),
      onScreen: r.top >= 0 && r.left >= 0 && r.width > 0 && r.height > 0,
    };
  });
  assert(
    skip.isSkip && skip.target === '#main' && skip.onScreen,
    `skip link must be the first tab stop and visible when focused: ${JSON.stringify(skip)}`
  );
  await page.keyboard.press('Enter');
  assert(
    await page.evaluate(() => location.hash === '#main'),
    'skip link did not jump to main content'
  );
  await page.focus('nav button[data-page="budget"]');
  await page.keyboard.press('Enter');
  assert(await page.locator('section#budget').isVisible(), 'keyboard activation failed');
  // Reach the control by keyboard: engines show :focus-visible for keyboard focus, not scripted focus after clicks.
  await page.focus('nav button[data-page="recurring"]');
  await page.keyboard.press('Tab');
  const ring = await page.evaluate(() => {
    const b = document.activeElement;
    const s = getComputedStyle(b);
    return (
      b.matches('nav button') &&
      b.matches(':focus-visible') &&
      (s.outlineStyle !== 'none' || s.boxShadow !== 'none')
    );
  });
  assert(ring, 'focused control has no visible focus indicator');
});

// ---------------------------------------------------------------- first-run walkthrough regressions

await scenario(
  'first run: grouped amounts, fresh category, messages clear, no-match text, stable layout',
  async (page) => {
    assert(
      await page.locator('#welcome').isVisible(),
      'welcome panel missing on an empty workspace'
    );
    assert(
      await page.locator('#totals').isHidden(),
      'empty workspace shows a second get-started prompt'
    );
    await go(page, 'accounts');
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Walkthrough checking');
    await act(
      page,
      () =>
        page
          .fill('#account-form [name=opening]', '2,500.00')
          .then(() => page.click('#account-form button[type=submit]')),
      /account created/
    );
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Bad grouping');
    await page.fill('#account-form [name=opening]', '1,50'); // malformed grouping is still refused, never guessed
    await act(page, () => page.click('#account-form button[type=submit]'), /invalid decimal/i, {
      error: true,
    });

    await go(page, 'transactions');
    await open(page, 'entry-editor');
    await page.fill('#entry-form [name=description]', 'Market');
    await page.fill('#entry-form [name=amount]', '84.17');
    await page.fill('#entry-form [name=category]', 'Groceries');
    await act(page, () => page.click('#entry-form button[type=submit]'), /transaction saved/);
    await open(page, 'entry-editor');
    assert(
      (await page.inputValue('#entry-form [name=category]')) === 'Uncategorized',
      'category carried over to the next transaction'
    );
    await page.fill('#entry-form [name=description]', 'Paycheck');
    await page.fill('#entry-form [name=amount]', '1,800');
    await page.selectOption('#entry-form [name=kind]', 'income');
    await act(page, () => page.click('#entry-form button[type=submit]'), /transaction saved/);

    await go(page, 'overview');
    assert(
      (await page.locator('#status').innerText()) === '',
      'a previous page message followed the user'
    );
    const totals = await text(page, '#totals');
    assert(
      /USD 4,215\.83/.test(totals) && /USD 1,800\.00/.test(totals),
      `amounts not grouped: ${totals}`
    );

    // Chart axes step by 1, 2 or 5 times a power of ten.
    const ticks = await page.locator('#cash-chart .chart-text').evaluateAll((ts) =>
      ts
        .map((t) => t.textContent)
        .filter((t) => /^-?[\d,]+\.\d\d$/.test(t))
        .map((t) => Number(t.replaceAll(',', '')))
    );
    const step = ticks[0] - ticks[1];
    assert(
      ticks.length >= 3 && ticks.at(-1) === 0 && ticks[0] >= 1800,
      `unexpected axis: ${ticks}`
    );
    const even = ticks.every((t, i) => i === 0 || Math.abs(ticks[i - 1] - t - step) < 1e-6);
    assert(
      even && /^[125]0*$/.test(String(Math.round(step * 100))),
      `axis steps are not round: ${ticks}`
    );

    await go(page, 'transactions');
    const top = () =>
      page.evaluate(() =>
        Math.round(document.getElementById('heading').getBoundingClientRect().top)
      );
    const before = await top();
    await page.fill('#search', 'no-such-entry');
    await page.waitForFunction(() =>
      /match your search/.test(document.getElementById('entry-list').innerText)
    );
    assert((await top()) === before, 'page content jumped when the list became short');
  }
);

await scenario(
  'mobile: transaction rows stack so every amount is visible',
  async (page) => {
    await loadDemo(page);
    await page.evaluate(() =>
      document.querySelector('nav button[data-page="transactions"]').click()
    );
    const cell = page.locator('#entry-list tbody tr').first().locator('td[data-label="Amount"]');
    const box = await cell.boundingBox();
    assert(
      box && box.x >= 0 && box.x + box.width <= 390,
      `amount cell off screen: ${JSON.stringify(box)}`
    );
    assert(
      /Amount/i.test(await cell.evaluate((td) => getComputedStyle(td, '::before').content)),
      'stacked cell has no label'
    );
  },
  { viewport: { width: 390, height: 844 } }
);

await scenario('edit a transaction in place; categories match existing spelling', async (page) => {
  await go(page, 'accounts');
  await open(page, 'account-editor');
  await page.fill('#account-form [name=name]', 'Edit checking');
  await page.fill('#account-form [name=opening]', '100');
  await act(page, () => page.click('#account-form button[type=submit]'), /account created/);
  await open(page, 'account-editor');
  await page.fill('#account-form [name=name]', 'Edit savings');
  await act(page, () => page.click('#account-form button[type=submit]'), /account created/);

  await go(page, 'transactions');
  const add = async (description, amount, category) => {
    await page.click('button[data-toggle="entry-editor"]');
    await page.fill('#entry-form [name=description]', description);
    await page.fill('#entry-form [name=amount]', amount);
    await page.fill('#entry-form [name=category]', category);
    await act(page, () => page.click('#entry-form button[type=submit]'), /transaction saved/);
  };
  await add('Coffe', '4.50', 'Food');
  await add('Bagel', '3.00', 'food'); // same category, different case
  const row = (name) => page.locator('#entry-list tbody tr', { hasText: name });
  assert(
    /Food/.test(await row('Bagel').innerText()) && !/\bfood\b/.test(await row('Bagel').innerText()),
    'category case not matched to the existing spelling'
  );
  const options = await page
    .locator('#category-options option')
    .evaluateAll((o) => o.map((x) => x.value));
  assert(
    options.includes('Food') && !options.includes('food'),
    `category suggestions wrong: ${options}`
  );

  await row('Coffe').getByRole('button', { name: 'Edit Coffe' }).click();
  assert(
    (await page.locator('#entry-editor summary').innerText()) === 'Edit transaction',
    'form not in edit mode'
  );
  assert((await page.inputValue('#entry-form [name=amount]')) === '4.50', 'amount not loaded');
  await page.fill('#entry-form [name=description]', 'Coffee');
  await page.fill('#entry-form [name=amount]', '5.25');
  await act(page, () => page.click('#entry-form button[type=submit]'), /transaction updated/);
  assert((await rows(page, '#entry-list')) === 2, 'edit added a row instead of updating');
  assert(/USD -5\.25/.test(await row('Coffee').innerText()), 'edit not applied');
  assert(
    (await page.locator('#entry-editor summary').innerText()) === 'New transaction',
    'form stayed in edit mode'
  );
  const totals = async () => {
    await go(page, 'overview');
    const t = await text(page, '#totals');
    await go(page, 'transactions');
    return t;
  };
  assert(/USD 8\.25/.test(await totals()), 'spending total not updated after edit');

  // Cleared: account, date and amount lock; labels stay editable; cancel leaves the entry untouched.
  await act(
    page,
    () => row('Coffee').getByRole('button', { name: 'Pending' }).click(),
    /status updated/
  );
  await row('Coffee').getByRole('button', { name: 'Edit Coffee' }).click();
  assert(await page.locator('#entry-edit-note').isVisible(), 'cleared lock not explained');
  assert(
    await page.locator('#entry-form [name=amount]').evaluate((i) => i.readOnly),
    'amount editable on a cleared entry'
  );
  assert(
    await page.locator('#entry-form [name=accountId]').isDisabled(),
    'account editable on a cleared entry'
  );
  await page.fill('#entry-form [name=category]', 'Coffee shops');
  await act(page, () => page.click('#entry-form button[type=submit]'), /transaction updated/);
  assert(
    /Coffee shops/.test(await row('Coffee').innerText()),
    'label edit on cleared entry not saved'
  );
  await row('Coffee').getByRole('button', { name: 'Edit Coffee' }).click();
  await page.fill('#entry-form [name=description]', 'Should not save');
  await act(page, () => page.click('#cancel-edit'), /edit cancelled/);
  assert((await row('Should not save').count()) === 0, 'cancel saved the change');
  assert(
    !(await page.locator('#entry-form [name=accountId]').isDisabled()),
    'account stayed locked after cancel'
  );

  // Transfers are not editable in place.
  await page.click('button[data-toggle="transfer-editor"]');
  await page.selectOption('#transfer-form [name=to]', { label: 'Edit savings · USD' });
  await page.fill('#transfer-form [name=amount]', '10');
  await act(page, () => page.click('#transfer-form button[type=submit]'), /transfer saved/i);
  const transferRow = page.locator('#entry-list tbody tr', { hasText: 'transfer' }).first();
  assert(
    (await transferRow.getByRole('button', { name: /^Edit/ }).count()) === 0,
    'transfer offers in-place edit'
  );
});

await scenario(
  'import learns categories from history; budget alerts appear on overview',
  async (page, { scratch }) => {
    await go(page, 'accounts');
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Learn checking');
    await page.fill('#account-form [name=opening]', '500');
    await act(page, () => page.click('#account-form button[type=submit]'), /account created/);

    await go(page, 'overview');
    assert(await page.locator('#budget-alerts').isHidden(), 'no budgets, no alert card');

    await go(page, 'transactions');
    for (const amount of ['4.00', '4.50']) {
      await page.click('button[data-toggle="entry-editor"]');
      await page.fill('#entry-form [name=description]', 'Corner Cafe');
      await page.fill('#entry-form [name=amount]', amount);
      await page.fill('#entry-form [name=category]', 'Dining');
      await act(page, () => page.click('#entry-form button[type=submit]'), /transaction saved/);
    }
    await go(page, 'budget');
    await page.fill('#budget-form [name=category]', 'Dining');
    await page.fill('#budget-form [name=limit]', '10.00');
    await act(page, () => page.click('#budget-form button[type=submit]'), /budget saved/);

    await go(page, 'overview');
    const alerts = page.locator('#budget-alerts');
    assert(await alerts.isVisible(), 'alert card should show at 85%');
    const first = await alerts.innerText();
    assert(
      /1 budget needs attention/.test(first) &&
        /Dining: 85% used, USD 1\.50 left · \d+ days? left this month/.test(first),
      `alert text: ${first}`
    );
    await page.click('#privacy');
    assert(await alerts.isHidden(), 'privacy mode hides budget alerts');
    await page.click('#privacy');

    const csv = join(scratch, 'learn.csv');
    const day = await today(page);
    await writeFile(
      csv,
      `Date,Description,Amount\n${day},CORNER  CAFE,-3.00\n${day},Mystery Shop,-1.00\n`
    );
    await go(page, 'imports');
    await page.setInputFiles('#import-form [name=file]', csv);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /rows reviewed/);
    assert(
      /1 category filled in from your own history/.test(await text(page, '#import-summary')),
      'learned summary missing'
    );
    const preview = await text(page, '#preview');
    assert(/Dining · learned from 2 past/.test(preview), `learned category not shown: ${preview}`);
    assert(/Mystery Shop[\s\S]*Uncategorized/.test(preview), 'unknown payee stays uncategorized');
    await page.click('#commit-import');
    await expectStatus(page, /2 rows imported/);

    await go(page, 'transactions');
    assert(
      /Dining/.test(await page.locator('#entry-list tbody tr', { hasText: '-3.00' }).innerText()),
      'imported row should keep the learned category'
    );
    await go(page, 'overview');
    const over = await alerts.innerText();
    assert(
      /Dining: over budget by USD 1\.50 \(115% used\)/.test(over),
      `over-budget alert text: ${over}`
    );
    await alerts.getByRole('button', { name: 'Open budget' }).click();
    assert(await page.locator('#budget-list').isVisible(), 'Open budget should navigate');

    // Opting out keeps the file's categories as they are.
    await go(page, 'imports');
    await page.setInputFiles('#import-form [name=file]', csv);
    await page.uncheck('#import-form [name=learnCategories]');
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /rows reviewed/);
    assert(!/learned from/.test(await text(page, '#preview')), 'opt-out ignored');
  }
);

await scenario(
  'dark mode: follows the system, neutral surfaces, toggle is remembered',
  async (page) => {
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    assert((await theme()) === 'dark', 'system dark preference not followed');
    // theme.js runs before the stylesheet, so the first paint is already dark.
    const order = await page.evaluate(() =>
      [...document.head.children].map((e) => e.getAttribute('src') ?? e.getAttribute('href'))
    );
    assert(
      order.indexOf('dist/theme.js') !== -1 &&
        order.indexOf('dist/theme.js') < order.indexOf('style.css'),
      `theme script must precede the stylesheet: ${order}`
    );
    const rgb = (sel) =>
      page.$eval(sel, (e) =>
        getComputedStyle(e).backgroundColor.match(/\d+/g).slice(0, 3).map(Number)
      );
    for (const sel of ['body', 'aside', 'main article']) {
      const [r, g, b] = await rgb(sel);
      assert(
        Math.max(r, g, b) - Math.min(r, g, b) <= 8,
        `${sel} background is tinted: ${[r, g, b]}`
      );
      assert(Math.max(r, g, b) < 60, `${sel} background is not dark: ${[r, g, b]}`);
    }
    await page.click('#theme');
    assert((await theme()) === 'light', 'toggle did not switch to light');
    await page.reload();
    assert((await theme()) === 'light', 'explicit light choice should beat the system setting');
    await page.click('#theme');
    await page.reload();
    assert((await theme()) === 'dark', 'explicit dark choice not remembered');
  },
  { colorScheme: 'dark' }
);

await scenario(
  'statement inbox: folder lists new files, OFX imports with no mapping, imported files are marked',
  async (page, { scratch }) => {
    const ofx = [
      'OFXHEADER:100',
      'DATA:OFXSGML',
      'VERSION:102',
      '',
      '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD',
      '<BANKACCTFROM><ACCTID>000111222333</BANKACCTFROM>',
      '<BANKTRANLIST><DTSTART>20240301<DTEND>20240331',
      '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20240305<TRNAMT>-42.50<FITID>A1<NAME>CORNER CAFE &amp; BAKERY</STMTTRN>',
      '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20240315<TRNAMT>1500.00<FITID>A2<NAME>PAYROLL</STMTTRN>',
      '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
    ].join('\r\n');
    const csv = 'Date,Description,Amount\n2024-02-03,Hardware store,-19.99\n';
    // Stand-in for the browser folder picker: a read-only folder with two statements and a stray file.
    await page.addInitScript(
      ({ ofx, csv }) => {
        const file = (name, text, t) => new window.File([text], name, { lastModified: t });
        const files = [
          file('march.ofx', ofx, Date.UTC(2024, 3, 2)),
          file('feb.csv', csv, Date.UTC(2024, 2, 2)),
          file('notes.txt', 'not a statement', Date.UTC(2024, 3, 3)),
        ];
        window.showDirectoryPicker = async () => ({
          kind: 'directory',
          name: 'Bank downloads',
          queryPermission: async () => 'granted',
          requestPermission: async () => 'granted',
          async *values() {
            for (const f of files) yield { kind: 'file', name: f.name, getFile: async () => f };
          },
        });
      },
      { ofx, csv }
    );
    await page.reload();
    await page.waitForSelector('nav button[data-page] svg');
    await go(page, 'accounts');
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Inbox checking');
    await page.fill('#account-form [name=opening]', '100');
    await act(page, () => page.click('#account-form button[type=submit]'), /account created/);

    await go(page, 'imports');
    assert(/No folder chosen yet/.test(await text(page, '#inbox-where')), 'initial inbox state');
    await act(
      page,
      () => page.click('#inbox-choose'),
      /Statement inbox set to “Bank downloads”\. 2 new files found/
    );
    const list = () => text(page, '#inbox-list');
    let shown = await list();
    assert(/2 new statements to review/.test(shown), `inbox summary: ${shown}`);
    assert(
      /march\.ofx/.test(shown) && /feb\.csv/.test(shown) && !/notes\.txt/.test(shown),
      `inbox files: ${shown}`
    );
    assert(
      await page.locator('#inbox-scan').isVisible(),
      'Check for new files appears once a folder is set'
    );

    await page.getByRole('button', { name: 'Review march.ofx' }).click();
    await expectStatus(page, /march\.ofx: OFX\/QFX statement detected/);
    assert(
      !(await page.locator('#import-columns').evaluate((d) => d.open)),
      'column fields should fold away for OFX'
    );
    await page.click('#import-columns summary');
    await act(page, () => page.click('#detect-columns'), /need no column mapping/);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /2 rows reviewed/);
    const summary = await text(page, '#import-summary');
    assert(
      /OFX bank statement for the account ending 2333, covering 2024-03-01 to 2024-03-31/.test(
        summary
      ),
      `OFX summary: ${summary}`
    );
    await page.click('#commit-import');
    await expectStatus(page, /2 rows imported/);
    shown = await list();
    assert(/1 new statement to review/.test(shown), `after import: ${shown}`);
    assert(
      /Imported/.test(await page.locator('#inbox-list tr', { hasText: 'march.ofx' }).innerText()),
      'imported file should be marked'
    );

    await go(page, 'transactions');
    const entries = await text(page, '#entry-list');
    assert(
      /CORNER CAFE & BAKERY/.test(entries) &&
        /USD -42\.50/.test(entries) &&
        /USD 1,500\.00/.test(entries),
      entries
    );

    // The same file again. The bank account number is now remembered, so even with another account
    // selected the right destination is chosen and the preview opens without another click; every
    // row is recognised by its bank transaction ID.
    await go(page, 'accounts');
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Another account');
    await act(page, () => page.click('#account-form button[type=submit]'), /account created/);
    await go(page, 'imports');
    await page.selectOption('#import-form [name=accountId]', { label: 'Another account · USD' });
    await page.getByRole('button', { name: 'Review again march.ofx' }).click();
    await expectStatus(page, /2 rows reviewed/);
    assert(
      /Destination account: Inbox checking\./.test(await text(page, '#import-summary')),
      'remembered account should be the destination'
    );
    assert(
      (await text(page, '#preview')).match(/Source ID already imported/g)?.length === 2,
      'duplicate OFX rows should be blocked by FITID'
    );

    // Browsers without folder access: pick several files and see which are new.
    const a = join(scratch, 'march.ofx'),
      b = join(scratch, 'feb.csv');
    await writeFile(a, ofx);
    await writeFile(b, csv);
    await page.setInputFiles('#inbox-files', [a, b]);
    await expectStatus(page, /1 new statement to review/);
    await act(page, () => page.click('#inbox-forget'), /folder forgotten/);
    assert(
      /No folder chosen yet/.test(await text(page, '#inbox-where')),
      'forget resets the inbox'
    );
  }
);

await scenario(
  'one-button import: a routine statement imports from the Overview, can be undone, and files can be dropped anywhere',
  async (page, { scratch }) => {
    const head = 'Posted,Details,Money Out,Money In\n';
    const jan = join(scratch, 'Harbor CU Checking Jan 2024.csv'),
      feb = join(scratch, 'Harbor CU Checking Feb 2024.csv');
    await writeFile(jan, head + '05/01/2024,Corner Cafe,4.50,\n28/01/2024,Rent,900.00,\n');
    // February's download overlaps January's by one row.
    await writeFile(
      feb,
      head + '28/01/2024,Rent,900.00,\n03/02/2024,Corner Cafe,5.25,\n15/02/2024,Payroll,,2100.00\n'
    );
    await go(page, 'accounts');
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Harbor checking');
    await page.fill('#account-form [name=opening]', '1000');
    await act(page, () => page.click('#account-form button[type=submit]'), /account created/);
    await go(page, 'overview');
    assert(await page.locator('#inbox-nudge').isHidden(), 'no nudge with an empty inbox');

    // First time: this bank's columns are unknown, so the file is reviewed by hand, once.
    await go(page, 'imports');
    assert(await page.locator('#commit-import').isHidden(), 'no import button before a preview');
    await page.setInputFiles('#inbox-files', [jan]);
    const row = (name) => page.locator('#inbox-list tr', { hasText: name });
    await page.waitForFunction(() =>
      /Needs review/.test(document.getElementById('inbox-list').textContent)
    );
    assert(
      /Choose the destination account once/.test(await row('Jan 2024').innerText()),
      'reason is shown'
    );
    await page.getByRole('button', { name: 'Review Harbor CU Checking Jan 2024.csv' }).click();
    await expectStatus(page, /could not recognise the columns automatically/);
    await page.fill('#import-form [name=date]', 'Posted');
    await page.fill('#import-form [name=description]', 'Details');
    await page.fill('#import-form [name=amount]', '');
    await page.fill('#import-form [name=debit]', 'Money Out');
    await page.fill('#import-form [name=credit]', 'Money In');
    await page.selectOption('#import-form [name=dateFormat]', 'dmy');
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /2 rows reviewed/);
    await page.click('#commit-import');
    await expectStatus(page, /2 rows imported/);
    assert(
      /Harbor CU Checking Jan 2024\.csv/.test(await text(page, '#batches')),
      'import history shows the file name'
    );

    // Next month: same columns, same kind of file name. One button, from the Overview.
    await page.setInputFiles('#inbox-files', [jan, feb]);
    await page.waitForFunction(() =>
      /Ready/.test(document.getElementById('inbox-list').textContent)
    );
    const ready = await row('Feb 2024').innerText();
    assert(
      /For Harbor checking · 1 already in your ledger/.test(ready) &&
        /Import 2 transactions/.test(ready),
      `ready row: ${ready}`
    );
    assert(/Imported/.test(await row('Jan 2024').innerText()), 'January is marked imported');
    await go(page, 'overview');
    assert(
      /1 new statement waiting/.test(await text(page, '#inbox-nudge')),
      'Overview shows the waiting statement'
    );
    await act(
      page,
      () => page.locator('#inbox-nudge button', { hasText: 'Import 2 transactions' }).click(),
      /2 transactions imported into “Harbor checking” from Harbor CU Checking Feb 2024\.csv\. 1 row already in your ledger was left out/
    );
    await page.waitForFunction(() => document.getElementById('inbox-nudge').hidden);
    await go(page, 'transactions');
    let entries = await text(page, '#entry-list');
    assert(
      /2024-02-03/.test(entries) && /USD -5\.25/.test(entries) && /USD 2,100\.00/.test(entries),
      `day-first dates and both amount columns: ${entries}`
    );
    assert(entries.match(/Rent/g).length === 1, 'the overlapping row is not imported twice');

    // Undo sits next to the file, and the file becomes importable again.
    await go(page, 'imports');
    await act(
      page,
      () =>
        page
          .getByRole('button', { name: 'Undo import of Harbor CU Checking Feb 2024.csv' })
          .click(),
      /Import of Harbor CU Checking Feb 2024\.csv undone/
    );
    await page.waitForFunction(() =>
      /Import 2 transactions/.test(document.getElementById('inbox-list').textContent)
    );
    await go(page, 'transactions');
    entries = await text(page, '#entry-list');
    assert(!/2,100\.00/.test(entries) && /Rent/.test(entries), 'only February was removed');

    // Drop a file anywhere: it opens in the import form, and because both the layout and the
    // account are remembered the preview is already there.
    const drop = (files, type = 'drop') =>
      page.evaluate(
        ({ files, type }) => {
          const dt = new DataTransfer();
          for (const [name, body] of files) dt.items.add(new window.File([body], name));
          document
            .querySelector('main')
            .dispatchEvent(
              new window.DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true })
            );
        },
        { files, type }
      );
    const febText = head + '03/02/2024,Corner Cafe,5.25,\n15/02/2024,Payroll,,2100.00\n';
    await drop([['Harbor CU Checking Feb 2024.csv', febText]], 'dragenter');
    assert(await page.locator('#drop-overlay').isVisible(), 'drop target appears while dragging');
    await drop([['Harbor CU Checking Feb 2024.csv', febText]]);
    assert(await page.locator('#drop-overlay').isHidden(), 'drop target goes away');
    await expectStatus(page, /2 rows reviewed/);
    assert(await page.locator('#imports').isVisible(), 'a drop opens Import');
    assert(
      /same as your last import of this layout/.test(await text(page, '#import-columns summary')),
      'remembered columns are folded away'
    );
    assert(
      /Destination account: Harbor checking\./.test(await text(page, '#import-summary')),
      'remembered account'
    );
    // Something that is not a statement is refused with a reason, not opened by the browser.
    await go(page, 'overview');
    await drop([['holiday.docx', 'x']]);
    await expectStatus(page, /“holiday\.docx” is not one of those/, { error: true });
    // Several files at once are listed in the inbox.
    await drop([
      [
        'Harbor CU Checking Jan 2024.csv',
        head + '05/01/2024,Corner Cafe,4.50,\n28/01/2024,Rent,900.00,\n',
      ],
      ['Harbor CU Checking Feb 2024.csv', febText],
    ]);
    await expectStatus(page, /2 statements listed in your inbox, 1 not imported yet/);
    assert(await page.locator('#imports').isVisible(), 'several files open the inbox');

    // A file that holds nothing but what was added by hand can be marked as imported, and that can be undone.
    await go(page, 'transactions');
    await open(page, 'entry-editor');
    await page.fill('#entry-form [name=description]', 'Payroll');
    await page.fill('#entry-form [name=amount]', '2100');
    await page.fill('#entry-form [name=date]', '2024-03-14');
    await page.selectOption('#entry-form [name=kind]', 'income');
    await act(page, () => page.click('#entry-form button[type=submit]'), /Transaction saved/);
    const mar = 'Harbor CU Checking Mar 2024.csv';
    await writeFile(join(scratch, mar), head + '15/03/2024,Payroll ACME,,2100.00\n');
    await go(page, 'imports');
    await page.setInputFiles('#inbox-files', [join(scratch, mar)]);
    const done = page.getByRole('button', { name: `Mark as imported: ${mar}` });
    await done.waitFor();
    assert(
      /Nothing new.*1 added by hand/s.test(await row('Mar 2024').innerText()),
      `row before: ${await row('Mar 2024').innerText()}`
    );
    const added = /1 transaction you added by hand has its bank row now\./;
    await act(page, () => done.click(), added);
    await page.getByRole('button', { name: `Undo import of ${mar}` }).waitFor();
    assert(added.test(await row('Mar 2024').innerText()), 'row after');
    await act(
      page,
      () => page.getByRole('button', { name: `Undo import of ${mar}` }).click(),
      /Import of Harbor CU Checking Mar 2024\.csv undone/
    );
    await done.waitFor();
    await go(page, 'transactions');
    assert(/2024-03-14/.test(await text(page, '#entry-list')), 'the hand entry is gone');
  }
);

await scenario(
  'investments: trades build positions, a price can be set, and a brokerage export adds trades',
  async (page, { scratch }) => {
    await go(page, 'accounts');
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Brokerage');
    await act(page, () => page.click('#account-form button[type=submit]'), /account created/);
    await go(page, 'investments');
    assert(/No trades yet/.test(await text(page, '#holdings-list')), 'empty state');
    await open(page, 'trade-editor');
    const tradeForm = async (side, symbol, quantity, total) => {
      await page.selectOption('#trade-form [name=side]', side);
      await page.fill('#trade-form [name=date]', '2024-03-01');
      await page.fill('#trade-form [name=symbol]', symbol);
      await page.fill('#trade-form [name=quantity]', quantity);
      await page.fill('#trade-form [name=total]', total);
      await page.click('#trade-form button[type=submit]');
    };
    await tradeForm('buy', 'vti', '10', '2,000.00');
    await expectStatus(page, /Bought 10 VTI recorded/);
    let row = await page.locator('#holdings-list tr', { hasText: 'VTI' }).innerText();
    assert(/USD 2,000\.00/.test(row) && /Latest trade/.test(row), `position row: ${row}`);
    await tradeForm('sell', 'VTI', '11', '2,500.00');
    await expectStatus(page, /You held 10 VTI in this account/, { error: true });
    // A price the user enters replaces the latest-trade price.
    await page.getByRole('button', { name: 'Set price for VTI' }).click();
    await page.fill('#price-form [name=price]', '250');
    await act(page, () => page.click('#price-form button[type=submit]'), /Price for VTI saved/);
    row = await page.locator('#holdings-list tr', { hasText: 'VTI' }).innerText();
    assert(/USD 2,500\.00/.test(row) && /USD 500\.00/.test(row) && /You entered/.test(row), row);
    assert(/USD 2,500\.00/.test(await text(page, '#investment-totals')), 'totals show the value');

    // A Robinhood export: cash rows import as usual, buys and sells go to Investments.
    const file = join(scratch, 'robinhood-activity.csv');
    await writeFile(
      file,
      'Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n' +
        '3/15/2024,3/15/2024,3/15/2024,,ACH Deposit,ACH,,,$500.00\n' +
        '3/18/2024,3/18/2024,3/20/2024,ACME,Acme Corp,Buy,2.5,$40.00,($100.00)\n'
    );
    await go(page, 'imports');
    await page.setInputFiles('#import-form [name=file]', file);
    await expectStatus(page, /looks like a Robinhood account activity export/);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /2 rows reviewed/);
    assert(
      /Trade: goes to Investments/.test(await text(page, '#preview')),
      'trade rows say where they go'
    );
    // Trades are imported without being selected, so clearing the last tick must not disable Import.
    const ready = page.locator('#preview input[type=checkbox]:checked');
    while (await ready.count()) await ready.first().uncheck();
    assert(await page.isEnabled('#commit-import'), 'the trade can be imported on its own');
    await page.locator('#preview input[type=checkbox]').first().check();
    await page.click('#commit-import');
    await expectStatus(page, /1 rows imported\. 1 buy or sell recorded on Investments/);
    await go(page, 'investments');
    row = await page.locator('#holdings-list tr', { hasText: 'ACME' }).innerText();
    assert(/2\.5/.test(row) && /USD 100\.00/.test(row), `imported position: ${row}`);
    assert(
      /Imported/.test(await page.locator('#trade-list tr', { hasText: 'ACME' }).innerText()),
      'imported trades are marked'
    );
    // Rolling back the import takes its trades with it.
    await go(page, 'imports');
    await act(
      page,
      () => page.locator('#batches button', { hasText: 'Roll back' }).first().click(),
      /Import rolled back/
    );
    await go(page, 'investments');
    assert(!/ACME/.test(await text(page, '#holdings-list')), 'rollback removed the imported trade');
    assert(/VTI/.test(await text(page, '#holdings-list')), 'entered trades stay');
  }
);

await scenario(
  'Excel workbook imports with dates and amounts read from the cells',
  async (page, { scratch }) => {
    const styles =
      '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>';
    const file = join(scratch, 'Harbor CU Mar 2024.xlsx');
    await writeFile(
      file,
      makeXLSX(
        '<row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c t="s"><v>2</v></c></row>' +
          '<row><c s="1"><v>45356</v></c><c t="s"><v>3</v></c><c><v>-19.989999999999998</v></c></row>' +
          '<row><c s="1"><v>45366</v></c><c t="s"><v>4</v></c><c><v>1500</v></c></row>',
        { shared: ['Date', 'Description', 'Amount', 'Hardware store', 'Payroll'], styles }
      )
    );
    await go(page, 'accounts');
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Excel checking');
    await act(page, () => page.click('#account-form button[type=submit]'), /account created/);
    await go(page, 'imports');
    await page.setInputFiles('#import-form [name=file]', file);
    await expectStatus(page, /columns recognised/);
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /2 rows reviewed/);
    const preview = await text(page, '#preview');
    assert(
      /2024-03-05/.test(preview) && /USD -19\.99/.test(preview) && /USD 1,500\.00/.test(preview),
      `workbook preview: ${preview}`
    );
    await page.click('#commit-import');
    await expectStatus(page, /2 rows imported/);
  }
);

await scenario(
  'import auto-detects the bank layout and date format from the file',
  async (page, { scratch }) => {
    await go(page, 'accounts');
    await open(page, 'account-editor');
    await page.fill('#account-form [name=name]', 'Brokerage cash');
    await act(page, () => page.click('#account-form button[type=submit]'), /account created/);
    await go(page, 'imports');

    const rh = join(scratch, 'robinhood.csv');
    await writeFile(
      rh,
      [
        '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
        '"1/16/2024","1/16/2024","1/18/2024","AAPL","Apple\nCUSIP: 037833100","Buy","2","$185.00","($370.00)"',
        '"1/12/2024","1/12/2024","1/12/2024","","ACH Deposit","ACH","","","$1,000.00"',
        '"1/10/2024","1/10/2024","1/10/2024","MSFT","Cash Div","CDIV","","","$7.50"',
        '',
        '"","","","","","","","","","The data provided is for informational purposes only."',
      ].join('\n')
    );
    await page.setInputFiles('#import-form [name=file]', rh);
    await expectStatus(page, /robinhood\.csv: looks like a Robinhood account activity export/);
    const field = (n) => page.inputValue(`#import-form [name=${n}]`);
    assert(
      (await field('profile')) === 'robinhood' &&
        (await field('date')) === 'Activity Date' &&
        (await field('category')) === 'Trans Code' &&
        (await field('dateFormat')) === 'mdy',
      `form not filled: ${[await field('profile'), await field('date'), await field('category'), await field('dateFormat')]}`
    );
    const folded = async () => !(await page.locator('#import-columns').evaluate((d) => d.open));
    assert(await folded(), 'a recognised bank layout folds the column fields away');
    assert(
      /filled in for Robinhood account activity/.test(await text(page, '#import-columns summary')),
      'folded section should say what filled it in'
    );
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /3 rows reviewed/);
    const preview = await text(page, '#preview');
    assert(
      /Trade: goes to Investments, not selected as spending/.test(preview),
      `trade not flagged: ${preview}`
    );
    assert(
      /2 selected/.test(await text(page, '#import-summary')),
      'only cash movements preselected'
    );
    await page.click('#commit-import');
    await expectStatus(page, /2 rows imported/);

    // Every recognised bank is a preset of the form, so its file imports to the end.
    const wells = join(scratch, 'Checking1.csv');
    await writeFile(
      wells,
      'date,amount,asterisk,check number,description\n01/15/2024,-12.50,*,,CORNER CAFE\n'
    );
    await page.setInputFiles('#import-form [name=file]', wells);
    await expectStatus(page, /Checking1\.csv: looks like a Wells Fargo checking export/);
    assert((await field('profile')) === 'wellsfargo-checking', 'the form does not know the bank');
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /1 rows reviewed/);
    await page.click('#commit-import');
    await expectStatus(page, /1 rows imported/);

    // A day-first generic export: the date format is read from the values.
    const eu = join(scratch, 'bank.csv');
    await writeFile(
      eu,
      'Booking Date,Payee,Amount\n25/01/2024,Bakery,-3.20\n03/02/2024,Salary,2000\n'
    );
    await page.setInputFiles('#import-form [name=file]', eu);
    await expectStatus(page, /bank\.csv: columns recognised/);
    assert(!(await folded()), 'a best-effort guess stays open for checking');
    assert(
      (await field('profile')) === 'generic' &&
        (await field('date')) === 'Booking Date' &&
        (await field('description')) === 'Payee' &&
        (await field('dateFormat')) === 'dmy',
      'generic columns or day-first dates not detected'
    );
    await page.click('#import-form button[type=submit]');
    await expectStatus(page, /2 rows reviewed/);
    assert(/2024-02-03/.test(await text(page, '#preview')), '03/02/2024 should read as 3 February');
  }
);

await scenario(
  'PDF statements and screenshots: text layer, scanned page and image all read on the device',
  async (page) => {
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
    const expected = [
      ['2024-01-03', 'CORNER CAFE 1042', 'USD -4.50'],
      ['2024-01-09', 'CITY WATER UTILITY', 'USD -61.25'],
      ['2024-01-15', 'PAYROLL ACME INC', 'USD 2,000.00'],
      ['2024-01-22', 'HARDWARE STORE 7', 'USD -19.99'],
    ];
    for (const [account, file, method, timeout] of [
      ['PDF checking', 'statement-text.pdf', /Read from the PDF's text/, 20000],
      ['Scan checking', 'statement-scan.pdf', /Read with on-device text recognition/, 120000],
      [
        'Photo checking',
        'statement-screenshot.png',
        /Read with on-device text recognition/,
        120000,
      ],
    ]) {
      await go(page, 'accounts');
      await open(page, 'account-editor');
      await page.fill('#account-form [name=name]', account);
      await act(page, () => page.click('#account-form button[type=submit]'), /account created/);
      await go(page, 'imports');
      await page.selectOption('#import-form [name=accountId]', { label: `${account} · USD` });
      await page.setInputFiles('#import-form [name=file]', join(fixtures, file));
      await expectStatus(page, /statement\. No column mapping needed/);
      await page.click('#import-form button[type=submit]');
      await expectStatus(page, /4 rows reviewed from/, { timeout });
      const summary = await text(page, '#import-summary');
      assert(method.test(summary), `${file}: wrong method: ${summary}`);
      assert(
        /Statement period 2024-01-01 to 2024-01-31/.test(summary),
        `${file}: period: ${summary}`
      );
      const preview = await text(page, '#preview');
      for (const [date, desc, amount] of expected)
        assert(
          preview.includes(date) && preview.includes(desc) && preview.includes(amount),
          `${file}: missing ${date} ${desc} ${amount} in ${preview}`
        );
      assert(!/Beginning balance|Ending balance/.test(preview), `${file}: balance lines imported`);
      assert(/4 selected/.test(summary), `${file}: all four rows should be ready: ${summary}`);
      await page.click('#commit-import');
      await expectStatus(page, /4 rows imported/);
    }
    // Every import ran locally: the harness fails this scenario on any request off this origin.
  }
);

await finish();
