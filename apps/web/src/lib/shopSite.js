// A shop's own website inside SignForge (signandscreen.com): branding and the
// pieces its home page is built from.

export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

/** Public address of a logo in the shop-assets bucket. */
export function logoUrl(supabaseUrl, path) {
  if (!supabaseUrl || !path) return null;
  return `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/shop-assets/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** Black or white, whichever reads better on the color (WCAG relative luminance). */
export function textOn(hex) {
  const channel = (i) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#111111" : "#ffffff";
}

/** CSS variables that give the shop's pages its brand color (buttons, highlights). */
export function brandStyle(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color || "")) return undefined;
  return { "--accent": color, "--accent-strong": color, "--accent-text": textOn(color) };
}

/** A tel: link from a phone number as typed. */
export const telLink = (phone) => `tel:${String(phone || "").replace(/[^\d+]/g, "")}`;

/** Checks a logo before upload. Returns an error message or null. */
export function checkLogo({ type, size }) {
  if (!LOGO_TYPES.includes(type)) return "Use a PNG, JPG or WEBP picture for the logo.";
  if (size > MAX_LOGO_BYTES) return "The logo must be under 2 MB.";
  return null;
}

/** Storage path for a new logo: <shop id>/logo-<time>.<ext> (a new name each time, so browsers never show an old one). */
export function logoPath(organizationId, type, now = Date.now()) {
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[type] || "png";
  return `${organizationId}/logo-${now}.${ext}`;
}

export const SERVICES = [
  ["Real estate signs", "Yard signs, riders, directionals and open house signs that match your brokerage."],
  ["Storefront and business signs", "Building signs, window lettering, A-frames and banners."],
  ["Vehicle graphics", "Lettering, decals and magnets for trucks, vans and cars."],
  ["Apparel and promo", "Shirts, hats and giveaways with your logo."],
];

export const STEPS = [
  ["Tell us what you need", "A few questions and your logo or a photo. About two minutes."],
  ["See a proof", "Our designer sends a proof you can approve on your phone."],
  ["We make it", "Printed, cut and finished in our shop, ready for pickup or install."],
];
