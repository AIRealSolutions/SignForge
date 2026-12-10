import { test } from "node:test";
import assert from "node:assert/strict";
import { runToolLoop } from "../src/lib/agentLoop.js";
import {
  PRICE_NEEDED, SALES_TOOLS, catalogText, createQuoteDraft, quoteLineRows, quoteTotals, runSalesAgent, runSalesTool,
} from "../src/lib/salesAgent.js";
import { STARTER_CATALOG } from "../src/lib/starterCatalog.js";

const catalog = STARTER_CATALOG.map((product, index) => ({ ...product, id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, active: true }));
const draft = (options) => createQuoteDraft(catalog, { today: "2026-12-10", taxRate: 0.07, ...options });

test("sales tools are strict", () => {
  for (const tool of SALES_TOOLS) {
    assert.equal(tool.strict, true);
    assert.equal(tool.input_schema.additionalProperties, false);
    assert.deepEqual(tool.input_schema.required.sort(), Object.keys(tool.input_schema.properties).sort());
  }
});

test("the catalog the agent sees has SKUs, prices and setup fees, and hides products that are off", () => {
  const off = createQuoteDraft([...catalog, { ...catalog[0], sku: "OLD-1", name: "Retired sign", active: false }]);
  const listing = catalogText(off.catalog);
  assert.match(listing, /YS-1824-COR: 18 × 24 yard sign \| Yard sign \| 18 × 24 in .*\$32\.00 each/);
  assert.match(listing, /DEC-CUT-SQFT.*setup fee \$25\.00 once per order/);
  assert.doesNotMatch(listing, /Retired sign/);
});

test("catalog lines take the catalog price; setup fees are added once", () => {
  const quote = draft();
  assert.match(runSalesTool(quote, "add_catalog_line", { sku: "veh-door-pair", quantity: 1, details: "Truck, white vinyl" }).content, /Setup fee \$35\.00 added on line 2/);
  runSalesTool(quote, "add_catalog_line", { sku: "VEH-DOOR-PAIR", quantity: 1, details: "Van" });
  assert.equal(quote.lines.filter((line) => line.kind === "setup").length, 1);
  assert.deepEqual(quote.lines.map((line) => [line.description, line.unit_price]), [
    ["Vehicle door lettering (pair)", 145], ["Setup: Vehicle door lettering (pair)", 35], ["Vehicle door lettering (pair)", 145],
  ]);
  // 145 + 35 + 145 = 325, tax 7% = 22.75
  assert.deepEqual(quoteTotals(quote), { subtotal: 32500, tax: 2275, total: 34775 });
});

test("unknown products go on at $0 marked PRICE NEEDED; bad input is refused", () => {
  const quote = draft();
  assert.equal(runSalesTool(quote, "add_catalog_line", { sku: "NOPE", quantity: 1, details: "" }).isError, true);
  assert.equal(runSalesTool(quote, "add_catalog_line", { sku: "HW-HSTAKE", quantity: 0, details: "" }).isError, true);
  runSalesTool(quote, "add_unpriced_line", { description: "4 × 8 ft site sign", quantity: 2, details: "two-sided" });
  assert.equal(quote.lines[0].unit_price, 0);
  assert.equal(quote.lines[0].details, `${PRICE_NEEDED}: two-sided`);
  assert.match(runSalesTool(quote, "review_quote", {}).content, /1 line\(s\) need a price/);
});

test("removing a product's last line takes its setup fee with it", () => {
  const quote = draft();
  runSalesTool(quote, "add_catalog_line", { sku: "DEC-CUT-SQFT", quantity: 12, details: "Window hours" });
  runSalesTool(quote, "add_catalog_line", { sku: "HW-HSTAKE", quantity: 10, details: "" });
  assert.equal(runSalesTool(quote, "change_quantity", { line_number: 2, quantity: 3 }).isError, true); // setup line
  runSalesTool(quote, "remove_line", { line_number: 1 });
  assert.deepEqual(quote.lines.map((line) => line.sku), ["HW-HSTAKE"]);
});

