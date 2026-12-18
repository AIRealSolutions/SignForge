// Production board rules in the database
// (supabase/migrations/20261215000000_production_board.sql).

import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "opentype.js/dist/opentype.mjs";
import { openDatabase } from "./support/db.mjs";
import { buildJobsForArtwork } from "../src/lib/production.js";
import { FONTS } from "../src/lib/fonts.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ALICE = "11111111-1111-4111-8111-111111111111"; // owner of Shop A
const BOB = "22222222-2222-4222-8222-222222222222"; // owner of Shop B
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 720"><rect width="960" height="720" fill="#111827"/><path d="M0 0 L10 0 L10 10 Z" fill="#fff"/></svg>';
const DOC = {
  objects: [
    { id: "t", type: "text", text: "SOLD", x: 50, y: 40, width: 60, height: 30, fontSize: 80, fontFamily: "Anton", color: "#ffffff", rotation: 0, visible: true },
    { id: "s", type: "shape", shape: "rectangle", x: 50, y: 85, width: 80, height: 8, color: "#dc2626", rotation: 0, visible: true },
  ],
  substrate: "#111827",
  mirrored: false,
};

const fonts = Object.fromEntries(Object.entries(FONTS).map(([name, info]) => {
  const bytes = fs.readFileSync(path.join(here, "../public", info.file));
  return [name, parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))];
}));

let h;
let shopA;
let shopB;

before(async () => {
  h = await openDatabase([ALICE, BOB]);
  shopA = (await h.as(ALICE, () => h.one("insert into organizations (name, slug) values ('Shop A', 'shop-a') returning id"))).id;
  shopB = (await h.as(BOB, () => h.one("insert into organizations (name, slug) values ('Shop B', 'shop-b') returning id"))).id;
});

/** An order with a design and proof v1; approved unless told otherwise. */
async function orderWithProof({ approve = true } = {}) {
  return h.as(ALICE, async () => {
    const customer = (await h.one("insert into customers (organization_id, name) values ($1, 'Harbor Realty') returning id", [shopA])).id;
    const quote = (await h.one("insert into quotes (organization_id, customer_id, title) values ($1, $2, 'Signs') returning id", [shopA, customer])).id;
    await h.db.query("insert into quote_lines (organization_id, quote_id, description, quantity, unit_price) values ($1, $2, 'Yard sign', 2, 30)", [shopA, quote]);
    const orderId = (await h.one("select accept_quote($1, 'Pat') as id", [quote])).id;
    const design = (await h.one("insert into designs (organization_id, order_id, name, product_key, document) values ($1, $2, 'Sold sign', '18x24', $3) returning id", [shopA, orderId, JSON.stringify(DOC)])).id;
    const created = (await h.one("select create_proof($1, $2) as r", [design, SVG])).r;
    const proofRow = await h.one("select id from proofs where share_token = $1", [created.share_token]);
    if (approve) await h.db.query("update proofs set status = 'approved', decided_by_name = 'Pat', decided_at = now() where id = $1", [proofRow.id]);
    const proof = await h.one("select id, status, decided_by_name, decided_at from proofs where id = $1", [proofRow.id]);
    const artwork = await h.one("select id, version, sha256, design from artwork_versions where order_id = $1 order by version desc limit 1", [orderId]);
    const order = await h.one("select id, number, customer_id, due_date, status from orders where id = $1", [orderId]);
    return { order, proof, artwork };
  });
}

const insertJob = (userId, organizationId, { order, proof }, job, overrides = {}) => h.as(userId, () => h.one(
  "insert into production_jobs (organization_id, order_id, proof_id, job_code, job, artwork_sha256, due_at) values ($1, $2, $3, $4, $5, $6, $7) returning id, status",
  [organizationId, order.id, proof.id, overrides.code ?? job.jobId, JSON.stringify(overrides.job ?? job), overrides.sha ?? job.artwork.sha256.toLowerCase(), job.dueAt],
));

const build = (setup) => buildJobsForArtwork({ ...setup, customerName: "Harbor Realty", fonts });
const move = (id, status) => h.as(ALICE, () => h.db.query("update production_jobs set status = $2 where id = $1", [id, status]));
const orderStatus = async (id) => (await h.one("select status from orders where id = $1", [id])).status;

test("jobs built from an approved proof are accepted, one per color", async () => {
  const setup = await orderWithProof();
  const jobs = await build(setup);
  assert.equal(jobs.length, 2);
  for (const job of jobs) {
    const row = await insertJob(ALICE, shopA, setup, job);
    assert.equal(row.status, "imported");
  }
  // Starting production twice does not duplicate a color.
  const again = await build(setup);
  await assert.rejects(insertJob(ALICE, shopA, setup, again[0]), /production_jobs_one_per_color|duplicate key/);
});

