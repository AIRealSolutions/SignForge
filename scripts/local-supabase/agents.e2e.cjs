// Team page and design agent against the local Supabase stand-in and the mock
// Claude server (mock-claude.mjs). Checks the draft opens in the Design Studio.
const { chromium } = require('playwright');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const BASE = process.env.BASE_URL || 'http://localhost:3124';
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:4599';
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const out = {};
  const step = (k, v) => { out[k] = v; };

  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(`agents-${Date.now()}@example.test`);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  if (!page.url().includes('/customers')) await page.goto(`${BASE}/customers`);
  await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill('Sound Side Signs');
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.waitForTimeout(1500);

  await page.goto(`${BASE}/agents`);
  step('cards', await page.locator('.agentCard h3').allInnerTexts());
  step('navHasTeam', await page.locator('.siteNav a', { hasText: 'Team' }).count());
  // Too-short brief is refused by the server with the form intact
  await page.locator('textarea[name="brief"]').fill('sign');
  await page.locator('textarea[name="brief"]').evaluate((el) => el.removeAttribute('required'));
  await page.locator('#design').getByRole('button', { name: 'Make a draft' }).click();
  await page.waitForSelector('.agentPanel .formError');
  step('shortBrief', await page.locator('.agentPanel .formError').innerText());
  await page.locator('#design').getByRole('button', { name: 'Example 1' }).click();
  step('briefFilled', (await page.locator('textarea[name="brief"]').inputValue()).slice(0, 30));
  await page.locator('#design').getByRole('button', { name: 'Make a draft' }).click();
  await page.waitForSelector('.agentResult', { timeout: 30000 });
  step('resultName', await page.locator('.agentResult h3').innerText());
  step('questions', await page.locator('.agentQuestions p').innerText());
  step('checks', await page.locator('.agentChecks li').allInnerTexts());
  step('briefKept', (await page.locator('textarea[name="brief"]').inputValue()).slice(0, 30));
  await page.screenshot({ path: shot('agents-page.png'), fullPage: true });

  await page.getByRole('link', { name: 'Review in Design Studio' }).click();
  await page.waitForURL(/\/design\?design=/);
  await page.waitForTimeout(2500);
  await page.getByRole('tab', { name: 'Layers' }).click().catch(() => page.getByText('Layers', { exact: true }).first().click());
  step('studioLayers', await page.locator('.layerItem').count());
  // Agent's estimate vs the browser's measured text width (inches).
  step('widthCheck', await page.evaluate(() => [...document.querySelectorAll('svg text')].filter((t) => /OPEN HOUSE|SUNDAY|910-555/.test(t.textContent)).map((t) => ({ text: t.textContent, inches: +(t.getBBox().width / 40).toFixed(2) }))));
  await page.screenshot({ path: shot('agent-draft-in-studio.png') });

  step('mockRequests', await (await fetch(`${MOCK}/seen`)).json().then((list) => list.map(({ lastUser, ...rest }) => rest)));
  step('errors', errors);
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
