import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFile, customerFromIntake, filePath, parseColors, parseIntakeForm } from "../src/lib/intake.js";

const form = (values) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) [].concat(value).forEach((item) => data.append(key, item));
  return data;
};
const good = {
  business_name: " Cape Fear Coffee ", contact_name: "Sam Lee", email: "Sam@Coffee.Example", phone: "",
  customer_type: "business", project: "Window lettering for our new storefront",
  sign_types: ["Window lettering", "Made up type"], needed_by: "2026-12-20", budget: "", brand_colors: ["#0A3D62, ffcc00 nope"], heard_from: "Google",
};

test("a good request is cleaned up", () => {
  const { value } = parseIntakeForm(form(good), { today: "2026-12-10" });
  assert.deepEqual(value, {
    business_name: "Cape Fear Coffee", contact_name: "Sam Lee", email: "sam@coffee.example", phone: null, customer_type: "business",
    project: "Window lettering for our new storefront", sign_types: ["Window lettering"], needed_by: "2026-12-20", budget: null,
    brand_colors: ["#0a3d62", "#ffcc00"], heard_from: "Google",
  });
});

test("requests need a name, a way to reach them and a few words", () => {
  const check = (changes) => parseIntakeForm(form({ ...good, ...changes }), { today: "2026-12-10" }).error;
  assert.match(check({ business_name: "" }), /business name/);
  assert.match(check({ email: "", phone: "" }), /email or a phone/);
  assert.match(check({ email: "nope" }), /email address/);
  assert.match(check({ email: "", phone: "123" }), /too short/);
  assert.match(check({ project: "signs" }), /a little about/);
  assert.match(check({ needed_by: "2026-12-01" }), /in the past/);
  assert.match(check({ customer_type: "alien" }), /kind of customer/);
  assert.equal(parseIntakeForm(form({ ...good, website: "http://spam" })).spam, true);
});

test("colors: hex only, no repeats, 12 at most", () => {
  assert.deepEqual(parseColors(["#FFF000 #fff000", "123456;bad"]), ["#fff000", "#123456"]);
  assert.equal(parseColors([Array.from({ length: 20 }, (_, i) => `#0000${String(i).padStart(2, "0")}`).join(",")]).length, 12);
});

test("files: pictures and PDFs up to 10 MB, with safe storage names", () => {
  assert.equal(checkFile({ name: "logo.png", type: "image/png", size: 5000 }), null);
  assert.match(checkFile({ name: "notes.docx", type: "application/msword", size: 5 }), /picture/);
  assert.match(checkFile({ name: "big.jpg", type: "image/jpeg", size: 11 * 1024 * 1024 }), /over 10 MB/);
  assert.equal(checkFile({ name: "logo.eps", type: "application/postscript", size: 20 * 1024 * 1024 }), null);
  assert.match(checkFile({ name: "huge.eps", type: "application/postscript", size: 26 * 1024 * 1024 }), /over 25 MB/);
  assert.equal(filePath("abc", 5, "Logo Final.EPS"), "intake/abc/6-logo-final.eps");
  assert.equal(filePath("abc", 0, "My Logo (final) FINAL.PNG"), "intake/abc/1-my-logo-final-final.png");
  assert.equal(filePath("abc", 2, "../../etc/passwd"), "intake/abc/3-passwd");
  assert.equal(filePath("abc", 3, "Café sign.jpeg"), "intake/abc/4-cafe-sign.jpeg");
});

test("a request becomes a lead customer with the details in the notes", () => {
  const customer = customerFromIntake({ business_name: "Cape Fear Coffee", customer_type: "business", contact_name: "Sam", email: "s@c.example", phone: null, brand_colors: ["#0a3d62"], project: "Window lettering", sign_types: ["Window lettering"], needed_by: "2026-12-20", budget: "$500", heard_from: null });
  assert.equal(customer.status, "lead");
  assert.deepEqual(customer.brand_colors, ["#0a3d62"]);
  assert.equal(customer.notes, "Asked for: Window lettering\nSign types: Window lettering\nNeeded by 2026-12-20\nBudget: $500");
});

test("web addresses are cleaned up from whatever is pasted", async () => {
  const { normalizeHostname } = await import("../src/lib/intake.js");
  assert.equal(normalizeHostname("https://www.SignandScreen.com/start?x=1"), "www.signandscreen.com");
  assert.equal(normalizeHostname("demo.signandscreen.com:443"), "demo.signandscreen.com");
  assert.equal(normalizeHostname("signandscreen.com."), "signandscreen.com");
  assert.equal(normalizeHostname("localhost"), null);
  assert.equal(normalizeHostname("bad_name.com"), null);
  assert.equal(normalizeHostname(""), null);
});

test("shop settings: public phone, email, tagline and the on/off switch", async () => {
  const { parseShopSettings, shopContactLine } = await import("../src/lib/intake.js");
  const form = new FormData();
  form.set("tagline", " Signs that sell. ");
  form.set("public_phone", "910-555-0100");
  form.set("public_email", "Hello@SignandScreen.example");
  form.set("intake_open", "on");
  assert.deepEqual(parseShopSettings(form).value, { tagline: "Signs that sell.", public_phone: "910-555-0100", public_email: "hello@signandscreen.example", intake_open: true, brand_color: null, about: null, service_area: null, hours: null, street_address: null });
  form.delete("intake_open");
  assert.equal(parseShopSettings(form).value.intake_open, false);
  form.set("public_email", "nope");
  assert.match(parseShopSettings(form).error, /email/);
  assert.equal(shopContactLine({ public_phone: "910-555-0100", public_email: "a@b.example" }), "Questions? Call 910-555-0100 or email a@b.example.");
  assert.equal(shopContactLine({ public_email: "a@b.example" }), "Questions? Email a@b.example.");
  assert.equal(shopContactLine({}), "");
});
