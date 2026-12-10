// Products page against the local Supabase stand-in: starter catalog, edit,
// turn off, add, duplicate SKU, delete (unused and used on a quote).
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
  const out = {}; globalThis.__out = out;
  const step = (k, v) => { out[k] = v; };
  const row = (name) => page.locator('tr', { has: page.locator('strong', { hasText: name }) });

  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(`products-${Date.now()}@example.test`);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  if (!page.url().includes('/customers')) await page.goto(`${BASE}/customers`);
  await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill('Sound Side Signs');
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.waitForTimeout(1500);

  // Empty catalog, then the starter catalog
  await page.goto(`${BASE}/products`);
  step('empty', await page.locator('.emptyState h2').innerText());
  await page.getByRole('button', { name: /Load starter catalog/ }).click();
  await page.waitForTimeout(1500);
  step('rowsAfterStarter', await page.locator('.productTable tbody tr').count());

  // Edit: a bad price keeps what was typed, then a good one saves
  await row('18 × 24 yard sign').getByRole('button', { name: 'Edit' }).click();
  await page.locator('.productEditForm input[name="name"]').fill('18 × 24 yard sign (double-sided)');
  await page.locator('.productEditForm input[name="base_price"]').fill('abc');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForTimeout(800);
  step('badPriceError', await page.locator('.productEditForm .formError').innerText());
  step('nameKept', await page.locator('.productEditForm input[name="name"]').inputValue());
  await page.locator('.productEditForm input[name="base_price"]').fill('34.50');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForTimeout(1200);
  step('edited', await row('18 × 24 yard sign (double-sided)').innerText());

  // Turn one off
  await row('3 × 6 ft banner').getByRole('button', { name: 'On' }).click();
  await page.waitForTimeout(1000);
  step('bannerOff', await row('3 × 6 ft banner').getByRole('button', { name: 'Off' }).count());

  // Add, then a duplicate SKU
  const add = page.locator('aside form');
  await add.locator('input[name="name"]').fill('Window hours decal');
  await add.locator('input[name="sku"]').fill('dec-hours');
  await add.locator('select[name="category"]').selectOption('decal');
  await add.locator('input[name="base_price"]').fill('45');
  await add.getByRole('button', { name: 'Add product' }).click();
  await page.waitForTimeout(1200);
  step('added', await add.locator('.formSuccess').innerText());
  step('formCleared', await add.locator('input[name="name"]').inputValue());
  await add.locator('input[name="name"]').fill('Another decal');
  await add.locator('input[name="sku"]').fill('DEC-HOURS');
  await add.locator('input[name="base_price"]').fill('10');
  await add.getByRole('button', { name: 'Add product' }).click();
  await page.waitForTimeout(1000);
  step('duplicate', await add.locator('.formError').innerText());
  step('duplicateKeptName', await add.locator('input[name="name"]').inputValue());

  // Search
  await page.goto(`${BASE}/products?q=rider`);
  step('searchRider', await page.locator('.productTable tbody tr').count());

  // Delete an unused product
  await page.goto(`${BASE}/products`);
  await row('Window hours decal').getByRole('button', { name: 'Delete' }).click();
  await page.waitForTimeout(1200);
  step('deletedGone', await row('Window hours decal').count());

  // A product used on a quote cannot be deleted; turned-off products are not offered
  await page.goto(`${BASE}/customers`);
  await page.locator('input[placeholder="Example: Coastal Realty Group"]').fill('Harbor Realty');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForTimeout(1200);
  await page.goto(`${BASE}/quotes`);
  await page.locator('select[name="customer_id"]').selectOption({ label: 'Harbor Realty' });
  await page.locator('input[name="title"]').fill('Signs');
  await page.getByRole('button', { name: 'Create quote' }).click();
  await page.waitForURL(/\/quotes\/[0-9a-f-]{36}/);
  const options = await page.locator('select[name="product_id"] option').allInnerTexts();
  step('quoteOffersEdited', options.some((o) => o.includes('double-sided')));
  step('quoteHidesBanner', !options.some((o) => o.includes('banner')));
  await page.locator('select[name="product_id"]').selectOption({ label: options.find((o) => o.includes('double-sided')) });
  await page.locator('input[name="quantity"]').fill('2');
  await page.getByRole('button', { name: 'Add line' }).click();
  await page.waitForTimeout(1200);
  step('linePrice', (await page.locator('table').first().innerText()).match(/\$34\.50/)?.[0]);
  await page.goto(`${BASE}/products`);
  await row('double-sided').getByRole('button', { name: 'Delete' }).click();
  await page.waitForTimeout(1200);
  step('usedDelete', await row('double-sided').locator('.formError').innerText());
  await page.screenshot({ path: shot('products.png'), fullPage: true });

  step('errors', errors);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(JSON.stringify(globalThis.__out, null, 1)); process.exit(1); });
