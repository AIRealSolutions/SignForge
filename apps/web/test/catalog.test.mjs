import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_PRODUCT, parseProductForm, productFormValues, productSize } from "../src/lib/catalog.js";
import { STARTER_CATALOG } from "../src/lib/starterCatalog.js";

const form = (values) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...EMPTY_PRODUCT, ...values })) data.set(key, value);
  return data;
};

test("a valid product is cleaned up for the database", () => {
  const result = parseProductForm(form({ sku: " ys-1824 ", name: " 18 x 24 yard sign ", width_inches: "24", height_inches: "18", base_price: "$1,032.499", setup_fee: "", turnaround_days: "3", material: "4mm coroplast" }));
  assert.deepEqual(result.value, {
    sku: "YS-1824", name: "18 x 24 yard sign", category: "yard_sign", description: null, material: "4mm coroplast",
    width_inches: 24, height_inches: 18, base_price: 1032.5, setup_fee: 0, turnaround_days: 3,
  });
});

test("products without a size (stakes, per-square-foot vinyl) are fine", () => {
  const result = parseProductForm(form({ sku: "HW-1", name: "H-stake", category: "hardware", base_price: "6.5" }));
  assert.equal(result.value.width_inches, null);
  assert.equal(result.value.turnaround_days, null);
});

test("bad product forms explain what to fix", () => {
  const error = (values) => parseProductForm(form({ sku: "A1", name: "Sign", base_price: "10", ...values })).error;
  assert.match(error({ name: "" }), /product name/);
  assert.match(error({ sku: "" }), /SKU/);
  assert.match(error({ sku: "A 1" }), /letters, numbers/);
  assert.match(error({ category: "rocket" }), /category/);
  assert.match(error({ base_price: "" }), /price/);
  assert.match(error({ base_price: "-1" }), /price must be/);
  assert.match(error({ turnaround_days: "1.5" }), /whole number/);
  assert.match(error({ width_inches: "24" }), /both width and height/);
});

test("every starter product passes the same checks, and editing round-trips", () => {
  for (const product of STARTER_CATALOG) {
    const result = parseProductForm(form(productFormValues(product)));
    assert.equal(result.error, undefined, product.sku);
    assert.equal(result.value.base_price, product.base_price);
  }
  assert.equal(productSize({ width_inches: "24.000", height_inches: "18.000" }), "24 × 18 in");
  assert.equal(productSize({ width_inches: null, height_inches: null }), "—");
});
