// A client types into Start your project, wanders to the staff sign-in page,
// and comes back: what they typed is still there, the sign-in page points them
// back to their project, and sending clears the kept copy.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const PORT = process.env.PORT || '3124';
const BASE = `http://localhost:${PORT}`;
const sql = (text) => execFileSync('psql', ['-h', '/tmp', '-p', '54329', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', '-c', text], { encoding: 'utf8' }).trim();
const assert = (ok, message) => { if (!ok) throw new Error(`FAILED: ${message}`); };

(async () => {
  const slug = sql("select slug from public.organizations order by created_at limit 1");
  sql(`update public.organizations set intake_open = true where slug = '${slug}'`);
  const browser = await chromium.launch();
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 420, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(`${BASE}/start?shop=${slug}`);
  await page.locator('input[name="business_name"]').fill('Coastal Realty');
  await page.locator('input[name="phone"]').fill('910-555-0142');
  await page.getByLabel('Yard signs').check().catch(() => page.locator('input[name="sign_types"]').first().check());
  await page.locator('textarea[name="project"]').fill('Twenty yard signs with our logo and phone number');
  await page.locator('input[name="brand_colors"]').fill('#0a3d62');

  // Off to the staff sign-in (the footer link), as the client did.
  await page.getByRole('link', { name: 'Staff sign in' }).click();
  await page.waitForURL(/\/login/);
  assert(page.url().includes(`shop=${slug}`), 'sign-in link keeps the shop');
  await page.getByRole('heading', { name: /Ordering signs from/ }).waitFor();
  await page.screenshot({ path: shot('draft-login.png') });
  await page.getByRole('button', { name: /Create an account/ }).click();
  assert(await page.getByText('Clients send their projects without one').isVisible(), 'create-account note');

  await page.getByRole('link', { name: 'Back to my project' }).click();
  await page.waitForURL(/\/start/);
  await page.getByText('We kept what you typed last time').waitFor();
  assert(await page.locator('input[name="business_name"]').inputValue() === 'Coastal Realty', 'business name kept');
  assert(await page.locator('input[name="phone"]').inputValue() === '910-555-0142', 'phone kept');
  assert(/Twenty yard signs/.test(await page.locator('textarea[name="project"]').inputValue()), 'project kept');
  assert(await page.locator('input[name="brand_colors"]').inputValue() === '#0a3d62', 'colors kept');
  assert(await page.locator('input[name="sign_types"]:checked').count() === 1, 'sign type kept');
  await page.screenshot({ path: shot('draft-restored.png'), fullPage: true });

  // A full reload also keeps it; sending clears it.
  await page.reload();
  await page.getByText('We kept what you typed last time').waitFor();
  await page.getByRole('button', { name: 'Send my request' }).click();
  await page.getByText('We have your request').waitFor();
  const saved = sql("select business_name || '|' || phone from public.client_intakes where business_name = 'Coastal Realty' order by created_at desc limit 1");
  assert(saved === 'Coastal Realty|910-555-0142', `request saved (${saved})`);
  await page.goto(`${BASE}/start?shop=${slug}`);
  await page.locator('input[name="business_name"]').waitFor();
  assert(await page.getByText('We kept what you typed').count() === 0, 'kept copy cleared after sending');
  assert(await page.locator('input[name="business_name"]').inputValue() === '', 'form empty after sending');

  // Start over clears a kept copy.
  await page.locator('input[name="business_name"]').fill('Someone Else');
  await page.reload();
  await page.getByRole('button', { name: 'Start over' }).click();
  assert(await page.locator('input[name="business_name"]').inputValue() === '', 'start over empties the form');
  await page.reload();
  await page.locator('input[name="business_name"]').waitFor();
  assert(await page.getByText('We kept what you typed').count() === 0, 'start over forgets the copy');

  await browser.close();
  console.log(JSON.stringify({ ok: true, ERRORS: errors }, null, 1));
  if (errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
