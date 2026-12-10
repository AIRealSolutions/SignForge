"use server";

import { revalidatePath } from "next/cache";
import { parsePaymentForm, parseSubscriptionForm } from "../../lib/billing";
import { isUuid } from "../../lib/quotes";
import { createSupabaseServerClient, getCurrentUser } from "../../lib/supabase/server";

async function requireAdmin() {
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const { data } = await supabase.rpc("is_platform_admin");
  if (data !== true) return { error: "Only SignForge admins can do this." };
  return { supabase, user };
}

export async function saveSubscription(organizationId, _previous, formData) {
  if (!isUuid(organizationId)) return { error: "Unknown shop." };
  const admin = await requireAdmin();
  if (admin.error) return admin;
  const parsed = parseSubscriptionForm(formData);
  if (parsed.error) return { error: parsed.error };
  const { data, error } = await admin.supabase.from("shop_subscriptions")
    .upsert({ organization_id: organizationId, ...parsed.value }).select("organization_id");
  if (error) return { error: `Could not save: ${error.message}` };
  if (!data?.length) return { error: "Shop not found." };
  revalidatePath("/admin");
  return { message: "Saved." };
}

export async function recordPayment(organizationId, _previous, formData) {
  if (!isUuid(organizationId)) return { error: "Unknown shop." };
  const admin = await requireAdmin();
  if (admin.error) return admin;
  const { data: plan } = await admin.supabase.from("shop_subscriptions").select("paid_through").eq("organization_id", organizationId).maybeSingle();
  const parsed = parsePaymentForm(formData, { paidThrough: plan?.paid_through || null });
  if (parsed.error) return { error: parsed.error };
  const { error } = await admin.supabase.from("shop_payments").insert({ organization_id: organizationId, ...parsed.value, recorded_by: admin.user.id });
  if (error) return { error: `Could not record it: ${error.message}` };
  revalidatePath("/admin");
  return { message: `Recorded $${parsed.value.amount.toFixed(2)}${parsed.value.covers_through ? `; paid through ${parsed.value.covers_through}` : ""}.`, resetKey: Date.now() };
}
