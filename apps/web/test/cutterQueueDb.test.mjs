// Send to cutter over the internet (supabase/migrations/20261215000000_cutter_queue.sql).

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./support/db.mjs";

const OWNER = "11111111-1111-4111-8111-111111111111"; // owner of Shop A
const STAFF = "44444444-4444-4444-8444-444444444444"; // staff at Shop A
const OTHER = "22222222-2222-4222-8222-222222222222"; // owner of Shop B

const SHA = "a".repeat(64);
const job = (code, approved = true, sha = SHA) => JSON.stringify({
  schemaVersion: "0.1",
  jobId: code,
  approval: { status: approved ? "approved" : "awaiting_approval" },
  artwork: { sha256: sha, source: { kind: "inline", inlineSvg: "<svg/>" } },
});

let h;
let shopA;
let shopB;
let key;
let cutter;

before(async () => {
  h = await openDatabase([OWNER, STAFF, OTHER]);
  shopA = (await h.as(OWNER, () => h.one("insert into organizations (name, slug) values ('Shop A', 'shop-a') returning id"))).id;
  shopB = (await h.as(OTHER, () => h.one("insert into organizations (name, slug) values ('Shop B', 'shop-b') returning id"))).id;
  await h.db.query("insert into organization_members (organization_id, user_id, role) values ($1, $2, 'staff')", [shopA, STAFF]);
});

test("only an owner or admin adds a cutter; the key is shown once and only its hash is kept", async () => {
  await assert.rejects(h.as(STAFF, () => h.db.query("select add_cutter($1, 'GS-24')", [shopA])), /owner or an admin/);
  await assert.rejects(h.as(OTHER, () => h.db.query("select add_cutter($1, 'GS-24')", [shopA])), /owner or an admin/);
  key = (await h.as(OWNER, () => h.one("select add_cutter($1, 'GS-24 by the window') as key", [shopA]))).key;
  assert.match(key, /^sfc_[a-f0-9]{64}$/);
  const rows = await h.as(STAFF, () => h.all("select id, name, token_hash from cutters"));
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, key);
  cutter = rows[0].id;
  assert.equal((await h.as(OTHER, () => h.all("select id from cutters"))).length, 0, "other shops cannot see it");
  await assert.rejects(h.as(OWNER, () => h.db.query("insert into cutters (organization_id, name, token_hash) values ($1, 'x', $2)", [shopA, SHA])));
});

test("the cutter checks its key without a login", async () => {
  const hello = await h.asAnon(() => h.one("select * from cutter_hello($1)", [key]));
  assert.deepEqual({ ...hello }, { shop_name: "Shop A", cutter_name: "GS-24 by the window" });
  await assert.rejects(h.asAnon(() => h.db.query("select * from cutter_hello('sfc_wrong')")), /Unknown cutter key/);
  await assert.rejects(h.asAnon(() => h.db.query("select * from cutter_for_key($1)", [key])), /permission denied/);
  assert.equal((await h.asAnon(() => h.all("select * from cutter_jobs"))).length, 0, "no reading the queue without the key");
  assert.equal((await h.asAnon(() => h.all("select * from cutters"))).length, 0);
  assert.ok((await h.one("select last_seen_at from cutters where id = $1", [cutter])).last_seen_at);
});

test("staff send approved jobs only, to their own shop's cutter", async () => {
  await assert.rejects(h.as(STAFF, () => h.db.query("select send_cutter_job($1, $2)", [cutter, job("SF-TEST-0001", false)])), /Only approved artwork/);
  await assert.rejects(h.as(STAFF, () => h.db.query("select send_cutter_job($1, $2)", [cutter, job("bad id")])), /valid job ID/);
  await assert.rejects(h.as(STAFF, () => h.db.query("select send_cutter_job($1, $2)", [cutter, job("SF-TEST-0001", true, "nope")])), /checksum/);
  await assert.rejects(h.as(OTHER, () => h.db.query("select send_cutter_job($1, $2)", [cutter, job("SF-TEST-0001")])), /Unknown cutter/);
  await assert.rejects(h.as(STAFF, () => h.db.query("insert into cutter_jobs (organization_id, cutter_id, job_code, job, artwork_sha256) values ($1, $2, 'SF-TEST-9999', '{}', $3)", [shopA, cutter, SHA])));
  await h.as(STAFF, () => h.db.query("select send_cutter_job($1, $2)", [cutter, job("SF-TEST-0001")]));
  await h.as(STAFF, () => h.db.query("select send_cutter_job($1, $2)", [cutter, job("SF-TEST-0002")]));
  const queued = await h.as(STAFF, () => h.all("select job_code, status from cutter_jobs order by job_code"));
  assert.deepEqual(queued.map((r) => `${r.job_code}:${r.status}`), ["SF-TEST-0001:sent", "SF-TEST-0002:sent"]);
  assert.equal((await h.as(OTHER, () => h.all("select id from cutter_jobs"))).length, 0);
});

