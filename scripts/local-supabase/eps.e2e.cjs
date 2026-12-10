// EPS files against the local Supabase stand-in and mock-claude.mjs: a client
// sends two EPS logos (one with a TIFF preview, one with an EPSI preview and
// Pantone colors) through Start your project; staff see previews, size and
// colors in the Inbox, download the original, and the receptionist gets the
// EPS details and preview picture.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const BASE = process.env.BASE_URL || 'http://localhost:3124';
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:4599';
const sql = (text) => execFileSync('psql', ['-h', '/tmp', '-p', '54329', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', '-c', text], { encoding: 'utf8' }).trim();
const assert = (ok, message) => { if (!ok) throw new Error(`FAILED: ${message}`); };

(async () => {
  const { dosSample, epsiSample } = await import(path.resolve(__dirname, '../../apps/web/test/support/epsSamples.mjs'));
  const browser = await chromium.launch();
  const errors = [];
  const out = {};
  const step = (k, v) => { out[k] = v; };
  const n = String(Date.now()).slice(-6);
  const shopName = `Sign and Screen ${n}`;
  const watch = (p, who) => {
    p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(`${who}: ${m.text()}`); });
  };

  const staff = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await staff.newPage();
  watch(page, 'staff');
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
  const slug = sql(`select slug from public.organizations where name = '${shopName}'`);

  // A client sends EPS logos (browsers often give EPS no type, or image/x-eps)
  const visitor = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  watch(visitor, 'visitor');
  await visitor.goto(`${BASE}/start?shop=${slug}`);
  step('acceptsEps', await visitor.locator('input[type="file"]').getAttribute('accept'));
  await visitor.locator('input[name="business_name"]').fill('Cape Fear Coffee');
  await visitor.locator('input[name="email"]').fill('sam@capefearcoffee.example');
  await visitor.locator('textarea[name="project"]').fill('Window lettering with our logo; our designer sent EPS files.');
  await visitor.locator('input[type="file"]').setInputFiles([
    { name: 'CFC Logo.eps', mimeType: '', buffer: Buffer.from(epsiSample()) },
    { name: 'corel-logo.EPS', mimeType: 'image/x-eps', buffer: Buffer.from(dosSample()) },
  ]);
  step('fileRows', await visitor.locator('.fileList li').count());
  await visitor.getByRole('button', { name: 'Send my request' }).click();
  await visitor.locator('.intakeDone').waitFor({ timeout: 20000 });
  step('thanks', (await visitor.locator('.intakeDone').innerText()).split('\n').slice(0, 3).join(' | '));
  const intakeId = sql(`select id from public.client_intakes where business_name = 'Cape Fear Coffee' and organization_id = (select id from public.organizations where name = '${shopName}')`);
  step('stored', sql(`select string_agg(file_name || ' ' || content_type || ' ' || size_bytes, ' ; ' order by path) from public.intake_files where intake_id = '${intakeId}'`));

  // Staff: previews, details and download
  await page.goto(`${BASE}/intake/${intakeId}`);
  const cards = page.locator('.intakeFiles li');
  await cards.first().waitFor();
  step('cards', await cards.allInnerTexts());
  step('previewsLoaded', await page.locator('.intakeFiles img').evaluateAll((imgs) => imgs.map((img) => [img.alt, img.complete && img.naturalWidth > 0, img.naturalWidth, img.naturalHeight])));
  const [download] = await Promise.all([page.waitForEvent('download'), cards.first().getByRole('link', { name: 'Download original' }).click()]);
  const saved = await download.path();
  step('download', { name: download.suggestedFilename(), sameBytes: require('node:fs').readFileSync(saved).equals(Buffer.from(epsiSample())) });
  await page.screenshot({ path: shot('eps-inbox.png'), fullPage: true });

  // Receptionist
  await page.getByRole('button', { name: "Write the designer's brief" }).click();
  await page.locator('#brief .briefList').waitFor({ timeout: 30000 });
  const full = (await (await fetch(`${MOCK}/seen-full`)).json()).filter((b) => b.tools?.some((t) => t.name === 'file_brief')).at(-1);
  const blocks = full.messages[0].content;
  step('claudeGot', {
    texts: blocks.filter((b) => b.type === 'text' && /\.eps/i.test(b.text)).map((b) => b.text.slice(0, 160)),
    images: blocks.filter((b) => b.type === 'image').map((b) => [b.source.type, b.source.media_type, b.source.data.length > 50]),
  });
  step('briefFiles', await page.locator('#brief').innerText().then((t) => t.split('\n').filter((l) => /\.eps/i.test(l))));

  // A fake "EPS" (another file renamed) is flagged
  await page.locator('.intakeFiles ~ .intakeForm input[type="file"]').setInputFiles({ name: 'not-really.eps', mimeType: 'application/postscript', buffer: Buffer.from('%PDF-1.7 pretend') });
  await page.getByRole('button', { name: 'Upload 1' }).click();
  await page.locator('.intakeFiles li', { hasText: 'not-really.eps' }).waitFor();
  step('fakeFlagged', await page.locator('.intakeFiles li', { hasText: 'not-really.eps' }).locator('.formError').innerText());

  console.log(JSON.stringify(out, null, 2));
  console.log('ERRORS', JSON.stringify(errors));
  assert(/\.eps/.test(out.acceptsEps), 'form accepts .eps');
  assert(/application\/postscript.*application\/postscript/.test(out.stored), 'both stored as application/postscript');
  assert(out.previewsLoaded.length === 2 && out.previewsLoaded.every((p) => p[1]), 'both EPS previews show');
  assert(out.cards.some((c) => /PANTONE 286 C/.test(c) && /8\.5 × 3 in/.test(c)), 'Pantone and size shown');
  assert(out.cards.some((c) => /CorelDRAW/.test(c) && /24 × 8 in/.test(c)), 'Corel EPS details');
  assert(out.download.sameBytes, 'original downloads unchanged');
  assert(out.claudeGot.images.length === 2 && out.claudeGot.images.every((i) => i[0] === 'base64'), 'receptionist sees both previews');
  assert(/not look like a real EPS/.test(out.fakeFlagged), 'fake EPS flagged');
  assert(out.download.name === 'CFC Logo.eps', 'download keeps the client file name');
  assert(errors.length === 0, 'no browser errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
