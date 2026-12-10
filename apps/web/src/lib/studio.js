// Pure geometry and editing helpers for the Design Studio.
//
// Objects keep the original model (x, y, width, height in percent of the sign,
// rotation in degrees, fontSize in SVG units) so saved drafts and the production
// export keep working. These helpers convert to SVG units (40 per inch) for
// on-screen editing, which makes the preview the same size as the cut.

import { UNITS_PER_INCH } from "./units.js";

export { UNITS_PER_INCH };

/** Generic vinyl color names. Hex values match the existing drafts where they overlap. */
export const VINYL_COLORS = [
  { name: "White", value: "#ffffff" },
  { name: "Black", value: "#111827" },
  { name: "Safety Orange", value: "#f59e0b" },
  { name: "Red", value: "#dc2626" },
  { name: "Yellow", value: "#facc15" },
  { name: "Royal Blue", value: "#1d4ed8" },
  { name: "Navy", value: "#1e3a5f" },
  { name: "Green", value: "#15803d" },
  { name: "Brown", value: "#78350f" },
  { name: "Silver", value: "#9ca3af" },
  { name: "Gold", value: "#b8860b" },
];

/** Sign blank (substrate) colors. Only used for the preview, never cut. */
export const SUBSTRATES = [
  { name: "Black coroplast", value: "#111827" },
  { name: "White coroplast", value: "#f8fafc" },
  { name: "Yellow coroplast", value: "#facc15" },
  { name: "Red coroplast", value: "#b91c1c" },
  { name: "Blue coroplast", value: "#1e40af" },
  { name: "Aluminum", value: "#cbd5e1" },
];

export const SNAP_INCHES = 0.25;
export const NUDGE_INCHES = 0.125;
export const BIG_NUDGE_INCHES = 1;
export const MIN_INCHES = 0.25;
export const HISTORY_LIMIT = 100;

const round = (value, places = 3) => Number(value.toFixed(places));
export const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export function signUnits(product) {
  return { W: product.width * UNITS_PER_INCH, H: product.height * UNITS_PER_INCH };
}

/**
 * Object box in SVG units. For text, pass the measured outline size
 * (`measured`, in units) because a text box's width/height fields are not used.
 */
export function boxUnits(object, product, measured) {
  const { W, H } = signUnits(product);
  const size = object.type === "text" && measured ? measured : { w: (object.width / 100) * W, h: (object.height / 100) * H };
  return { cx: (object.x / 100) * W, cy: (object.y / 100) * H, w: size.w, h: size.h };
}

export function rotatePoint(x, y, degrees) {
  const r = ((degrees || 0) * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

export function snapValue(value, step) {
  return Math.round(value / step) * step;
}

/**
 * New position for a dragged object. `center` is the wanted center in units.
 * Snaps to the quarter-inch grid when `snap` is on, and always snaps to the
 * sign's center lines when within a quarter inch. Returns the patch and which
 * center guides to show.
 */
export function movePatch(product, center, { snap = true } = {}) {
  const { W, H } = signUnits(product);
  const step = SNAP_INCHES * UNITS_PER_INCH;
  let cx = clamp(center.x, 0, W);
  let cy = clamp(center.y, 0, H);
  if (snap) {
    cx = snapValue(cx, step);
    cy = snapValue(cy, step);
  }
  const guides = { vertical: false, horizontal: false };
  if (Math.abs(cx - W / 2) <= step) {
    cx = W / 2;
    guides.vertical = true;
  }
  if (Math.abs(cy - H / 2) <= step) {
    cy = H / 2;
    guides.horizontal = true;
  }
  return { patch: { x: round((cx / W) * 100), y: round((cy / H) * 100) }, guides };
}

/** Arrow-key nudge in inches. */
export function nudgePatch(object, product, dxInches, dyInches) {
  return {
    x: round(clamp(object.x + (dxInches / product.width) * 100, 0, 100)),
    y: round(clamp(object.y + (dyInches / product.height) * 100, 0, 100)),
  };
}

/**
 * Align an object to the sign. `box` is its size in units (from boxUnits),
 * rotation is ignored for the edges (as most sign software does for quick align).
 */
export function alignPatch(how, box, product) {
  const { W, H } = signUnits(product);
  const halfW = (box.w / 2 / W) * 100;
  const halfH = (box.h / 2 / H) * 100;
  switch (how) {
    case "left": return { x: round(halfW) };
    case "center": return { x: 50 };
    case "right": return { x: round(100 - halfW) };
    case "top": return { y: round(halfH) };
    case "middle": return { y: 50 };
    case "bottom": return { y: round(100 - halfH) };
    default: throw new Error(`Unknown alignment: ${how}`);
  }
}

/** Layer order: later in the array is drawn on top. */
export function reorder(objects, id, how) {
  const index = objects.findIndex((object) => object.id === id);
  if (index < 0) return objects;
  const next = [...objects];
  const [item] = next.splice(index, 1);
  const target = {
    forward: Math.min(index + 1, objects.length - 1),
    backward: Math.max(index - 1, 0),
    front: objects.length - 1,
    back: 0,
  }[how];
  if (target === undefined) throw new Error(`Unknown order: ${how}`);
  next.splice(target, 0, item);
  return next;
}

/**
 * Resize a shape from a corner handle, keeping its center fixed.
 * `pointer` is in sign units; rotation is respected.
 */
export function resizeShapePatch(object, product, pointer, { keepAspect = false } = {}) {
  const { W, H } = signUnits(product);
  const box = boxUnits(object, product);
  const local = rotatePoint(pointer.x - box.cx, pointer.y - box.cy, -(object.rotation || 0));
  const min = MIN_INCHES * UNITS_PER_INCH;
  let w = Math.max(2 * Math.abs(local.x), min);
  let h = Math.max(2 * Math.abs(local.y), min);
  if (keepAspect && box.w > 0 && box.h > 0) {
    const scale = Math.max(w / box.w, h / box.h);
    w = box.w * scale;
    h = box.h * scale;
  }
  return { width: round(clamp((w / W) * 100, 0.1, 200)), height: round(clamp((h / H) * 100, 0.1, 200)) };
}

/** Text is resized by scaling its font size with the handle's distance from the center. */
export function scaleFontSize(startFontSize, startDistance, distance) {
  if (!(startDistance > 0)) return startFontSize;
  return clamp(Math.round(startFontSize * (distance / startDistance)), 4, 2000);
}

/** Rotation from the rotate handle (which sits above the object). Hold Shift to snap to 15°. */
export function rotationFromPointer(center, pointer, { snapDegrees = 0 } = {}) {
  let degrees = (Math.atan2(pointer.x - center.x, -(pointer.y - center.y)) * 180) / Math.PI;
  if (snapDegrees) degrees = snapValue(degrees, snapDegrees);
  if (degrees > 180) degrees -= 360;
  if (degrees <= -180) degrees += 360;
  return round(degrees, 1) || 0;
}

/** Corners of a rotated box, in units. */
export function boxCorners(box, rotation) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const p = rotatePoint((sx * box.w) / 2, (sy * box.h) / 2, rotation);
    return { x: box.cx + p.x, y: box.cy + p.y };
  });
}