test("the cutter pulls its new jobs and reports what happened", async () => {
  const pulled = await h.asAnon(() => h.all("select job_code, job from cutter_pull($1)", [key]));
  assert.deepEqual(pulled.map((r) => r.job_code), ["SF-TEST-0001", "SF-TEST-0002"]);
  assert.equal(pulled[0].job.artwork.sha256, SHA);
  await assert.rejects(h.asAnon(() => h.db.query("select * from cutter_pull('sfc_wrong')")), /Unknown cutter key/);

  assert.equal((await h.asAnon(() => h.one("select cutter_report($1, 'SF-TEST-0001', 'received') as ok", [key]))).ok, true);
  assert.equal((await h.asAnon(() => h.one("select cutter_report($1, 'SF-NOPE-0001', 'received') as ok", [key]))).ok, false);
  await assert.rejects(h.asAnon(() => h.db.query("select cutter_report($1, 'SF-TEST-0001', 'exploded')", [key])), /Unknown status/);
  const again = await h.asAnon(() => h.all("select job_code from cutter_pull($1)", [key]));
  assert.deepEqual(again.map((r) => r.job_code), ["SF-TEST-0002"], "a received job is not pulled again");

  // A job at the cutter cannot be replaced or taken back from the website.
  await assert.rejects(h.as(STAFF, () => h.db.query("select send_cutter_job($1, $2)", [cutter, job("SF-TEST-0001")])), /already at the cutter/);
  const id1 = (await h.one("select id from cutter_jobs where job_code = 'SF-TEST-0001'")).id;
  await assert.rejects(h.as(STAFF, () => h.db.query("select cancel_cutter_job($1)", [id1])), /Cancel it at the cutter/);

  await h.asAnon(() => h.db.query("select cutter_report($1, 'SF-TEST-0001', 'running')", [key]));
  await h.asAnon(() => h.db.query("select cutter_report($1, 'SF-TEST-0001', 'completed', 'GS-24 finished')", [key]));
  assert.equal((await h.asAnon(() => h.one("select cutter_report($1, 'SF-TEST-0001', 'failed') as ok", [key]))).ok, false, "completed is final");
  const done = await h.as(STAFF, () => h.one("select status, note from cutter_jobs where job_code = 'SF-TEST-0001'"));
  assert.deepEqual({ ...done }, { status: "completed", note: "GS-24 finished" });

  // A job not picked up yet can be taken back, then sent again.
  const id2 = (await h.one("select id from cutter_jobs where job_code = 'SF-TEST-0002'")).id;
  await h.as(STAFF, () => h.db.query("select cancel_cutter_job($1)", [id2]));
  assert.equal((await h.asAnon(() => h.all("select job_code from cutter_pull($1)", [key]))).length, 0);
  await h.as(STAFF, () => h.db.query("select send_cutter_job($1, $2)", [cutter, job("SF-TEST-0002")]));
  assert.equal((await h.asAnon(() => h.all("select job_code from cutter_pull($1)", [key]))).length, 1);
});

test("removing a cutter turns its key off", async () => {
  await assert.rejects(h.as(STAFF, () => h.db.query("select remove_cutter($1)", [cutter])), /owner or an admin/);
  await h.as(OWNER, () => h.db.query("select remove_cutter($1)", [cutter]));
  await assert.rejects(h.asAnon(() => h.db.query("select * from cutter_hello($1)", [key])), /Unknown cutter key/);
  assert.equal((await h.one("select count(*)::int as n from cutter_jobs")).n, 0);
  assert.ok(shopB);
});
