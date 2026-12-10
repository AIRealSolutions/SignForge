// Full flow against the local Supabase stand-in (real Postgres + PostgREST).
const { chromium } = require('playwright');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const EMAIL = `owner-${Date.now()}@example.test`;
const BASE = process.env.BASE_URL || 'http://localhost:3124';
(async () => {
  const browser = await chromium.launch();
  const staff = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  const page = await staff.newPage();
  const errors = [];
  const watch = (p, who) => { p.on('pageerror', e => errors.push(`${who}: ${e.message}`)); p.on('console', m => { if (m.type() === 'error') errors.push(`${who}: ${m.text()}`); }); };
  watch(page, 'staff');
  const out = {}; globalThis.__out = out;
  const step = (k, v) => { out[k] = v; };

  // 1. Sign up and create the shop
  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(EMAIL);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  step('afterSignup', page.url());
  if (!page.url().includes('/customers')) { await page.goto(`${BASE}/customers`); }
  await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill('Cape Fear Signs');
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.waitForTimeout(1500);
  // 2. Customer
  await page.locator('input[placeholder="Example: Coastal Realty Group"]').fill('Harbor Realty');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForTimeout(1200);
  step('customers', await page.locator('table').innerText().catch(() => 'no table'));
  // 3. Quote
  await page.goto(`${BASE}/quotes`);
  await page.locator('select[name="customer_id"]').selectOption({ label: 'Harbor Realty' });
  await page.locator('input[name="title"]').fill('Open house signs');
  await page.getByRole('button', { name: 'Create quote' }).click();
  await page.waitForURL(/\/quotes\/[0-9a-f-]{36}/);
  await page.getByRole('button', { name: /starter catalog/i }).click();
  await page.waitForTimeout(1500);
  await page.locator('select[name="product_id"]').selectOption({ index: 1 });
  await page.locator('input[name="quantity"]').fill('4');
  await page.getByRole('button', { name: 'Add line' }).click();
  await page.waitForTimeout(1200);
  await page.locator('input[name="accepted_by"]').fill('Pat Buyer');
  await page.getByRole('button', { name: 'Accept quote and create order' }).click();
  await page.waitForTimeout(1500);
  step('quoteAccepted', (await page.locator('main').innerText()).match(/SO-\d+/)?.[0]);
  // 4. Orders
  await page.goto(`${BASE}/orders`);
  step('ordersTable', await page.locator('table').innerText());
  await page.locator('a.rowLink').first().click();
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}/);
  const orderUrl = page.url();
  // 5. Design for this order
  await page.getByRole('link', { name: 'New design for this order' }).click();
  await page.waitForURL(/\/design\?order=/);
  await page.waitForTimeout(1000);
  step('designOrderPreset', await page.locator('.shopPanel select').first().inputValue());
  await page.locator('.shopPanel input').first().fill('Harbor open house');
  await page.getByRole('button', { name: 'Save to shop' }).click();
  await page.waitForTimeout(1200);
  step('afterSave', [page.url(), await page.locator('.studioStatus').innerText()]);
  await page.getByRole('button', { name: 'Send proof' }).click();
  await page.waitForSelector('input[aria-label="Proof link"]', { timeout: 15000 });
  const link = await page.locator('input[aria-label="Proof link"]').inputValue();
  step('proofLink', link);
  step('proofStatus', await page.locator('.studioStatus').innerText());
  await page.screenshot({ path: shot('live-studio.png') });

  // 6. Customer: request changes, in a separate signed-out browser
  const customer = await browser.newContext({ viewport: { width: 1300, height: 950 } });
  const cpage = await customer.newPage(); watch(cpage, 'customer');
  await cpage.goto(link);
  step('customerSeesNav', await cpage.locator('.siteNav').count());
  step('customerHeader', await cpage.locator('.proofHeader').innerText());
  await cpage.getByRole('radio', { name: 'Request changes' }).click();
  await cpage.locator('input[name="name"]').fill('Pat Buyer');
  await cpage.locator('textarea[name="comment"]').fill('Please make the phone number bigger.');
  await cpage.getByRole('button', { name: 'Send changes' }).click();
  await cpage.waitForTimeout(1500);
  step('customerAfterChanges', await cpage.locator('.proofSide').innerText());

  // 7. Staff edits and sends proof v2
  await page.locator('[data-object-id="phone"]').click();
  await page.locator('label:has-text("Font size (in)") input').fill('0.9');
  await page.getByRole('button', { name: 'Send proof' }).click();
  await page.waitForTimeout(3000);
  const link2 = await page.locator('input[aria-label="Proof link"]').inputValue();
  step('proof2Status', await page.locator('.studioStatus').innerText());
  // old link now replaced
  await cpage.goto(link); step('oldLinkNow', await cpage.locator('.statusPill').innerText());
  // 8. Customer approves v2
  await cpage.goto(link2);
  await cpage.locator('input[name="name"]').fill('Pat Buyer');
  await cpage.getByRole('button', { name: 'Approve proof' }).click();
  await cpage.waitForTimeout(800);
  step('approveWithoutTick', await cpage.locator('.formError').innerText().catch(() => ''));
  await cpage.getByRole('checkbox').check();
  await cpage.getByRole('button', { name: 'Approve proof' }).click();
  await cpage.waitForTimeout(1500);
  await cpage.reload();
  step('customerApproved', await cpage.locator('.proofSide').innerText());
  await cpage.screenshot({ path: shot('live-proof.png'), fullPage: true });

  // 9. Staff: order shows approval; open approved artwork; export to cutter
  await page.goto(orderUrl);
  step('orderStatus', await page.locator('.quoteHeaderStatus').innerText());
  step('proofRows', await page.locator('table').innerText());
  await page.screenshot({ path: shot('live-order.png'), fullPage: true });
  await page.getByRole('link', { name: 'Open the approved artwork' }).click();
  await page.waitForURL(/\/design\?artwork=/); await page.waitForTimeout(1200);
  step('approvalNotice', await page.locator('.shopPanel .notice').innerText());
  step('approvedByField', await page.locator('.productionExport input[placeholder^="Name of the person"]').inputValue());
  await page.getByRole('button', { name: 'Send to production' }).click();
  await page.waitForURL('**/virtual-cutter'); await page.waitForTimeout(1500);
  const body = await page.locator('body').innerText();
  step('cutter', { checksum: /CHECKSUM VERIFIED/i.test(body), approved: /APPROVAL APPROVED/i.test(body) });
  // 10. Changing approved artwork drops approval
  await page.goBack(); await page.waitForTimeout(1200);
  await page.locator('[data-object-id="headline"]').click();
  await page.keyboard.press('ArrowRight');
  step('approvalNoticeAfterEdit', await page.locator('.shopPanel .notice').innerText());

  // 11. Dashboard shows the shop's real numbers and to-do list
  await page.goto(`${BASE}/dashboard`); await page.waitForTimeout(800);
  step('dashboardStats', await page.locator('.statGrid').innerText());
  step('dashboardTodo', await page.locator('.todoList').innerText().catch(() => '(empty)'));
  await page.screenshot({ path: shot('live-dashboard.png'), fullPage: true });

  step('errors', errors);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(JSON.stringify(globalThis.__out, null, 1)); process.exit(1); });
