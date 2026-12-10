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

// Break and join ------------------------------------------------------------------

/** Join tolerance: ends closer than this (0.05 in) are merged into one node. */
export const JOIN_TOLERANCE_UNITS = 0.05 * UNITS_PER_INCH;

function reverseSubpath(subpath) {
  return { ...subpath, nodes: [...subpath.nodes].reverse().map((n) => ({ ...n, in: n.out, out: n.in })) };
}

/**
 * Breaks a path at a node. A closed shape opens there (the node becomes both
 * ends); an open line splits into two lines. Returns the new object.
 */
export function breakAtNode(object, ref) {
  const subpath = object.subpaths[ref.subpath];
  if (!subpath) throw new Error("No such node");
  const nodes = subpath.nodes;
  const i = ref.index;
  let replacement;
  if (subpath.closed) {
    const ordered = [...nodes.slice(i), ...nodes.slice(0, i)].map((n) => ({ ...n }));
    const start = { ...ordered[0], in: null, smooth: false };
    const end = { ...nodes[i], out: null, smooth: false };
    replacement = [{ closed: false, nodes: [start, ...ordered.slice(1), end] }];
  } else {
    if (i <= 0 || i >= nodes.length - 1) throw new Error("That node is already an end of the line");
    replacement = [
      { closed: false, nodes: [...nodes.slice(0, i), { ...nodes[i], out: null, smooth: false }] },
      { closed: false, nodes: [{ ...nodes[i], in: null, smooth: false }, ...nodes.slice(i + 1)] },
    ];
  }
  const subpaths = [...object.subpaths];
  subpaths.splice(ref.subpath, 1, ...replacement);
  return { ...object, subpaths };
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum / 2);
}

/**
 * Splits a path into separate objects, one per piece. Holes stay with the
 * shape around them (the inside of an O stays part of the O); open lines
 * become their own objects. Rotation and color are kept.
 */
export function breakApart(object, product) {
  const closed = [];
  const open = [];
  object.subpaths.forEach((subpath, index) => {
    if (subpath.closed && subpath.nodes.length >= 3) {
      const points = flattenSubpath(subpath);
      closed.push({ index, points, area: polygonArea(points) });
    } else if (subpath.nodes.length >= 2) {
      open.push(index);
    }
  });
  // Depth = how many other closed subpaths contain this one. Even depth is a
  // piece, odd depth is a hole in the smallest piece around it.
  const containers = closed.map((item) => closed.filter((other) => other !== item && other.area > item.area && pointInPolygon(item.points[0], other.points)));
  const groups = new Map();
  closed.forEach((item, i) => {
    if (containers[i].length % 2 === 0) groups.set(item.index, [item.index]);
  });
  closed.forEach((item, i) => {
    if (containers[i].length % 2 === 1) {
      const parent = containers[i].filter((other) => groups.has(other.index)).sort((a, b) => a.area - b.area)[0];
      if (parent) groups.get(parent.index).push(item.index);
      else groups.set(item.index, [item.index]);
    }
  });
  open.forEach((index) => groups.set(index, [index]));
  const pieces = [...groups.entries()].sort(([a], [b]) => a - b).map(([, indexes]) => indexes.sort((a, b) => a - b).map((i) => object.subpaths[i]));
  return pieces.map((subpaths, i) => normalizePath({ ...object, name: `${object.name} ${i + 1}`, subpaths }, product));
}

/**
 * Puts several objects into one path object without changing their shapes
 * (unlike weld, overlaps and holes are kept as they are). Text needs `fonts`.
 * The result takes the bottom object's color and name.
 */
export function combinePaths(objects, product, fonts = {}) {
  if (objects.length < 2) throw new Error("Select at least two objects");
  const subpaths = objects.flatMap((object) => objectToSubpaths(object, product, fonts));
  const bottom = objects[0];
  return pathObjectFromAbsolute(subpaths, product, { name: `${bottom.name} (combined)`, color: bottom.color, visible: true });
}

function joinNodes(a, b) {
  return { ...a, in: a.in, out: b.out, smooth: false };
}

/**
 * Joins open line ends. With one open line, closes it. With several, joins the
 * two closest ends of different lines. Ends closer than JOIN_TOLERANCE_UNITS
 * become one node; farther ends get a straight segment between them.
 */
export function joinEnds(object) {
  const openIndexes = object.subpaths.map((subpath, index) => (!subpath.closed && subpath.nodes.length >= 2 ? index : -1)).filter((index) => index >= 0);
  if (!openIndexes.length) throw new Error("There are no open line ends to join");
  const subpaths = [...object.subpaths];

  if (openIndexes.length === 1) {
    const index = openIndexes[0];
    const nodes = subpaths[index].nodes.map((n) => ({ ...n }));
    if (nodes.length < 3 && Math.hypot(nodes[0].x - nodes[1].x, nodes[0].y - nodes[1].y) > JOIN_TOLERANCE_UNITS) {
      throw new Error("A two-point line cannot be closed into a shape");
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= JOIN_TOLERANCE_UNITS) {
      nodes[0] = { ...first, in: last.in, smooth: false };
      nodes.pop();
    }
    if (nodes.length < 3) throw new Error("Too few points to close into a shape");
    subpaths[index] = { closed: true, nodes };
    return { ...object, subpaths };
  }

  const ends = openIndexes.flatMap((index) => {
    const nodes = subpaths[index].nodes;
    return [{ index, at: "start", p: nodes[0] }, { index, at: "end", p: nodes[nodes.length - 1] }];
  });
  let best = null;
  for (let i = 0; i < ends.length; i += 1) {
    for (let j = 0; j < ends.length; j += 1) {
      if (ends[i].index === ends[j].index) continue;
      const distance = Math.hypot(ends[i].p.x - ends[j].p.x, ends[i].p.y - ends[j].p.y);
      if (!best || distance < best.distance) best = { a: ends[i], b: ends[j], distance };
    }
  }
  // Orient A to finish at the joining end and B to start at it.
  const a = best.a.at === "end" ? subpaths[best.a.index] : reverseSubpath(subpaths[best.a.index]);
  const b = best.b.at === "start" ? subpaths[best.b.index] : reverseSubpath(subpaths[best.b.index]);
  const merged = best.distance <= JOIN_TOLERANCE_UNITS
    ? [...a.nodes.slice(0, -1), joinNodes(a.nodes[a.nodes.length - 1], b.nodes[0]), ...b.nodes.slice(1)]
    : [...a.nodes, ...b.nodes];
  subpaths[best.a.index] = { closed: false, nodes: merged };
  subpaths.splice(best.b.index, 1);
  return { ...object, subpaths };
}
