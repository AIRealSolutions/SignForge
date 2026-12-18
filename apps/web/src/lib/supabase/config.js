// Supabase is optional until the project's URL and publishable key are set.
// Without them the app shows sample data and the login page explains why.

export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  return url && key ? { url, key } : null;
}

export function isSupabaseConfigured() {
  return getSupabaseConfig() !== null;
}

/** Only allow redirects to paths on this site (prevents open redirects after login). */
export function safeNextPath(value, fallback = "/customers") {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return fallback;
  }
  return value;
}

/**
 * Supabase sends people back to the Site URL when an email link's redirect is
 * not on the allow list, or when the link has expired. Returns where such a
 * landing should go instead, or null when the request is not one of these.
 */
export function authLandingRedirect(url) {
  if (url.pathname === "/auth/confirm") return null;
  const params = url.searchParams;
  if (params.get("code") && url.pathname === "/") {
    return `/auth/confirm?code=${encodeURIComponent(params.get("code"))}&next=/customers`;
  }
  const errorCode = params.get("error_code") || (params.get("error") && params.get("error_description") ? params.get("error") : null);
  if (errorCode && url.pathname !== "/login") {
    return `/login?error=${encodeURIComponent(errorCode.replace(/[^a-z_]/gi, "").slice(0, 40) || "link")}`;
  }
  return null;
}

/** What the login page says about a failed email link. */
export function linkErrorMessage(code) {
  if (!code) return null;
  if (code === "otp_expired") return "That email link has expired. Create the account again (same email) to get a fresh link, or sign in below if you already confirmed.";
  if (code === "access_denied") return "That email link was already used or has expired. If you confirmed your email, sign in below with your password.";
  return "We could not sign you in from that link. This happens when the email is opened in a different browser or on another device than the one you signed up on. Your email is usually confirmed anyway: sign in below with your email and password.";
}

/** True when a Supabase error means a table or column from a newer migration is missing. */
export function isMissingSchema(error) {
  if (!error) return false;
  return ["42P01", "42703", "42883", "PGRST200", "PGRST202", "PGRST204", "PGRST205"].includes(error.code) || /does not exist|schema cache/i.test(error.message || "");
}

export const SCHEMA_UPDATE_MESSAGE = "The database needs the 2026-12-10 update (designs and proofs). Run supabase/migrations/20261210000000_designs_and_proofs.sql in the Supabase SQL Editor.";

export const INTAKE_UPDATE_MESSAGE = "The database needs the 2026-12-11 update (client onboarding). Run supabase/migrations/20261211000000_client_intake.sql in the Supabase SQL Editor.";

export const PRODUCTION_UPDATE_MESSAGE = "The database needs the 2026-12-15 update (production board). Run supabase/migrations/20261215000000_production_board.sql in the Supabase SQL Editor.";
