// Client onboarding: public intake, uploads into storage, web addresses
// (supabase/migrations/20261211000000_client_intake.sql).

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./support/db.mjs";

const ALICE = "11111111-1111-4111-8111-111111111111"; // owner of Shop A
const BOB = "22222222-2222-4222-8222-222222222222"; // owner of Shop B

let h;
let shopA;
let shopB;

const request = (extra = {}) => JSON.stringify({
  business_name: "Cape Fear Coffee", contact_name: "Sam", email: "Sam@Coffee.Example", phone: "",
  customer_type: "business", project: "Storefront window lettering and a sidewalk sign",
  sign_types: ["Window lettering", "A-frame"], needed_by: "2027-01-15", budget: "$500",
  brand_colors: ["#0A3D62", "not a color", "#ffcc00"], heard_from: "Google", ...extra,
});
const submit = (slug = "shop-a", extra) => h.asAnon(() => h.one("select submit_intake($1, $2::jsonb) as id", [slug, request(extra)]));
const upload = (role, userId, name, size = 2048) => {
  const run = () => h.db.query("insert into storage.objects (bucket_id, name, metadata) values ('client-files', $1, $2)", [name, JSON.stringify({ size, mimetype: "image/png" })]);
  return role === "anon" ? h.asAnon(run) : h.as(userId, run);
};

before(async () => {
  h = await openDatabase([ALICE, BOB]);
  shopA = (await h.as(ALICE, () => h.one("insert into organizations (name, slug) values ('Shop A', 'shop-a') returning id"))).id;
  shopB = (await h.as(BOB, () => h.one("insert into organizations (name, slug) values ('Shop B', 'shop-b') returning id"))).id;
});

test("anyone can see a shop's public details by slug or web address; owners manage addresses", async () => {
  await h.as(ALICE, () => h.db.query("update organizations set tagline = 'Signs that sell', public_phone = '910-555-0100' where id = $1", [shopA]));
  await h.as(ALICE, () => h.db.query("insert into organization_domains (hostname, organization_id) values ('signandscreen.com', $1)", [shopA]));
  await assert.rejects(h.as(BOB, () => h.db.query("insert into organization_domains (hostname, organization_id) values ('evil.example', $1)", [shopA])));
  await assert.rejects(h.as(ALICE, () => h.db.query("insert into organization_domains (hostname, organization_id) values ('Not A Host', $1)", [shopA])));
  const byHost = await h.asAnon(() => h.one("select * from public_shop('SignAndScreen.com:443')"));
  assert.deepEqual({ ...byHost }, { slug: "shop-a", name: "Shop A", tagline: "Signs that sell", public_phone: "910-555-0100", public_email: null, intake_open: true, brand_color: null, logo_path: null, about: null, service_area: null, hours: null, street_address: null });
  assert.equal((await h.asAnon(() => h.one("select * from public_shop(null, 'SHOP-B')"))).name, "Shop B");
  assert.equal(await h.asAnon(() => h.one("select * from public_shop('unknown.example')")), undefined);
  // Anonymous visitors cannot list shops or addresses directly
  assert.equal((await h.asAnon(() => h.all("select * from organizations"))).length, 0);
  assert.equal((await h.asAnon(() => h.all("select * from organization_domains"))).length, 0);
});

test("a public request is cleaned up and lands only in its shop", async () => {
  const { id } = await submit();
  const row = await h.one("select * from client_intakes where id = $1", [id]);
  assert.equal(row.organization_id, shopA);
  assert.equal(row.source, "web");
  assert.equal(row.email, "sam@coffee.example");
  assert.equal(row.phone, null);
  assert.deepEqual(row.brand_colors, ["#0a3d62", "#ffcc00"]);
  assert.deepEqual(row.sign_types, ["Window lettering", "A-frame"]);
  assert.equal((await h.as(ALICE, () => h.all("select id from client_intakes"))).length, 1);
  assert.equal((await h.as(BOB, () => h.all("select id from client_intakes"))).length, 0);
  assert.equal((await h.asAnon(() => h.all("select id from client_intakes").catch(() => []))).length, 0);
});

test("requests need a contact, and closed shops refuse them", async () => {
  await assert.rejects(submit("shop-a", { email: "", phone: "" }), /check/);
  await assert.rejects(submit("no-such-shop"), /not taking requests/);
  await h.as(BOB, () => h.db.query("update organizations set intake_open = false where id = $1", [shopB]));
  await assert.rejects(submit("shop-b"), /not taking requests/);
});

