// Contour (outline) and shadow for the Design Studio (phase D3).
//
// Both start from the filled area of the chosen objects (objectArea in
// paths.js, so letter counters stay holes) and produce a new path object that
// sits behind the originals, usually in a second vinyl color.
//
// Geometry uses clipper-lib (Boost Software License) on integer coordinates:
// sign units × SCALE, so the precision is 1/4000 in.

import ClipperLib from "clipper-lib";
import { UNITS_PER_INCH } from "./units.js";
import { node, objectArea, pathObjectFromAbsolute } from "./paths.js";

const SCALE = 100;
const ARC_TOLERANCE = 0.002 * UNITS_PER_INCH * SCALE; // round corners within 0.002 in
const MITER_LIMIT = 3;

export const JOIN_STYLES = {
  round: ClipperLib.JoinType.jtRound,
  square: ClipperLib.JoinType.jtSquare,
  miter: ClipperLib.JoinType.jtMiter,
};

/** polygon-clipping MultiPolygon → clipper Paths (integers). */
function toClipper(multiPolygon) {
  const paths = [];
  for (const polygon of multiPolygon) {
    for (const ring of polygon) {
      const points = ring.slice(0, -1).map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
      if (points.length >= 3) paths.push(points);
    }
  }
  return paths;
}

function toSubpaths(paths) {
  return paths
    .filter((path) => path.length >= 3)
    .map((path) => ({ closed: true, nodes: path.map((p) => node(Number((p.X / SCALE).toFixed(3)), Number((p.Y / SCALE).toFixed(3)))) }));
}

function clip(type, subject, clipPaths = [], fill = ClipperLib.PolyFillType.pftNonZero) {
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  if (clipPaths.length) clipper.AddPaths(clipPaths, ClipperLib.PolyType.ptClip, true);
  const solution = new ClipperLib.Paths();
  clipper.Execute(type, solution, fill, fill);
  return solution;
}

/** The combined filled area of several objects, as clean clipper paths. */
export function combinedArea(objects, product, fonts) {
  const rings = objects.flatMap((object) => toClipper(objectArea(object, product, fonts)));
  // objectArea already resolved holes per object, with correct ring directions,
  // so a non-zero union joins the objects without filling their holes.
  return clip(ClipperLib.ClipType.ctUnion, rings);
}

function offset(paths, distanceUnits, join) {
  const offsetter = new ClipperLib.ClipperOffset(MITER_LIMIT, ARC_TOLERANCE);
  offsetter.AddPaths(paths, JOIN_STYLES[join] ?? JOIN_STYLES.round, ClipperLib.EndType.etClosedPolygon);
  const solution = new ClipperLib.Paths();
  offsetter.Execute(solution, distanceUnits * SCALE);
  return solution;
}

function translate(paths, dx, dy) {
  return paths.map((path) => path.map((p) => ({ X: p.X + Math.round(dx * SCALE), Y: p.Y + Math.round(dy * SCALE) })));
}

/**
 * Contour around (or inside) objects.
 *   distanceInches  > 0; how far the contour line sits from the artwork
 *   direction       "outside" (outline/border) or "inside" (inline)
 *   join            "round" | "square" | "miter" corners
 *   knockout        outside: leave the artwork's own area out, so the
 *                   outline color is a band and does not sit under the
 *                   letters. Inside: keep only the band inside the edge.
 * Returns a path object (no id) or null when nothing is left.
 */
export function contourObjects(objects, product, fonts, { distanceInches, direction = "outside", join = "round", knockout = false, color, name } = {}) {
  if (!objects.length) throw new Error("Select an object first");
  if (!(distanceInches > 0)) throw new Error("The contour distance must be more than 0");
  const area = combinedArea(objects, product, fonts);
  if (!area.length) throw new Error("Those objects have no filled area to outline");
  const distance = distanceInches * UNITS_PER_INCH;
  let result = offset(area, direction === "inside" ? -distance : distance, join);
  if (knockout) {
    result = direction === "inside"
      ? clip(ClipperLib.ClipType.ctDifference, area, result)
      : clip(ClipperLib.ClipType.ctDifference, result, area);
  }
  const subpaths = toSubpaths(result);
  if (!subpaths.length) return null;
  return pathObjectFromAbsolute(subpaths, product, {
    name: name || `${direction === "inside" ? "Inline" : "Outline"} ${distanceInches} in`,
    color: color || objects[0].color,
    visible: true,
  });
}

/** Shadow offset vector in units. Angle 0° points right, 90° straight down (screen coordinates). */
export function shadowVector(distanceInches, angleDegrees) {
  const r = (angleDegrees * Math.PI) / 180;
  const d = distanceInches * UNITS_PER_INCH;
  return { dx: d * Math.cos(r), dy: d * Math.sin(r) };
}

/**
 * Shadow behind objects.
 *   style "drop":  a copy moved by the offset
 *         "block": the artwork extruded along the offset (a solid 3-D look)
 *   knockout       remove the artwork's own area, so the shadow vinyl is only
 *                  where it shows
 *   gapInches      with knockout, leave this much space between letter and shadow
 */
export function shadowObjects(objects, product, fonts, { distanceInches, angleDegrees = 45, style = "drop", knockout = true, gapInches = 0, color, name } = {}) {
  if (!objects.length) throw new Error("Select an object first");
  if (!(distanceInches > 0)) throw new Error("The shadow distance must be more than 0");
  const area = combinedArea(objects, product, fonts);
  if (!area.length) throw new Error("Those objects have no filled area to shadow");
  const { dx, dy } = shadowVector(distanceInches, angleDegrees);
  let shadow;
  if (style === "block") {
    const pattern = [{ X: 0, Y: 0 }, { X: Math.round(dx * SCALE), Y: Math.round(dy * SCALE) }];
    const swept = area.flatMap((path) => ClipperLib.Clipper.MinkowskiSum(pattern, path, true));
    shadow = clip(ClipperLib.ClipType.ctUnion, [...area, ...translate(area, dx, dy), ...swept]);
  } else {
    shadow = translate(area, dx, dy);
  }
  if (knockout) {
    const cutter = gapInches > 0 ? offset(area, gapInches * UNITS_PER_INCH, "round") : area;
    shadow = clip(ClipperLib.ClipType.ctDifference, shadow, cutter);
  }
  const subpaths = toSubpaths(shadow);
  if (!subpaths.length) return null;
  return pathObjectFromAbsolute(subpaths, product, {
    name: name || `${style === "block" ? "Block shadow" : "Drop shadow"} ${distanceInches} in`,
    color: color || "#111827",
    visible: true,
  });
}

/** Area in square inches of a path object's closed outlines (holes subtracted). */
export function pathAreaSquareInches(subpaths) {
  let total = 0;
  for (const subpath of subpaths) {
    if (!subpath.closed) continue;
    const points = subpath.nodes;
    let sum = 0;
    for (let i = 0; i < points.length; i += 1) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      sum += a.x * b.y - b.x * a.y;
    }
    total += sum / 2;
  }
  return Math.abs(total) / (UNITS_PER_INCH * UNITS_PER_INCH);
}
