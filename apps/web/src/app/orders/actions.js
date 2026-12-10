"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "../../lib/quotes";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

/** Staff record an approval the customer gave by phone, email or in person. */
export async function recordApproval(orderId, proofId, _previous, formData) {
  if (!isUuid(orderId) || !isUuid(proofId)) return { error: "Unknown proof." };
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first." };
  const name = String(formData.get("name") || "").trim();
  const how = String(formData.get("how") || "").trim();
  if (!name) return { error: "Enter who approved it." };
  const decidedBy = `${name}${how ? ` (${how}, recorded by ${user.email || "staff"})` : ` (recorded by ${user.email || "staff"})`}`.slice(0, 200);
  const { data, error } = await supabase.from("proofs").update({ status: "approved", decided_by_name: decidedBy })
    .eq("id", proofId).eq("order_id", orderId).eq("status", "pending").select("id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "That proof was already answered." };
  revalidatePath(`/orders/${orderId}`);
  revalidatePath("/orders");
  return { done: true };
}