test("clients upload only into their fresh request, 10 files at most, and cannot read files back", async () => {
  const { id } = await submit();
  await upload("anon", null, `intake/${id}/logo.png`);
  await h.asAnon(() => h.one("select attach_intake_file($1, $2, 'logo.png', 'logo', 'image/png', 99) as id", [id, `intake/${id}/logo.png`]));
  const file = await h.one("select * from intake_files where intake_id = $1", [id]);
  assert.equal(file.size_bytes, 2048); // size from storage, not from the client
  assert.equal(file.kind, "logo");

  // Not someone else's folder, not outside intake/, not a file that was never uploaded
  await assert.rejects(upload("anon", null, `intake/${crypto.randomUUID()}/x.png`));
  await assert.rejects(upload("anon", null, `other/${id}/x.png`));
  await assert.rejects(h.asAnon(() => h.one("select attach_intake_file($1, $2, 'x', 'logo', 'image/png', 1)", [id, `intake/${id}/missing.png`])), /not uploaded/);
  // Nothing readable for anonymous visitors
  assert.equal((await h.asAnon(() => h.all("select name from storage.objects"))).length, 0);

  for (let i = 2; i <= 10; i += 1) await upload("anon", null, `intake/${id}/photo-${i}.png`);
  await assert.rejects(upload("anon", null, `intake/${id}/photo-11.png`));

  // An hour later the folder is closed to the client
  const late = (await submit()).id;
  await h.db.query("update client_intakes set created_at = now() - interval '2 hours' where id = $1", [late]);
  await assert.rejects(upload("anon", null, `intake/${late}/late.png`));
});

test("staff see and upload only their own shop's files", async () => {
  const { id } = await submit();
  await upload("anon", null, `intake/${id}/sign.jpg`);
  assert.deepEqual((await h.as(ALICE, () => h.all("select name from storage.objects where name like $1", [`intake/${id}/%`]))).map((r) => r.name), [`intake/${id}/sign.jpg`]);
  assert.equal((await h.as(BOB, () => h.all("select name from storage.objects where name like $1", [`intake/${id}/%`]))).length, 0);
  // Once the request is more than an hour old, only its own shop can add files
  await h.db.query("update client_intakes set created_at = now() - interval '3 days' where id = $1", [id]);
  await assert.rejects(upload("auth", BOB, `intake/${id}/bob.png`));
  await assert.rejects(h.as(BOB, () => h.one("select attach_intake_file($1, $2, 'x', 'logo', 'image/png', 1)", [id, `intake/${id}/sign.jpg`])));
  await upload("auth", ALICE, `intake/${id}/from-staff.png`);
  await h.as(ALICE, () => h.one("select attach_intake_file($1, $2, 'from-staff.png', 'old_sign', 'image/png', 1) as id", [id, `intake/${id}/from-staff.png`]));
  // Staff-made requests: inserted directly, by members only
  await h.as(ALICE, () => h.db.query("insert into client_intakes (organization_id, source, business_name, phone, project) values ($1, 'staff', 'Walk-in', '910-555-0123', 'Banner')", [shopA]));
  await assert.rejects(h.as(BOB, () => h.db.query("insert into client_intakes (organization_id, source, business_name, phone, project) values ($1, 'staff', 'X', '1', 'Y')", [shopA])));
});

test("too many public requests in an hour are refused", async () => {
  const { count } = await h.one("select count(*)::int as count from client_intakes where organization_id = $1 and source = 'web' and created_at > now() - interval '1 hour'", [shopA]);
  for (let i = count; i < 30; i += 1) await submit();
  await assert.rejects(submit(), /Too many requests/);
});

test("shop website: owners set branding and upload logos only into their own folder; anyone reads them", async () => {
  await h.as(ALICE, () => h.db.query("update organizations set brand_color = '#0a3d62', about = 'Since 2010', hours = 'Mon-Fri 8-5' where id = $1", [shopA]));
  await assert.rejects(h.as(ALICE, () => h.db.query("update organizations set brand_color = 'blue' where id = $1", [shopA])));
  const shop = await h.asAnon(() => h.one("select brand_color, about, hours from public_shop(null, 'shop-a')"));
  assert.deepEqual({ ...shop }, { brand_color: "#0a3d62", about: "Since 2010", hours: "Mon-Fri 8-5" });
  const put = (userId, name) => h.as(userId, () => h.db.query("insert into storage.objects (bucket_id, name, metadata) values ('shop-assets', $1, '{}')", [name]));
  await put(ALICE, `${shopA}/logo-1.png`);
  await assert.rejects(put(BOB, `${shopA}/logo-2.png`));
  await assert.rejects(put(ALICE, `${shopB}/logo-3.png`));
  await assert.rejects(put(ALICE, "not-a-shop/logo.png"));
  await assert.rejects(h.asAnon(() => h.db.query("insert into storage.objects (bucket_id, name) values ('shop-assets', $1)", [`${shopA}/x.png`])));
  assert.equal((await h.as(BOB, () => h.all("delete from storage.objects where bucket_id = 'shop-assets' returning name"))).length, 0);
  assert.equal((await h.as(ALICE, () => h.all("delete from storage.objects where bucket_id = 'shop-assets' returning name"))).length, 1);
  assert.equal((await h.one("select public from storage.buckets where id = 'shop-assets'")).public, true);
});
