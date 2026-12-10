// The Design agent: a graphic designer that lays out a first draft of a sign
// in the Design Studio's own document format. A person always reviews it.
//
// This file has no network code. `runDesignAgent` takes a Claude client (or a
// stand-in for tests); the tools below change a draft in memory and report
// back, using the same sizes and fonts the Design Studio uses.

import { FONTS, DEFAULT_FONT } from "./fonts.js";
import { FONT_METRICS } from "./fontMetrics.js";
import { PRODUCT_SIZES, PRODUCT_KEYS } from "./products.js";
import { SUBSTRATES, VINYL_COLORS, UNITS_PER_INCH } from "./studio.js";

export const AGENT_MODEL = "claude-opus-5-5";
export const MAX_TURNS = 12;
export const TIME_BUDGET_MS = 240_000;
export const MAX_OBJECTS = 20;
export const SAFE_MARGIN = 0.05; // Same 5% safe area the Design Studio draws.
const MIN_LETTER_INCHES = 0.5;
const MAX_TEXT_LENGTH = 80;

const FONT_NAMES = Object.keys(FONTS);
const COLOR_NAMES = VINYL_COLORS.map((color) => color.name);
const SUBSTRATE_NAMES = SUBSTRATES.map((substrate) => substrate.name);
const HEX = /^#[0-9a-f]{6}$/i;

const round = (value, places = 2) => Number(value.toFixed(places));

/** Finds phone numbers so the agent can be checked for copying them exactly. */
export function findPhoneNumbers(text) {
  const matches = String(text || "").match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g) || [];
  return [...new Set(matches.map((match) => match.trim()))];
}

const digits = (text) => String(text).replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

/** Accepts a vinyl color name, or a #rrggbb brand color. Returns hex or null. */
export function resolveColor(value, brandColors = []) {
  const text = String(value || "").trim();
  const named = VINYL_COLORS.find((color) => color.name.toLowerCase() === text.toLowerCase());
  if (named) return named.value;
  if (HEX.test(text)) return text.toLowerCase();
  const brand = brandColors.find((color) => color.toLowerCase() === text.toLowerCase());
  return brand ? brand.toLowerCase() : null;
}

function colorName(hex) {
  return VINYL_COLORS.find((color) => color.value === hex)?.name || hex;
}

/** Size of a line of text in inches, from the bundled font measurements. */
export function measureText(text, fontFamily, fontSize) {
  const metrics = FONT_METRICS[fontFamily] || FONT_METRICS[DEFAULT_FONT];
  const fallback = metrics.widths.M;
  let width = 0;
  for (const ch of String(text)) width += metrics.widths[ch] ?? fallback;
  return {
    width: (width * fontSize) / UNITS_PER_INCH,
    height: ((metrics.ascender - metrics.descender) * fontSize) / UNITS_PER_INCH,
  };
}

/** Font size (SVG units) that gives capital letters of this height in inches. */
export function fontSizeForLetterHeight(fontFamily, inches) {
  const metrics = FONT_METRICS[fontFamily] || FONT_METRICS[DEFAULT_FONT];
  return round((inches * UNITS_PER_INCH) / metrics.capHeight, 2);
}

function letterHeight(object) {
  const metrics = FONT_METRICS[object.fontFamily] || FONT_METRICS[DEFAULT_FONT];
  return (object.fontSize * metrics.capHeight) / UNITS_PER_INCH;
}

export function createDraft(productKey = "18x24", substrate = SUBSTRATES[0].value) {
  return { productKey, substrate, objects: [], nextId: 1 };
}

