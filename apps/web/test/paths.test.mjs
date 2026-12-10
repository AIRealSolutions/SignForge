import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "opentype.js/dist/opentype.mjs";
import {
  booleanObjects,
  boundsOf,
  convertToPath,
  deleteNode,
  flattenSubpath,
  insertNodeAfter,
  moveHandle,
  moveNode,
  node,
  normalizePath,
  objectArea,
  pathAbsolute,
  pathObjectFromAbsolute,
  scalePath,
  subpathsToD,
  toggleSmooth,
} from "../src/lib/paths.js";
import { buildCutSvg } from "../src/lib/productionJob.js";
import { parsePathData } from "../src/lib/cutGeometry.js";
import { FONTS } from "../src/lib/fonts.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const yard = { width: 24, height: 18 }; // 960 x 720 units
const fonts = Object.fromEntries(Object.entries(FONTS).map(([name, info]) => {
  const bytes = fs.readFileSync(path.join(here, "../public", info.file));
  return [name, parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))];
}));

const square = (x0, y0, size) => ({ closed: true, nodes: [node(x0, y0), node(x0 + size, y0), node(x0 + size, y0 + size), node(x0, y0 + size)] });
const rectObject = (id, cxIn, cyIn, wIn, hIn, extra = {}) => ({
  id, type: "shape", shape: "rectangle", name: id, color: "#ffffff", visible: true, rotation: 0,
  x: (cxIn / 24) * 100, y: (cyIn / 18) * 100, width: (wIn / 24) * 100, height: (hIn / 18) * 100, ...extra,
});
const areaOf = (multi) => multi.reduce((sum, polygon) => sum + polygon.reduce((inner, ring, index) => {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i += 1) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return inner + (index === 0 ? Math.abs(a) / 2 : -Math.abs(a) / 2);
}, 0), 0);

test("path data: lines, curves and closing", () => {
  const curve = { closed: false, nodes: [node(0, 0, { out: { x: 10, y: 0 } }), node(20, 20, { in: { x: 20, y: 10 } })] };
  assert.equal(subpathsToD([curve]), "M0 0 C10 0 20 10 20 20");
  assert.equal(subpathsToD([square(0, 0, 10)]), "M0 0 L10 0 L10 10 L0 10 Z");
  // The output parses with the same parser the Virtual Cutter uses.
  assert.equal(parsePathData(subpathsToD([square(0, 0, 10), curve])).length, 2);
});

test("flattening: lines stay exact, curves get more points when longer", () => {
  assert.equal(flattenSubpath(square(0, 0, 10)).length, 4);
  const small = flattenSubpath({ closed: false, nodes: [node(0, 0, { out: { x: 2, y: 0 } }), node(4, 4, { in: { x: 4, y: 2 } })] });
  const big = flattenSubpath({ closed: false, nodes: [node(0, 0, { out: { x: 200, y: 0 } }), node(400, 400, { in: { x: 400, y: 200 } })] });
  assert.ok(big.length > small.length);
  assert.ok(big.length <= 65);
  assert.deepEqual(big[big.length - 1], { x: 400, y: 400 });
});

test("a pen path becomes an object centered on its bounds, and back", () => {
  const object = pathObjectFromAbsolute([square(100, 200, 80)], yard, { id: "p" });
  assert.ok(Math.abs(object.x - (140 / 960) * 100) < 1e-5);
  assert.ok(Math.abs(object.y - (240 / 720) * 100) < 1e-5);
  assert.ok(Math.abs(object.width - (80 / 960) * 100) < 1e-5);
  assert.deepEqual(object.subpaths[0].nodes[0], { x: -40, y: -40, in: null, out: null, smooth: false });
  const back = pathAbsolute(object, yard)[0].nodes.map((n) => [Math.round(n.x), Math.round(n.y)]);
  assert.deepEqual(back, [[100, 200], [180, 200], [180, 280], [100, 280]]);
});

test("rotation is applied in absolute coordinates", () => {
  const object = { ...pathObjectFromAbsolute([square(100, 200, 80)], yard), rotation: 90 };
  const [first] = pathAbsolute(object, yard)[0].nodes;
  assert.deepEqual([Math.round(first.x), Math.round(first.y)], [180, 200]);
});

test("moving a node re-centers the object and keeps the others in place", () => {
  const object = pathObjectFromAbsolute([square(100, 200, 80)], yard);
  const moved = normalizePath(moveNode(object, { subpath: 0, index: 2 }, { x: 80, y: 40 }), yard);
  const nodes = pathAbsolute(moved, yard)[0].nodes.map((n) => [Math.round(n.x), Math.round(n.y)]);
  assert.deepEqual(nodes, [[100, 200], [180, 200], [220, 280], [100, 280]]);
  assert.ok(Math.abs(moved.width - (120 / 960) * 100) < 1e-5);
});

