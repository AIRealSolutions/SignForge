import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "opentype.js/dist/opentype.mjs";
import { contourObjects, pathAreaSquareInches, shadowObjects, shadowVector } from "../src/lib/contour.js";
import { boundsOf, pathAbsolute } from "../src/lib/paths.js";
import { buildCutSvg } from "../src/lib/productionJob.js";
import { FONTS } from "../src/lib/fonts.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const yard = { width: 24, height: 18 };
const fonts = Object.fromEntries(Object.entries(FONTS).map(([name, info]) => {
  const bytes = fs.readFileSync(path.join(here, "../public", info.file));
  return [name, parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))];
}));

// A 4 x 2 inch rectangle centered at (6 in, 6 in).
const rect = (extra = {}) => ({
  id: "r", type: "shape", shape: "rectangle", name: "Box", color: "#ffffff", visible: true, rotation: 0,
  x: (6 / 24) * 100, y: (6 / 18) * 100, width: (4 / 24) * 100, height: (2 / 18) * 100, ...extra,
});
const close = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
const inches = (object) => {
  const box = boundsOf(pathAbsolute(object, yard));
  return { left: box.minX / 40, top: box.minY / 40, right: box.maxX / 40, bottom: box.maxY / 40 };
};

test("outline with round corners grows the box by the distance", () => {
  const outline = contourObjects([rect()], yard, {}, { distanceInches: 0.25, color: "#dc2626" });
  assert.equal(outline.type, "path");
  assert.equal(outline.color, "#dc2626");
  assert.equal(outline.name, "Outline 0.25 in");
  const box = inches(outline);
  close(box.left, 3.75, 0.002, "left");
  close(box.right, 8.25, 0.002, "right");
  close(box.top, 4.75, 0.002, "top");
  // 4x2 plus a 0.25 band with round corners: 8 + 2*(4+2)*0.25 + pi*0.0625
  close(pathAreaSquareInches(outline.subpaths), 8 + 3 + Math.PI * 0.0625, 0.01, "area");
});

test("square and miter corners", () => {
  const miter = contourObjects([rect()], yard, {}, { distanceInches: 0.25, join: "miter" });
  close(pathAreaSquareInches(miter.subpaths), 4.5 * 2.5, 0.005, "miter keeps sharp corners");
  const square = contourObjects([rect()], yard, {}, { distanceInches: 0.25, join: "square" });
  const area = pathAreaSquareInches(square.subpaths);
  assert.ok(area < 4.5 * 2.5 && area > 11, `square corners are cut off: ${area}`);
});

test("knockout outline is a band around the artwork", () => {
  const band = contourObjects([rect()], yard, {}, { distanceInches: 0.25, knockout: true });
  assert.equal(band.subpaths.length, 2, "outer edge and inner edge");
  close(pathAreaSquareInches(band.subpaths), 3 + Math.PI * 0.0625, 0.01, "band area");
});

test("inline sits inside the edge", () => {
  const inline = contourObjects([rect()], yard, {}, { distanceInches: 0.25, direction: "inside" });
  close(pathAreaSquareInches(inline.subpaths), 3.5 * 1.5, 0.005, "shrunk area");
  assert.equal(inline.name, "Inline 0.25 in");
  const ring = contourObjects([rect()], yard, {}, { distanceInches: 0.25, direction: "inside", knockout: true });
  close(pathAreaSquareInches(ring.subpaths), 8 - 5.25, 0.005, "inside band");
  assert.equal(contourObjects([rect()], yard, {}, { distanceInches: 1.5, direction: "inside" }), null, "too thin to inset");
});

