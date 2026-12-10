"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "../../../lib/quotes";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

/** The customer's answer. Works without an account: the secret link is the permission. */
export async function decideProof(token, _previous, formData) {
  if (!isUuid(token)) return { error: "This proof link is not valid." };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Proofs are not available right now." };
  const approve = formData.get("decision") === "approve";
  const name = String(formData.get("name") || "").trim();
  const comment = String(formData.get("comment") || "").trim();
  if (!name) return { error: "Please enter your name." };
  if (!approve && !comment) return { error: "Please describe the changes you would like." };
  if (approve && formData.get("confirm") !== "on") return { error: "Please tick the box to confirm you checked the proof." };
  const { error } = await supabase.rpc("decide_proof", { p_token: token, p_approve: approve, p_name: name, p_comment: comment || null });
  if (error) return { error: error.message };
  revalidatePath(`/p/${token}`);
  return { done: approve ? "approved" : "changes_requested" };
}
