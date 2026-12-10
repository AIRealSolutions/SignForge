// The Sales agent: an estimator that turns a customer's request (an email or
// call notes) into a draft quote from the shop's own products and prices.
//
// Prices always come from the catalog; the agent cannot set or change one.
// Anything it cannot match is added at $0 and marked PRICE NEEDED, and setup
// fees are added once per product automatically. A person reviews and sends.

import { PRODUCT_CATEGORIES } from "./catalog.js";
import { MAX_TURNS, TIME_BUDGET_MS, runToolLoop, strictTool } from "./agentLoop.js";

export const MAX_LINES = 40;
export const MAX_QUANTITY = 10000;
export const PRICE_NEEDED = "PRICE NEEDED";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const cents = (value) => Math.round(Number(value) * 100);
const money = (centsValue) => `$${(centsValue / 100).toFixed(2)}`;

export function createQuoteDraft(catalog = [], { today = "2026-01-01", taxRate = 0 } = {}) {
  const active = catalog.filter((product) => product.active !== false);
  return { catalog: active, today, taxRate, lines: [], result: null };
}

function size(product) {
  return product.width_inches && product.height_inches ? `${Number(product.height_inches)} × ${Number(product.width_inches)} in` : "";
}

/** The catalog as the agent sees it: one product per line. */
export function catalogText(catalog) {
  if (!catalog.length) return "The shop has no products yet.";
  return catalog.map((product) => {
    const parts = [
      `${product.sku}: ${product.name}`,
      PRODUCT_CATEGORIES[product.category] || product.category,
      size(product),
      product.material,
      `${money(cents(product.base_price))} each`,
      Number(product.setup_fee) > 0 ? `setup fee ${money(cents(product.setup_fee))} once per order` : "",
      product.turnaround_days != null ? `${product.turnaround_days}-day turnaround` : "",
      product.description,
    ].filter(Boolean);
    return `- ${parts.join(" | ")}`;
  }).join("\n");
}

/** Subtotal, tax and total in cents. */
export function quoteTotals(draft) {
  const subtotal = draft.lines.reduce((sum, line) => sum + line.quantity * cents(line.unit_price), 0);
  const tax = Math.round(subtotal * draft.taxRate);
  return { subtotal, tax, total: subtotal + tax };
}

function describeLines(draft) {
  if (!draft.lines.length) return "The quote has no lines yet.";
  const rows = draft.lines.map((line, index) => {
    const price = line.needsPrice ? PRICE_NEEDED : `${line.quantity} × ${money(cents(line.unit_price))} = ${money(line.quantity * cents(line.unit_price))}`;
    return `${index + 1}. ${line.description}${line.details ? ` (${line.details})` : ""}: ${price}`;
  });
  const { subtotal, tax, total } = quoteTotals(draft);
  rows.push(`Subtotal ${money(subtotal)}, tax ${money(tax)} (${(draft.taxRate * 100).toFixed(2)}%), total ${money(total)}.`);
  const unpriced = draft.lines.filter((line) => line.needsPrice).length;
  if (unpriced) rows.push(`${unpriced} line(s) need a price from the shop.`);
  return rows.join("\n");
}

const lineNumber = { type: "integer", description: "Line number from review_quote (1 is the first line)." };
const quantity = { type: "integer", description: `Whole number from 1 to ${MAX_QUANTITY}. For products priced per square foot, the square feet, rounded up.` };

export const SALES_TOOLS = [
  strictTool("add_catalog_line", "Add a product from the catalog. The price comes from the catalog. A product's setup fee is added once, automatically, as its own line.", {
    sku: { type: "string", description: "The product's SKU, exactly as listed." },
    quantity,
    details: { type: "string", description: "What this line is for: wording, colors, size or location from the request. Empty string if nothing." },
  }),
  strictTool("add_unpriced_line", `Add something the customer asked for that is not in the catalog. It goes on at $0 marked ${PRICE_NEEDED} for the shop to price. Never guess a price.`, {
    description: { type: "string", description: "Short name for the item, like 'Custom 4 × 8 ft site sign'." },
    quantity,
    details: { type: "string", description: "What the customer asked for. Empty string if nothing." },
  }),
  strictTool("change_quantity", "Change the quantity on a line.", { line_number: lineNumber, quantity }),
  strictTool("remove_line", "Remove a line. Removing a product's last line also removes its setup fee.", { line_number: lineNumber }),
  strictTool("review_quote", "Show every line with prices and the totals. Call it before finish.", {}),
  strictTool("finish", "Save the draft quote for the shop to review.", {
    title: { type: "string", description: "Short quote title, like 'Listing sign package, 412 Oak St'." },
    due_date: { type: "string", description: "Date the customer needs it, as YYYY-MM-DD, only if the request gives one. Empty string otherwise." },
    summary: { type: "string", description: "Two or three sentences for the shop: what was quoted and any assumptions." },
    questions_for_shop: { type: "string", description: "What to confirm with the customer or price by hand. 'None' if nothing." },
  }),
];

