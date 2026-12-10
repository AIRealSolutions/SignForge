// Saved designs, proof snapshots and customer proof links
// (supabase/migrations/20261210000000_designs_and_proofs.sql).

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./support/db.mjs";

const ALICE = "11111111-1111-4111-8111-111111111111"; // owner of Shop A
const BOB = "22222222-2222-4222-8222-222222222222"; // owner of Shop B
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 720"><rect width="960" height="720" fill="#111827"/><path d="M0 0 L10 0 L10 10 Z" fill="#fff"/></svg>';
const DOC = JSON.stringify({ objects: [{ id: "a", type: "shape" }], substrate: "#111827", mirrored: false });

let h;
let shopA;
let shopB;
let orderA;

before(async () => {
  h = await openDatabase([ALICE, BOB]);
  shopA = (await h.as(ALICE, () => h.one("insert into organizations (name, slug) values ('Shop A', 'shop-a') returning id"))).id;
  shopB = (await h.as(BOB, () => h.one("insert into organizations (name, slug) values ('Shop B', 'shop-b') returning id"))).id;
  orderA = await h.as(ALICE, async () => {
    const customer = (await h.one("insert into customers (organization_id, name) values ($1, 'Harbor Realty') returning id", [shopA])).id;
    const quote = (await h.one("insert into quotes (organization_id, customer_id, title) values ($1, $2, 'Signs') returning id", [shopA, customer])).id;
    await h.db.query("insert into quote_lines (organization_id, quote_id, description, quantity, unit_price) values ($1, $2, 'Yard sign', 2, 30)", [shopA, quote]);
    return (await h.one("select accept_quote($1, 'Pat') as id", [quote])).id;
  });
});

const newDesign = (orderId = null, name = "Open house sign") => h.as(ALICE, () => h.one(
  "insert into designs (organization_id, order_id, name, product_key, document) values ($1, $2, $3, '18x24', $4) returning id",
  [shopA, orderId, name, DOC],
));

test("designs are private to their shop", async () => {
  const design = await newDesign();
  const bobSees = await h.as(BOB, () => h.all("select id from designs"));
  assert.equal(bobSees.length, 0);
  await assert.rejects(
    h.as(BOB, () => h.db.query("insert into designs (organization_id, name, product_key, document) values ($1, 'x', '18x24', '{}')", [shopA])),
    /row-level security/,
  );
  const updated = await h.as(BOB, () => h.db.query("update designs set name = 'Hacked' where id = $1", [design.id]));
  assert.equal(updated.affectedRows, 0);
  await assert.rejects(newDesign(null, "   "), /check constraint/);
});

test("a design cannot link to another shop's order", async () => {
  const bobOrder = await h.as(BOB, async () => {
    const customer = (await h.one("insert into customers (organization_id, name) values ($1, 'B') returning id", [shopB])).id;
    const quote = (await h.one("insert into quotes (organization_id, customer_id, title) values ($1, $2, 'B') returning id", [shopB, customer])).id;
    await h.db.query("insert into quote_lines (organization_id, quote_id, description, quantity, unit_price) values ($1, $2, 'x', 1, 5)", [shopB, quote]);
    return (await h.one("select accept_quote($1, 'B') as id", [quote])).id;
  });
  await assert.rejects(newDesign(bobOrder), /foreign key|violates/);
});

test("a proof needs a design linked to an order", async () => {
  const loose = await newDesign();
  await assert.rejects(h.as(ALICE, () => h.db.query("select create_proof($1, $2)", [loose.id, SVG])), /Link the design to an order/);
});

test("create_proof snapshots the design and numbers the versions", async () => {
  const design = await newDesign(orderA);
  const first = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r;
  assert.equal(first.version, 1);
  assert.match(first.share_token, /^[0-9a-f-]{36}$/);
  const artwork = await h.as(ALICE, () => h.one("select version, format, sha256, design, svg, file_name from artwork_versions where order_id = $1 and version = 1", [orderA]));
  assert.equal(artwork.format, "svg");
  assert.equal(artwork.sha256.length, 64);
  assert.equal(artwork.design.productKey, "18x24", "the snapshot records the sign size");
  assert.equal(artwork.design.objects.length, 1);
  assert.equal(artwork.file_name, "Open house sign v1.svg");
  const order = await h.one("select status from orders where id = $1", [orderA]);
  assert.equal(order.status, "awaiting_proof");

  // Editing the design later does not change the snapshot.
  await h.as(ALICE, () => h.db.query("update designs set document = '{\"objects\": []}' where id = $1", [design.id]));
  const again = await h.as(ALICE, () => h.one("select design from artwork_versions where order_id = $1 and version = 1", [orderA]));
  assert.equal(again.design.objects.length, 1);

  const second = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r;
  assert.equal(second.version, 2);
});

