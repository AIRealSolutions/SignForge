// Client onboarding (the receptionist) against the local Supabase stand-in
// and mock-claude.mjs: shop settings and web address, the public home page and
// Start your project form with uploads, the staff inbox, the AI brief, making
// a customer, the staff New client form, and turning online requests off.
// Uses <name>.localhost as the shop's web address (browsers send it to 127.0.0.1).
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const PORT = process.env.PORT || '3124';
const BASE = `http://localhost:${PORT}`;
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:4599';
const sql = (text) => execFileSync('psql', ['-h', '/tmp', '-p', '54329', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', '-c', text], { encoding: 'utf8' }).trim();
const assert = (ok, message) => { if (!ok) throw new Error(`FAILED: ${message}`); };

(async () => {
  const browser = await chromium.launch();
  const staff = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await staff.newPage();
  const errors = [];
  const watch = (p, who) => {
    p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(`${who}: ${m.text()}`); });
  };
  watch(page, 'staff');
  const out = {};
  const step = (k, v) => { out[k] = v; };
  const n = String(Date.now()).slice(-6);
  const shopName = `Sign and Screen ${n}`;
  const host = `sas${n}.localhost`;
  const SHOP = `http://${host}:${PORT}`;

  // A real PNG logo (navy with a gold band) made by the browser itself.
  const art = await browser.newPage();
  await art.setContent('<div style="width:240px;height:120px;background:#0a3d62;display:flex;align-items:center;justify-content:center"><div style="width:180px;height:30px;background:#f5b700"></div></div>');
  const logoPng = await art.locator('div').first().screenshot();
  await art.close();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><text x="5" y="30" fill="#0a3d62">CFC</text></svg>');

  // Staff account and shop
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

  // Settings: public details and the web address
  await page.goto(`${BASE}/settings`);
  await page.locator('input[name="tagline"]').fill('Signs that get you noticed in Wilmington.');
  await page.locator('input[name="public_phone"]').fill('910-555-0100');
  await page.locator('input[name="public_email"]').fill('hello@signandscreen.example');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.formSuccess', { hasText: 'Saved.' }).waitFor();
  step('settingsKept', await page.locator('input[name="public_phone"]').inputValue());
  await page.locator('input[name="hostname"]').fill(`https://${host.toUpperCase()}/start`);
  await page.getByRole('button', { name: 'Add web address' }).click();
  await page.locator('.formSuccess', { hasText: `${host} added.` }).waitFor();
  await page.locator('input[name="hostname"]').fill('not a domain');
  await page.getByRole('button', { name: 'Add web address' }).click();
  await page.locator('.formError').waitFor();
  step('badDomain', await page.locator('.formError').innerText());
  await page.reload();
  step('domainListed', await page.locator('table.dataTable').innerText());

  // Public: the shop's home page on its own web address
  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const pub = await visitor.newPage();
  watch(pub, 'visitor');
  await pub.goto(`${SHOP}/`);
  step('landingHeadline', await pub.locator('h1').innerText());
  step('staffNavHidden', await pub.locator('.siteNav').count() === 0);
  await pub.screenshot({ path: shot('intake-1-landing.png'), fullPage: true });
  await pub.getByRole('link', { name: 'Start your project' }).first().click();
  await pub.waitForURL(/\/start$/);
  step('startTitle', await pub.title());
  step('startNavHidden', await pub.locator('.siteNav').count() === 0);

  // Empty form: browser asks for the required fields; contact check is ours
  await pub.locator('input[name="business_name"]').fill('Cape Fear Coffee');
  await pub.locator('textarea[name="project"]').fill('Window lettering for our new shop on Front Street, like our old sign.');
  await pub.getByRole('button', { name: 'Send my request' }).click();
  await pub.locator('.formError').waitFor();
  step('needContact', await pub.locator('.formError').innerText());

  await pub.locator('input[name="contact_name"]').fill('Sam Rivera');
  await pub.locator('input[name="phone"]').fill('910-555-0142');
  await pub.locator('input[name="email"]').fill('sam@capefearcoffee.example');
  await pub.getByLabel('Window lettering').check();
  await pub.getByLabel('A-frame or sidewalk sign').check();
  await pub.locator('input[name="brand_colors"]').fill('#0a3d62, f5b700, nope');
  step('swatches', await pub.locator('.swatchRow span').count());
  const picker = pub.locator('input[type="file"]');
  await picker.setInputFiles([
    { name: 'logo.png', mimeType: 'image/png', buffer: logoPng },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
  ]);
  step('rejectedType', await pub.locator('.intakeForm .formError').first().innerText());
  await picker.setInputFiles([{ name: 'Old Sign (front).svg', mimeType: 'image/svg+xml', buffer: svg }]);
  await pub.getByLabel('What is Old Sign (front).svg?').selectOption('old_sign');
  step('fileRows', await pub.locator('.fileList li').count());
  await pub.screenshot({ path: shot('intake-2-form.png'), fullPage: true });
  await pub.getByRole('button', { name: 'Send my request' }).click();
  await pub.locator('.intakeDone').waitFor({ timeout: 20000 });
  step('thanks', await pub.locator('.intakeDone').innerText());
  await pub.screenshot({ path: shot('intake-3-thanks.png'), fullPage: true });

  // What landed in the database
  const intakeId = sql(`select id from public.client_intakes where business_name = 'Cape Fear Coffee' and organization_id = (select id from public.organizations where name = '${shopName}')`);
  step('stored', sql(`select source || ' | ' || status || ' | ' || array_to_string(brand_colors, ',') || ' | ' || array_to_string(sign_types, ',') from public.client_intakes where id = '${intakeId}'`));
  step('files', sql(`select string_agg(kind || ':' || file_name || ':' || path, ' ; ' order by path) from public.intake_files where intake_id = '${intakeId}'`));

  // A visitor cannot read requests back
  const env = Object.fromEntries(require('node:fs').readFileSync(process.env.STACK_ENV, 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
  const anonRead = await pub.evaluate(async ({ url, key }) => {
    const r = await fetch(`${url}/rest/v1/client_intakes?select=*`, { headers: { apikey: key, authorization: `Bearer ${key}` } });
    return r.json();
  }, { url: env.NEXT_PUBLIC_SUPABASE_URL, key: env.NEXT_PUBLIC_SUPABASE_ANON_KEY });
  step('anonCanRead', Array.isArray(anonRead) ? anonRead.length : anonRead);

  // Staff: dashboard and inbox
  await page.goto(`${BASE}/dashboard`);
  step('dashboardTodo', await page.locator('.todoList').innerText().then((t) => t.split('\n').filter((l) => /New client/.test(l)).join(' | ')));
  await page.goto(`${BASE}/intake`);
  step('inboxRow', await page.locator('table.dataTable tbody tr').first().innerText());
  step('publicLink', await page.locator('.panel .formNote').first().innerText());
  await page.locator('table.dataTable tbody tr a').first().click();
  await page.waitForURL(/\/intake\/[0-9a-f-]{36}$/);
  await page.locator('.intakeFiles img').first().waitFor();
  step('previewLoaded', await page.locator('.intakeFiles img').first().evaluate((img) => img.complete && img.naturalWidth > 0));
  step('fileCards', await page.locator('.intakeFiles li').allInnerTexts());

  // The AI receptionist writes the brief
  await page.getByRole('button', { name: "Write the designer's brief" }).click();
  await page.locator('#brief .briefList').waitFor({ timeout: 30000 });
  step('brief', await page.locator('#brief .briefList').innerText());
  const seen = await (await fetch(`${MOCK}/seen`)).json();
  const call = seen.filter((s) => s.agent === 'reception').at(-1);
  const full = (await (await fetch(`${MOCK}/seen-full`)).json()).filter((b) => b.tools?.some((t) => t.name === 'file_brief')).at(-1);
  step('claudeSaw', { fetched: call.fetched, strict: call.strict, model: call.model, blocks: full.messages[0].content.map((b) => b.type), svgSent: full.messages[0].content.some((b) => b.type === 'text' && b.text.includes('<svg_file>')) });
  await page.screenshot({ path: shot('intake-4-brief.png'), fullPage: true });

  // Hand-off to the Design agent
  const designHref = await page.getByRole('link', { name: 'Send to the Design agent' }).getAttribute('href');
  await page.goto(`${BASE}${designHref}`);
  step('designBrief', await page.locator('#design textarea[name="brief"]').inputValue());

  // Make them a customer
  await page.goto(`${BASE}/intake/${intakeId}`);
  await page.getByRole('button', { name: 'Create customer' }).click();
  await page.locator('.statusPill', { hasText: 'Customer created' }).waitFor();
  step('customer', sql(`select name || ' | ' || status || ' | ' || coalesce(email,'') || ' | ' || array_to_string(brand_colors, ',') || ' | ' || replace(notes, E'\\n', ' / ') from public.customers where id = (select customer_id from public.client_intakes where id = '${intakeId}')`));
  await page.goto(`${BASE}/intake?status=converted`);
  step('convertedTab', await page.locator('.agentTabs').innerText());

  // Staff New client (phone call) with a file
  await page.goto(`${BASE}/intake/new`);
  step('staffNavShown', await page.locator('.siteNav').count() === 1);
  await page.locator('input[name="business_name"]').fill('Harbor Realty');
  await page.locator('select[name="customer_type"]').selectOption('brokerage');
  await page.locator('input[name="email"]').fill('dana@harbor.example');
  await page.locator('textarea[name="project"]').fill('Called in: 30 yard signs and riders for new listings.');
  await page.locator('input[type="file"]').setInputFiles([{ name: 'harbor-logo.png', mimeType: 'image/png', buffer: logoPng }]);
  await page.getByRole('button', { name: 'Save to the inbox' }).click();
  await page.locator('.intakeDone').waitFor({ timeout: 20000 });
  step('staffSaved', await page.locator('.intakeDone').innerText());
  step('staffIntake', sql(`select i.source || ' | ' || i.customer_type || ' | ' || count(f.id) from public.client_intakes i left join public.intake_files f on f.intake_id = i.id where i.business_name = 'Harbor Realty' and i.organization_id = (select id from public.organizations where name = '${shopName}') group by i.id`));

  // Turn online requests off: the form says so and the database refuses
  await page.goto(`${BASE}/settings`);
  await page.getByLabel('Take new client requests online').uncheck();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.formSuccess', { hasText: 'Saved.' }).waitFor();
  await pub.goto(`${SHOP}/start`);
  step('closed', await pub.locator('.panel').innerText());
  // ?shop= works on any address, e.g. before DNS is set up
  const slug = sql(`select slug from public.organizations where name = '${shopName}'`);
  await pub.goto(`${BASE}/?shop=${slug}`);
  step('slugLanding', await pub.locator('h1').innerText());
  await pub.goto(`${BASE}/`);
  step('plainHomeIsSignForge', await pub.locator('h1').innerText());

  console.log(JSON.stringify(out, null, 2));
  console.log('ERRORS', JSON.stringify(errors));

  assert(out.staffNavHidden && out.startNavHidden, 'staff menu hidden on public pages');
  assert(out.files.split(';').length === 2, 'two files stored');
  assert(out.anonCanRead === 0, 'visitors cannot read requests');
  assert(out.previewLoaded, 'staff see the picture');
  assert(out.claudeSaw.fetched.includes(200), 'Claude could open the signed picture link');
  assert(out.claudeSaw.svgSent, 'SVG logo sent to Claude as text');
  assert(/Confirm the phone number 910-555-0199/.test(out.brief), 'unknown phone flagged');
  assert(/Cape Fear Coffee/.test(out.designBrief), 'design agent prefilled');
  assert(/lead/.test(out.customer), 'customer is a lead');
  assert(/staff \| brokerage \| 1/.test(out.staffIntake), 'staff intake with file');
  assert(/not taking requests/.test(out.closed), 'closed form');
  assert(errors.length === 0, 'no browser errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
