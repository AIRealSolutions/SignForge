import { test } from "node:test";
import assert from "node:assert/strict";
import { brandStyle, checkLogo, logoPath, logoUrl, telLink, textOn } from "../src/lib/shopSite.js";
import { parseShopSettings } from "../src/lib/intake.js";

test("brand color picks readable button text", () => {
  assert.equal(textOn("#0a3d62"), "#ffffff");
  assert.equal(textOn("#f5b700"), "#111111");
  assert.equal(textOn("#ffffff"), "#111111");
  assert.deepEqual(brandStyle("#0A3D62"), { "--accent": "#0A3D62", "--accent-strong": "#0A3D62", "--accent-text": "#ffffff" });
  assert.equal(brandStyle("navy"), undefined);
  assert.equal(brandStyle(null), undefined);
});

test("logo rules and addresses", () => {
  assert.equal(checkLogo({ type: "image/png", size: 1000 }), null);
  assert.match(checkLogo({ type: "image/svg+xml", size: 1000 }), /PNG, JPG or WEBP/);
  assert.match(checkLogo({ type: "image/png", size: 3 * 1024 * 1024 }), /2 MB/);
  assert.equal(logoPath("org-1", "image/jpeg", 5), "org-1/logo-5.jpg");
  assert.equal(logoUrl("https://x.supabase.co/", "org-1/logo-5.jpg"), "https://x.supabase.co/storage/v1/object/public/shop-assets/org-1/logo-5.jpg");
  assert.equal(logoUrl("https://x.supabase.co", null), null);
  assert.equal(telLink("(910) 555-0100"), "tel:9105550100");
});

test("website details in Settings", () => {
  const form = new FormData();
  form.set("brand_color", "#0A3D62");
  form.set("about", " Family-owned sign shop since 2010. ");
  form.set("service_area", "Wilmington and Southeastern NC");
  form.set("hours", "Mon–Fri 8–5");
  form.set("street_address", "123 Market St, Wilmington, NC");
  const { value } = parseShopSettings(form);
  assert.equal(value.brand_color, "#0a3d62");
  assert.equal(value.about, "Family-owned sign shop since 2010.");
  assert.equal(value.service_area, "Wilmington and Southeastern NC");
  form.set("brand_color", "blue");
  assert.match(parseShopSettings(form).error, /color code/);
});