/** An element's box in inches: center, size and edges. */
export function elementBox(object, product) {
  const cx = (object.x / 100) * product.width;
  const cy = (object.y / 100) * product.height;
  let w;
  let h;
  if (object.type === "text") {
    ({ width: w, height: h } = measureText(object.text, object.fontFamily, object.fontSize));
  } else {
    w = (object.width / 100) * product.width;
    h = (object.height / 100) * product.height;
  }
  if (object.rotation) {
    const radians = (object.rotation * Math.PI) / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    [w, h] = [w * cos + h * sin, w * sin + h * cos];
  }
  return { cx, cy, w, h, left: cx - w / 2, right: cx + w / 2, top: cy - h / 2, bottom: cy + h / 2 };
}

function luminance(hex) {
  const channel = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Checks the draft the way a sign-shop designer would before showing it.
 * Errors must be fixed; warnings are judgment calls.
 */
export function checkLayout(draft) {
  const product = PRODUCT_SIZES[draft.productKey];
  const issues = [];
  const add = (level, id, message) => issues.push({ level, id, message });
  if (!draft.objects.length) add("error", null, "The sign is empty.");
  const boxes = draft.objects.map((object) => ({ object, box: elementBox(object, product) }));
  const mx = product.width * SAFE_MARGIN;
  const my = product.height * SAFE_MARGIN;

  for (const { object, box } of boxes) {
    const label = `${object.id} (${object.name})`;
    if (box.left < -0.01 || box.top < -0.01 || box.right > product.width + 0.01 || box.bottom > product.height + 0.01) {
      add("error", object.id, `${label} runs off the sign. Box is ${fmtBox(box)}; the sign is ${product.width}" × ${product.height}".`);
    } else if (box.left < mx || box.top < my || box.right > product.width - mx || box.bottom > product.height - my) {
      add("warning", object.id, `${label} is outside the safe area (keep ${round(mx)}" from the sides and ${round(my)}" from top and bottom).`);
    }
    const ratio = contrastRatio(object.color, draft.substrate);
    if (ratio < 1.5) add("error", object.id, `${label} is ${colorName(object.color)} on a blank that is almost the same color, so it will not show.`);
    else if (ratio < 3) add("warning", object.id, `${label} has low contrast against the blank (${round(ratio, 1)}:1). Aim for 3:1 or more.`);
    if (object.type === "text") {
      const inches = letterHeight(object);
      if (inches < MIN_LETTER_INCHES) add("warning", object.id, `${label} letters are ${round(inches)}" tall, too small to read from a car.`);
    }
  }

  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i].box;
      const b = boxes[j].box;
      const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (overlapW > 0.05 && overlapH > 0.05) {
        add("warning", boxes[j].object.id, `${boxes[i].object.id} (${boxes[i].object.name}) and ${boxes[j].object.id} (${boxes[j].object.name}) overlap by ${round(overlapW)}" × ${round(overlapH)}". Fine for a deliberate background panel; otherwise move one.`);
      }
    }
  }
  return issues;
}

function fmtBox(box) {
  return `left ${round(box.left)}", top ${round(box.top)}", right ${round(box.right)}", bottom ${round(box.bottom)}"`;
}

/** Plain description of the draft, for the model and for logs. */
export function describeDraft(draft) {
  const product = PRODUCT_SIZES[draft.productKey];
  const lines = [`Sign: ${product.label}, ${product.width}" wide × ${product.height}" tall, blank ${SUBSTRATES.find((s) => s.value === draft.substrate)?.name || draft.substrate}.`];
  for (const object of draft.objects) {
    const box = elementBox(object, product);
    const what = object.type === "text"
      ? `text "${object.text}" in ${object.fontFamily}, ${round(letterHeight(object))}" letters`
      : `${object.shape}${object.rotation ? ` rotated ${object.rotation}°` : ""}`;
    lines.push(`- ${object.id} "${object.name}": ${what}, ${colorName(object.color)}, center (${round(box.cx)}", ${round(box.cy)}"), ${round(box.w)}" × ${round(box.h)}" (${fmtBox(box)}).`);
  }
  return lines.join("\n");
}

const number = (description) => ({ type: "number", description });
const str = (description) => ({ type: "string", description });
const tool = (name, description, properties) => ({
  name,
  description,
  strict: true,
  input_schema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
});

