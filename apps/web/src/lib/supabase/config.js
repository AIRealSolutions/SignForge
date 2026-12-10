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

/** True when a Supabase error means a table or column from a newer migration is missing. */
export function isMissingSchema(error) {
  if (!error) return false;
  return ["42P01", "42703", "42883", "PGRST200", "PGRST202", "PGRST204", "PGRST205"].includes(error.code) || /does not exist|schema cache/i.test(error.message || "");
}

export const SCHEMA_UPDATE_MESSAGE = "The database needs the 2026-12-10 update (designs and proofs). Run supabase/migrations/20261210000000_designs_and_proofs.sql in the Supabase SQL Editor.";
