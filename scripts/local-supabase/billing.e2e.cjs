// SignForge billing against the local Supabase stand-in: a shop owner on a
// trial, the SignForge admin (made with SQL) sets the plan and records a
// payment, the shop sees it in Settings; an ended trial warns on the Dashboard.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const BASE = process.env.BASE_URL || 'http://localhost:3124';
const sql = (text) => execFileSync('psql', ['-h', '/tmp', '-p', '54329', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', '-c', text], { encoding: 'utf8' }).trim();
const assert = (ok, message) => { if (!ok) throw new Error(`FAILED: ${message}`); };

async function signUp(browser, email, shopName) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  if (shopName) {
    if (!page.url().includes('/customers')) await page.goto(`${BASE}/customers`);
    await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill(shopName);
    await page.getByRole('button', { name: 'Create shop' }).click();
    await page.waitForTimeout(1500);
  }
  return page;
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const out = {};
  const step = (k, v) => { out[k] = v; };
  const n = String(Date.now()).slice(-6);
  const shopName = `Sign and Screen ${n}`;

  const owner = await signUp(browser, `owner-${n}@example.test`, shopName);
  owner.on('pageerror', (e) => errors.push(e.message));
  await owner.goto(`${BASE}/settings#plan`);
  step('trialPlan', await owner.locator('#plan').innerText());
  step('ownerNoAdminLink', await owner.locator('.accountMenu a', { hasText: 'Admin' }).count() === 0);
  step('ownerAdminPage', (await owner.goto(`${BASE}/admin`)).status());

  // Marc, who runs SignForge: an account with no shop, made admin by SQL
  const admin = await signUp(browser, `marc-${n}@example.test`, null);
  admin.on('pageerror', (e) => errors.push(e.message));
  sql(`insert into public.platform_admins (user_id) select id from auth.users where email = 'marc-${n}@example.test'`);
  await admin.goto(`${BASE}/admin`);
  step('adminLink', await admin.locator('.accountMenu a', { hasText: 'Admin' }).count());
  const slug = sql(`select slug from public.organizations where name = '${shopName}'`);
  const card = admin.locator(`#shop-${slug}`);
  step('cardBefore', await card.locator('.panelHeader').innerText());
  await card.locator('select[name="status"]').selectOption('active');
  await card.locator('input[name="monthly_price"]').fill('149');
  await card.locator('input[name="billing_email"]').fill('office@signandscreen.example');
  await card.getByRole('button', { name: 'Save plan' }).click();
  await card.locator('.formSuccess', { hasText: 'Saved.' }).waitFor();
  await admin.reload();
  await card.locator('input[name="amount"]').fill('149');
  await card.locator('input[name="method"]').fill('Check');
  await card.locator('input[name="note"]').fill('Invoice 1001');
  await card.getByRole('button', { name: 'Record payment' }).click();
  await card.locator('.formSuccess', { hasText: 'Recorded' }).waitFor();
  step('recorded', await card.locator('.formSuccess', { hasText: 'Recorded' }).innerText());
  await admin.reload();
  step('cardAfter', await card.locator('.panelHeader').innerText());
  step('metrics', await admin.locator('.metricGrid').innerText());
  await admin.screenshot({ path: shot('billing-admin.png'), fullPage: true });

  // The shop sees its plan and payment, and cannot change it
  await owner.goto(`${BASE}/settings#plan`);
  step('ownerPlan', await owner.locator('#plan').innerText());
  const cookies = await owner.context().cookies();
  step('ownerSignedIn', cookies.length > 0);

  // Trial ended: the Dashboard warns
  sql(`update public.shop_subscriptions set status = 'trial', trial_ends_on = current_date - 1 where organization_id = (select id from public.organizations where name = '${shopName}')`);
  await owner.goto(`${BASE}/dashboard`);
  step('dashboardWarning', await owner.locator('.planWarning').innerText());

  console.log(JSON.stringify(out, null, 2));
  console.log('ERRORS', JSON.stringify(errors));
  assert(/Free trial, 30 days left/.test(out.trialPlan), 'new shop on a 30-day trial');
  assert(out.ownerNoAdminLink && out.ownerAdminPage === 404, 'shop owners cannot open the admin page');
  assert(out.adminLink === 1, 'admin link for the SignForge admin');
  assert(/Active, paid through/.test(out.cardAfter), 'payment made the shop active');
  assert(/\$149\.00 \(Check\)/.test(out.ownerPlan), 'shop sees its payment');
  assert(/free trial ended/.test(out.dashboardWarning), 'dashboard warns after the trial');
  assert(errors.length === 0, 'no browser errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
