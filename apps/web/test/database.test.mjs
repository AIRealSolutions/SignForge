// Runs the Supabase migration in PGlite (Postgres compiled to WebAssembly) with a
// minimal stand-in for Supabase's auth schema and roles, then checks the RLS
// rules and the quote -> order -> proof -> production workflow guards.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const here = path.dirname(fileURLToPath(import.meta.url));
const supabaseDir = path.resolve(here, "../../../supabase");
const migrations = fs.readdirSync(path.join(supabaseDir, "migrations")).filter((f) => f.endsWith(".sql")).sort();

const ALICE = "11111111-1111-4111-8111-111111111111"; // owner of Shop A
const BOB = "22222222-2222-4222-8222-222222222222"; // owner of Shop B
const CAROL = "33333333-3333-4333-8333-333333333333"; // staff at Shop A
const SHA = "a".repeat(64);

let db;

// Supabase provides these; this is just enough to run the migration.
const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  insert into auth.users (id) values ('${ALICE}'), ('${BOB}'), ('${CAROL}');
`;

async function as(userId, fn) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const all = async (sql, params) => (await db.query(sql, params)).rows;

let shopA;
let shopB;

before(async () => {
  db = new PGlite();
  await db.exec(SUPABASE_STUB);
  await db.exec(fs.readFileSync(path.resolve(supabaseDir, "../scripts/local-supabase/storage-stub.sql"), "utf8"));
  for (const file of migrations) await db.exec(fs.readFileSync(path.join(supabaseDir, "migrations", file), "utf8"));
  await db.exec(fs.readFileSync(path.join(supabaseDir, "seed.sql"), "utf8"));

  shopA = (await as(ALICE, () => one("insert into organizations (name, slug) values ('Shop A', 'shop-a') returning id"))).id;
  shopB = (await as(BOB, () => one("insert into organizations (name, slug) values ('Shop B', 'shop-b') returning id"))).id;
  await as(ALICE, () => db.query("insert into organization_members (organization_id, user_id, role) values ($1, $2, 'staff')", [shopA, CAROL]));
});

test("migration and seed load; seed has a demo catalog", async () => {
  const { count } = await one("select count(*)::int as count from products where organization_id = '00000000-0000-4000-8000-000000000001'");
  assert.equal(count, 10);
});

test("creating an organization makes the creator its owner", async () => {
  const member = await one("select role from organization_members where organization_id = $1 and user_id = $2", [shopA, ALICE]);
  assert.equal(member.role, "owner");
});

test("users only see their own organization's data", async () => {
  await as(ALICE, () => db.query("insert into customers (organization_id, name, status) values ($1, 'Harbor Realty', 'active')", [shopA]));
  await as(BOB, () => db.query("insert into customers (organization_id, name) values ($1, 'Bob Customer')", [shopB]));

  const aliceSees = await as(ALICE, () => all("select name from customers order by name"));
  const bobSees = await as(BOB, () => all("select name from customers order by name"));
  const carolSees = await as(CAROL, () => all("select name from customers order by name"));
  assert.deepEqual(aliceSees.map((r) => r.name), ["Harbor Realty"]);
  assert.deepEqual(bobSees.map((r) => r.name), ["Bob Customer"]);
  assert.deepEqual(carolSees.map((r) => r.name), ["Harbor Realty"], "staff see their shop's customers");

  const orgsBobSees = await as(BOB, () => all("select name from organizations"));
  assert.deepEqual(orgsBobSees.map((r) => r.name), ["Shop B"], "the demo org and Shop A are invisible to Bob");
});

test("users cannot write into another organization", async () => {
  await assert.rejects(
    as(BOB, () => db.query("insert into customers (organization_id, name) values ($1, 'Sneaky')", [shopA])),
    /row-level security/,
  );
  const updated = await as(BOB, () => db.query("update customers set name = 'Hacked' where organization_id = $1", [shopA]));
  assert.equal(updated.affectedRows, 0);
});

test("anonymous visitors see nothing", async () => {
  await db.exec("set role anon; select set_config('request.jwt.claim.sub', '', false);");
  try {
    for (const table of ["organizations", "customers", "products", "quotes", "orders", "audit_log"]) {
      const { count } = await one(`select count(*)::int as count from ${table}`);
      assert.equal(count, 0, `anon should see no ${table}`);
    }
    await assert.rejects(db.query("insert into customers (organization_id, name) values ($1, 'Anon')", [shopA]), /row-level security/);
  } finally {
    await db.exec("reset role");
  }
});

test("staff cannot manage the team; owners can", async () => {
  await assert.rejects(
    as(CAROL, () => db.query("insert into organization_members (organization_id, user_id, role) values ($1, $2, 'admin')", [shopA, BOB])),
    /row-level security/,
  );
});

test("a quote's customer must belong to the same organization", async () => {
  const bobCustomer = (await one("select id from customers where name = 'Bob Customer'")).id;
  await assert.rejects(
    as(ALICE, () => db.query("insert into quotes (organization_id, customer_id, title) values ($1, $2, 'Cross-tenant')", [shopA, bobCustomer])),
    /foreign key|violates/,
  );
});

test("full workflow: quote -> accept -> order -> proof -> production job", async () => {
  await as(ALICE, async () => {
    const customer = (await one("select id from customers where name = 'Harbor Realty'")).id;
    const quote = await one(
      "insert into quotes (organization_id, customer_id, title, tax_rate) values ($1, $2, 'Listing package', 0.07) returning id, number",
      [shopA, customer],
    );
    assert.match(quote.number, /^Q-\d+$/);

    await assert.rejects(db.query("select accept_quote($1, 'Pat Buyer')", [quote.id]), /no priced lines/);

    await db.query(
      `insert into quote_lines (organization_id, quote_id, position, description, quantity, unit_price) values
       ($1, $2, 1, '18 × 24 yard sign', 6, 32.00), ($1, $2, 2, 'H-stake', 6, 6.50)`,
      [shopA, quote.id],
    );
    const totals = await one("select subtotal::text, tax::text, total::text from quote_totals where quote_id = $1", [quote.id]);
    assert.deepEqual(totals, { subtotal: "231.00", tax: "16.17", total: "247.17" });

    await assert.rejects(db.query("select accept_quote($1, '  ')", [quote.id]), /who accepted/);
    const orderId = (await one("select accept_quote($1, 'Pat Buyer') as id", [quote.id])).id;
    const order = await one("select status, total::text, deposit_required::text, number from orders where id = $1", [orderId]);
    assert.deepEqual(order.status, "awaiting_artwork");
    assert.equal(order.total, "247.17");
    assert.equal(order.deposit_required, "123.59");
    assert.match(order.number, /^SO-\d+$/);

    const quoteAfter = await one("select status, accepted_by_name from quotes where id = $1", [quote.id]);
    assert.deepEqual(quoteAfter, { status: "accepted", accepted_by_name: "Pat Buyer" });
    await assert.rejects(db.query("select accept_quote($1, 'Again')", [quote.id]), /not open for acceptance/);
    await assert.rejects(
      db.query("insert into quote_lines (organization_id, quote_id, description, quantity, unit_price) values ($1, $2, 'Extra', 1, 1)", [shopA, quote.id]),
      /can no longer change/,
    );

    const artwork = (await one(
      `insert into artwork_versions (organization_id, order_id, version, file_name, storage_path, format, sha256, text_outlined)
       values ($1, $2, 1, 'sign.svg', 'org/order/sign-v1.svg', 'svg', $3, true) returning id`,
      [shopA, orderId, SHA],
    )).id;
    await assert.rejects(db.query("update artwork_versions set sha256 = $1 where id = $2", ["b".repeat(64), artwork]), /immutable/);

    const proof = (await one(
      "insert into proofs (organization_id, order_id, artwork_version_id) values ($1, $2, $3) returning id",
      [shopA, orderId, artwork],
    )).id;

    // A cut job carries one color's SVG with its own checksum, and the approved
    // proof's checksum in metadata (20261215000000_production_board.sql).
    const CUT_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L1 1 Z"/></svg>';
    const CUT_SHA = createHash("sha256").update(CUT_SVG).digest("hex");
    const jobDoc = (code, approvedSha = SHA) => JSON.stringify({
      jobId: code,
      approval: { status: "approved", approvedArtworkVersion: 1 },
      artwork: { sha256: CUT_SHA, source: { kind: "inline", inlineSvg: CUT_SVG } },
      metadata: { approvedArtworkSha256: approvedSha },
    });
    const insertJob = (code, approvedSha = SHA, doc = jobDoc(code, approvedSha), sha = CUT_SHA) => db.query(
      "insert into production_jobs (organization_id, order_id, proof_id, job_code, job, artwork_sha256) values ($1, $2, $3, $4, $5, $6)",
      [shopA, orderId, proof, code, doc, sha],
    );

    await assert.rejects(insertJob("SF-TEST-0001"), /approved proof/, "no production before approval");

    await assert.rejects(db.query("update proofs set status = 'approved' where id = $1", [proof]), /who approved/);
    await db.query("update proofs set status = 'approved', decided_by_name = 'Pat Buyer' where id = $1", [proof]);
    const decided = await one("select decided_at is not null as stamped from proofs where id = $1", [proof]);
    assert.equal(decided.stamped, true);
    await assert.rejects(db.query("update proofs set status = 'changes_requested' where id = $1", [proof]), /cannot change/);

    await assert.rejects(insertJob("SF-TEST-0002", "c".repeat(64)), /checksum does not match/);
    await assert.rejects(insertJob("SF-TEST-0003", SHA, jobDoc("SF-OTHER-0003")), /must match job_code/);
    await assert.rejects(insertJob("SF-TEST-0005", SHA, jobDoc("SF-TEST-0005"), "d".repeat(64)), /must match job_code and artwork_sha256/);
    await insertJob("SF-TEST-0004");
    const job = await one("select status from production_jobs where job_code = 'SF-TEST-0004'");
    assert.equal(job.status, "imported");
  });
});

test("changes are recorded in the audit log with the acting user", async () => {
  const rows = await as(ALICE, () => all("select table_name, action, actor from audit_log where table_name = 'orders'"));
  assert.ok(rows.length >= 1);
  assert.equal(rows[0].actor, ALICE);
  const bobRows = await as(BOB, () => all("select * from audit_log where organization_id = $1", [shopA]));
  assert.equal(bobRows.length, 0, "audit log is private to the organization");
});

test("staff cannot delete production jobs; owners can", async () => {
  const deletedByStaff = await as(CAROL, () => db.query("delete from production_jobs where job_code = 'SF-TEST-0004'"));
  assert.equal(deletedByStaff.affectedRows, 0);
  const deletedByOwner = await as(ALICE, () => db.query("delete from production_jobs where job_code = 'SF-TEST-0004'"));
  assert.equal(deletedByOwner.affectedRows, 1);
});

test("starter catalog inserts cleanly and loading it again skips duplicates", async () => {
  const { STARTER_CATALOG } = await import("../src/lib/starterCatalog.js");
  const columns = Object.keys(STARTER_CATALOG[0]);
  const placeholders = columns.map((_, i) => `$${i + 2}`).join(", ");
  await as(BOB, async () => {
    for (let round = 0; round < 2; round += 1) {
      for (const product of STARTER_CATALOG) {
        await db.query(
          `insert into products (organization_id, ${columns.join(", ")}) values ($1, ${placeholders})
           on conflict (organization_id, sku) do nothing`,
          [shopB, ...columns.map((c) => product[c])],
        );
      }
    }
    const { count } = await one("select count(*)::int as count from products where organization_id = $1", [shopB]);
    assert.equal(count, STARTER_CATALOG.length);
  });
});

test("a declined quote cannot be accepted, and moving it back to draft reopens it", async () => {
  await as(ALICE, async () => {
    const customer = (await one("select id from customers where name = 'Harbor Realty'")).id;
    const quote = (await one("insert into quotes (organization_id, customer_id, title) values ($1, $2, 'Banner') returning id", [shopA, customer])).id;
    await db.query("insert into quote_lines (organization_id, quote_id, description, quantity, unit_price) values ($1, $2, 'Banner', 1, 75)", [shopA, quote]);
    await db.query("update quotes set status = 'declined' where id = $1", [quote]);
    await assert.rejects(db.query("select accept_quote($1, 'Pat')", [quote]), /not open for acceptance/);
    await assert.rejects(
      db.query("insert into quote_lines (organization_id, quote_id, description, quantity, unit_price) values ($1, $2, 'More', 1, 1)", [shopA, quote]),
      /can no longer change/,
    );
    await db.query("update quotes set status = 'draft' where id = $1", [quote]);
    const order = await one("select accept_quote($1, 'Pat', 0) as id", [quote]);
    const { deposit_required: deposit } = await one("select deposit_required::text from orders where id = $1", [order.id]);
    assert.equal(deposit, "0.00");
  });
});