/**
 * Per vinyl color: object count and the bounding size in inches (before weed
 * border). It is an estimate from object boxes, good for checking roll width
 * and pricing, not an exact outline measurement.
 */
export function colorUsage(objects, product, measured = {}) {
  const groups = new Map();
  for (const object of objects) {
    if (!object.visible) continue;
    const box = boxUnits(object, product, measured[object.id]);
    const corners = boxCorners(box, object.rotation);
    const group = groups.get(object.color) || { color: object.color, count: 0, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    group.count += 1;
    for (const p of corners) {
      group.minX = Math.min(group.minX, p.x);
      group.minY = Math.min(group.minY, p.y);
      group.maxX = Math.max(group.maxX, p.x);
      group.maxY = Math.max(group.maxY, p.y);
    }
    groups.set(object.color, group);
  }
  return [...groups.values()].map((group) => ({
    color: group.color,
    count: group.count,
    widthInches: round((group.maxX - group.minX) / UNITS_PER_INCH, 2),
    heightInches: round((group.maxY - group.minY) / UNITS_PER_INCH, 2),
  }));
}

/** Inch ruler ticks for a length in inches. Major every inch, minor every quarter. */
export function rulerTicks(lengthInches) {
  const ticks = [];
  for (let quarter = 0; quarter <= Math.round(lengthInches * 4); quarter += 1) {
    const inches = quarter / 4;
    const kind = quarter % 4 === 0 ? "major" : quarter % 2 === 0 ? "half" : "minor";
    ticks.push({ inches, kind, label: kind === "major" && inches > 0 ? String(inches) : null });
  }
  return ticks;
}

// Undo history -------------------------------------------------------------

export function createHistory(present) {
  return { past: [], present, future: [] };
}

/** Records the current state as an undo step and moves to `next`. */
export function commit(history, next) {
  if (next === history.present) return history;
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [] };
}

/** Changes the present without an undo step (used while dragging after a checkpoint). */
export function replacePresent(history, next) {
  return { ...history, present: next };
}

export function undo(history) {
  if (!history.past.length) return history;
  return { past: history.past.slice(0, -1), present: history.past[history.past.length - 1], future: [history.present, ...history.future] };
}

export function redo(history) {
  if (!history.future.length) return history;
  return { past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1) };
}

/** Makes a copy with a fresh id, offset by a quarter inch. */
export function duplicateObject(object, product, id) {
  return {
    ...object,
    id,
    name: `${object.name} copy`,
    locked: false,
    ...nudgePatch(object, product, SNAP_INCHES, SNAP_INCHES),
  };
}

/** Saves the present as an undo step without changing it (start of a drag). */
export function checkpoint(history) {
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: history.present, future: [] };
}

/** Moves through undo history to step `index` (0 = oldest kept step). */
export function goToStep(history, index) {
  let next = history;
  while (next.past.length > index && next.past.length) next = undo(next);
  while (next.past.length < index && next.future.length) next = redo(next);
  return next;
}
