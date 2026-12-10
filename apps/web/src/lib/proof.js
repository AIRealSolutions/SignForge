// Proof artwork and saved-design helpers.
//
// The proof SVG is what the customer sees: the sign blank with every visible
// object as a filled outline (text converted with the bundled fonts), never
// mirrored. It contains only <svg>, <rect> and <path>, so it is safe to show
// as an image and passes the database's static-artwork check.

import { UNITS_PER_INCH } from "./units.js";
import { objectToSubpaths, subpathsToD } from "./paths.js";

/** Only plain hex colors reach the SVG; anything else becomes black. */
const escapeAttribute = (value) => (/^#[0-9a-f]{3,8}$/i.test(String(value)) ? String(value) : "#000000");

export function buildProofSvg({ objects, product, substrate, fonts }) {
  const W = product.width * UNITS_PER_INCH;
  const H = product.height * UNITS_PER_INCH;
  const shapes = [];
  for (const object of objects) {
    if (!object.visible) continue;
    if (object.type === "text" && !object.text?.trim()) continue;
    const subpaths = objectToSubpaths(object, product, fonts);
    const closed = subpaths.filter((subpath) => subpath.closed);
    const open = subpaths.filter((subpath) => !subpath.closed);
    const color = escapeAttribute(object.color);
    if (closed.length) shapes.push(`<path d="${subpathsToD(closed)}" fill="${color}" fill-rule="evenodd"/>`);
    if (open.length) shapes.push(`<path d="${subpathsToD(open)}" fill="none" stroke="${color}" stroke-width="2"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${product.width}in" height="${product.height}in" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${escapeAttribute(substrate)}"/>${shapes.join("")}</svg>`;
}

/** The fonts a set of objects needs to be outlined. */
export function fontsNeeded(objects) {
  return [...new Set(objects.filter((object) => object.visible && object.type === "text").map((object) => object.fontFamily))];
}

export const MAX_DESIGN_BYTES = 4_000_000;

/**
 * Checks a design sent from the browser before it is saved.
 * Returns { value } or { error }.
 */
export function parseDesignInput(input, productKeys) {
  if (!input || typeof input !== "object") return { error: "Nothing to save." };
  const name = String(input.name ?? "").trim();
  if (!name) return { error: "Give the design a name." };
  if (name.length > 200) return { error: "The name is too long (200 characters at most)." };
  if (!productKeys.includes(input.productKey)) return { error: "Unknown sign size." };
  const orderId = input.orderId || null;
  if (orderId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) return { error: "Unknown order." };
  const document = input.document;
  if (!document || !Array.isArray(document.objects)) return { error: "The design has no artwork." };
  const clean = {
    objects: document.objects,
    substrate: typeof document.substrate === "string" ? document.substrate : "#111827",
    mirrored: Boolean(document.mirrored),
  };
  if (JSON.stringify(clean).length > MAX_DESIGN_BYTES) return { error: "The design is too large to save (over 4 MB)." };
  return { value: { name, productKey: input.productKey, orderId, document: clean } };
}

/** Same artwork? Used to drop an approval when an approved design is edited. */
export function sameArtwork(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
