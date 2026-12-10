"use server";

import { shopToday } from "../../lib/dashboard";
import { parseIntakeForm } from "../../lib/intake";
import { createSupabaseServerClient } from "../../lib/supabase/server";

/**
 * A new client's request from the public form. Runs as whoever is visiting
 * (usually nobody signed in); the database function checks the shop is taking
 * requests and limits how many arrive per hour. Returns { intakeId } so the
 * browser can upload the client's files into that request's folder.
 */
export async function submitIntake(slug, formData) {
  const parsed = parseIntakeForm(formData, { today: shopToday() });
  if (parsed.spam) return { intakeId: null, ok: true };
  if (parsed.error) return { error: parsed.error };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Online requests are not available right now. Please call the shop." };
  const { data, error } = await supabase.rpc("submit_intake", { p_slug: String(slug || ""), p_data: parsed.value });
  if (error) {
    const known = /not taking requests|Too many requests/.test(error.message || "");
    return { error: known ? error.message : "We could not send your request just now. Please try again, or call the shop." };
  }
  return { intakeId: data, ok: true };
}