test("smooth nodes get handles and keep them opposite", () => {
  const object = pathObjectFromAbsolute([{ closed: false, nodes: [node(0, 0), node(100, 0), node(200, 100)] }], yard);
  const ref = { subpath: 0, index: 1 };
  const smooth = toggleSmooth(object, ref);
  const middle = smooth.subpaths[0].nodes[1];
  assert.equal(middle.smooth, true);
  assert.ok(middle.in && middle.out);
  const dragged = moveHandle(smooth, ref, "out", { x: middle.x + 30, y: middle.y });
  const after = dragged.subpaths[0].nodes[1];
  assert.deepEqual(after.out, { x: middle.x + 30, y: middle.y });
  assert.ok(Math.abs(after.in.y - middle.y) < 1e-9, "the in handle lines up opposite");
  assert.ok(after.in.x < middle.x);
  const corner = toggleSmooth(dragged, ref).subpaths[0].nodes[1];
  assert.deepEqual([corner.smooth, corner.in, corner.out], [false, null, null]);
  // End nodes of an open path only get the handle that has a neighbour.
  const end = toggleSmooth(object, { subpath: 0, index: 0 }).subpaths[0].nodes[0];
  assert.equal(end.in, null);
  assert.ok(end.out);
});

test("adding a node keeps the shape; deleting removes it", () => {
  const curve = pathObjectFromAbsolute([{ closed: false, nodes: [node(0, 0, { out: { x: 0, y: 100 } }), node(200, 0, { in: { x: 200, y: 100 } })] }], yard);
  const before = flattenSubpath(curve.subpaths[0]);
  const split = insertNodeAfter(curve, { subpath: 0, index: 0 });
  assert.equal(split.subpaths[0].nodes.length, 3);
  const middle = split.subpaths[0].nodes[1];
  // The curve's midpoint is 75 units from the chord.
  assert.ok(Math.abs(middle.y - (before[0].y + 75)) < 0.01, `midpoint y ${middle.y}`);
  const box1 = boundsOf(curve.subpaths);
  const box2 = boundsOf(split.subpaths);
  assert.ok(Math.abs(box1.maxY - box2.maxY) < 0.5, "same curve after splitting");

  const lines = pathObjectFromAbsolute([square(0, 0, 100)], yard);
  assert.equal(insertNodeAfter(lines, { subpath: 0, index: 3 }).subpaths[0].nodes[4].x, -50, "closing segment split");
  const fewer = deleteNode(lines, { subpath: 0, index: 0 });
  assert.equal(fewer.subpaths[0].nodes.length, 3);
  assert.equal(deleteNode(fewer, { subpath: 0, index: 0 }), null, "a closed shape needs three nodes");
});

test("resizing a path scales its nodes", () => {
  const object = pathObjectFromAbsolute([square(0, 0, 80)], yard);
  const bigger = scalePath(object, { width: object.width * 2, height: object.height });
  assert.equal(bigger.subpaths[0].nodes[1].x, 80);
  const line = pathObjectFromAbsolute([{ closed: false, nodes: [node(0, 0), node(100, 0)] }], yard);
  const scaled = scalePath(line, { width: line.width * 2, height: 5 });
  assert.equal(scaled.height, 0, "a flat line stays flat");
});

test("weld joins overlapping shapes into one outline", () => {
  const a = rectObject("a", 6, 6, 4, 4);
  const b = rectObject("b", 8, 6, 4, 4, { color: "#dc2626" });
  const welded = booleanObjects([a, b], "weld", yard);
  assert.equal(welded.type, "path");
  assert.equal(welded.color, "#ffffff", "takes the bottom object's color");
  assert.equal(welded.subpaths.length, 1);
  // 6 in x 4 in = 24 sq in = 24 * 1600 units²
  assert.ok(Math.abs(areaOf(objectArea(welded, yard)) - 24 * 1600) < 1);
});

test("cut-out and overlap", () => {
  const a = rectObject("a", 6, 6, 4, 4);
  const b = rectObject("b", 8, 6, 4, 4);
  const hole = rectObject("hole", 6, 6, 1, 1);
  const cut = booleanObjects([a, b], "cutout", yard);
  assert.ok(Math.abs(areaOf(objectArea(cut, yard)) - 8 * 1600) < 1);
  const donut = booleanObjects([a, hole], "cutout", yard);
  assert.equal(donut.subpaths.length, 2, "outer edge and the hole");
  assert.ok(Math.abs(areaOf(objectArea(donut, yard)) - 15 * 1600) < 1);
  const overlap = booleanObjects([a, b], "intersect", yard);
  assert.ok(Math.abs(areaOf(objectArea(overlap, yard)) - 8 * 1600) < 1);
  assert.equal(booleanObjects([rectObject("x", 3, 3, 1, 1), rectObject("y", 20, 15, 1, 1)], "intersect", yard), null);
  assert.throws(() => booleanObjects([a], "weld", yard), /at least two/);
});

