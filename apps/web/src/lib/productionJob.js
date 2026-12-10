// Builds a v0.1 production job (packages/production-contract) from Design Studio objects.
//
// The cut SVG is different from the preview SVG:
//   - one vinyl color per job (only objects of that color are included)
//   - no background rectangle
//   - text converted to outlines with opentype.js fonts
//   - rotation applied to coordinates, so there are no transform attributes
// This keeps the artwork inside what engine/src/motion.rs accepts.

import { sha256Hex } from "./cutGeometry.js";
import { pathAbsolute, subpathsToD } from "./paths.js";

/** localStorage key used to hand a job from the Design Studio to the Virtual Cutter. */
export const VIRTUAL_CUTTER_HANDOFF_KEY = "signforge-virtual-cutter-job";

import { UNITS_PER_INCH } from "./units.js";

/** SVG user units per inch, matching the Design Studio's existing SVG export. */
export { UNITS_PER_INCH };

const round = (value) => {
  const fixed = value.toFixed(3);
  return fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
};

function rotator(cx, cy, degrees) {
  const radians = ((degrees || 0) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return (x, y) => ({ x: cx + (x - cx) * cos - (y - cy) * sin, y: cy + (x - cx) * sin + (y - cy) * cos });
}

function polygonPath(points) {
  return `M${points.map((p) => `${round(p.x)} ${round(p.y)}`).join(" L")} Z`;
}

/** Outline a text object. `font` is an opentype.js Font. */
function textPath(object, font, cx, cy) {
  const glyphs = font.getPath(object.text, 0, 0, object.fontSize);
  const box = glyphs.getBoundingBox();
  if (!Number.isFinite(box.x1) || box.x2 <= box.x1) return "";
  // Center the outlined text on the object's position, like the editor preview.
  const dx = cx - (box.x1 + box.x2) / 2;
  const dy = cy - (box.y1 + box.y2) / 2;
  const turn = rotator(cx, cy, object.rotation);
  const pt = (x, y) => {
    const p = turn(x + dx, y + dy);
    return `${round(p.x)} ${round(p.y)}`;
  };
  return glyphs.commands.map((c) => {
    switch (c.type) {
      case "M": return `M${pt(c.x, c.y)}`;
      case "L": return `L${pt(c.x, c.y)}`;
      case "C": return `C${pt(c.x1, c.y1)} ${pt(c.x2, c.y2)} ${pt(c.x, c.y)}`;
      case "Q": return `Q${pt(c.x1, c.y1)} ${pt(c.x, c.y)}`;
      case "Z": return "Z";
      default: throw new Error(`Unexpected glyph command ${c.type}`);
    }
  }).join("");
}

/**
 * Cut-ready SVG for one vinyl color.
 * @param objects Design Studio objects
 * @param product { width, height } in inches
 * @param color hex color to include
 * @param fonts map of fontFamily -> opentype.js Font
 */
export function buildCutSvg({ objects, product, color, fonts }) {
  const width = product.width * UNITS_PER_INCH;
  const height = product.height * UNITS_PER_INCH;
  const paths = [];
  const missingFonts = new Set();

  for (const object of objects) {
    if (!object.visible || object.color !== color) continue;
    const cx = (object.x / 100) * width;
    const cy = (object.y / 100) * height;
    const w = (object.width / 100) * width;
    const h = (object.height / 100) * height;
    const turn = rotator(cx, cy, object.rotation);

    if (object.type === "path") {
      const d = subpathsToD(pathAbsolute(object, product));
      if (d) paths.push(d);
    } else if (object.type === "text") {
      if (!object.text?.trim()) continue;
      const font = fonts[object.fontFamily];
      if (!font) {
        missingFonts.add(object.fontFamily);
        continue;
      }
      const d = textPath(object, font, cx, cy);
      if (d) paths.push(d);
    } else if (object.shape === "arrow") {
      const raw = [
        [cx - w / 2, cy - h / 4], [cx + w / 8, cy - h / 4], [cx + w / 8, cy - h / 2], [cx + w / 2, cy],
        [cx + w / 8, cy + h / 2], [cx + w / 8, cy + h / 4], [cx - w / 2, cy + h / 4],
      ];
      paths.push(polygonPath(raw.map(([x, y]) => turn(x, y))));
    } else {
      const raw = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
      paths.push(polygonPath(raw.map(([x, y]) => turn(x, y))));
    }
  }

  if (missingFonts.size) {
    throw new Error(`Fonts not loaded for outlining: ${[...missingFonts].join(", ")}`);
  }
  const body = paths.map((d) => `<path d="${d}" fill="${color}" fill-rule="nonzero"/>`).join("");
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${product.width}in" height="${product.height}in" viewBox="0 0 ${width} ${height}">${body}</svg>`,
    pathCount: paths.length,
  };
}

