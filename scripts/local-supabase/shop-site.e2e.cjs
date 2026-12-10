// A shop's own website against the local Supabase stand-in: branding and logo
// in Settings, then the home page and Start your project form as a visitor
// sees them on the shop's web address (<name>.localhost) and via ?shop=<slug>.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const PORT = process.env.PORT || '3124';
const BASE = `http://localhost:${PORT}`;
const sql = (text) => execFileSync('psql', ['-h', '/tmp', '-p', '54329', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', '-c', text], { encoding: 'utf8' }).trim();
const assert = (ok, message) => { if (!ok) throw new Error(`FAILED: ${message}`); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const out = {};
  const step = (k, v) => { out[k] = v; };
  const n = String(Date.now()).slice(-6);
  const shopName = `Sign and Screen ${n}`;
  const host = `sas${n}.localhost`;
  const SHOP = `http://${host}:${PORT}`;

  // A logo: white wordmark-ish bar on transparent background
  const art = await browser.newPage();
  await art.setContent('<div id="l" style="width:300px;height:80px;display:flex;align-items:center;gap:12px;font:900 34px sans-serif;color:#fff"><span style="width:60px;height:60px;border-radius:12px;background:#0a7bd6"></span>SIGN&amp;SCREEN</div>');
  const logoPng = await art.locator('#l').screenshot({ omitBackground: true });
  await art.close();

  const staff = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await staff.newPage();
  page.on('pageerror', (e) => errors.push(`staff: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`staff: ${m.text()}`); });
  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(`owner-${n}@example.test`);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  if (!page.url().includes('/customers')) await page.goto(`${BASE}/customers`);
  await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill(shopName);
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.waitForTimeout(1500);

  // Settings: website details, brand color, logo, web address
  await page.goto(`${BASE}/settings`);
  await page.locator('input[name="tagline"]').fill('Signs, banners and wraps for Southeastern NC.');
  await page.locator('input[name="public_phone"]').fill('910-555-0100');
  await page.locator('input[name="public_email"]').fill('hello@signandscreen.example');
  await page.locator('textarea[name="about"]').fill('A family-owned sign shop in Wilmington. We design, print and install signs for real estate agents, local businesses, churches and schools.');
  await page.locator('input[name="service_area"]').fill('Wilmington and Southeastern NC');
  await page.locator('input[name="brand_color"]').fill('#0a7bd6');
  await page.locator('textarea[name="street_address"]').fill('123 Market St\nWilmington, NC 28401');
  await page.locator('textarea[name="hours"]').fill('Mon–Fri 8 am–5 pm\nSat by appointment');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.formSuccess', { hasText: 'Saved.' }).waitFor();
  step('colorKept', await page.locator('input[name="brand_color"]').inputValue());
  await page.locator('.logoPreview input[type="file"]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logoPng });
  await page.waitForFunction(() => { const img = document.querySelector('.logoPreview img'); return img && img.complete && img.naturalWidth > 0; });
  step('settingsLogo', await page.locator('.logoPreview img').evaluate((img) => img.complete && img.naturalWidth > 0));
  await page.locator('.logoPreview input[type="file"]').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  step('svgRefused', await page.locator('.logoPreview ~ .formError, .stackedForm .formError').first().innerText());
  // Replace: the old file is removed
  const firstLogo = sql(`select logo_path from public.organizations where name = '${shopName}'`);
  await page.locator('.logoPreview input[type="file"]').setInputFiles({ name: 'logo2.png', mimeType: 'image/png', buffer: logoPng });
  await page.waitForFunction((old) => !document.querySelector('.logoPreview img')?.src.includes(old.split('/').pop()), firstLogo);
  step('oldLogoRemoved', sql(`select count(*) from storage.objects where name = '${firstLogo}'`));
  await page.locator('input[name="hostname"]').fill(host);
  await page.getByRole('button', { name: 'Add web address' }).click();
  await page.locator('.formSuccess', { hasText: 'added' }).waitFor();

  // Staff signed in on the shop's home page: shop header only, dashboard link in the footer
  await page.goto(`${SHOP}/`).catch(() => {});

  // Visitor on the shop's own address, desktop and phone
  for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const visitor = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const pub = await visitor.newPage();
    pub.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
    pub.on('console', (m) => { if (m.type() === 'error') errors.push(`${label}: ${m.text()}`); });
    await pub.goto(`${SHOP}/`);
    await pub.locator('.shopBrand img').waitFor();
    step(`${label}LogoLoaded`, await pub.locator('.shopBrand img').evaluate((img) => img.complete && img.naturalWidth > 0));
    step(`${label}StaffMenu`, await pub.locator('.siteNav').count());
    step(`${label}ButtonColor`, await pub.locator('.shopHero .button.primary').evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]));
    await pub.screenshot({ path: shot(`shop-home-${label}.png`), fullPage: true });
    if (label === 'desktop') {
      step('sections', await pub.locator('main h2').allInnerTexts());
      step('details', await pub.locator('.shopDetails').innerText());
      step('footer', await pub.locator('.shopFooter').innerText());
      await pub.locator('.shopHeader').getByRole('link', { name: 'Start your project' }).click();
      await pub.waitForURL(/\/start$/);
      step('startHasShopHeader', await pub.locator('.shopHeader .shopBrand img').count());
      step('startHeaderButton', await pub.locator('.shopHeader').getByRole('link', { name: 'Start your project' }).count());
      step('startStaffMenu', await pub.locator('.siteNav').count());
      await pub.screenshot({ path: shot('shop-start-desktop.png') });
      await pub.locator('.shopNav').getByRole('link', { name: 'Contact' }).click();
      await pub.waitForURL(/\/#contact$/);
    }
    await visitor.close();
  }

  // ?shop=<slug> on the plain address (GoDaddy forwarding, or before DNS): same site, no staff menu
  const slug = sql(`select slug from public.organizations where name = '${shopName}'`);
  const anon = await (await browser.newContext()).newPage();
  await anon.goto(`${BASE}/?shop=${slug}`);
  step('slugStaffMenu', await anon.locator('.siteNav').count());
  step('slugStartLink', await anon.locator('.shopHeader').getByRole('link', { name: 'Start your project' }).getAttribute('href'));
  await anon.goto(`${BASE}/`);
  step('plainHome', [await anon.locator('h1').innerText(), await anon.locator('.siteNav').count()]);
  // A browser cannot fake the shop-page flag
  await anon.setExtraHTTPHeaders({ 'x-shop-page': '1' });
  await anon.goto(`${BASE}/`);
  step('flagSpoofed', await anon.locator('.siteNav').count());

  console.log(JSON.stringify(out, null, 2));
  console.log('ERRORS', JSON.stringify(errors));
  assert(out.settingsLogo, 'logo preview in Settings');
  assert(out.desktopLogoLoaded && out.phoneLogoLoaded, 'logo shows');
  assert(out.desktopStaffMenu === 0 && out.phoneStaffMenu === 0 && out.startStaffMenu === 0 && out.slugStaffMenu === 0, 'no staff menu on shop pages');
  assert(out.desktopButtonColor[0] === 'rgb(10, 123, 214)', 'brand color on buttons');
  assert(out.oldLogoRemoved === '0', 'old logo removed');
  assert(out.startHasShopHeader === 1 && out.startHeaderButton === 0, 'form page in the shop frame');
  assert(out.slugStartLink === `/start?shop=${slug}`, 'slug links');
  assert(out.plainHome[1] === 1 && out.flagSpoofed === 1, 'SignForge home keeps the staff menu');
  assert(errors.length === 0, 'no browser errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