test("text keeps its letter holes when welded", () => {
  const text = { id: "t", type: "text", name: "O", text: "O", x: 25, y: 25, width: 10, height: 10, fontSize: 200, fontFamily: "Archivo Black", color: "#ffffff", rotation: 0, visible: true };
  const area = objectArea(text, yard, fonts);
  assert.equal(area.length, 1);
  assert.equal(area[0].length, 2, "the O is a ring with a hole");
  const bar = rectObject("bar", 6, 4.5, 12, 0.5);
  const welded = booleanObjects([text, bar], "weld", yard, fonts);
  assert.ok(welded.subpaths.length >= 2, "the bar crosses the O, leaving its counters as holes");
});

test("text converts to editable curves that cut the same", () => {
  const text = { id: "t", type: "text", name: "Hi", text: "SOLD", x: 50, y: 50, width: 10, height: 10, fontSize: 120, fontFamily: "Anton", color: "#ffffff", rotation: 15, visible: true };
  const curves = convertToPath(text, yard, fonts);
  assert.equal(curves.id, "t");
  assert.equal(curves.type, "path");
  assert.ok(curves.subpaths.length >= 5, "S, O (2), L, D (2)");
  const original = buildCutSvg({ objects: [text], product: yard, color: "#ffffff", fonts });
  const converted = buildCutSvg({ objects: [curves], product: yard, color: "#ffffff", fonts });
  const bounds = (svg) => {
    const d = [...svg.svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).join(" ");
    const points = parsePathData(d).flat();
    return ["x", "y"].flatMap((k) => [Math.min(...points.map((p) => p[k])), Math.max(...points.map((p) => p[k]))]);
  };
  const a = bounds(original);
  const b = bounds(converted);
  a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 0.6, `bound ${i}: ${value} vs ${b[i]}`));
});

test("path objects are included in the cut SVG", () => {
  const object = { ...pathObjectFromAbsolute([square(100, 200, 80)], yard), id: "p", color: "#111827" };
  const { svg, pathCount } = buildCutSvg({ objects: [object], product: yard, color: "#111827", fonts: {} });
  assert.equal(pathCount, 1);
  assert.match(svg, /d="M100 200 L180 200 L180 280 L100 280 Z"/);
});

// ---- break and join -------------------------------------------------------

import { breakAtNode, breakApart, combinePaths, joinEnds, JOIN_TOLERANCE_UNITS } from "../src/lib/paths.js";

const absNodes = (object) => pathAbsolute(object, yard).map((subpath) => subpath.nodes.map((n) => [Math.round(n.x), Math.round(n.y)]));

test("breaking a closed shape opens it at the node", () => {
  const object = pathObjectFromAbsolute([square(100, 100, 80)], yard);
  const opened = breakAtNode(object, { subpath: 0, index: 2 });
  assert.equal(opened.subpaths.length, 1);
  assert.equal(opened.subpaths[0].closed, false);
  assert.deepEqual(absNodes(opened)[0], [[180, 180], [100, 180], [100, 100], [180, 100], [180, 180]]);
  // Cut paths: the opened square is still drawn, but as a line, no closing Z.
  assert.doesNotMatch(subpathsToD(opened.subpaths), /Z/);
});

test("breaking an open line splits it in two; ends cannot be broken", () => {
  const line = pathObjectFromAbsolute([{ closed: false, nodes: [node(0, 0), node(100, 0), node(200, 0), node(300, 0)] }], yard);
  const split = breakAtNode(line, { subpath: 0, index: 1 });
  assert.deepEqual(absNodes(split), [[[0, 0], [100, 0]], [[100, 0], [200, 0], [300, 0]]]);
  assert.throws(() => breakAtNode(line, { subpath: 0, index: 0 }), /already an end/);
  assert.throws(() => breakAtNode(line, { subpath: 0, index: 3 }), /already an end/);
});