function pad(value) {
  return String(value).padStart(2, "0");
}

/** SF-YYYYMMDD-HHMMSS, which satisfies the schema's jobId pattern. */
export function makeJobId(date = new Date()) {
  return `SF-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unassigned";
}

/**
 * Builds the full production job.
 * `approvedBy` set means the operator confirmed customer approval; otherwise the
 * job is exported as awaiting_approval and the engine will refuse to run it.
 */
export async function buildProductionJob({
  objects,
  productKey,
  product,
  color,
  colorName,
  fonts,
  customerName,
  approvedBy,
  copies = 1,
  mirror = false,
  weedBorder = true,
  weedBorderMarginInches = 0.25,
  rollWidthInches = 24,
  now = new Date(),
}) {
  const { svg, pathCount } = buildCutSvg({ objects, product, color, fonts });
  if (!pathCount) throw new Error(`Nothing to cut: no visible objects use ${colorName}.`);
  const sha256 = await sha256Hex(svg);
  const approved = Boolean(approvedBy?.trim());
  const timestamp = now.toISOString();
  const customer = customerName?.trim() || "Unassigned customer";

  return {
    schemaVersion: "0.1",
    jobId: makeJobId(now),
    createdAt: timestamp,
    dueAt: null,
    approval: {
      status: approved ? "approved" : "awaiting_approval",
      approvedArtworkVersion: 1,
      approvedAt: approved ? timestamp : null,
      approvedBy: approved ? approvedBy.trim() : null,
    },
    customer: { customerId: `customer-${slug(customer)}`, displayName: customer, organizationName: null },
    product: {
      productType: "vinyl_cut",
      name: `${product.label} (${colorName})`,
      widthInches: product.width,
      heightInches: product.height,
      quantity: 1,
      notes: `Exported from Design Studio (${productKey}).`,
    },
    artwork: {
      format: "svg",
      version: 1,
      source: { kind: "inline", inlineSvg: svg, url: null, localPath: null },
      sha256,
      physicalWidthInches: product.width,
      physicalHeightInches: product.height,
      colorCount: 1,
      textOutlined: true,
      strokesExpanded: true,
    },
    material: {
      category: "adhesive_vinyl",
      brand: "ORAFOL",
      series: "Oracal 651",
      colorName,
      colorHex: color.toUpperCase(),
      rollWidthInches,
      inventoryItemId: null,
    },
    production: {
      copies: Math.max(1, Math.floor(copies)),
      mirror,
      weedBorder,
      weedBorderMarginInches: weedBorder ? weedBorderMarginInches : 0,
      registrationMarks: false,
      orientation: "auto",
      spacingInches: 0.25,
      operatorConfirmationRequired: true,
    },
    machine: {
      targetType: "virtual_cutter",
      profileId: "virtual-gs24-default",
      settings: { speedCmPerSecond: 15, forceGrams: 90, bladeOffsetMm: 0.25, passes: 1 },
    },
    metadata: { sourceApplication: "SignForge Design Studio", productKey },
  };
}
