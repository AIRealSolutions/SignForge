// Client onboarding (the receptionist): what a new client tells the shop, and
// which files they may send. Used by the public form and the staff form.

import { CUSTOMER_TYPES } from "./customers.js";
import { EPS_TYPE, MAX_EPS_BYTES } from "./eps.js";

export { CUSTOMER_TYPES };

export const SIGN_TYPES = [
  "Yard signs", "Riders", "Directional signs", "Banners", "Business or storefront sign",
  "A-frame or sidewalk sign", "Window lettering", "Vehicle lettering", "Vehicle magnets",
  "Decals or stickers", "Shirts or apparel", "Something else",
];

export const FILE_KINDS = {
  logo: "Logo",
  old_sign: "Photo of a sign you have now",
  photo: "Photo of where it goes",
  other: "Something else",
};

export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml", "image/heic", "application/pdf", EPS_TYPE];
export const FILE_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,.svg,.heic,.pdf,.eps";

export const INTAKE_STATUSES = { new: "New", converted: "Customer created", archived: "Archived" };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HEX = /^#[0-9a-f]{6}$/i;

const read = (form, key) => {
  const value = typeof form.get === "function" ? form.get(key) : form[key];
  return String(value ?? "").trim();
};
const readAll = (form, key) => (typeof form.getAll === "function" ? form.getAll(key) : [].concat(form[key] ?? [])).map((value) => String(value).trim());

/** Brand colors from a "#0a3d62, #ffcc00" box or several color fields. Up to 12, lowercase. */
export function parseColors(values) {
  const found = [];
  for (const value of [].concat(values)) {
    for (const piece of String(value || "").split(/[\s,;]+/)) {
      const hex = piece.startsWith("#") ? piece : `#${piece}`;
      if (HEX.test(hex) && !found.includes(hex.toLowerCase())) found.push(hex.toLowerCase());
    }
  }
  return found.slice(0, 12);
}

/**
 * Checks the onboarding form. Returns { value } ready for the database, or
 * { error }. `today` (YYYY-MM-DD) rejects dates in the past. A filled-in
 * `website` field is the spam trap: humans never see it.
 */
export function parseIntakeForm(form, { today } = {}) {
  if (read(form, "website")) return { error: "Something went wrong. Please call the shop.", spam: true };
  const value = {
    business_name: read(form, "business_name").slice(0, 160),
    contact_name: read(form, "contact_name").slice(0, 120) || null,
    email: read(form, "email").toLowerCase().slice(0, 254) || null,
    phone: read(form, "phone").slice(0, 40) || null,
    customer_type: read(form, "customer_type") || "business",
    project: read(form, "project").slice(0, 4000),
    sign_types: readAll(form, "sign_types").filter((type) => SIGN_TYPES.includes(type)),
    needed_by: read(form, "needed_by") || null,
    budget: read(form, "budget").slice(0, 80) || null,
    brand_colors: parseColors(readAll(form, "brand_colors")),
    heard_from: read(form, "heard_from").slice(0, 120) || null,
  };
  if (!value.business_name) return { error: "Tell us your business name (or your own name)." };
  if (!value.email && !value.phone) return { error: "Leave an email or a phone number so we can reach you." };
  if (value.email && !EMAIL.test(value.email)) return { error: "That email address does not look right." };
  if (value.phone && value.phone.replace(/\D/g, "").length < 7) return { error: "That phone number looks too short." };
  if (!CUSTOMER_TYPES[value.customer_type]) return { error: "Choose what kind of customer you are." };
  if (value.project.length < 10) return { error: "Tell us a little about what you need (a sentence or two is fine)." };
  if (value.needed_by) {
    if (!DATE.test(value.needed_by) || Number.isNaN(Date.parse(value.needed_by))) return { error: "The date does not look right." };
    if (today && value.needed_by < today) return { error: "The date you need it by is in the past." };
  }
  return { value };
}

/** Checks one file before upload. Returns an error message or null. */
export function checkFile({ name, type, size }) {
  if (!FILE_TYPES.includes(type)) return `${name}: send a picture (PNG, JPG, WEBP, GIF, SVG, HEIC), a PDF or an EPS.`;
  if (!size) return `${name} is empty.`;
  if (type === EPS_TYPE ? size > MAX_EPS_BYTES : size > MAX_FILE_BYTES) return `${name} is over ${type === EPS_TYPE ? 25 : 10} MB. Send a smaller copy.`;
  return null;
}

/** A storage path for the file: intake/<id>/<n>-<safe name>. */
export function filePath(intakeId, index, name) {
  name = String(name).split(/[\\/]/).pop();
  const dot = name.lastIndexOf(".");
  const base = (dot > 0 ? name.slice(0, dot) : name).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) : "";
  return `intake/${intakeId}/${index + 1}-${base}${ext ? `.${ext}` : ""}`;
}

/** Customer row made from an intake. */
export function customerFromIntake(intake) {
  return {
    name: intake.business_name,
    customer_type: intake.customer_type,
    contact_name: intake.contact_name,
    email: intake.email,
    phone: intake.phone,
    brand_colors: intake.brand_colors || [],
    status: "lead",
    notes: [
      intake.project && `Asked for: ${intake.project}`,
      intake.sign_types?.length && `Sign types: ${intake.sign_types.join(", ")}`,
      intake.needed_by && `Needed by ${intake.needed_by}`,
      intake.budget && `Budget: ${intake.budget}`,
      intake.heard_from && `Heard about us: ${intake.heard_from}`,
    ].filter(Boolean).join("\n").slice(0, 4000) || null,
  };
}

/** "Questions? Call 910-555-0100 or email hello@shop.example." from the shop's public details. */
export function shopContactLine(shop) {
  const ways = [shop?.public_phone && `call ${shop.public_phone}`, shop?.public_email && `email ${shop.public_email}`].filter(Boolean);
  if (!ways.length) return "";
  const text = ways.join(" or ");
  return `Questions? ${text[0].toUpperCase()}${text.slice(1)}.`;
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** "https://www.SignandScreen.com/start" → "www.signandscreen.com". Null when it is not a web address. */
export function normalizeHostname(value) {
  const host = String(value || "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  return host.length <= 253 && HOSTNAME.test(host) ? host : null;
}

/** The shop's public details from the Settings form. Returns { value } or { error }. */
export function parseShopSettings(form) {
  const value = {
    tagline: read(form, "tagline").slice(0, 200) || null,
    public_phone: read(form, "public_phone").slice(0, 40) || null,
    public_email: read(form, "public_email").toLowerCase().slice(0, 254) || null,
    intake_open: read(form, "intake_open") === "on",
    brand_color: read(form, "brand_color").toLowerCase() || null,
    about: read(form, "about").slice(0, 1500) || null,
    service_area: read(form, "service_area").slice(0, 200) || null,
    hours: read(form, "hours").slice(0, 300) || null,
    street_address: read(form, "street_address").slice(0, 300) || null,
  };
  if (value.brand_color && !HEX.test(value.brand_color)) return { error: "The brand color must be a color code like #0a3d62." };
  if (value.public_email && !EMAIL.test(value.public_email)) return { error: "That email address does not look right." };
  if (value.public_phone && value.public_phone.replace(/\D/g, "").length < 7) return { error: "That phone number looks too short." };
  return { value };
}