/** Tools the Design agent can call. Positions are inches from the sign's top-left corner. */
export const DESIGN_TOOLS = [
  tool("start_sign", "Choose the sign size and blank color. Clears anything already placed. Call this first.", {
    product_key: { type: "string", enum: PRODUCT_KEYS, description: PRODUCT_KEYS.map((key) => `${key}: ${PRODUCT_SIZES[key].label}, ${PRODUCT_SIZES[key].width}" wide × ${PRODUCT_SIZES[key].height}" tall`).join("; ") },
    blank: { type: "string", enum: SUBSTRATE_NAMES, description: "Color of the blank sign. It is not cut; the vinyl goes on top of it." },
  }),
  tool("add_text", "Add one line of vinyl lettering, centered on the given point. Returns its measured size.", {
    name: str("Short layer name, like Headline or Phone number."),
    text: str("The exact words. One line. Copy names, phone numbers and addresses exactly as given."),
    font: { type: "string", enum: FONT_NAMES, description: FONT_NAMES.map((name) => `${name} (like ${FONTS[name].similarTo})`).join("; ") },
    letter_height_inches: number("Height of the capital letters in inches."),
    center_x_inches: number("Center, in inches from the left edge."),
    center_y_inches: number("Center, in inches from the top edge."),
    color: str(`Vinyl color: one of ${COLOR_NAMES.join(", ")}, or a customer brand color as #rrggbb.`),
  }),
  tool("add_shape", "Add a solid rectangle (a panel or bar) or a right-pointing arrow (rotate 180 for left, 90 for down, 270 for up).", {
    name: str("Short layer name."),
    shape: { type: "string", enum: ["rectangle", "arrow"] },
    center_x_inches: number("Center, in inches from the left edge."),
    center_y_inches: number("Center, in inches from the top edge."),
    width_inches: number("Width before rotation."),
    height_inches: number("Height before rotation."),
    rotation_degrees: { type: "integer", enum: [0, 90, 180, 270] },
    color: str(`Vinyl color: one of ${COLOR_NAMES.join(", ")}, or a customer brand color as #rrggbb.`),
  }),
  tool("move_element", "Move an element so its center is at a new point.", {
    id: str("Element id from an earlier result."),
    center_x_inches: number("New center, in inches from the left edge."),
    center_y_inches: number("New center, in inches from the top edge."),
  }),
  tool("remove_element", "Delete an element. Add it again to change its text, size or color.", {
    id: str("Element id from an earlier result."),
  }),
  tool("check_layout", "List every element with its measured box, plus layout problems: off the sign, outside the safe area, overlaps, low contrast, letters too small. Call it before finish.", {}),
  tool("finish", "Hand the draft to the shop for review. Only call when check_layout shows no errors.", {
    design_name: str("Name to save the design under, like 'Smith Realty open house 18x24'."),
    summary: str("Two or three sentences for the shop: the layout and why."),
    questions_for_shop: str("Anything you had to guess or that was missing from the brief (wording, colors, contact details). Write 'None' if nothing."),
  }),
];

