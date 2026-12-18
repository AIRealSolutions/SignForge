// Production board logic (src/lib/production.js).

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "opentype.js/dist/opentype.mjs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { ACTIONS, ALLOWED_NEXT, BOARD_COLUMNS, buildJobsForArtwork, canMove, cutColors, fontsForDesign, groupJobs, isLightColor, makeProductionJobCode, sideActions } from "../src/lib/production.js";
import { sha256Hex } from "../src/lib/cutGeometry.js";
import { FONTS } from "../src/lib/fonts.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const schema = JSON.parse(fs.readFileSync(path.join(repo, "packages/production-contract/signforge-production-job.schema.json"), "utf8"));
const statesRs = fs.readFileSync(path.join(repo, "engine/src/states.rs"), "utf8");
const migration = fs.readFileSync(path.join(repo, "supabase/migrations/20261215000000_production_board.sql"), "utf8");

function loadFonts() {
  return Object.fromEntries(Object.entries(FONTS).map(([name, info]) => {
    const bytes = fs.readFileSync(path.join(here, "../public", info.file));
    return [name, parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))];
  }));
}

const design = {
  productKey: "18x24",
  substrate: "#111827",
  mirrored: false,
  objects: [
    { id: "brand", type: "text", text: "SAMPLE REALTY", x: 50, y: 18, width: 72, height: 10, fontSize: 22, fontFamily: "Arial Black", color: "#ffffff", rotation: 0, visible: true },
    { id: "headline", type: "text", text: "OPEN HOUSE", x: 50, y: 40, width: 82, height: 22, fontSize: 58, fontFamily: "Anton", color: "#f59e0b", rotation: 0, visible: true },
    { id: "arrow", type: "shape", shape: "arrow", x: 50, y: 64, width: 42, height: 18, color: "#f59e0b", rotation: 15, visible: true },
    { id: "hidden", type: "shape", shape: "rectangle", x: 50, y: 84, width: 58, height: 10, color: "#dc2626", rotation: 0, visible: false },
    { id: "blank", type: "text", text: "   ", x: 50, y: 90, width: 10, height: 5, fontSize: 20, fontFamily: "Arimo", color: "#1d4ed8", rotation: 0, visible: true },
  ],
};
const artwork = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", version: 2, sha256: "a".repeat(64), design };
const proof = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", decided_by_name: "Pat Buyer", decided_at: "2026-12-14T15:00:00Z" };
const order = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", number: "SO-1004", customer_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", due_date: "2026-12-20" };

