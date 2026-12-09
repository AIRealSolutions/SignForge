// Shared cut-geometry helpers for the Design Studio export and the Virtual Cutter.
//
// The path-data parser mirrors engine/src/motion.rs so the browser preview and
// the Linux engine read artwork the same way: M L H V C S Q T Z (absolute and
// relative), multiple subpaths, curves flattened into short segments. Arcs and
// transforms are rejected because the engine rejects them.

export const CURVE_SEGMENTS = 16;
const ELLIPSE_SEGMENTS = 72;

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

function tokenize(d) {
  const tokens = [];
  let i = 0;
  while (i < d.length) {
    const c = d[i];
    if (/[\s,]/.test(c)) { i += 1; continue; }
    if (/[a-df-zA-DF-Z]/.test(c)) { tokens.push(c); i += 1; continue; }
    NUMBER.lastIndex = i;
    const match = NUMBER.exec(d);
    if (!match) throw new Error(`Unexpected '${c}' in path data at position ${i}`);
    tokens.push(Number(match[0]));
    i = NUMBER.lastIndex;
  }
  return tokens;
}

/** Parses SVG path data into an array of polylines ([{x, y}, ...]). */
export function parsePathData(d) {
  const tokens = tokenize(d || "");
  const subpaths = [];
  let path = [];
  let cursor = { x: 0, y: 0 };
  let start = cursor;
  let lastControl = null;
  let lastCommand = "";
  let command = null;
  let i = 0;

  const num = () => {
    const value = tokens[i];
    if (typeof value !== "number") throw new Error(`Expected a number in path data after '${command}'`);
    i += 1;
    return value;
  };
  const point = (relative) => {
    const x = num();
    const y = num();
    return relative ? { x: cursor.x + x, y: cursor.y + y } : { x, y };
  };
  const lineTo = (p) => {
    if (!path.length) path.push(cursor);
    path.push(p);
    cursor = p;
  };

  while (i < tokens.length) {
    if (typeof tokens[i] === "string") {
      command = tokens[i];
      i += 1;
    } else if (!command) {
      throw new Error("Path data must start with a command");
    }
    const relative = command === command.toLowerCase();
    const upper = command.toUpperCase();

    switch (upper) {
      case "M": {
        const p = point(relative);
        if (path.length > 1) subpaths.push(path);
        path = [p];
        cursor = p;
        start = p;
        command = relative ? "l" : "L";
        break;
      }
      case "L":
        lineTo(point(relative));
        break;
      case "H": {
        const x = num();
        lineTo({ x: relative ? cursor.x + x : x, y: cursor.y });
        break;
      }
      case "V": {
        const y = num();
        lineTo({ x: cursor.x, y: relative ? cursor.y + y : y });
        break;
      }
      case "C":
      case "S": {
        let c1;
        if (upper === "C") c1 = point(relative);
        else c1 = /[CS]/i.test(lastCommand) && lastControl ? { x: 2 * cursor.x - lastControl.x, y: 2 * cursor.y - lastControl.y } : cursor;
        const c2 = point(relative);
        const end = point(relative);
        if (!path.length) path.push(cursor);
        for (let s = 1; s <= CURVE_SEGMENTS; s += 1) {
          const t = s / CURVE_SEGMENTS;
          const mt = 1 - t;
          path.push({
            x: mt ** 3 * cursor.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t ** 3 * end.x,
            y: mt ** 3 * cursor.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t ** 3 * end.y,
          });
        }
        lastControl = c2;
        cursor = end;
        break;
      }
      case "Q":
      case "T": {
        let c;
        if (upper === "Q") c = point(relative);
        else c = /[QT]/i.test(lastCommand) && lastControl ? { x: 2 * cursor.x - lastControl.x, y: 2 * cursor.y - lastControl.y } : cursor;
        const end = point(relative);
        if (!path.length) path.push(cursor);
        for (let s = 1; s <= CURVE_SEGMENTS; s += 1) {
          const t = s / CURVE_SEGMENTS;
          const mt = 1 - t;
          path.push({
            x: mt * mt * cursor.x + 2 * mt * t * c.x + t * t * end.x,
            y: mt * mt * cursor.y + 2 * mt * t * c.y + t * t * end.y,
          });
        }
        lastControl = c;
        cursor = end;
        break;
      }
      case "A":
        throw new Error("Elliptical arcs (A) are not supported. Convert arcs to curves before export.");
      case "Z":
        if (path.length > 1) {
          if (cursor.x !== start.x || cursor.y !== start.y) path.push(start);
          subpaths.push(path);
        }
        cursor = start;
        path = [start];
        command = null;
        break;
      default:
        throw new Error(`Unknown path command '${command}'`);
    }
    if (!/[CSQT]/.test(upper)) lastControl = null;
    lastCommand = upper;
  }
  if (path.length > 1) subpaths.push(path);
  return subpaths;
}

function numberList(value) {
  return (value || "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
}

function ellipse(cx, cy, rx, ry) {
  return Array.from({ length: ELLIPSE_SEGMENTS + 1 }, (_, i) => {
    const t = (i / ELLIPSE_SEGMENTS) * Math.PI * 2;
    return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
  });
}

/**
 * Extracts cut paths from SVG markup. Needs a DOMParser (browser).
 * Returns { minX, minY, width, height, paths }.
 */
export function parseSvgPaths(svg, DOMParserImpl = globalThis.DOMParser) {
  if (!DOMParserImpl) throw new Error("SVG parsing needs a browser DOMParser");
  const doc = new DOMParserImpl().parseFromString(svg, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Artwork contains invalid SVG markup.");
  const root = doc.documentElement;
  const viewBox = numberList(root.getAttribute("viewBox"));
  if (viewBox.length !== 4 || viewBox[2] <= 0 || viewBox[3] <= 0) {
    throw new Error("SVG must declare a viewBox so its physical scale is known.");
  }
  const [minX, minY, width, height] = viewBox;
  const paths = [];
  const num = (el, name) => Number(el.getAttribute(name) || 0);

  for (const el of root.getElementsByTagName("*")) {
    const tag = el.localName;
    if (el.hasAttribute("transform")) throw new Error(`SVG transforms are not supported (found on <${tag}>).`);
    if (tag === "text" || tag === "tspan") throw new Error("Artwork contains live text. Convert text to outlines first.");
    if (tag === "rect") {
      const x = num(el, "x"), y = num(el, "y"), w = num(el, "width"), h = num(el, "height");
      if (w > 0 && h > 0) paths.push([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }]);
    } else if (tag === "line") {
      paths.push([{ x: num(el, "x1"), y: num(el, "y1") }, { x: num(el, "x2"), y: num(el, "y2") }]);
    } else if (tag === "polyline" || tag === "polygon") {
      const n = numberList(el.getAttribute("points"));
      const points = [];
      for (let i = 0; i + 1 < n.length; i += 2) points.push({ x: n[i], y: n[i + 1] });
      if (tag === "polygon" && points.length) points.push(points[0]);
      if (points.length > 1) paths.push(points);
    } else if (tag === "circle") {
      const r = num(el, "r");
      paths.push(ellipse(num(el, "cx"), num(el, "cy"), r, r));
    } else if (tag === "ellipse") {
      paths.push(ellipse(num(el, "cx"), num(el, "cy"), num(el, "rx"), num(el, "ry")));
    } else if (tag === "path") {
      paths.push(...parsePathData(el.getAttribute("d")));
    }
  }
  return { minX, minY, width, height, paths: paths.filter((p) => p.length > 1) };
}

/** Lowercase hex SHA-256 of a UTF-8 string, using Web Crypto (browser and Node 20+). */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
