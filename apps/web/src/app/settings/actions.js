"use server";

import { revalidatePath } from "next/cache";
import { normalizeHostname, parseShopSettings } from "../../lib/intake";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

async function requireManager() {
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first." };
  if (!["owner", "admin"].includes(membership.role)) return { error: "Only the shop's owner or an admin can change settings." };
  return { supabase, organizationId: membership.organization.id };
}

export async function saveShopSettings(_previous, formData) {
  const shop = await requireManager();
  if (shop.error) return shop;
  const parsed = parseShopSettings(formData);
  if (parsed.error) return { error: parsed.error };
  const { error } = await shop.supabase.from("organizations").update(parsed.value).eq("id", shop.organizationId);
  if (error) return { error: `Could not save: ${error.message}` };
  revalidatePath("/settings");
  revalidatePath("/", "layout");
  return { message: "Saved." };
}

export async function addWebAddress(_previous, formData) {
  const shop = await requireManager();
  if (shop.error) return shop;
  const hostname = normalizeHostname(formData.get("hostname"));
  if (!hostname) return { error: "Enter a web address like signandscreen.com or www.signandscreen.com." };
  const { error } = await shop.supabase.from("organization_domains").insert({ hostname, organization_id: shop.organizationId });
  if (error) return { error: error.code === "23505" ? `${hostname} is already in use.` : `Could not add it: ${error.message}` };
  revalidatePath("/settings");
  return { message: `${hostname} added.`, resetKey: Date.now() };
}

export async function removeWebAddress(hostname) {
  const shop = await requireManager();
  if (shop.error) return shop;
  const { error } = await shop.supabase.from("organization_domains").delete().eq("hostname", String(hostname)).eq("organization_id", shop.organizationId);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { ok: true };
}

/** Saves (or clears, with null) the shop's logo, and removes the old file. */
export async function setShopLogo(path) {
  const shop = await requireManager();
  if (shop.error) return shop;
  if (path !== null && !new RegExp(`^${shop.organizationId}/logo-\\d+\\.(png|jpg|webp)$`).test(String(path))) return { error: "That logo is not in your shop's folder." };
  const { data: current } = await shop.supabase.from("organizations").select("logo_path").eq("id", shop.organizationId).maybeSingle();
  const { error } = await shop.supabase.from("organizations").update({ logo_path: path }).eq("id", shop.organizationId);
  if (error) return { error: `Could not save the logo: ${error.message}` };
  if (current?.logo_path && current.logo_path !== path) await shop.supabase.storage.from("shop-assets").remove([current.logo_path]);
  revalidatePath("/settings");
  revalidatePath("/", "layout");
  return { ok: true };
}