test("breaking keeps curve handles on each side", () => {
  const curve = pathObjectFromAbsolute([{ closed: true, nodes: [node(0, 0, { out: { x: 50, y: -40 }, in: { x: -40, y: 50 }, smooth: true }), node(100, 0), node(100, 100)] }], yard);
  const opened = breakAtNode(curve, { subpath: 0, index: 0 });
  const nodes = opened.subpaths[0].nodes;
  assert.ok(nodes[0].out && !nodes[0].in, "start keeps its outgoing handle");
  assert.ok(nodes[nodes.length - 1].in && !nodes[nodes.length - 1].out, "end keeps its incoming handle");
});

test("break apart keeps letter holes with their letter", async () => {
  const text = { id: "t", type: "text", name: "BOX", text: "BOX", x: 50, y: 50, width: 10, height: 10, fontSize: 200, fontFamily: "Archivo Black", color: "#dc2626", rotation: 0, visible: true };
  const curves = convertToPath(text, yard, fonts);
  const pieces = breakApart(curves, yard);
  assert.equal(pieces.length, 3, "B, O and X");
  assert.deepEqual(pieces.map((piece) => piece.subpaths.length), [3, 2, 1], "B has two counters, O has one");
  assert.ok(pieces.every((piece) => piece.color === "#dc2626"));
  // The pieces stay where they were.
  const before = boundsOf(pathAbsolute(curves, yard));
  const after = boundsOf(pieces.flatMap((piece) => pathAbsolute(piece, yard)));
  for (const key of ["minX", "minY", "maxX", "maxY"]) assert.ok(Math.abs(before[key] - after[key]) < 0.01, key);
});

test("break apart keeps rotation and separates open lines", () => {
  const object = {
    ...pathObjectFromAbsolute([square(0, 0, 100), square(300, 0, 100), { closed: false, nodes: [node(0, 200), node(400, 200)] }], yard),
    rotation: 30,
  };
  const pieces = breakApart(object, yard);
  assert.equal(pieces.length, 3);
  assert.ok(pieces.every((piece) => piece.rotation === 30));
  const before = absNodes(object).flat();
  const after = pieces.flatMap((piece) => absNodes(piece).flat());
  assert.deepEqual(after, before, "every node is where it was");
});

test("combine keeps shapes as they are, in one object", () => {
  const a = { id: "a", type: "shape", shape: "rectangle", name: "A", color: "#ffffff", visible: true, rotation: 0, x: 25, y: 25, width: 10, height: 10 };
  const b = { ...a, id: "b", name: "B", x: 27, color: "#dc2626" };
  const combined = combinePaths([a, b], yard);
  assert.equal(combined.subpaths.length, 2, "overlap is not welded");
  assert.equal(combined.color, "#ffffff");
  assert.equal(combined.name, "A (combined)");
  assert.throws(() => combinePaths([a], yard), /at least two/);
});

test("join closes a single open line, merging ends that touch", () => {
  const object = pathObjectFromAbsolute([{ closed: false, nodes: [node(0, 0), node(100, 0), node(100, 100), node(0.5, 0.5)] }], yard);
  const closedShape = joinEnds(object);
  assert.equal(closedShape.subpaths[0].closed, true);
  assert.equal(closedShape.subpaths[0].nodes.length, 3, "the touching end merged into the start");
  const far = pathObjectFromAbsolute([{ closed: false, nodes: [node(0, 0), node(100, 0), node(100, 100)] }], yard);
  assert.equal(joinEnds(far).subpaths[0].nodes.length, 3, "a straight closing segment is added");
  assert.throws(() => joinEnds(pathObjectFromAbsolute([square(0, 0, 10)], yard)), /no open line ends/);
  assert.throws(() => joinEnds(pathObjectFromAbsolute([{ closed: false, nodes: [node(0, 0), node(100, 0)] }], yard)), /two-point line/);
});

test("join connects the nearest ends of two lines", () => {
  const object = pathObjectFromAbsolute([
    { closed: false, nodes: [node(0, 0), node(100, 0)] },
    { closed: false, nodes: [node(300, 0), node(101, 0)] }, // its end is next to the first line's end
  ], yard);
  const joined = joinEnds(object);
  assert.equal(joined.subpaths.length, 1);
  assert.deepEqual(absNodes(joined)[0], [[0, 0], [100, 0], [300, 0]], "ends within tolerance merged, second line reversed");
  const gap = pathObjectFromAbsolute([
    { closed: false, nodes: [node(0, 0), node(100, 0)] },
    { closed: false, nodes: [node(150, 0), node(300, 0)] },
  ], yard);
  assert.deepEqual(absNodes(joinEnds(gap))[0], [[0, 0], [100, 0], [150, 0], [300, 0]], "a gap is bridged with a straight segment");
  assert.ok(JOIN_TOLERANCE_UNITS === 2);
});
