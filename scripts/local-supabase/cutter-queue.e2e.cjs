// Send to cutter over the internet, against the local Supabase stand-in:
// add a cutter in Settings, connect the engine with the line it shows, send an
// approved job from the Design Studio, the engine pulls it, the operator
// approves and runs it (commands written to a file), and Settings follows along.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const shot = (name) => path.join(process.env.SHOTS_DIR || '.', name);
const PORT = process.env.PORT || '3124';
const BASE = `http://localhost:${PORT}`;
const ENGINE_DIR = path.resolve(__dirname, '../../engine');
const ENGINE = path.join(ENGINE_DIR, 'target/debug/signforge-engine');
const assert = (ok, message) => { if (!ok) throw new Error(`FAILED: ${message}`); };

(async () => {
  const n = String(Date.now()).slice(-6);
  const dataDir = fs.mkdtempSync(path.join(process.env.SHOTS_DIR || '/tmp', `pi-${n}-`));
  const engine = (...args) => execFileSync(ENGINE, ['--data-dir', dataDir, ...args], { cwd: ENGINE_DIR, encoding: 'utf8', env: { ...process.env, RUST_BACKTRACE: '0' } });
  const out = {};
  const browser = await chromium.launch();
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(`${BASE}/login?next=/customers`);
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.locator('input[name="email"]').fill(`cutter-${n}@example.test`);
  await page.locator('input[name="password"]').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.waitForTimeout(1500);
  if (!page.url().includes('/customers')) await page.goto(`${BASE}/customers`);
  await page.locator('input[placeholder="Example: Coastal Sign Co."]').fill(`Cutter Shop ${n}`);
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.waitForTimeout(1500);

  // 1. Before any cutter: the Design Studio points to Settings.
  await page.goto(`${BASE}/design`);
  await page.getByRole('button', { name: 'Send to production' }).waitFor();
  out.noCutterHint = await page.locator('option[value="gs24"]').first().innerText();
  assert(/Settings, Cutters/.test(out.noCutterHint), 'design studio points to Settings');

  // 2. Settings: add the cutter, get the line for the Pi.
  await page.goto(`${BASE}/settings#cutters`);
  await page.locator('#cutters input[name="name"]').fill('GS-24');
  await page.getByRole('button', { name: 'Add cutter' }).click();
  const command = (await page.locator('.cutterKey pre').innerText()).trim();
  out.command = command.replace(/sfc_[a-f0-9]+/, 'sfc_…').replace(/ ey[\w.-]+ /, ' <key> ');
  assert(/^\.\/target\/release\/signforge-engine connect http:\/\/localhost:54321 \S+ sfc_[a-f0-9]{64}$/.test(command), `connect line (${command})`);
  await page.locator('#cutters').screenshot({ path: shot('cutters-added.png') });
  await page.reload();
  assert(await page.locator('.cutterKey').count() === 0, 'key is shown only once');
  out.cutterRow = await page.locator('#cutters table').first().innerText();

  // 3. The Pi connects with that line.
  const [, , url, publishable, cutterKey] = command.split(' ');
  out.connect = engine('connect', url, publishable, cutterKey).trim();
  assert(/Connected to Cutter Shop \d+ as "GS-24"/.test(out.connect), 'engine connected');
  assert(/connected/.test(engine('status')), 'status shows the connection');
  await page.reload();
  out.seen = await page.locator('#cutters table').first().innerText();
  assert(/Online/.test(out.seen), 'cutter shows online');
  let wrong = '';
  try { engine('connect', url, publishable, `sfc_${'0'.repeat(64)}`); } catch (e) { wrong = String(e.stderr); }
  assert(/Unknown cutter key/.test(wrong), 'a wrong key is refused');

  // 4. Design Studio: unapproved is refused; approved is sent.
  await page.goto(`${BASE}/design`);
  await page.getByRole('button', { name: 'Send to production' }).waitFor();
  const device = await page.locator('.deskProduction select').nth(1).inputValue();
  assert(device.startsWith('real:'), 'the cutter is the default device');
  await page.getByRole('button', { name: 'Send to production' }).click();
  await page.getByText(/Not sent: only approved artwork/).first().waitFor();
  await page.getByLabel('Customer approved this artwork').check();
  await page.locator('input[placeholder="Name of the person who approved"]').fill('Marc');
  await page.getByRole('button', { name: 'Send to production' }).click();
  const sentText = await page.getByText(/SF-[A-Z0-9-]+ sent to GS-24/).first().innerText();
  const jobCode = sentText.match(/SF-[A-Z0-9-]+/)[0];
  out.sent = sentText;
  await page.screenshot({ path: shot('cutter-sent.png') });

  await page.goto(`${BASE}/settings#cutters`);
  out.waiting = await page.locator('#cutters table').nth(1).innerText();
  assert(out.waiting.includes(jobCode) && /Waiting for the cutter/.test(out.waiting), 'settings shows it waiting');

  // 5. The Pi pulls it and gets it ready, but does not cut.
  out.pull = engine('pull');
  assert(out.pull.includes(`NEW JOB ${jobCode}`) && /approve/.test(out.pull), 'engine pulled the job');
  assert(/ready/.test(engine('queue')), 'job is ready, not cutting');
  assert(/No new jobs/.test(engine('pull')), 'not pulled twice');
  await page.reload();
  assert(/At the cutter: approve to cut/.test(await page.locator('#cutters table').nth(1).innerText()), 'settings shows it at the cutter');

  // 6. Operator approves and runs it (to a file instead of a cutter).
  engine('approve', jobCode, '--yes');
  const plt = path.join(dataDir, 'job.plt');
  out.run = engine('run', jobCode, '--adapter', 'roland-gs24', '--device', plt).trim();
  assert(/Completed/.test(out.run), 'run completed');
  assert(fs.readFileSync(plt, 'utf8').startsWith('IN;PA;PU;') && /PD\d+,\d+;/.test(fs.readFileSync(plt, 'utf8')), 'cutter commands written');
  await page.reload();
  out.done = await page.locator('#cutters table').nth(1).innerText();
  assert(/\bCut\b/.test(out.done), 'settings shows it cut');
  await page.locator('#cutters').screenshot({ path: shot('cutters-done.png') });

  // 7. A job not picked up yet can be taken back.
  await page.goto(`${BASE}/design`);
  await page.getByRole('button', { name: 'Send to production' }).waitFor();
  await page.getByLabel('Customer approved this artwork').check();
  await page.locator('input[placeholder="Name of the person who approved"]').fill('Marc');
  await page.waitForTimeout(1100); // job IDs are made from the time
  await page.getByRole('button', { name: 'Send to production' }).click();
  await page.getByText(/sent to GS-24/).first().waitFor();
  await page.goto(`${BASE}/settings#cutters`);
  await page.getByRole('button', { name: 'Take back' }).click();
  await page.getByText('Canceled').first().waitFor();
  assert(/No new jobs/.test(engine('pull')), 'taken-back job is not pulled');

  // 8. Removing the cutter turns its key off.
  page.once('dialog', (d) => d.accept());
  await page.locator('#cutters table').first().getByRole('button', { name: 'Remove' }).click();
  await page.waitForTimeout(1200);
  let removed = '';
  try { engine('pull'); } catch (e) { removed = String(e.stderr); }
  assert(/Unknown cutter key/.test(removed), 'removed cutter cannot pull');

  await browser.close();
  console.log(JSON.stringify({ ...out, ERRORS: errors }, null, 1));
  if (errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