test("no job without an approved proof", async () => {
  const setup = await orderWithProof({ approve: false });
  const [job] = await build({ ...setup, proof: { ...setup.proof, decided_by_name: "Nobody" } });
  await assert.rejects(insertJob(ALICE, shopA, setup, job), /approved proof/);
});

test("the job must carry the approved proof's checksum and its own cut SVG's checksum", async () => {
  const setup = await orderWithProof();
  const [job] = await build(setup);
  const wrongApproval = structuredClone(job);
  wrongApproval.metadata.approvedArtworkSha256 = "b".repeat(64);
  await assert.rejects(insertJob(ALICE, shopA, setup, job, { job: wrongApproval }), /approved artwork/);

  const swapped = structuredClone(job);
  swapped.artwork.source.inlineSvg = swapped.artwork.source.inlineSvg.replace("<path", '<path d="M0 0 L1 1 Z"/><path');
  await assert.rejects(insertJob(ALICE, shopA, setup, job, { job: swapped }), /cut SVG/);

  const unapproved = structuredClone(job);
  unapproved.approval.status = "awaiting_approval";
  await assert.rejects(insertJob(ALICE, shopA, setup, job, { job: unapproved }), /marked approved/);

  await assert.rejects(insertJob(ALICE, shopA, setup, job, { code: "SF-SOMETHING-ELSE" }), /job_code/);
});

test("another shop cannot add jobs to, see or move this shop's jobs", async () => {
  const setup = await orderWithProof();
  const [job] = await build(setup);
  // Bob cannot see Shop A's proof, so the guard or row-level security refuses him.
  await assert.rejects(insertJob(BOB, shopA, setup, job), /row-level security|approved proof/);
  await assert.rejects(insertJob(BOB, shopB, setup, job), /foreign key|violates|approved/);
  const row = await insertJob(ALICE, shopA, setup, job);
  const seen = await h.as(BOB, () => h.all("select id from production_jobs"));
  assert.equal(seen.length, 0);
  const moved = await h.as(BOB, () => h.db.query("update production_jobs set status = 'validated' where id = $1", [row.id]));
  assert.equal(moved.affectedRows, 0);
});

test("jobs move only as the engine allows, and never change their artwork", async () => {
  const setup = await orderWithProof();
  const [job] = await build(setup);
  const row = await insertJob(ALICE, shopA, setup, job);
  await assert.rejects(move(row.id, "running"), /Cannot move a job from imported to running/);
  await assert.rejects(move(row.id, "completed"), /Cannot move/);
  await assert.rejects(
    h.as(ALICE, () => h.db.query("update production_jobs set job = jsonb_set(job, '{production,copies}', '5') where id = $1", [row.id])),
    /cannot be changed/,
  );
  await assert.rejects(
    h.as(ALICE, () => h.db.query("insert into production_jobs (organization_id, order_id, proof_id, job_code, job, artwork_sha256, status) values ($1, $2, $3, 'SF-X-1234', $4, $5, 'running')",
      [shopA, setup.order.id, setup.proof.id, JSON.stringify({ ...job, jobId: "SF-X-1234" }), job.artwork.sha256])),
    /start as imported/,
  );
});

test("the order goes In production when cutting starts and Ready when every color is cut", async () => {
  const setup = await orderWithProof();
  assert.equal(await orderStatus(setup.order.id), "approved");
  const [white, red] = await build(setup);
  const a = await insertJob(ALICE, shopA, setup, white);
  const b = await insertJob(ALICE, shopA, setup, red);
  for (const status of ["validated", "queued", "ready", "operator_approved"]) await move(a.id, status);
  assert.equal(await orderStatus(setup.order.id), "in_production");
  await move(a.id, "running");
  await move(a.id, "completed");
  assert.equal(await orderStatus(setup.order.id), "in_production", "red is not cut yet");
  await move(b.id, "canceled");
  assert.equal(await orderStatus(setup.order.id), "ready", "every job not canceled is cut");
  await assert.rejects(move(a.id, "running"), /Cannot move a job from completed/);

  // A canceled color can be made again.
  const [, redAgain] = await build(setup);
  const c = await insertJob(ALICE, shopA, setup, redAgain);
  assert.equal(c.status, "imported");
});

test("canceling every job does not mark the order ready", async () => {
  const setup = await orderWithProof();
  const [white] = await build(setup);
  const a = await insertJob(ALICE, shopA, setup, white);
  await move(a.id, "canceled");
  assert.equal(await orderStatus(setup.order.id), "approved");
});

test("only owners and admins delete production jobs", async () => {
  const setup = await orderWithProof();
  const [job] = await build(setup);
  const row = await insertJob(ALICE, shopA, setup, job);
  const deleted = await h.as(ALICE, () => h.db.query("delete from production_jobs where id = $1", [row.id]));
  assert.equal(deleted.affectedRows, 1, "Alice owns the shop");
});