function inRange(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/**
 * Runs one tool call against the draft. Returns { content, isError, done }.
 * The draft is changed in place. Bad input comes back as an error for the model to fix.
 */
export function runTool(draft, name, input, context = {}) {
  const product = PRODUCT_SIZES[draft.productKey];
  const brand = context.brandColors || [];
  const fail = (message) => ({ content: message, isError: true });
  const findIndex = (id) => draft.objects.findIndex((object) => object.id === id);
  const position = (x, y) => {
    if (!inRange(x, 0, product.width) || !inRange(y, 0, product.height)) {
      return `The center must be on the sign: x from 0 to ${product.width}, y from 0 to ${product.height}.`;
    }
    return null;
  };
  const summarize = (object) => {
    const box = elementBox(object, product);
    return `Added ${object.id}: ${round(box.w)}" wide × ${round(box.h)}" tall, ${fmtBox(box)}.`;
  };

  switch (name) {
    case "start_sign": {
      if (!PRODUCT_SIZES[input.product_key]) return fail("Unknown sign size.");
      const substrate = SUBSTRATES.find((item) => item.name === input.blank);
      if (!substrate) return fail("Unknown blank.");
      Object.assign(draft, { productKey: input.product_key, substrate: substrate.value, objects: [] });
      const size = PRODUCT_SIZES[input.product_key];
      return { content: `New ${size.label}: ${size.width}" wide × ${size.height}" tall on ${substrate.name}. Safe area: ${round(size.width * SAFE_MARGIN)}" in from the sides, ${round(size.height * SAFE_MARGIN)}" from top and bottom.` };
    }
    case "add_text": {
      if (draft.objects.length >= MAX_OBJECTS) return fail(`A sign can have at most ${MAX_OBJECTS} elements here.`);
      const text = String(input.text || "").replace(/\s+/g, " ").trim();
      if (!text) return fail("The text is empty.");
      if (text.length > MAX_TEXT_LENGTH) return fail(`Keep one line under ${MAX_TEXT_LENGTH} characters. Split it into two add_text calls.`);
      if (!FONTS[input.font]) return fail("Unknown font.");
      if (!inRange(input.letter_height_inches, 0.25, product.height)) return fail(`Letter height must be between 0.25" and ${product.height}".`);
      const bad = position(input.center_x_inches, input.center_y_inches);
      if (bad) return fail(bad);
      const color = resolveColor(input.color, brand);
      if (!color) return fail(`Unknown color "${input.color}". Use ${COLOR_NAMES.join(", ")}, or #rrggbb.`);
      const fontSize = fontSizeForLetterHeight(input.font, input.letter_height_inches);
      const size = measureText(text, input.font, fontSize);
      const object = {
        id: `agent-${draft.nextId++}`,
        type: "text",
        name: String(input.name || "Text").slice(0, 60),
        text,
        x: round((input.center_x_inches / product.width) * 100, 3),
        y: round((input.center_y_inches / product.height) * 100, 3),
        width: round((size.width / product.width) * 100, 3),
        height: round((size.height / product.height) * 100, 3),
        fontSize,
        fontFamily: input.font,
        color,
        rotation: 0,
        visible: true,
      };
      draft.objects.push(object);
      return { content: summarize(object) };
    }
    case "add_shape": {
      if (draft.objects.length >= MAX_OBJECTS) return fail(`A sign can have at most ${MAX_OBJECTS} elements here.`);
      if (!["rectangle", "arrow"].includes(input.shape)) return fail("Shape must be rectangle or arrow.");
      const bad = position(input.center_x_inches, input.center_y_inches);
      if (bad) return fail(bad);
      if (!inRange(input.width_inches, 0.25, product.width * 2) || !inRange(input.height_inches, 0.25, product.height * 2)) return fail("Width and height must be at least 0.25\" and fit the sign.");
      if (![0, 90, 180, 270].includes(input.rotation_degrees)) return fail("Rotation must be 0, 90, 180 or 270.");
      const color = resolveColor(input.color, brand);
      if (!color) return fail(`Unknown color "${input.color}". Use ${COLOR_NAMES.join(", ")}, or #rrggbb.`);
      const object = {
        id: `agent-${draft.nextId++}`,
        type: "shape",
        name: String(input.name || (input.shape === "arrow" ? "Arrow" : "Rectangle")).slice(0, 60),
        shape: input.shape,
        x: round((input.center_x_inches / product.width) * 100, 3),
        y: round((input.center_y_inches / product.height) * 100, 3),
        width: round((input.width_inches / product.width) * 100, 3),
        height: round((input.height_inches / product.height) * 100, 3),
        color,
        rotation: input.rotation_degrees,
        visible: true,
      };
      draft.objects.push(object);
      return { content: summarize(object) };
    }
    case "move_element": {
      const index = findIndex(input.id);
      if (index < 0) return fail(`No element ${input.id}. Call check_layout to see the ids.`);
      const bad = position(input.center_x_inches, input.center_y_inches);
      if (bad) return fail(bad);
      const object = draft.objects[index];
      object.x = round((input.center_x_inches / product.width) * 100, 3);
      object.y = round((input.center_y_inches / product.height) * 100, 3);
      return { content: `Moved ${object.id}. Now ${fmtBox(elementBox(object, product))}.` };
    }
    case "remove_element": {
      const index = findIndex(input.id);
      if (index < 0) return fail(`No element ${input.id}.`);
      const [removed] = draft.objects.splice(index, 1);
      return { content: `Removed ${removed.id}.` };
    }
    case "check_layout": {
      const issues = checkLayout(draft);
      const list = issues.length ? issues.map((issue) => `${issue.level.toUpperCase()}: ${issue.message}`).join("\n") : "No problems found.";
      return { content: `${describeDraft(draft)}\n\n${list}` };
    }
    case "finish": {
      const errors = checkLayout(draft).filter((issue) => issue.level === "error");
      if (errors.length) return fail(`Fix these first:\n${errors.map((issue) => issue.message).join("\n")}`);
      const missing = findPhoneNumbers(context.brief).filter((phone) => !draft.objects.some((object) => object.type === "text" && digits(object.text).includes(digits(phone))));
      if (missing.length && !draft.phoneWarned) {
        draft.phoneWarned = true;
        return fail(`The brief has ${missing.join(", ")} but the sign does not. Add it, or call finish again and explain in questions_for_shop why it was left off.`);
      }
      const name = String(input.design_name || "").trim().slice(0, 200) || "Design agent draft";
      draft.result = { name, summary: String(input.summary || "").trim(), questions: String(input.questions_for_shop || "").trim() };
      return { content: "Saved for the shop to review.", done: true };
    }
    default:
      return fail(`Unknown tool ${name}.`);
  }
}

/** The designer's standing instructions. */
export function designSystemPrompt() {
  const sizes = PRODUCT_KEYS.map((key) => `${key} (${PRODUCT_SIZES[key].width}" wide × ${PRODUCT_SIZES[key].height}" tall)`).join(", ");
  return [
    "You are the graphic designer in a small sign shop. You lay out the first draft of a cut-vinyl sign in the shop's Design Studio using the tools you have. A person at the shop always reviews and finishes your draft before a customer sees it, so a clean, readable starting point matters more than decoration.",
    "",
    "How the signs work: solid vinyl letters and shapes are cut and applied to a blank (coroplast or aluminum). There are no gradients, photos or outlines here. Sizes available: " + sizes + ". Positions are inches from the top-left corner; text is centered on the point you give.",
    "",
    "Good sign layout:",
    "- One clear headline, the biggest thing on the sign. Most yard signs carry four to six elements at most.",
    "- Readable from a passing car: about 1 inch of letter height per 10 feet of viewing distance. On an 18x24 yard sign, the headline is usually 3 to 5 inches and the phone number at least 2 inches.",
    "- Strong contrast: light vinyl on dark blanks, dark vinyl on light blanks. Use the customer's brand colors when they are given and they contrast with the blank.",
    "- Keep everything inside the safe area (5% in from each edge) with even spacing between lines; center the layout unless the brief asks otherwise.",
    "- Bold, simple fonts. Anton for tall, narrow headlines; Archivo Black for heavy, wide words; Arimo for plain supporting text; Gelasio for a classic serif.",
    "",
    "Words: copy names, phone numbers, web addresses and other details exactly as written in the brief. Never invent a phone number, address, license number or price. If something the sign needs is missing, leave it off and say so in questions_for_shop. Fix obvious spelling mistakes in ordinary words and mention the fix.",
    "",
    "Work efficiently: call start_sign, then add all the elements in a single turn, then check_layout. Fix every ERROR and any warning you agree with, check again, then call finish. Do not ask the user questions; put them in questions_for_shop.",
  ].join("\n");
}

/** The request for one job: the brief plus what the shop knows about the customer. */
export function designBriefMessage({ brief, productKey, customerName, brandColors = [], orderNumber, shopName }) {
  const lines = [`Brief from the shop${shopName ? ` (${shopName})` : ""}:`, String(brief).trim(), ""];
  if (productKey) lines.push(`Sign size: ${productKey} (${PRODUCT_SIZES[productKey].label}).`);
  if (customerName) lines.push(`Customer: ${customerName}.`);
  if (brandColors.length) lines.push(`Customer brand colors: ${brandColors.join(", ")}.`);
  if (orderNumber) lines.push(`Order: ${orderNumber}.`);
  return lines.join("\n");
}

/**
 * Runs the Design agent. `client` is an Anthropic client (or a test stand-in
 * with the same `beta.messages.create`). Returns
 * { ok, draft, result, review, turns, stopReason } or { ok: false, error, draft }.
 */
export async function runDesignAgent({ client, brief, productKey = "18x24", customerName, brandColors = [], orderNumber, shopName, effort = "medium", maxTurns = MAX_TURNS, timeBudgetMs = TIME_BUDGET_MS, now = Date.now }) {
  const draft = createDraft(PRODUCT_SIZES[productKey] ? productKey : "18x24");
  const context = { brief, brandColors };
  const started = now();
  const messages = [{ role: "user", content: designBriefMessage({ brief, productKey: draft.productKey, customerName, brandColors, orderNumber, shopName }) }];
  let nudged = false;

  for (let turn = 1; turn <= maxTurns; turn += 1) {
    if (now() - started > timeBudgetMs) return finishEarly(draft, turn - 1, "Ran out of time.");
    const response = await client.beta.messages.create({
      model: AGENT_MODEL,
      max_tokens: 16000,
      system: designSystemPrompt(),
      tools: DESIGN_TOOLS,
      messages,
      output_config: { effort },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    if (response.stop_reason === "refusal") return { ok: false, error: "The design agent declined this brief. Try rewording it.", draft };
    if (response.stop_reason === "max_tokens") return finishEarly(draft, turn, "The agent's reply was cut off.");

    const calls = response.content.filter((block) => block.type === "tool_use");
    messages.push({ role: "assistant", content: response.content });

    if (!calls.length) {
      if (draft.objects.length || nudged) return finishEarly(draft, turn, "The agent stopped without calling finish.");
      nudged = true;
      messages.push({ role: "user", content: "Please build the sign with the tools now, then call finish." });
      continue;
    }

    const results = [];
    let done = false;
    for (const call of calls) {
      const outcome = runTool(draft, call.name, call.input || {}, context);
      results.push({ type: "tool_result", tool_use_id: call.id, content: outcome.content, ...(outcome.isError ? { is_error: true } : {}) });
      if (outcome.done) done = true;
    }
    if (done) return { ok: true, draft, result: draft.result, review: checkLayout(draft), turns: turn };
    messages.push({ role: "user", content: results });
  }
  return finishEarly(draft, maxTurns, "Used every turn it was allowed.");
}

function finishEarly(draft, turns, reason) {
  if (!draft.objects.length) return { ok: false, error: `The design agent did not finish: ${reason}`, draft };
  return {
    ok: true,
    draft,
    result: { name: "Design agent draft (unfinished)", summary: `The agent did not finish (${reason.toLowerCase()}) This is what it had placed.`, questions: "" },
    review: checkLayout(draft),
    turns,
  };
}

/** The draft as a Design Studio document, ready to save in `designs`. */
export function draftDocument(draft) {
  return { objects: draft.objects.map((object) => ({ ...object })), substrate: draft.substrate, mirrored: false };
}
