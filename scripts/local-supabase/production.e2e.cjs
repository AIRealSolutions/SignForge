// Production board against the local Supabase stand-in (real Postgres + PostgREST):
// approved proof -> Start production -> one cut job per color -> board moves ->
// Virtual Cutter preview -> job file download -> order Ready.
//
//   BASE_URL=http://localhost:3124 node scripts/local-supabase/production.e2e.cjs
// Set JOB_DIR to keep the downloaded job files (for `signforge-engine import`).
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const EMAIL = `prod-${Date.now()}@example.test`;
const BASE = process.env.BASE_URL || 'http://localhost:3124';

(async () => {
  const browser = await chromium.launch();
  const staff = await browser.newContext({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  const page = await staff.newPage();
  globalThis.__page = page;
  const errors = [];
  const watch = (p, who) => { p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') errors.push(`${who}: ${m.text()}`); }); };
  watch(page, 'staff');
  const out = {}; globalThis.__out = out;
  const step = (k, v) => { out[k] = v; };
  const expect = (ok, what) => { if (!ok) throw new Error(`Expected: ${what}`); };

  // Shop, customer, quote, order
  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(EMAIL);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  if (!page.url().includes('/customers')) await page.goto(`${BASE}/customers`);
  await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill('Cape Fear Signs');
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.waitForTimeout(1500);
  await page.locator('input[placeholder="Example: Coastal Realty Group"]').fill('Harbor Realty');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForTimeout(1200);
  await page.goto(`${BASE}/quotes`);
  await page.locator('select[name="customer_id"]').selectOption({ label: 'Harbor Realty' });
  await page.locator('input[name="title"]').fill('Open house signs');
  await page.getByRole('button', { name: 'Create quote' }).click();
  await page.waitForURL(/\/quotes\/[0-9a-f-]{36}/);
  await page.getByRole('button', { name: /starter catalog/i }).click();
  await page.waitForTimeout(1500);
  await page.locator('select[name="product_id"]').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Add line' }).click();
  await page.waitForTimeout(1200);
  await page.locator('input[name="accepted_by"]').fill('Pat Buyer');
  await page.getByRole('button', { name: 'Accept quote and create order' }).click();
  await page.waitForTimeout(1500);
  await page.goto(`${BASE}/orders`);
  await page.locator('a.rowLink').first().click();
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}/);
  const orderUrl = page.url();
  step('beforeProof', await page.locator('.productionList, .startProduction, h3:has-text("Production") + p').first().innerText().catch(() => ''));

  // Design and proof (the Design Studio's starting sign has several vinyl colors)
  await page.getByRole('link', { name: 'New design for this order' }).click();
  await page.waitForURL(/\/design\?order=/);
  await page.waitForTimeout(1000);
  await page.locator('.shopPanel input').first().fill('Harbor open house');
  await page.getByRole('button', { name: 'Save to shop' }).click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Send proof' }).click();
  await page.waitForSelector('input[aria-label="Proof link"]', { timeout: 15000 });
  const link = await page.locator('input[aria-label="Proof link"]').inputValue();

  // Not approved yet: no Start production
  await page.goto(orderUrl);
  step('pendingProduction', await page.locator('main').innerText().then((t) => /Production starts once the customer approves/.test(t)));
  expect(out.pendingProduction, 'no production before approval');

  // Customer approves
  const customer = await browser.newContext();
  const cpage = await customer.newPage(); watch(cpage, 'customer');
  await cpage.goto(link);
  await cpage.locator('input[name="name"]').fill('Pat Buyer');
  await cpage.getByRole('checkbox').check();
  await cpage.getByRole('button', { name: 'Approve proof' }).click();
  await cpage.waitForTimeout(1500);

  // Start production on the order
  await page.goto(orderUrl);
  const startButton = page.getByRole('button', { name: /Start production/ });
  step('startLabel', await startButton.innerText());
  await page.locator('.startProduction input[name="copies"]').fill('2');
  await startButton.click();
  await page.waitForSelector('.productionList li', { timeout: 30000 });
  await page.reload();
  step('orderJobs', await page.locator('.productionList').innerText());
  const jobCount = await page.locator('.productionList li').count();
  expect(jobCount >= 2, 'one job per color (the starting sign has at least two)');
  step('startAgainHidden', await page.getByRole('button', { name: /Start production/ }).count() === 0);
  await page.screenshot({ path: shot('production-order.png'), fullPage: true });

  // Board
  await page.goto(`${BASE}/production`);
  step('nav', await page.locator('.siteNav').innerText());
  step('metrics', await page.locator('.metricGrid').innerText());
  expect(await page.locator('.boardColumn').first().locator('.jobCard').count() === jobCount, 'all new jobs in To check');
  await page.screenshot({ path: shot('production-board-new.png'), fullPage: true });

  // Download a job file
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download job file' }).first().click()]);
  const file = path.join(process.env.JOB_DIR || require('node:os').tmpdir(), download.suggestedFilename());
  await download.saveAs(file);
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  step('download', { name: download.suggestedFilename(), approval: job.approval.status, copies: job.production.copies, machine: job.machine.targetType, color: job.material.colorName });
  expect(job.approval.status === 'approved' && job.production.copies === 2, 'downloaded job is approved with 2 copies');

  // Move every job through to Cut, one click at a time, finding each card by its job code
  // (the first job also reports a problem and is fixed).
  const codes = await page.locator('.jobCard code').allInnerTexts();
  const cardFor = (code) => page.locator('.jobCard', { has: page.locator('code', { hasText: code }) });
  const click = async (code, name) => { await cardFor(code).getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(900); };
  const [first, ...rest] = codes;
  await cardFor(first).locator('summary', { hasText: 'More' }).click();
  await cardFor(first).getByRole('button', { name: 'Report a problem' }).click();
  await cardFor(first).getByRole('button', { name: 'Yes' }).click();
  await page.waitForTimeout(900);
  step('problemCard', await cardFor(first).innerText());
  await click(first, 'Fixed, check again');
  await click(first, 'Add to cutter queue');
  step('queueColumn', await page.locator('.boardColumn').nth(1).innerText());
  await click(first, 'Ready to cut');
  await click(first, 'Vinyl loaded, approve cut');
  // The order is In production as soon as a job is on the cutter
  const orderPage = await staff.newPage();
  await orderPage.goto(orderUrl);
  step('orderWhileCutting', await orderPage.locator('.quoteHeaderStatus').innerText());
  expect(/In production/.test(out.orderWhileCutting), 'order In production');
  await click(first, 'Start cutting');
  await page.screenshot({ path: shot('production-board-cutting.png'), fullPage: true });
  await click(first, 'Cut finished');
  for (const code of rest) {
    for (const name of ['Checked: cut file looks right', 'Add to cutter queue', 'Ready to cut', 'Vinyl loaded, approve cut', 'Start cutting', 'Cut finished']) await click(code, name);
  }
  step('doneColumn', await page.locator('.boardColumn').nth(3).locator('.jobCard').count());
  expect(out.doneColumn === jobCount, 'every job is Cut');
  await orderPage.reload();
  step('orderAfterCut', await orderPage.locator('.quoteHeaderStatus').innerText());
  expect(/Ready/.test(out.orderAfterCut), 'order Ready after the last color is cut');
  await page.screenshot({ path: shot('production-board-done.png'), fullPage: true });

  // Preview a cut job in the Virtual Cutter
  await page.locator('.jobCard').first().getByRole('button', { name: 'Preview cut' }).click();
  await page.waitForURL('**/virtual-cutter'); await page.waitForTimeout(1500);
  const body = await page.locator('body').innerText();
  step('cutter', { checksum: /CHECKSUM VERIFIED/i.test(body), approved: /APPROVAL APPROVED/i.test(body), notice: /Loaded the job sent from SignForge/.test(body) });
  expect(out.cutter.checksum, 'Virtual Cutter verifies the checksum');

  // Dashboard pipeline links to the board
  await page.goto(`${BASE}/dashboard`);
  step('dashboardHasBoardLink', await page.locator('a[href="/production"]').count() > 0);

  // Another browser that is not signed in cannot download a job
  const anon = await browser.newContext();
  const response = await anon.request.get(`${BASE}/production/jobs/${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}`);
  step('anonDownloadStatus', response.status());

  step('errors', errors);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
  if (errors.length) process.exit(1);
})().catch(async (e) => { console.error('FAILED', e.message.split('\n')[0]); await globalThis.__page?.screenshot({ path: shot('production-failed.png'), fullPage: true }).catch(() => {}); console.log(JSON.stringify(globalThis.__out, null, 1)); process.exit(1); });
