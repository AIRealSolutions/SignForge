"use server";

import { revalidatePath } from "next/cache";
import { CUSTOMER_STATUSES, makeShopSlug, parseCustomerForm } from "../../lib/customers";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

// Every action runs as the signed-in user, so Supabase Row Level Security
// still decides what they may read or change.
async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  return { supabase, user };
}

export async function createShop(_previous, formData) {
  const { supabase, user, error } = await requireUser();
  if (error) return { error };
  const name = String(formData.get("name") || "").trim().slice(0, 120);
  if (!name) return { error: "Enter your shop's name." };
  if (await getCurrentMembership(supabase, user.id)) return { error: "You already belong to a shop." };

  const { error: insertError } = await supabase.from("organizations").insert({ name, slug: makeShopSlug(name) });
  if (insertError) return { error: `Could not create the shop: ${insertError.message}` };
  revalidatePath("/customers");
  return { message: "Shop created." };
}

export async function createCustomer(_previous, formData) {
  const { supabase, user, error } = await requireUser();
  if (error) return { error };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first." };

  const parsed = parseCustomerForm(formData);
  if (parsed.error) return { error: parsed.error };

  const { error: insertError } = await supabase
    .from("customers")
    .insert({ ...parsed.value, organization_id: membership.organization.id });
  if (insertError) return { error: `Could not save the customer: ${insertError.message}` };
  revalidatePath("/customers");
  return { message: `${parsed.value.name} added.`, resetKey: Date.now() };
}

export async function updateCustomerStatus(customerId, status) {
  if (!CUSTOMER_STATUSES[status]) return { error: "Unknown status." };
  const { supabase, error } = await requireUser();
  if (error) return { error };
  const { data, error: updateError } = await supabase
    .from("customers")
    .update({ status })
    .eq("id", customerId)
    .select("id");
  if (updateError) return { error: updateError.message };
  if (!data?.length) return { error: "Customer not found." };
  revalidatePath("/customers");
  return { ok: true };
}
