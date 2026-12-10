import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HISTORY_LIMIT,
  UNITS_PER_INCH,
  VINYL_COLORS,
  alignPatch,
  boxUnits,
  checkpoint,
  colorUsage,
  commit,
  createHistory,
  goToStep,
  duplicateObject,
  movePatch,
  nudgePatch,
  redo,
  reorder,
  replacePresent,
  resizeShapePatch,
  rotationFromPointer,
  rulerTicks,
  scaleFontSize,
  undo,
} from "../src/lib/studio.js";

const yard = { width: 24, height: 18 };
const rect = { id: "r", type: "shape", shape: "rectangle", x: 50, y: 50, width: 25, height: 50, rotation: 0, color: "#ffffff", visible: true };

test("box units match inches on the sign", () => {
  const box = boxUnits(rect, yard);
  assert.deepEqual(box, { cx: 12 * UNITS_PER_INCH, cy: 9 * UNITS_PER_INCH, w: 6 * UNITS_PER_INCH, h: 9 * UNITS_PER_INCH });
  const text = { ...rect, type: "text" };
  assert.deepEqual(boxUnits(text, yard, { w: 100, h: 20 }).w, 100, "text uses its measured size");
});

test("move snaps to the quarter-inch grid and the sign center", () => {
  const near = movePatch(yard, { x: 3.13 * UNITS_PER_INCH, y: 2.4 * UNITS_PER_INCH });
  assert.equal(near.patch.x, Number(((3.25 / 24) * 100).toFixed(3)));
  assert.equal(near.patch.y, Number(((2.5 / 18) * 100).toFixed(3)));
  assert.deepEqual(near.guides, { vertical: false, horizontal: false });

  const centered = movePatch(yard, { x: 11.85 * UNITS_PER_INCH, y: 9.1 * UNITS_PER_INCH }, { snap: false });
  assert.deepEqual(centered.patch, { x: 50, y: 50 });
  assert.deepEqual(centered.guides, { vertical: true, horizontal: true });

  const free = movePatch(yard, { x: 3.13 * UNITS_PER_INCH, y: 2.4 * UNITS_PER_INCH }, { snap: false });
  assert.equal(free.patch.x, Number(((3.13 / 24) * 100).toFixed(3)));

  const outside = movePatch(yard, { x: -500, y: 99999 });
  assert.deepEqual(outside.patch, { x: 0, y: 100 });
});

test("nudge moves by inches and stays on the sign", () => {
  assert.deepEqual(nudgePatch(rect, yard, 1, -1.8), { x: Number((50 + 100 / 24).toFixed(3)), y: 40 });
  assert.deepEqual(nudgePatch({ ...rect, x: 0.5, y: 99.9 }, yard, -1, 1), { x: 0, y: 100 });
});

test("align puts the object edge on the sign edge", () => {
  const box = boxUnits(rect, yard);
  assert.deepEqual(alignPatch("left", box, yard), { x: 12.5 });
  assert.deepEqual(alignPatch("right", box, yard), { x: 87.5 });
  assert.deepEqual(alignPatch("top", box, yard), { y: 25 });
  assert.deepEqual(alignPatch("bottom", box, yard), { y: 75 });
  assert.deepEqual(alignPatch("center", box, yard), { x: 50 });
  assert.deepEqual(alignPatch("middle", box, yard), { y: 50 });
  assert.throws(() => alignPatch("sideways", box, yard));
});

test("reorder moves layers forward, backward, front and back", () => {
  const list = ["a", "b", "c", "d"].map((id) => ({ id }));
  const ids = (items) => items.map((item) => item.id).join("");
  assert.equal(ids(reorder(list, "b", "forward")), "acbd");
  assert.equal(ids(reorder(list, "b", "backward")), "bacd");
  assert.equal(ids(reorder(list, "b", "front")), "acdb");
  assert.equal(ids(reorder(list, "c", "back")), "cabd");
  assert.equal(ids(reorder(list, "d", "forward")), "abcd");
  assert.equal(reorder(list, "zzz", "front"), list);
});

test("corner resize keeps the center and respects rotation", () => {
  const box = boxUnits(rect, yard);
  // Pointer 4 in right and 2 in down from the center gives an 8 x 4 in box.
  const patch = resizeShapePatch(rect, yard, { x: box.cx + 4 * UNITS_PER_INCH, y: box.cy + 2 * UNITS_PER_INCH });
  assert.deepEqual(patch, { width: Number(((8 / 24) * 100).toFixed(3)), height: Number(((4 / 18) * 100).toFixed(3)) });

  // Rotated 90°: screen-down is the object's width direction.
  const turned = resizeShapePatch({ ...rect, rotation: 90 }, yard, { x: box.cx, y: box.cy + 5 * UNITS_PER_INCH });
  assert.equal(turned.width, Number(((10 / 24) * 100).toFixed(3)));
  assert.equal(turned.height, Number(((0.25 / 18) * 100).toFixed(3)), "minimum size applies");

  const kept = resizeShapePatch(rect, yard, { x: box.cx + 6 * UNITS_PER_INCH, y: box.cy }, { keepAspect: true });
  assert.equal(kept.width, 50);
  assert.equal(kept.height, 100, "6 x 9 scaled by 2 is 12 x 18");
});