test("the board's states match the engine's allowed moves", () => {
  for (const [from, next] of Object.entries(ALLOWED_NEXT)) {
    if (!next.length) continue;
    const line = statesRs.match(new RegExp(`"${from}" => &\\[([^\\]]*)\\]`));
    assert.ok(line, `engine has ${from}`);
    const engine = [...line[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
    assert.deepEqual(next, engine, `${from} in engine/src/states.rs`);
    const sql = migration.match(new RegExp(`when '${from}' then array\\[([^\\]]*)\\]`));
    assert.ok(sql, `migration has ${from}`);
    assert.deepEqual([...sql[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]), next, `${from} in the migration`);
  }
});

test("every button is a move the engine allows, and every state has a column or is final", () => {
  for (const [from, actions] of Object.entries(ACTIONS)) {
    for (const action of [...actions, ...sideActions(from)]) assert.ok(canMove(from, action.to), `${from} -> ${action.to}`);
  }
  const onBoard = BOARD_COLUMNS.flatMap((column) => column.statuses);
  for (const state of Object.keys(ALLOWED_NEXT)) assert.ok(onBoard.includes(state) || state === "canceled", state);
  assert.equal(canMove("imported", "running"), false, "never straight to cutting");
  assert.equal(canMove("completed", "running"), false, "completed is final");
});

test("only visible colors with something to cut get a job", () => {
  assert.deepEqual(cutColors(design.objects), [{ name: "White", value: "#ffffff" }, { name: "Safety Orange", value: "#f59e0b" }]);
  assert.deepEqual(fontsForDesign(design.objects).sort(), ["Anton", "Archivo Black", "Arimo"].sort(), "old font names map to the bundled fonts");
});

test("job codes fit the contract and the database", () => {
  const code = makeProductionJobCode({ orderNumber: "SO-1004", version: 2, colorIndex: 0, random: "k3x9za" });
  assert.equal(code, "SF-SO-1004-V2-01-K3X9ZA");
  assert.match(code, /^SF-[A-Z0-9-]{4,40}$/);
  const long = makeProductionJobCode({ orderNumber: "a very long / weird order number!!", version: 120, colorIndex: 10, random: "" });
  assert.match(long, /^SF-[A-Z0-9-]{4,40}$/);
});

test("an approved proof becomes one valid, approved job per color", async () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  let n = 0;
  const jobs = await buildJobsForArtwork({
    artwork, proof, order, customerName: "Harbor Realty", shopName: "Sign and Screen", fonts: loadFonts(), copies: 3,
    now: new Date("2026-12-15T12:00:00Z"), random: () => `r${++n}`,
  });
  assert.equal(jobs.length, 2);
  const codes = new Set();
  for (const job of jobs) {
    assert.ok(validate(job), JSON.stringify(validate.errors, null, 2));
    codes.add(job.jobId);
    assert.equal(job.approval.status, "approved");
    assert.equal(job.approval.approvedArtworkVersion, 2);
    assert.equal(job.approval.approvedBy, "Pat Buyer");
    assert.equal(job.approval.approvedAt, "2026-12-14T15:00:00.000Z");
    assert.equal(job.artwork.version, 2);
    assert.equal(job.artwork.sha256, await sha256Hex(job.artwork.source.inlineSvg), "checksum of the cut SVG");
    assert.equal(job.metadata.approvedArtworkSha256, artwork.sha256, "tied to the approved proof");
    assert.equal(job.metadata.orderId, order.id);
    assert.equal(job.production.copies, 3);
    assert.equal(job.machine.targetType, "roland_gs24");
    assert.equal(job.dueAt, "2026-12-20T17:00:00.000Z");
    assert.equal(job.customer.organizationName, "Sign and Screen");
    assert.doesNotMatch(job.artwork.source.inlineSvg, /<text|<rect/);
  }
  assert.equal(codes.size, 2);
  assert.deepEqual(jobs.map((job) => job.material.colorName), ["White", "Safety Orange"]);
  assert.match(jobs[1].product.notes, /color 2 of 2/);
});

test("a proof without a usable design is refused with a plain message", async () => {
  await assert.rejects(buildJobsForArtwork({ artwork: { ...artwork, design: null }, proof, order, fonts: {} }), /no saved design/);
  await assert.rejects(buildJobsForArtwork({ artwork: { ...artwork, design: { ...design, productKey: "99x99" } }, proof, order, fonts: {} }), /Unknown sign size/);
  await assert.rejects(buildJobsForArtwork({ artwork: { ...artwork, design: { ...design, objects: [] } }, proof, order, fonts: {} }), /nothing visible/);
});

test("the board groups jobs into columns, problems and earliest due first", () => {
  const jobs = [
    { id: "1", status: "imported", due_at: "2026-12-22", created_at: "1" },
    { id: "2", status: "failed", due_at: "2026-12-30", created_at: "2" },
    { id: "3", status: "validated", due_at: "2026-12-18", created_at: "3" },
    { id: "4", status: "running", created_at: "4" },
    { id: "5", status: "completed", created_at: "5" },
    { id: "6", status: "canceled", created_at: "6" },
    { id: "7", status: "ready", created_at: "7", job_code: "SF-B" },
    { id: "8", status: "ready", created_at: "7", job_code: "SF-A" },
  ];
  const columns = groupJobs(jobs);
  assert.deepEqual(columns.todo.map((job) => job.id), ["2", "3", "1"]);
  assert.deepEqual(columns.queue.map((job) => job.id), ["8", "7"], "jobs made together keep their color order");
  assert.deepEqual(columns.cutting.map((job) => job.id), ["4"]);
  assert.deepEqual(columns.done.map((job) => job.id), ["5"]);
});

test("light vinyl gets a dark preview background", () => {
  assert.equal(isLightColor("#FFFFFF"), true);
  assert.equal(isLightColor("#facc15"), true);
  assert.equal(isLightColor("#111827"), false);
  assert.equal(isLightColor("#dc2626"), false);
  assert.equal(isLightColor("nope"), false);
});