test("finish checks the title and the due date", () => {
  const quote = draft();
  assert.equal(runSalesTool(quote, "finish", { title: "x", due_date: "", summary: "", questions_for_shop: "" }).isError, true); // empty quote
  runSalesTool(quote, "add_catalog_line", { sku: "YS-1824-COR", quantity: 5, details: "" });
  assert.match(runSalesTool(quote, "finish", { title: "Signs", due_date: "2026-12-01", summary: "", questions_for_shop: "" }).content, /in the past/);
  assert.match(runSalesTool(quote, "finish", { title: "Signs", due_date: "Friday", summary: "", questions_for_shop: "" }).content, /YYYY-MM-DD/);
  const ok = runSalesTool(quote, "finish", { title: "Signs", due_date: "2026-12-18", summary: "Five signs.", questions_for_shop: "None" });
  assert.equal(ok.done, true);
  assert.deepEqual(quote.result, { title: "Signs", dueDate: "2026-12-18", summary: "Five signs.", questions: "None" });
});

test("quote line rows keep the order and only link real products", () => {
  const quote = draft();
  runSalesTool(quote, "add_catalog_line", { sku: "DEC-CUT-SQFT", quantity: 6, details: "" });
  runSalesTool(quote, "add_unpriced_line", { description: "Install", quantity: 1, details: "" });
  const rows = quoteLineRows(quote);
  assert.deepEqual(rows.map((row) => [row.position, row.product_id === null]), [[1, false], [2, true], [3, true]]);
  assert.equal(rows[0].details, null);
});

function scriptedClient(replies) {
  const requests = [];
  return { requests, beta: { messages: { create: async (request) => { requests.push(structuredClone(request)); return replies[requests.length - 1]; } } } };
}
let id = 0;
const call = (name, input) => ({ type: "tool_use", id: `toolu_${++id}`, name, input });

test("the sales agent builds and finishes a quote", async () => {
  const client = scriptedClient([
    { stop_reason: "tool_use", content: [call("add_catalog_line", { sku: "YS-1824-COR", quantity: 10, details: "Just Listed" }), call("add_catalog_line", { sku: "HW-HSTAKE", quantity: 10, details: "" })] },
    { stop_reason: "tool_use", content: [call("review_quote", {})] },
    { stop_reason: "tool_use", content: [call("finish", { title: "Just Listed signs", due_date: "", summary: "Ten signs with stakes.", questions_for_shop: "One or two sided?" })] },
  ]);
  const outcome = await runSalesAgent({ client, request: "Need 10 Just Listed yard signs with stakes", catalog, customerName: "Harbor Point Realty", today: "2026-12-10", taxRate: 0.07 });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.turns, 3);
  assert.deepEqual(outcome.totals, { subtotal: 38500, tax: 2695, total: 41195 });
  assert.match(client.requests[0].messages[0].content, /Today is 2026-12-10/);
  assert.match(client.requests[0].messages[0].content, /YS-1824-COR/);
  assert.match(client.requests[2].messages[4].content[0].content, /total \$411\.95/);
});

test("no catalog, no quote", async () => {
  const outcome = await runSalesAgent({ client: scriptedClient([]), request: "x", catalog: [], today: "2026-12-10" });
  assert.equal(outcome.ok, false);
  assert.match(outcome.error, /Products page/);
});

test("the shared loop stops on time and nudges once", async () => {
  let clock = 0;
  const slow = await runToolLoop({ client: scriptedClient([{ stop_reason: "tool_use", content: [call("x", {})] }]), system: "", tools: [], firstMessage: "hi", runTool: () => ({ content: "ok" }), timeBudgetMs: 10, now: () => (clock += 20) });
  assert.equal(slow.status, "stopped");
  assert.match(slow.reason, /time/);
  const quiet = scriptedClient([{ stop_reason: "end_turn", content: [{ type: "text", text: "hm" }] }, { stop_reason: "end_turn", content: [{ type: "text", text: "hm" }] }]);
  const result = await runToolLoop({ client: quiet, system: "", tools: [], firstMessage: "hi", runTool: () => ({ content: "ok" }) });
  assert.equal(result.status, "stopped");
  assert.equal(quiet.requests.length, 2);
  assert.match(quiet.requests[1].messages[2].content, /Please do the job/);
});