function checkQuantity(value) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_QUANTITY;
}

/** Runs one tool call against the draft quote. Returns { content, isError, done }. */
export function runSalesTool(draft, name, input) {
  const fail = (message) => ({ content: message, isError: true });
  const lineAt = (number) => (Number.isInteger(number) && number >= 1 && number <= draft.lines.length ? number - 1 : -1);
  const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

  switch (name) {
    case "add_catalog_line": {
      const product = draft.catalog.find((item) => item.sku.toLowerCase() === text(input.sku, 60).toLowerCase());
      if (!product) return fail(`No product with SKU "${input.sku}". Use a SKU from the catalog, or add_unpriced_line.`);
      if (!checkQuantity(input.quantity)) return fail(`Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`);
      if (draft.lines.length >= MAX_LINES) return fail(`A quote can have at most ${MAX_LINES} lines here.`);
      draft.lines.push({ kind: "product", productId: product.id, sku: product.sku, description: product.name, details: text(input.details, 300), quantity: input.quantity, unit_price: Number(product.base_price) });
      let note = "";
      if (Number(product.setup_fee) > 0 && !draft.lines.some((line) => line.kind === "setup" && line.productId === product.id)) {
        draft.lines.push({ kind: "setup", productId: product.id, sku: product.sku, description: `Setup: ${product.name}`, details: "", quantity: 1, unit_price: Number(product.setup_fee) });
        note = ` Setup fee ${money(cents(product.setup_fee))} added on line ${draft.lines.length}.`;
      }
      const lineIndex = draft.lines.findLastIndex((line) => line.kind === "product");
      return { content: `Line ${lineIndex + 1}: ${input.quantity} × ${product.name} at ${money(cents(product.base_price))}.${note}` };
    }
    case "add_unpriced_line": {
      const description = text(input.description, 200);
      if (!description) return fail("Describe the item.");
      if (!checkQuantity(input.quantity)) return fail(`Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`);
      if (draft.lines.length >= MAX_LINES) return fail(`A quote can have at most ${MAX_LINES} lines here.`);
      const details = text(input.details, 280);
      draft.lines.push({ kind: "custom", productId: null, description, details: details ? `${PRICE_NEEDED}: ${details}` : PRICE_NEEDED, quantity: input.quantity, unit_price: 0, needsPrice: true });
      return { content: `Line ${draft.lines.length}: ${input.quantity} × ${description}, ${PRICE_NEEDED}.` };
    }
    case "change_quantity": {
      const index = lineAt(input.line_number);
      if (index < 0) return fail("No such line. Call review_quote to see the line numbers.");
      if (draft.lines[index].kind === "setup") return fail("Setup fees are charged once; their quantity stays 1.");
      if (!checkQuantity(input.quantity)) return fail(`Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`);
      draft.lines[index].quantity = input.quantity;
      return { content: `Line ${index + 1} is now ${input.quantity} × ${draft.lines[index].description}.` };
    }
    case "remove_line": {
      const index = lineAt(input.line_number);
      if (index < 0) return fail("No such line. Call review_quote to see the line numbers.");
      const [removed] = draft.lines.splice(index, 1);
      let note = "";
      if (removed.kind === "product" && !draft.lines.some((line) => line.kind === "product" && line.productId === removed.productId)) {
        const setup = draft.lines.findIndex((line) => line.kind === "setup" && line.productId === removed.productId);
        if (setup >= 0) {
          draft.lines.splice(setup, 1);
          note = " Its setup fee was removed too.";
        }
      }
      return { content: `Removed ${removed.description}.${note} Line numbers have changed; call review_quote.` };
    }
    case "review_quote":
      return { content: describeLines(draft) };
    case "finish": {
      if (!draft.lines.length) return fail("The quote is empty. Add at least one line.");
      const title = text(input.title, 160);
      if (!title) return fail("Give the quote a title.");
      const due = text(input.due_date, 10);
      if (due && (!DATE.test(due) || Number.isNaN(Date.parse(due)))) return fail("due_date must be YYYY-MM-DD, or an empty string.");
      if (due && due < draft.today) return fail(`${due} is in the past (today is ${draft.today}). Leave it empty and ask in questions_for_shop.`);
      draft.result = { title, dueDate: due || null, summary: text(input.summary, 1500), questions: text(input.questions_for_shop, 1500) };
      return { content: "Saved for the shop to review.", done: true };
    }
    default:
      return fail(`Unknown tool ${name}.`);
  }
}