test("contour respects rotation and letter holes", () => {
  const turned = contourObjects([rect({ rotation: 90 })], yard, {}, { distanceInches: 0.25, join: "miter" });
  const box = inches(turned);
  close(box.right - box.left, 2.5, 0.002, "rotated width");
  close(box.bottom - box.top, 4.5, 0.002, "rotated height");

  const letter = { id: "o", type: "text", name: "O", text: "O", x: 50, y: 50, width: 10, height: 10, fontSize: 240, fontFamily: "Archivo Black", color: "#ffffff", rotation: 0, visible: true };
  const outline = contourObjects([letter], yard, fonts, { distanceInches: 0.1 });
  assert.equal(outline.subpaths.length, 2, "the O's counter stays open, just smaller");
  const fat = contourObjects([letter], yard, fonts, { distanceInches: 2 });
  assert.equal(fat.subpaths.length, 1, "a wide outline fills the counter");
});

test("several objects get one joined outline", () => {
  const a = rect();
  const b = rect({ id: "b", x: (9 / 24) * 100 }); // spans 7..11 in, overlapping a (4..8)
  const far = rect({ id: "c", x: (20 / 24) * 100 });
  assert.equal(contourObjects([a, b], yard, {}, { distanceInches: 0.25 }).subpaths.length, 1);
  assert.equal(contourObjects([a, far], yard, {}, { distanceInches: 0.25 }).subpaths.length, 2);
  assert.throws(() => contourObjects([], yard, {}, { distanceInches: 0.25 }), /Select/);
  assert.throws(() => contourObjects([a], yard, {}, { distanceInches: 0 }), /more than 0/);
});

test("shadow vector: 45 degrees is down and to the right", () => {
  const { dx, dy } = shadowVector(1, 45);
  close(dx, 40 / Math.SQRT2, 1e-9, "dx");
  close(dy, 40 / Math.SQRT2, 1e-9, "dy");
});

test("drop shadow is a moved copy, knocked out under the artwork", () => {
  const plain = shadowObjects([rect()], yard, {}, { distanceInches: 0.5, angleDegrees: 0, knockout: false });
  const box = inches(plain);
  close(box.left, 4.5, 0.002, "moved right half an inch");
  close(pathAreaSquareInches(plain.subpaths), 8, 0.001, "same size");
  assert.equal(plain.color, "#111827", "default shadow color is black");
  const knocked = shadowObjects([rect()], yard, {}, { distanceInches: 0.5, angleDegrees: 0 });
  close(pathAreaSquareInches(knocked.subpaths), 1, 0.001, "only the strip that shows");
  const gapped = shadowObjects([rect()], yard, {}, { distanceInches: 0.5, angleDegrees: 0, gapInches: 0.1 });
  assert.ok(pathAreaSquareInches(gapped.subpaths) < 1, "a gap removes a little more");
});

test("block shadow fills the space between artwork and its copy", () => {
  const block = shadowObjects([rect()], yard, {}, { distanceInches: 1, angleDegrees: 90, style: "block", knockout: false });
  close(pathAreaSquareInches(block.subpaths), 4 * 3, 0.01, "4 wide, 2 tall plus 1 in extrusion");
  const diagonal = shadowObjects([rect()], yard, {}, { distanceInches: Math.SQRT2, angleDegrees: 45, style: "block", knockout: true });
  // Extruding a 4x2 box by (1,1): the visible part is 4*1 + 2*1 = 6 sq in.
  close(pathAreaSquareInches(diagonal.subpaths), 6, 0.01, "visible block");
  assert.equal(diagonal.name, `Block shadow ${Math.SQRT2} in`);
});

test("shadows of text cut as valid paths", () => {
  const word = { id: "w", type: "text", name: "SOLD", text: "SOLD", x: 50, y: 50, width: 10, height: 10, fontSize: 160, fontFamily: "Anton", color: "#ffffff", rotation: 0, visible: true };
  const shadow = { ...shadowObjects([word], yard, fonts, { distanceInches: 0.2, style: "block" }), id: "s" };
  const { svg, pathCount } = buildCutSvg({ objects: [shadow], product: yard, color: "#111827", fonts });
  assert.equal(pathCount, 1);
  assert.match(svg, /<path d="M/);
  assert.ok(shadow.subpaths.length >= 4, "one piece per letter, plus counters");
});
