import { test } from "node:test";
import assert from "node:assert/strict";
import { formatMoney, formatPercent, MANUAL_TRANSITIONS, parseAcceptForm, parseLineForm, parseQuoteForm, QUOTE_STATUSES } from "../src/lib/quotes.js";
import { STARTER_CATALOG } from "../src/lib/starterCatalog.js";

const form = (fields) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const CUSTOMER = "11111111-1111-4111-8111-111111111111";

test("quote form converts tax percent to a fraction", () => {
  const { value, error } = parseQuoteForm(form({ customer_id: CUSTOMER, title: " Listing package ", due_date: "2026-12-20", tax_percent: "6.75" }));
  assert.equal(error, undefined);
  assert.deepEqual(value, { customer_id: CUSTOMER, title: "Listing package", due_date: "2026-12-20", tax_rate: 0.0675, notes: null });
});

test("quote form rejects bad input", () => {
  assert.match(parseQuoteForm(form({ customer_id: "x", title: "T" })).error, /customer/);
  assert.match(parseQuoteForm(form({ customer_id: CUSTOMER, title: "" })).error, /title/);
  assert.match(parseQuoteForm(form({ customer_id: CUSTOMER, title: "T", due_date: "12/20/2026" })).error, /date/);
  assert.match(parseQuoteForm(form({ customer_id: CUSTOMER, title: "T", tax_percent: "30" })).error, /Tax/);
  assert.match(parseQuoteForm(form({ customer_id: CUSTOMER, title: "T", tax_percent: "-1" })).error, /Tax/);
});

test("empty tax means no tax", () => {
  assert.equal(parseQuoteForm(form({ customer_id: CUSTOMER, title: "T", tax_percent: "" })).value.tax_rate, 0);
});

test("line form accepts catalog and custom lines and rounds price to cents", () => {
  const custom = parseLineForm(form({ description: "Install", quantity: "2", unit_price: "$1,250.567" }));
  assert.deepEqual(custom.value, { product_id: null, description: "Install", details: null, quantity: 2, unit_price: 1250.57 });
  const catalog = parseLineForm(form({ product_id: CUSTOMER, description: "Yard sign", details: "Coroplast", quantity: "6", unit_price: "32" }));
  assert.equal(catalog.value.product_id, CUSTOMER);
});

test("line form rejects bad quantities and prices", () => {
  assert.match(parseLineForm(form({ description: "", quantity: "1", unit_price: "1" })).error, /Describe/);
  for (const quantity of ["0", "1.5", "abc", "", "100001"]) {
    assert.match(parseLineForm(form({ description: "A", quantity, unit_price: "1" })).error, /Quantity/, quantity);
  }
  for (const price of ["-1", "", "abc", "2000000"]) {
    assert.match(parseLineForm(form({ description: "A", quantity: "1", unit_price: price })).error, /price/, price);
  }
  assert.match(parseLineForm(form({ product_id: "nope", description: "A", quantity: "1", unit_price: "1" })).error, /product/);
});

test("accept form needs a name and a deposit percent between 0 and 100", () => {
  assert.deepEqual(parseAcceptForm(form({ accepted_by: " Pat ", deposit_percent: "50" })).value, { acceptedBy: "Pat", depositFraction: 0.5 });
  assert.match(parseAcceptForm(form({ accepted_by: "", deposit_percent: "50" })).error, /name/);
  assert.match(parseAcceptForm(form({ accepted_by: "Pat", deposit_percent: "150" })).error, /Deposit/);
});

test("manual transitions never accept a quote and never leave accepted", () => {
  for (const [from, targets] of Object.entries(MANUAL_TRANSITIONS)) {
    assert.ok(QUOTE_STATUSES[from], from);
    assert.ok(!targets.includes("accepted"), `${from} -> accepted must go through accept_quote()`);
    for (const to of targets) assert.ok(QUOTE_STATUSES[to], to);
  }
  assert.deepEqual(MANUAL_TRANSITIONS.accepted, []);
});

test("money and percent formatting", () => {
  assert.equal(formatMoney(1234.5), "$1,234.50");
  assert.equal(formatMoney("247.17"), "$247.17");
  assert.equal(formatMoney(null), "$0.00");
  assert.equal(formatPercent(0.07), "7%");
  assert.equal(formatPercent(0.0675), "6.75%");
});

test("starter catalog has unique SKUs and valid prices", () => {
  const skus = STARTER_CATALOG.map((p) => p.sku);
  assert.equal(new Set(skus).size, skus.length);
  for (const product of STARTER_CATALOG) {
    assert.ok(product.base_price >= 0 && product.setup_fee >= 0, product.sku);
  }
});
