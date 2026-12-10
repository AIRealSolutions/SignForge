import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "opentype.js/dist/opentype.mjs";
import { buildProofSvg, fontsNeeded, parseDesignInput, sameArtwork } from "../src/lib/proof.js";
import { FONTS } from "../src/lib/fonts.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fonts = Object.fromEntries(Object.entries(FONTS).map(([name, info]) => {
  const bytes = fs.readFileSync(path.join(here, "../public", info.file));
  return [name, parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))];
}));
const yard = { width: 24, height: 18 };
const objects = [
  { id: "t", type: "text", name: "SOLD", text: "SOLD", x: 50, y: 40, width: 10, height: 10, fontSize: 120, fontFamily: "Anton", color: "#f59e0b", rotation: 0, visible: true },
  { id: "r", type: "shape", shape: "rectangle", name: "Bar", x: 50, y: 80, width: 60, height: 5, color: "#ffffff", rotation: 0, visible: true },
  { id: "h", type: "shape", shape: "arrow", name: "Hidden", x: 50, y: 50, width: 10, height: 10, color: "#dc2626", rotation: 0, visible: false },
  { id: "l", type: "path", name: "Line", x: 10, y: 10, width: 5, height: 0, rotation: 0, color: "#ffffff", visible: true, subpaths: [{ closed: false, nodes: [{ x: -24, y: 0, in: null, out: null }, { x: 24, y: 0, in: null, out: null }] }] },
];

// The same rule as the database constraint artwork_versions_svg_is_static.
const STATIC = (svg) => /^\s*<svg[\s>]/i.test(svg) && !/<script|<foreignobject|<iframe|<image|<use|\son[a-z]+\s*=|javascript:|href\s*=/i.test(svg);

test("proof SVG: sign blank, outlined text, shapes, open lines; hidden objects left out", () => {
  const svg = buildProofSvg({ objects, product: yard, substrate: "#111827", fonts });
  assert.ok(STATIC(svg), "passes the database's static-artwork check");
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="24in" height="18in" viewBox="0 0 960 720">/);
  assert.match(svg, /<rect width="960" height="720" fill="#111827"\/>/);
  assert.doesNotMatch(svg, /<text/, "text is outlined, so the proof looks right without our fonts");
  assert.equal((svg.match(/<path /g) || []).length, 3, "text, bar and line");
  assert.doesNotMatch(svg, /#dc2626/, "the hidden arrow is not on the proof");
  assert.match(svg, /fill="none" stroke="#ffffff"/);
});

test("proof SVG strips anything but a color from color values", () => {
  const nasty = [{ ...objects[1], color: '#fff" onload="alert(1)' }];
  const svg = buildProofSvg({ objects: nasty, product: yard, substrate: '"><script>', fonts });
  assert.ok(STATIC(svg));
  assert.doesNotMatch(svg, /onload|script/);
});

test("fonts needed for the proof", () => {
  assert.deepEqual(fontsNeeded(objects), ["Anton"]);
});

test("design input is checked before saving", () => {
  const keys = ["18x24", "6x24"];
  const good = { name: " Open house ", productKey: "18x24", orderId: "", document: { objects, substrate: "#f8fafc", mirrored: 1, extra: "dropped" } };
  const parsed = parseDesignInput(good, keys);
  assert.deepEqual(Object.keys(parsed.value.document), ["objects", "substrate", "mirrored"]);
  assert.equal(parsed.value.name, "Open house");
  assert.equal(parsed.value.orderId, null);
  assert.equal(parsed.value.document.mirrored, true);
  assert.match(parseDesignInput({ ...good, name: " " }, keys).error, /name/);
  assert.match(parseDesignInput({ ...good, productKey: "99x99" }, keys).error, /size/);
  assert.match(parseDesignInput({ ...good, orderId: "nope" }, keys).error, /order/);
  assert.match(parseDesignInput({ ...good, document: {} }, keys).error, /no artwork/);
  const huge = { ...good, document: { objects: [{ blob: "x".repeat(4_100_000) }] } };
  assert.match(parseDesignInput(huge, keys).error, /too large/);
  assert.match(parseDesignInput(null, keys).error, /Nothing/);
});

test("same artwork comparison", () => {
  assert.ok(sameArtwork(objects, JSON.parse(JSON.stringify(objects))));
  assert.ok(!sameArtwork(objects, [{ ...objects[0], x: 51 }, ...objects.slice(1)]));
});