export function salesSystemPrompt() {
  return [
    "You are the estimator in a small sign shop. You turn a customer's request (an email, a text or notes from a phone call) into a draft quote using the shop's catalog and the tools you have. A person at the shop reviews every quote before it goes to the customer.",
    "",
    "Rules:",
    "- Use catalog products whenever one fits, by SKU. Prices come from the catalog; you cannot change them and must not mention other prices.",
    "- If the customer wants something the catalog does not have, add it with add_unpriced_line so the shop can price it. Never guess a price.",
    "- Read quantities carefully: '10 signs and stakes' means 10 stakes as well. Each yard sign normally needs one H-stake if the shop sells them and the customer did not say they have their own; add them and say so in the summary.",
    "- For products priced per square foot, the quantity is the square feet, rounded up, and the line details say how you worked it out.",
    "- Put the wording, colors and locations the customer gave in each line's details.",
    "- Do not invent a due date. Use one only if the request gives a date or a day you can turn into a date from today's date.",
    "- Anything unclear (sizes, sides, quantities, artwork) goes in questions_for_shop; do not ask the user directly.",
    "",
    "Work efficiently: add all the lines in one turn, call review_quote, fix anything wrong, then call finish.",
  ].join("\n");
}

export function salesRequestMessage({ request, customerName, today, catalog, shopName }) {
  return [
    `Today is ${today}.${shopName ? ` Shop: ${shopName}.` : ""}`,
    customerName ? `Customer: ${customerName}.` : "",
    "",
    "Catalog:",
    catalogText(catalog),
    "",
    "The customer's request:",
    String(request).trim(),
  ].filter((line) => line !== null).join("\n");
}

/**
 * Runs the Sales agent. Returns { ok, draft, result, totals, turns } or
 * { ok: false, error, draft }.
 */
export async function runSalesAgent({ client, request, catalog, customerName, shopName, today, taxRate = 0, effort = "medium", maxTurns = MAX_TURNS, timeBudgetMs = TIME_BUDGET_MS, now = Date.now }) {
  const draft = createQuoteDraft(catalog, { today, taxRate });
  if (!draft.catalog.length) return { ok: false, error: "Add your products and prices first (Products page). The sales agent only quotes from your catalog.", draft };
  const loop = await runToolLoop({
    client,
    system: salesSystemPrompt(),
    tools: SALES_TOOLS,
    firstMessage: salesRequestMessage({ request, customerName, today, catalog: draft.catalog, shopName }),
    runTool: (name, input) => runSalesTool(draft, name, input),
    hasWork: () => draft.lines.length > 0,
    nudge: "Please build the quote with the tools now, then call finish.",
    effort, maxTurns, timeBudgetMs, now,
  });
  if (loop.status === "refused") return { ok: false, error: "The sales agent declined this request. Try rewording it.", draft };
  if (loop.status !== "done") {
    if (!draft.lines.length) return { ok: false, error: `The sales agent did not finish: ${loop.reason}`, draft };
    draft.result = { title: "Sales agent draft (unfinished)", dueDate: null, summary: `The agent did not finish (${loop.reason.toLowerCase()}) These are the lines it had added.`, questions: "" };
  }
  return { ok: true, draft, result: draft.result, totals: quoteTotals(draft), turns: loop.turns };
}

/** Rows for `quote_lines`, in order. */
export function quoteLineRows(draft) {
  return draft.lines.map((line, index) => ({
    product_id: line.kind === "product" ? line.productId : null,
    position: index + 1,
    description: line.description,
    details: line.details || null,
    quantity: line.quantity,
    unit_price: line.unit_price,
  }));
}
