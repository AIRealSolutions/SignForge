import { test } from "node:test";
import assert from "node:assert/strict";
import { makeShopSlug, parseCustomerForm } from "../src/lib/customers.js";
import { authLandingRedirect, getSupabaseConfig, linkErrorMessage, safeNextPath } from "../src/lib/supabase/config.js";

const form = (fields) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

test("valid customer form is normalized", () => {
  const { value, error } = parseCustomerForm(form({
    name: "  Coastal Realty  ", customer_type: "brokerage", status: "active",
    email: " Office@Example.COM ", phone: "(910) 555-0101", contact_name: "", tax_exempt: "on",
  }));
  assert.equal(error, undefined);
  assert.deepEqual(value, {
    name: "Coastal Realty", customer_type: "brokerage", status: "active", contact_name: null,
    email: "office@example.com", phone: "(910) 555-0101", notes: null, tax_exempt: true,
  });
});

test("defaults apply when type and status are missing", () => {
  const { value } = parseCustomerForm(form({ name: "Walk-in" }));
  assert.equal(value.customer_type, "business");
  assert.equal(value.status, "lead");
  assert.equal(value.tax_exempt, false);
});

test("invalid customer forms are rejected with a message", () => {
  assert.match(parseCustomerForm(form({ name: " " })).error, /name/);
  assert.match(parseCustomerForm(form({ name: "A", customer_type: "pirate" })).error, /type/);
  assert.match(parseCustomerForm(form({ name: "A", status: "vip" })).error, /status/);
  assert.match(parseCustomerForm(form({ name: "A", email: "not-an-email" })).error, /email/);
  assert.match(parseCustomerForm(form({ name: "A", phone: "call me" })).error, /phone/);
});

test("overlong input is trimmed to column limits", () => {
  const { value } = parseCustomerForm(form({ name: "x".repeat(500), notes: "y".repeat(9000) }));
  assert.equal(value.name.length, 160);
  assert.equal(value.notes.length, 4000);
});

test("shop slugs satisfy the database pattern", () => {
  const pattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  for (const name of ["Coastal Sign Co.", "  ", "Café & Signs!!", "A".repeat(100)]) {
    const slug = makeShopSlug(name);
    assert.match(slug, pattern, slug);
  }
  assert.equal(makeShopSlug("Coastal Sign Co.", () => 0), "coastal-sign-co-0000");
});

test("login redirects only go to paths on this site", () => {
  assert.equal(safeNextPath("/quotes"), "/quotes");
  assert.equal(safeNextPath("https://evil.example"), "/customers");
  assert.equal(safeNextPath("//evil.example"), "/customers");
  assert.equal(safeNextPath("/\\evil.example"), "/customers");
  assert.equal(safeNextPath(undefined), "/customers");
});

test("Supabase counts as configured only with both values", () => {
  const saved = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = " ";
    assert.equal(getSupabaseConfig(), null);
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_x";
    assert.deepEqual(getSupabaseConfig(), { url: "https://example.supabase.co", key: "sb_publishable_x" });
  } finally {
    for (const [name, value] of [["NEXT_PUBLIC_SUPABASE_URL", saved.url], ["NEXT_PUBLIC_SUPABASE_ANON_KEY", saved.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("email links that land on the wrong page are sent on", () => {
  const at = (path) => authLandingRedirect(new URL(path, "https://shop.example"));
  assert.equal(at("/?code=abc-123"), "/auth/confirm?code=abc-123&next=/customers");
  assert.equal(at("/auth/confirm?code=abc"), null);
  assert.equal(at("/customers"), null);
  assert.equal(at("/quotes?code=abc"), null);
  assert.equal(at("/?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid"), "/login?error=otp_expired");
  assert.equal(at("/login?error=otp_expired&error_code=otp_expired"), null);
  assert.equal(at("/?error=x<script>&error_description=y"), "/login?error=xscript");
  assert.match(linkErrorMessage("otp_expired"), /expired/);
  assert.match(linkErrorMessage("link"), /different browser/);
  assert.equal(linkErrorMessage(""), null);
});
