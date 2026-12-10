// Customer service agent against the local Supabase stand-in and
// mock-claude.mjs. Aged quotes, proofs and a ready order are put in with SQL.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const BASE = process.env.BASE_URL || 'http://localhost:3124';
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:4599';
const sql = (text) => execFileSync('psql', ['-h', '/tmp', '-p', '54329', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', '-c', text], { encoding: 'utf8' }).trim();
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const out = {};
  const step = (k, v) => { out[k] = v; };
  const shopName = `Sound Side Signs ${Date.now()}`;

  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(`service-${Date.now()}@example.test`);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  if (!page.url().includes('/customers')) await page.goto(`${BASE}/customers`);
  await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill(shopName);
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.waitForTimeout(1500);

  // Nothing to follow up yet
  await page.goto(`${BASE}/agents#service`);
  const service = page.locator('#service');
  await service.getByRole('button', { name: 'Draft follow-ups' }).click();
  await service.locator('.formSuccess').waitFor();
  step('nothingYet', await service.locator('.formSuccess').innerText());

  const { randomUUID } = require('node:crypto');
  const id = Object.fromEntries(['c1', 'c2', 'q1', 'o1', 'o2', 'a1', 't1'].map((k) => [k, randomUUID()]));
  const n = String(Date.now()).slice(-6);
  const org = sql(`select id from public.organizations where name = '${shopName}'`);
  sql(`
    insert into public.customers (id, organization_id, name, contact_name, email, phone) values
      ('${id.c1}', '${org}', 'Harbor Realty', 'Dana Smith', 'dana@harbor.example', '910-555-0100'),
      ('${id.c2}', '${org}', 'Cape Fear Coffee', null, null, '910-555-0199');
    insert into public.quotes (id, organization_id, customer_id, number, title, status, sent_at, created_at) values
      ('${id.q1}', '${org}', '${id.c1}', 'Q-${n}', 'Listing signs', 'draft', null, now() - interval '9 days');
    insert into public.quote_lines (organization_id, quote_id, description, quantity, unit_price) values
      ('${org}', '${id.q1}', 'Yard sign', 10, 41.25);
    update public.quotes set status = 'sent', sent_at = now() - interval '8 days' where id = '${id.q1}';
    insert into public.orders (id, organization_id, customer_id, number, status, total, amount_paid, due_date) values
      ('${id.o1}', '${org}', '${id.c1}', 'SO-${n}1', 'awaiting_proof', 200, 100, current_date + 10),
      ('${id.o2}', '${org}', '${id.c2}', 'SO-${n}2', 'ready', 150, 50, null);
    insert into public.artwork_versions (id, organization_id, order_id, version, file_name, format, sha256, svg) values
      ('${id.a1}', '${org}', '${id.o1}', 1, 'v1.svg', 'svg', repeat('a', 64), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
    insert into public.proofs (organization_id, order_id, artwork_version_id, status, created_at, share_token) values
      ('${org}', '${id.o1}', '${id.a1}', 'pending', now() - interval '4 days', '${id.t1}');
  `);

  await page.goto(`${BASE}/agents`); // a full load, so the new customers are listed
  await service.getByRole('button', { name: 'Draft follow-ups' }).click();
  await service.locator('.messageCard').first().waitFor({ timeout: 30000 });
  step('followUps', await service.locator('.messageCard').evaluateAll((cards) => cards.map((card) => ({
    head: card.querySelector('header').innerText.replace(/\s+/g, ' '),
    to: card.querySelector('input').value,
    body: card.querySelector('textarea').value,
    open: card.querySelector('a.button').getAttribute('href').slice(0, 40),
  }))));
  // Edit then copy the first draft
  const first = service.locator('.messageCard').first();
  await first.locator('textarea').fill('Edited by the shop.');
  await first.getByRole('button', { name: 'Copy' }).click();
  step('copied', await page.evaluate(() => navigator.clipboard.readText()));
  step('openAfterEdit', decodeURIComponent((await first.locator('a.button').getAttribute('href')).split('body=')[1]));
  await page.screenshot({ path: shot('service-followups.png'), fullPage: true });

  // Reply to a customer
  await service.getByRole('tab', { name: 'Reply to a customer' }).click();
  await service.locator('select[name="customerId"]').selectOption({ label: 'Harbor Realty' });
  await service.locator('textarea[name="message"]').fill('Hi, any update on my signs? We need them before Saturday.');
  await service.getByRole('button', { name: 'Draft a reply' }).click();
  await page.waitForFunction(() => document.querySelector('#service .messageCard h3')?.textContent === 'Harbor Realty' && document.querySelectorAll('#service .messageCard').length === 1, null, { timeout: 30000 });
  step('reply', await service.locator('.messageCard textarea').inputValue());
  step('replyFacts', await (await fetch(`${MOCK}/seen-full`)).json().then((list) => list.at(-1).messages[0].content));

  step('errors', errors);
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
