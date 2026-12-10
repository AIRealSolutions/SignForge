// Vector paths for the Design Studio (phase D2): pen paths, node editing,
// converting objects to curves, and weld / cut-out (Boolean operations).
//
// A path object looks like the other objects (x, y, width, height in percent,
// rotation, color, visible) plus `subpaths`:
//   [{ closed: true, nodes: [{ x, y, in: {x,y}|null, out: {x,y}|null, smooth }] }]
// Node coordinates are in SVG units (40 per inch), relative to the object's
// center and before rotation. Segment a→b is a cubic Bézier with control
// points a.out and b.in (a missing handle means the node itself, i.e. a line).

import polygonClipping from "polygon-clipping";
import { UNITS_PER_INCH, boxUnits, rotatePoint, signUnits } from "./studio.js";

const round = (value) => Number(value.toFixed(3));
// Positions in percent keep more digits so nodes land within 0.0001 in of where they were drawn.
const pct = (value) => Number(value.toFixed(6));
const pt = (x, y) => ({ x, y });
const add = (a, b) => pt(a.x + b.x, a.y + b.y);
const sub = (a, b) => pt(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => pt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);

export function node(x, y, handles = {}) {
  return { x, y, in: handles.in || null, out: handles.out || null, smooth: Boolean(handles.smooth) };
}

function mapNode(n, fn) {
  return { ...n, ...fn(n), in: n.in ? fn(n.in) : null, out: n.out ? fn(n.out) : null };
}

export function mapSubpaths(subpaths, fn) {
  return subpaths.map((subpath) => ({ ...subpath, nodes: subpath.nodes.map((n) => mapNode(n, (p) => fn(pt(p.x, p.y)))) }));
}

/** Pairs of consecutive nodes that make up a subpath's segments. */
function segments(subpath) {
  const { nodes, closed } = subpath;
  const list = [];
  for (let i = 0; i < nodes.length - 1; i += 1) list.push([nodes[i], nodes[i + 1], i]);
  if (closed && nodes.length > 1) list.push([nodes[nodes.length - 1], nodes[0], nodes.length - 1]);
  return list;
}

const isLine = (a, b) => !a.out && !b.in;

/** SVG path data. */
export function subpathsToD(subpaths) {
  const f = (p) => `${round(p.x)} ${round(p.y)}`;
  return subpaths.filter((s) => s.nodes.length).map((subpath) => {
    let d = `M${f(subpath.nodes[0])}`;
    const list = segments(subpath);
    list.forEach(([a, b], i) => {
      const closing = subpath.closed && i === list.length - 1;
      if (isLine(a, b)) {
        if (!closing) d += ` L${f(b)}`; // Z draws the closing line
      } else {
        d += ` C${f(a.out || a)} ${f(b.in || b)} ${f(b)}`;
      }
    });
    return subpath.closed ? `${d} Z` : d;
  }).join(" ");
}

function cubicAt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return pt(
    u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  );
}

/** Points along a subpath. Curves get more points the longer they are (about every 0.05 in). */
export function flattenSubpath(subpath) {
  const points = subpath.nodes.length ? [pt(subpath.nodes[0].x, subpath.nodes[0].y)] : [];
  for (const [a, b] of segments(subpath)) {
    if (isLine(a, b)) {
      points.push(pt(b.x, b.y));
      continue;
    }
    const c1 = a.out || a;
    const c2 = b.in || b;
    const hull = Math.hypot(c1.x - a.x, c1.y - a.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(b.x - c2.x, b.y - c2.y);
    const steps = Math.min(64, Math.max(4, Math.ceil(hull / 2)));
    for (let i = 1; i <= steps; i += 1) points.push(cubicAt(a, c1, c2, b, i / steps));
  }
  if (subpath.closed && points.length > 1) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) points.pop();
  }
  return points;
}