test("text scales by handle distance; rotation handle snaps", () => {
  assert.equal(scaleFontSize(40, 100, 150), 60);
  assert.equal(scaleFontSize(40, 0, 150), 40);
  assert.equal(scaleFontSize(40, 100, 0), 4);
  const center = { x: 0, y: 0 };
  assert.equal(rotationFromPointer(center, { x: 0, y: -10 }), 0);
  assert.equal(rotationFromPointer(center, { x: 10, y: 0 }), 90);
  assert.equal(rotationFromPointer(center, { x: -10, y: 0 }), -90);
  assert.equal(rotationFromPointer(center, { x: 10, y: -9 }, { snapDegrees: 15 }), 45);
});

test("vinyl usage groups visible objects by color", () => {
  const objects = [
    rect,
    { ...rect, id: "r2", x: 25, y: 25, width: 10, height: 10 },
    { ...rect, id: "r3", color: "#dc2626", rotation: 90 },
    { ...rect, id: "hidden", color: "#111827", visible: false },
  ];
  const usage = colorUsage(objects, yard);
  assert.equal(usage.length, 2);
  const white = usage.find((item) => item.color === "#ffffff");
  assert.equal(white.count, 2);
  // r2 spans 4.8..7.2 in x, r covers 9..15; union 4.8..15 = 10.2 wide.
  assert.equal(white.widthInches, 10.2);
  const red = usage.find((item) => item.color === "#dc2626");
  assert.deepEqual([red.widthInches, red.heightInches], [9, 6], "rotated box swaps width and height");
});

test("ruler ticks every quarter inch with inch labels", () => {
  const ticks = rulerTicks(2);
  assert.equal(ticks.length, 9);
  assert.deepEqual(ticks.filter((tick) => tick.label).map((tick) => tick.label), ["1", "2"]);
  assert.equal(ticks[2].kind, "half");
  assert.equal(ticks[1].kind, "minor");
});

test("undo history: commit, checkpoint, undo, redo, limit", () => {
  let history = createHistory(["a"]);
  history = commit(history, ["b"]);
  history = commit(history, ["c"]);
  assert.deepEqual(undo(history).present, ["b"]);
  assert.deepEqual(redo(undo(history)).present, ["c"]);
  assert.equal(undo(createHistory([])).past.length, 0);

  // A drag is one undo step: checkpoint, then many replacePresent calls.
  let drag = checkpoint(history);
  drag = replacePresent(drag, ["c1"]);
  drag = replacePresent(drag, ["c2"]);
  assert.deepEqual(undo(drag).present, ["c"]);

  // New edits clear redo.
  assert.equal(commit(undo(history), ["x"]).future.length, 0);

  let long = createHistory(0);
  for (let i = 1; i <= HISTORY_LIMIT + 20; i += 1) long = commit(long, i);
  assert.equal(long.past.length, HISTORY_LIMIT);
});

test("duplicate gets a new id, unlocks and offsets a quarter inch", () => {
  const copy = duplicateObject({ ...rect, name: "Box", locked: true }, yard, "copy-1");
  assert.equal(copy.id, "copy-1");
  assert.equal(copy.name, "Box copy");
  assert.equal(copy.locked, false);
  assert.equal(copy.x, Number((50 + (0.25 / 24) * 100).toFixed(3)));
});

test("vinyl colors keep the hex values older drafts used", () => {
  for (const hex of ["#f59e0b", "#ffffff", "#111827", "#1d4ed8", "#dc2626"]) {
    assert.ok(VINYL_COLORS.some((color) => color.value === hex), hex);
  }
});

test("history panel jumps to any step and back", () => {
  let history = createHistory("a");
  history = commit(history, "b");
  history = commit(history, "c");
  history = commit(history, "d");
  const back = goToStep(history, 1);
  assert.equal(back.present, "b");
  assert.deepEqual(back.future, ["c", "d"]);
  assert.equal(goToStep(back, 3).present, "d");
  assert.equal(goToStep(back, 99).present, "d");
  assert.equal(goToStep(history, 0).present, "a");
});
