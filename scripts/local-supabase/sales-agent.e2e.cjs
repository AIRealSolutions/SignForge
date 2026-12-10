// Sales agent against the local Supabase stand-in and mock-claude.mjs:
// request → draft quote with catalog prices, setup fee, PRICE NEEDED line,
// then Set price on the quote page.
const { chromium } = require('playwright');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const BASE = process.env.BASE_URL || 'http://localhost:3124';
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  const out = {};
  const step = (k, v) => { out[k] = v; };

  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(`sales-${Date.now()}@example.test`);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  if (!page.url().includes('/customers')) await page.goto(`${BASE}/customers`);
  await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill('Sound Side Signs');
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.waitForTimeout(1500);
  await page.locator('input[placeholder="Example: Coastal Realty Group"]').fill('Harbor Realty');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForTimeout(1200);

  // No catalog yet: the agent refuses before calling Claude
  await page.goto(`${BASE}/agents#sales`);
  const sales = page.locator('#sales');
  await sales.locator('select[name="customerId"]').selectOption({ label: 'Harbor Realty' });
  await sales.getByRole('button', { name: 'Example 1' }).click();
  await sales.getByRole('button', { name: 'Draft a quote' }).click();
  await sales.locator('.formError').waitFor();
  step('noCatalog', await sales.locator('.formError').innerText());

  await page.goto(`${BASE}/products`);
  await page.getByRole('button', { name: /Load starter catalog/ }).click();
  await page.waitForTimeout(1500);

  await page.goto(`${BASE}/agents#sales`);
  await sales.locator('select[name="customerId"]').selectOption({ label: 'Harbor Realty' });
  await sales.getByRole('button', { name: 'Example 1' }).click();
  await sales.getByRole('button', { name: 'Draft a quote' }).click();
  await sales.locator('.agentResult').waitFor({ timeout: 30000 });
  step('result', await sales.locator('.agentResult').innerText());
  await page.screenshot({ path: shot('sales-agent.png'), fullPage: true });

  await sales.getByRole('link', { name: 'Review the quote' }).click();
  await page.waitForURL(/\/quotes\//);
  step('lines', await page.locator('.dataTable tbody tr').evaluateAll((rows) => rows.map((r) => r.innerText.replace(/\s+/g, ' ').trim())));
  step('banner', await page.locator('.priceNeeded').count());
  step('totalBefore', await page.locator('.grandTotal dd').innerText());
  step('notes', await page.locator('.quoteNotes').innerText());

  const row = page.locator('tr.needsPrice');
  await row.getByRole('button', { name: 'Set price' }).click();
  await row.locator('input[name="unit_price"]').fill('abc');
  await row.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(800);
  step('badPrice', await row.locator('.formError').innerText());
  await row.locator('input[name="unit_price"]').fill('180');
  await row.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(1500);
  step('bannerAfter', await page.locator('.priceNeeded').count());
  step('needsPriceRowsAfter', await page.locator('tr.needsPrice').count());
  step('pricedLine', await page.locator('tr', { hasText: '4 x 8 ft job site sign' }).innerText());
  step('totalAfter', await page.locator('.grandTotal dd').innerText());
  // Edit quantity on a normal line
  const stakes = page.locator('tr', { hasText: 'H-stake' });
  await stakes.getByRole('button', { name: 'Edit' }).click();
  await stakes.locator('input[name="quantity"]').fill('12');
  await stakes.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(1500);
  step('stakes', await stakes.innerText());
  step('totalFinal', await page.locator('.grandTotal dd').innerText());
  await page.screenshot({ path: shot('sales-quote.png'), fullPage: true });

  step('errors', errors);
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