test("proof SVG must be static artwork", async () => {
  const design = await newDesign(orderA);
  for (const bad of [
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="alert(1)"></svg>',
    '<svg><a href="javascript:alert(1)"><path d="M0 0"/></a></svg>',
    '<svg><image href="https://example.com/x.png"/></svg>',
    '<svg><foreignObject><div/></foreignObject></svg>',
    '<html><svg></svg></html>',
  ]) {
    await assert.rejects(h.as(ALICE, () => h.db.query("select create_proof($1, $2)", [design.id, bad])), /artwork_versions_svg_is_static/, bad);
  }
});

test("customers see a proof only through its secret link", async () => {
  const design = await newDesign(orderA, "Rider");
  const { share_token: token } = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r;

  const seen = await h.asAnon(async () => {
    const tables = await h.all("select count(*)::int as n from proofs");
    assert.equal(tables[0].n, 0, "anon cannot read the proofs table");
    return (await h.one("select proof_for_customer($1) as p", [token])).p;
  });
  assert.equal(seen.status, "pending");
  assert.equal(seen.shop_name, "Shop A");
  assert.equal(seen.customer_name, "Harbor Realty");
  assert.match(seen.order_number, /^SO-\d+$/);
  assert.equal(seen.svg, SVG);
  assert.equal(seen.superseded, false);
  assert.equal(Object.keys(seen).includes("share_token"), false);

  const unknown = await h.asAnon(() => h.one("select proof_for_customer($1) as p", ["00000000-0000-4000-8000-000000000000"]));
  assert.equal(unknown.p, null);
  await assert.rejects(h.asAnon(() => h.db.query("select create_proof($1, $2)", [design.id, SVG])), /permission denied/);
});

test("customer decisions: changes need a comment, approval is final and moves the order on", async () => {
  const design = await newDesign(orderA, "Final");
  const { share_token: token } = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r;
  await assert.rejects(h.asAnon(() => h.db.query("select decide_proof($1, true, '  ')", [token])), /enter your name/);
  await assert.rejects(h.asAnon(() => h.db.query("select decide_proof($1, false, 'Pat', '')", [token])), /describe the changes/);
  const result = await h.asAnon(() => h.one("select decide_proof($1, true, 'Pat Buyer') as s", [token]));
  assert.equal(result.s, "approved");
  await assert.rejects(h.asAnon(() => h.db.query("select decide_proof($1, false, 'Pat', 'Bigger')", [token])), /already been answered/);

  const proof = await h.as(ALICE, () => h.one("select status, decided_by_name, decided_at is not null as stamped from proofs where share_token = $1", [token]));
  assert.deepEqual(proof, { status: "approved", decided_by_name: "Pat Buyer", stamped: true });
  const order = await h.one("select status from orders where id = $1", [orderA]);
  assert.equal(order.status, "approved");
  const audit = await h.as(ALICE, () => h.all("select action from audit_log where table_name = 'proofs' and action = 'UPDATE'"));
  assert.ok(audit.length >= 1, "the customer's decision is in the audit log");
});

test("old links stop working once a newer proof is sent", async () => {
  const design = await newDesign(orderA, "Revisions");
  const older = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r.share_token;
  const changes = await h.asAnon(() => h.one("select decide_proof($1, false, 'Pat', 'Make the phone number bigger') as s", [older]));
  assert.equal(changes.s, "changes_requested");
  const newer = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r.share_token;
  const olderView = (await h.asAnon(() => h.one("select proof_for_customer($1) as p", [older]))).p;
  assert.equal(olderView.superseded, true);
  assert.equal(olderView.comment, "Make the phone number bigger");

  const oldPending = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r.share_token;
  const newest = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r.share_token;
  await assert.rejects(h.asAnon(() => h.db.query("select decide_proof($1, true, 'Pat')", [oldPending])), /newer proof/);
  assert.notEqual(newer, newest);
  const order = await h.one("select status from orders where id = $1", [orderA]);
  assert.equal(order.status, "awaiting_proof", "a new proof after approval needs approving again");
});

test("staff can record an approval taken by phone", async () => {
  const design = await newDesign(orderA, "Phone approval");
  const { proof_id: proofId } = (await h.as(ALICE, () => h.one("select create_proof($1, $2) as r", [design.id, SVG]))).r;
  await h.as(ALICE, () => h.db.query("update proofs set status = 'approved', decided_by_name = 'Pat (by phone, taken by Alice)' where id = $1", [proofId]));
  const order = await h.one("select status from orders where id = $1", [orderA]);
  assert.equal(order.status, "approved");
});
