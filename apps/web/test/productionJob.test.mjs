import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "opentype.js/dist/opentype.mjs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { buildCutSvg, buildProductionJob, makeJobId, UNITS_PER_INCH } from "../src/lib/productionJob.js";
import { parsePathData, sha256Hex, CURVE_SEGMENTS } from "../src/lib/cutGeometry.js";
import { FONTS, normalizeFont } from "../src/lib/fonts.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const schema = JSON.parse(fs.readFileSync(path.join(repo, "packages/production-contract/signforge-production-job.schema.json"), "utf8"));

function loadFonts() {
  return Object.fromEntries(Object.entries(FONTS).map(([name, info]) => {
    const bytes = fs.readFileSync(path.join(here, "../public", info.file));
    return [name, parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))];
  }));
}

const product = { label: "18 × 24 Yard Sign", width: 24, height: 18 };
const objects = [
  { id: "brand", type: "text", text: "SAMPLE REALTY", x: 50, y: 18, width: 72, height: 10, fontSize: 22, fontFamily: "Archivo Black", color: "#ffffff", rotation: 0, visible: true },
  { id: "headline", type: "text", text: "OPEN HOUSE", x: 50, y: 40, width: 82, height: 22, fontSize: 58, fontFamily: "Anton", color: "#f59e0b", rotation: 0, visible: true },
  { id: "arrow", type: "shape", shape: "arrow", x: 50, y: 64, width: 42, height: 18, color: "#f59e0b", rotation: 15, visible: true },
  { id: "box", type: "shape", shape: "rectangle", x: 50, y: 84, width: 58, height: 10, color: "#ffffff", rotation: 0, visible: false },
];

function validator() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv.compile(schema);
}

test("exported job validates against the v0.1 JSON Schema", async () => {
  const job = await buildProductionJob({
    objects, productKey: "18x24", product, color: "#f59e0b", colorName: "Safety Orange", fonts: loadFonts(),
    customerName: "Test Customer", approvedBy: "Shop Operator", now: new Date("2026-12-09T15:04:05Z"),
  });
  const validate = validator();
  assert.ok(validate(job), JSON.stringify(validate.errors, null, 2));
  assert.equal(job.approval.status, "approved");
  assert.equal(job.material.colorHex, "#F59E0B");
  assert.equal(job.artwork.sha256, await sha256Hex(job.artwork.source.inlineSvg));
  if (process.env.EXPORT_SAMPLE_JOB) fs.writeFileSync(process.env.EXPORT_SAMPLE_JOB, JSON.stringify(job, null, 2));
});

test("cut SVG has outlines only: no text, transforms or background", () => {
  const { svg, pathCount } = buildCutSvg({ objects, product, color: "#f59e0b", fonts: loadFonts() });
  assert.equal(pathCount, 2, "headline text and arrow");
  assert.doesNotMatch(svg, /<text|transform=|<rect/);
  assert.match(svg, /viewBox="0 0 960 720"/);
  const subpaths = [...svg.matchAll(/ d="([^"]+)"/g)].flatMap((m) => parsePathData(m[1]));
  // "OPEN HOUSE" in Anton has at least one outline per letter plus counters.
  assert.ok(subpaths.length > 10, `expected many glyph outlines, got ${subpaths.length}`);
  for (const p of subpaths.flat()) {
    assert.ok(p.x >= 0 && p.x <= 24 * UNITS_PER_INCH && p.y >= 0 && p.y <= 18 * UNITS_PER_INCH, `point outside sign: ${p.x},${p.y}`);
  }
});

test("only the chosen color is included and hidden objects are skipped", () => {
  const fonts = loadFonts();
  assert.equal(buildCutSvg({ objects, product, color: "#ffffff", fonts }).pathCount, 1, "brand text only; the box is hidden");
});

test("job without approval is exported as awaiting_approval", async () => {
  const job = await buildProductionJob({ objects, productKey: "18x24", product, color: "#ffffff", colorName: "White", fonts: loadFonts() });
  assert.equal(job.approval.status, "awaiting_approval");
  assert.equal(job.approval.approvedBy, null);
  assert.equal(job.customer.displayName, "Unassigned customer");
});

test("a color with nothing to cut is an error", async () => {
  await assert.rejects(
    buildProductionJob({ objects, productKey: "18x24", product, color: "#1d4ed8", colorName: "Royal Blue", fonts: loadFonts() }),
    /Nothing to cut/,
  );
});

test("missing fonts are reported instead of silently skipped", () => {
  assert.throws(() => buildCutSvg({ objects, product, color: "#f59e0b", fonts: {} }), /Fonts not loaded: Anton|Fonts not loaded for outlining: Anton/);
});

test("job IDs match the schema pattern", () => {
  assert.match(makeJobId(new Date(2026, 0, 2, 3, 4, 5)), /^SF-20260102-030405$/);
});

test("legacy font names map to open replacements", () => {
  assert.equal(normalizeFont("Arial Black"), "Archivo Black");
  assert.equal(normalizeFont("Impact"), "Anton");
  assert.equal(normalizeFont("Anton"), "Anton");
  assert.equal(normalizeFont("Comic Sans"), "Archivo Black");
});

test("path parser matches the engine for relative commands and subpaths", () => {
  const paths = parsePathData("m0 0 l10 0 0 10 z m20 0 h5 v5 z");
  assert.equal(paths.length, 2);
  assert.deepEqual(paths[0], [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 0 }]);
  assert.deepEqual(paths[1][2], { x: 25, y: 5 });
});

test("curves flatten and end on their target", () => {
  const [p] = parsePathData("M0,0 C0,10 10,10 10,0 Q15,-5 20,0");
  assert.equal(p.length, 1 + 2 * CURVE_SEGMENTS);
  assert.deepEqual(p.at(-1), { x: 20, y: 0 });
});

test("compact number syntax parses", () => {
  assert.deepEqual(parsePathData("M1.5.5L-2-3e1")[0], [{ x: 1.5, y: 0.5 }, { x: -2, y: -30 }]);
});

test("arcs are rejected like the engine does", () => {
  assert.throws(() => parsePathData("M0 0 A5 5 0 0 1 10 0"), /arcs/i);
});

test("the contract's sample job validates against its schema", () => {
  const sample = JSON.parse(fs.readFileSync(path.join(repo, "packages/production-contract/examples/SF-DEMO-1001.production-job.json"), "utf8"));
  const validate = validator();
  assert.ok(validate(sample), JSON.stringify(validate.errors, null, 2));
});

test("the schema rejects incomplete or malformed jobs", () => {
  const sample = JSON.parse(fs.readFileSync(path.join(repo, "packages/production-contract/examples/SF-DEMO-1001.production-job.json"), "utf8"));
  const validate = validator();
  const broken = [
    (j) => { delete j.artwork.sha256; },
    (j) => { j.artwork.sha256 = "not-a-hash"; },
    (j) => { j.schemaVersion = "0.2"; },
    (j) => { j.jobId = "job 1"; },
    (j) => { j.production.copies = 0; },
    (j) => { j.machine.targetType = "laser"; },
    (j) => { j.unexpectedField = true; },
  ];
  for (const breakJob of broken) {
    const job = structuredClone(sample);
    breakJob(job);
    assert.equal(validate(job), false, `should reject: ${breakJob}`);
  }
});
