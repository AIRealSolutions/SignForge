// SignForge billing (supabase/migrations/20261212000000_platform_billing.sql).

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./support/db.mjs";

const ALICE = "11111111-1111-4111-8111-111111111111"; // owner of Shop A
const BOB = "22222222-2222-4222-8222-222222222222"; // owner of Shop B
const MARC = "33333333-3333-4333-8333-333333333333"; // runs SignForge

let h;
let shopA;
let shopB;

before(async () => {
  h = await openDatabase([ALICE, BOB, MARC]);
  shopA = (await h.as(ALICE, () => h.one("insert into organizations (name, slug) values ('Shop A', 'shop-a') returning id"))).id;
  shopB = (await h.as(BOB, () => h.one("insert into organizations (name, slug) values ('Shop B', 'shop-b') returning id"))).id;
  await h.db.query("insert into platform_admins (user_id) values ($1)", [MARC]);
});

test("a new shop starts a 30-day trial it can see but not change", async () => {
  const plan = await h.as(ALICE, () => h.one("select status, trial_ends_on - current_date as days from shop_subscriptions where organization_id = $1", [shopA]));
  assert.deepEqual({ ...plan }, { status: "trial", days: 30 });
  assert.equal((await h.as(ALICE, () => h.all("select * from shop_subscriptions"))).length, 1);
  const changed = await h.as(ALICE, () => h.all("update shop_subscriptions set status = 'comp' returning 1"));
  assert.equal(changed.length, 0);
  await assert.rejects(h.as(ALICE, () => h.db.query("insert into shop_payments (organization_id, amount) values ($1, 10)", [shopA])));
  await assert.rejects(h.as(ALICE, () => h.db.query("insert into platform_admins (user_id) values ($1)", [ALICE])));
  assert.equal(await h.as(ALICE, () => h.one("select is_platform_admin() as yes")).then((r) => r.yes), false);
  assert.equal((await h.as(ALICE, () => h.all("select * from platform_shops()"))).length, 0);
});

test("the SignForge admin sees every shop, sets plans and records payments", async () => {
  assert.equal((await h.as(MARC, () => h.one("select is_platform_admin() as yes"))).yes, true);
  const shops = await h.as(MARC, () => h.all("select name, status, customers from platform_shops()"));
  assert.deepEqual(shops.map((s) => s.name).filter((name) => name.startsWith("Shop")), ["Shop A", "Shop B"]);
  assert.ok(shops.every((s) => s.status === "trial"), "existing and new shops are on a trial");
  await h.as(MARC, () => h.db.query("update shop_subscriptions set monthly_price = 150, billing_email = 'a@a.example' where organization_id = $1", [shopA]));
  await h.as(MARC, () => h.db.query("insert into shop_payments (organization_id, amount, paid_on, covers_through, method) values ($1, 150, '2026-12-11', '2027-01-11', 'Check')", [shopA]));
  const plan = await h.as(ALICE, () => h.one("select status, paid_through::text, monthly_price::text from shop_subscriptions"));
  assert.deepEqual({ ...plan }, { status: "active", paid_through: "2027-01-11", monthly_price: "150.00" });
  assert.equal((await h.as(ALICE, () => h.all("select amount from shop_payments"))).length, 1);
  assert.equal((await h.as(BOB, () => h.all("select amount from shop_payments"))).length, 0);
  const row = await h.as(MARC, () => h.one("select last_payment_on::text from platform_shops() where name = 'Shop A'"));
  assert.equal(row.last_payment_on, "2026-12-11");
  // A comped shop stays comped when paid
  await h.as(MARC, () => h.db.query("update shop_subscriptions set status = 'comp' where organization_id = $1", [shopB]));
  await h.as(MARC, () => h.db.query("insert into shop_payments (organization_id, amount, covers_through) values ($1, 1, '2027-06-01')", [shopB]));
  assert.equal((await h.one("select status from shop_subscriptions where organization_id = $1", [shopB])).status, "comp");
});