export function boundsOf(subpaths) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const subpath of subpaths) {
    for (const p of flattenSubpath(subpath)) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/**
 * Builds a path object from subpaths in absolute sign units (no rotation).
 * The object is centered on its bounding box.
 */
export function pathObjectFromAbsolute(subpaths, product, base = {}) {
  const { W, H } = signUnits(product);
  const box = boundsOf(subpaths) || { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const center = pt((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
  return {
    type: "path",
    rotation: 0,
    visible: true,
    color: "#ffffff",
    name: "Path",
    ...base,
    x: pct((center.x / W) * 100),
    y: pct((center.y / H) * 100),
    width: pct(((box.maxX - box.minX) / W) * 100),
    height: pct(((box.maxY - box.minY) / H) * 100),
    subpaths: mapSubpaths(subpaths, (p) => pt(round(p.x - center.x), round(p.y - center.y))),
  };
}

/** Absolute sign-unit subpaths of a path object, with its rotation applied. */
export function pathAbsolute(object, product) {
  const { W, H } = signUnits(product);
  const center = pt((object.x / 100) * W, (object.y / 100) * H);
  return mapSubpaths(object.subpaths, (p) => add(center, rotatePoint(p.x, p.y, object.rotation)));
}

/**
 * Re-centers a path object after its nodes changed, keeping it where it is
 * on the sign (rotation included) and updating width and height.
 */
export function normalizePath(object, product) {
  const { W, H } = signUnits(product);
  const box = boundsOf(object.subpaths);
  if (!box) return object;
  const localCenter = pt((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
  const shift = rotatePoint(localCenter.x, localCenter.y, object.rotation);
  return {
    ...object,
    x: pct(object.x + (shift.x / W) * 100),
    y: pct(object.y + (shift.y / H) * 100),
    width: pct(((box.maxX - box.minX) / W) * 100),
    height: pct(((box.maxY - box.minY) / H) * 100),
    subpaths: mapSubpaths(object.subpaths, (p) => pt(round(p.x - localCenter.x), round(p.y - localCenter.y))),
  };
}

/** Scales a path's nodes to a new width/height (percent), from a resize handle. */
export function scalePath(object, patch) {
  const sx = object.width > 1e-6 ? patch.width / object.width : 1;
  const sy = object.height > 1e-6 ? patch.height / object.height : 1;
  return {
    ...object,
    width: object.width > 1e-6 ? patch.width : object.width,
    height: object.height > 1e-6 ? patch.height : object.height,
    subpaths: mapSubpaths(object.subpaths, (p) => pt(round(p.x * sx), round(p.y * sy))),
  };
}

// Node editing ---------------------------------------------------------------

function updateSubpath(object, index, fn) {
  return { ...object, subpaths: object.subpaths.map((subpath, i) => i === index ? fn(subpath) : subpath) };
}

/** Moves a node (and its handles) to a local point. */
export function moveNode(object, ref, to) {
  return updateSubpath(object, ref.subpath, (subpath) => ({
    ...subpath,
    nodes: subpath.nodes.map((n, i) => {
      if (i !== ref.index) return n;
      const delta = sub(to, n);
      return { ...n, x: round(to.x), y: round(to.y), in: n.in ? add(n.in, delta) : null, out: n.out ? add(n.out, delta) : null };
    }),
  }));
}

/** Moves one handle. A smooth node keeps its other handle opposite, at its own length. */
export function moveHandle(object, ref, which, to) {
  const other = which === "in" ? "out" : "in";
  return updateSubpath(object, ref.subpath, (subpath) => ({
    ...subpath,
    nodes: subpath.nodes.map((n, i) => {
      if (i !== ref.index) return n;
      const next = { ...n, [which]: pt(round(to.x), round(to.y)) };
      if (n.smooth && n[other]) {
        const length = Math.hypot(n[other].x - n.x, n[other].y - n.y);
        const dir = sub(n, to);
        const size = Math.hypot(dir.x, dir.y);
        if (size > 1e-9) next[other] = pt(round(n.x + (dir.x / size) * length), round(n.y + (dir.y / size) * length));
      }
      return next;
    }),
  }));
}

/**
 * Corner ↔ smooth. Making a node smooth gives it handles along the line
 * between its neighbours, a third of the way to each.
 */
export function toggleSmooth(object, ref) {
  return updateSubpath(object, ref.subpath, (subpath) => {
    const count = subpath.nodes.length;
    return {
      ...subpath,
      nodes: subpath.nodes.map((n, i) => {
        if (i !== ref.index) return n;
        if (n.smooth) return { ...n, smooth: false, in: null, out: null };
        const prev = subpath.nodes[(i - 1 + count) % count];
        const next = subpath.nodes[(i + 1) % count];
        const hasPrev = subpath.closed || i > 0;
        const hasNext = subpath.closed || i < count - 1;
        const a = hasPrev ? prev : n;
        const b = hasNext ? next : n;
        const dir = sub(b, a);
        const size = Math.hypot(dir.x, dir.y) || 1;
        const unit = pt(dir.x / size, dir.y / size);
        const lenIn = hasPrev ? Math.hypot(prev.x - n.x, prev.y - n.y) / 3 : 0;
        const lenOut = hasNext ? Math.hypot(next.x - n.x, next.y - n.y) / 3 : 0;
        return {
          ...n,
          smooth: true,
          in: hasPrev ? pt(round(n.x - unit.x * lenIn), round(n.y - unit.y * lenIn)) : null,
          out: hasNext ? pt(round(n.x + unit.x * lenOut), round(n.y + unit.y * lenOut)) : null,
        };
      }),
    };
  });
}

/** Adds a node halfway along the segment that starts at `ref` (the curve shape is kept). */
export function insertNodeAfter(object, ref) {
  return updateSubpath(object, ref.subpath, (subpath) => {
    const list = segments(subpath);
    const segment = list.find(([, , i]) => i === ref.index);
    if (!segment) return subpath;
    const [a, b] = segment;
    const nodes = subpath.nodes.map((n) => ({ ...n }));
    const ia = ref.index;
    const ib = (ref.index + 1) % nodes.length;
    let middle;
    if (isLine(a, b)) {
      middle = node(round((a.x + b.x) / 2), round((a.y + b.y) / 2));
    } else {
      // de Casteljau split at t = 0.5
      const p1 = a.out || a;
      const p2 = b.in || b;
      const q0 = lerp(a, p1, 0.5); const q1 = lerp(p1, p2, 0.5); const q2 = lerp(p2, b, 0.5);
      const r0 = lerp(q0, q1, 0.5); const r1 = lerp(q1, q2, 0.5);
      const s = lerp(r0, r1, 0.5);
      nodes[ia].out = a.out ? q0 : null;
      nodes[ib].in = b.in ? q2 : null;
      middle = node(round(s.x), round(s.y), { in: r0, out: r1, smooth: true });
    }
    nodes.splice(ia + 1, 0, middle);
    return { ...subpath, nodes };
  });
}

/** Removes a node. A subpath left with too few nodes is removed; null if nothing is left. */
export function deleteNode(object, ref) {
  const subpaths = object.subpaths
    .map((subpath, i) => i === ref.subpath ? { ...subpath, nodes: subpath.nodes.filter((_, j) => j !== ref.index) } : subpath)
    .filter((subpath) => subpath.nodes.length >= (subpath.closed ? 3 : 2));
  return subpaths.length ? { ...object, subpaths } : null;
}

// Converting objects to geometry ---------------------------------------------------

function rectNodes(box, rotation, shape) {
  const { cx, cy, w, h } = box;
  const raw = shape === "arrow"
    ? [[cx - w / 2, cy - h / 4], [cx + w / 8, cy - h / 4], [cx + w / 8, cy - h / 2], [cx + w / 2, cy], [cx + w / 8, cy + h / 2], [cx + w / 8, cy + h / 4], [cx - w / 2, cy + h / 4]]
    : [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  return raw.map(([x, y]) => {
    const p = rotatePoint(x - cx, y - cy, rotation);
    return node(cx + p.x, cy + p.y);
  });
}

/** Text outline as subpaths (absolute units). `font` is an opentype.js Font. */
function textSubpaths(object, product, font) {
  const { W, H } = signUnits(product);
  const cx = (object.x / 100) * W;
  const cy = (object.y / 100) * H;
  const glyphs = font.getPath(object.text, 0, 0, object.fontSize);
  const box = glyphs.getBoundingBox();
  if (!Number.isFinite(box.x1) || box.x2 <= box.x1) return [];
  const dx = cx - (box.x1 + box.x2) / 2;
  const dy = cy - (box.y1 + box.y2) / 2;
  const place = (x, y) => {
    const p = rotatePoint(x + dx - cx, y + dy - cy, object.rotation);
    return pt(cx + p.x, cy + p.y);
  };
  const subpaths = [];
  let current = null;
  let last = null;
  const close = () => {
    if (current && current.nodes.length > 1) {
      const first = current.nodes[0];
      const end = current.nodes[current.nodes.length - 1];
      // Glyph contours usually end on their start point; merge the two nodes.
      if (Math.hypot(first.x - end.x, first.y - end.y) < 1e-6) {
        first.in = end.in;
        current.nodes.pop();
      }
      subpaths.push(current);
    }
    current = null;
  };
  for (const c of glyphs.commands) {
    if (c.type === "M") {
      close();
      last = place(c.x, c.y);
      current = { closed: true, nodes: [node(last.x, last.y)] };
    } else if (c.type === "L") {
      last = place(c.x, c.y);
      current.nodes.push(node(last.x, last.y));
    } else if (c.type === "C" || c.type === "Q") {
      const end = place(c.x, c.y);
      let c1; let c2;
      if (c.type === "C") {
        c1 = place(c.x1, c.y1);
        c2 = place(c.x2, c.y2);
      } else {
        // Quadratic to cubic.
        const q = place(c.x1, c.y1);
        c1 = pt(last.x + (2 / 3) * (q.x - last.x), last.y + (2 / 3) * (q.y - last.y));
        c2 = pt(end.x + (2 / 3) * (q.x - end.x), end.y + (2 / 3) * (q.y - end.y));
      }
      current.nodes[current.nodes.length - 1].out = c1;
      current.nodes.push(node(end.x, end.y, { in: c2 }));
      last = end;
    } else if (c.type === "Z") {
      close();
    }
  }
  close();
  return subpaths;
}

/**
 * Any object as absolute subpaths, rotation applied.
 * Text needs `fonts` (fontFamily → opentype.js Font).
 */
export function objectToSubpaths(object, product, fonts = {}) {
  if (object.type === "path") return pathAbsolute(object, product);
  if (object.type === "text") {
    const font = fonts[object.fontFamily];
    if (!font) throw new Error(`Font not loaded: ${object.fontFamily}`);
    return textSubpaths(object, product, font);
  }
  return [{ closed: true, nodes: rectNodes(boxUnits(object, product), object.rotation, object.shape) }];
}

/** Converts text or a shape into an editable path object (same id, name and color). */
export function convertToPath(object, product, fonts) {
  const subpaths = objectToSubpaths(object, product, fonts);
  if (!subpaths.length) throw new Error("Nothing to convert");
  const { id, name, color, visible, locked } = object;
  return pathObjectFromAbsolute(subpaths, product, { id, name: `${name} (curves)`, color, visible, locked: Boolean(locked) });
}

// Weld and cut-out -------------------------------------------------------------

function ringOf(subpath) {
  const points = flattenSubpath(subpath).map((p) => [p.x, p.y]);
  if (points.length) points.push(points[0]);
  return points;
}

/**
 * An object's filled area as a polygon-clipping MultiPolygon. Its rings are
 * combined even-odd, so letter counters (the inside of an O) stay holes.
 * Open subpaths have no area and are skipped.
 */
export function objectArea(object, product, fonts) {
  const rings = objectToSubpaths(object, product, fonts).filter((s) => s.closed && s.nodes.length >= 3).map(ringOf);
  if (!rings.length) return [];
  return polygonClipping.xor(...rings.map((ring) => [[ring]]));
}

function areaToSubpaths(multiPolygon) {
  const subpaths = [];
  for (const polygon of multiPolygon) {
    for (const ring of polygon) {
      const points = ring.slice(0, -1);
      if (points.length >= 3) subpaths.push({ closed: true, nodes: points.map(([x, y]) => node(round(x), round(y))) });
    }
  }
  return subpaths;
}

/**
 * Boolean operation on objects, in drawing order (first = bottom).
 *   weld:      everything joined into one shape
 *   cutout:    the bottom object with the others cut out of it
 *   intersect: only where all of them overlap
 * Returns a new path object in the bottom object's color, or null if nothing is left.
 */
export function booleanObjects(objects, operation, product, fonts = {}) {
  if (objects.length < 2) throw new Error("Select at least two objects");
  const areas = objects.map((object) => objectArea(object, product, fonts));
  let result;
  if (operation === "weld") result = polygonClipping.union(...areas);
  else if (operation === "cutout") result = polygonClipping.difference(areas[0], ...areas.slice(1));
  else if (operation === "intersect") result = polygonClipping.intersection(...areas);
  else throw new Error(`Unknown operation: ${operation}`);
  const subpaths = areaToSubpaths(result);
  if (!subpaths.length) return null;
  const bottom = objects[0];
  const label = { weld: "Welded", cutout: "Cut out", intersect: "Overlap" }[operation];
  return pathObjectFromAbsolute(subpaths, product, { name: `${label} shape`, color: bottom.color, visible: true });
}

export const PEN_CLOSE_PIXELS = 8;
export { UNITS_PER_INCH };
