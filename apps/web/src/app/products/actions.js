"use server";

import { revalidatePath } from "next/cache";
import { parseProductForm } from "../../lib/catalog";
import { isUuid } from "../../lib/quotes";
import { STARTER_CATALOG } from "../../lib/starterCatalog";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

// Every action runs as the signed-in user; Row Level Security decides the rest
// (for example, only owners and admins may delete products).
async function shopForAction() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Products are saved once Supabase is connected." };
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first." };
  return { supabase, organizationId: membership.organization.id };
}

function friendly(error, sku) {
  if (error.code === "23505") return `Another product already uses the SKU ${sku}. Pick a different one.`;
  return error.message;
}

function refresh() {
  revalidatePath("/products");
  revalidatePath("/quotes", "layout");
}

export async function createProduct(_previous, formData) {
  const shop = await shopForAction();
  if (shop.error) return shop;
  const parsed = parseProductForm(formData);
  if (parsed.error) return parsed;
  const { error } = await shop.supabase.from("products").insert({ ...parsed.value, organization_id: shop.organizationId });
  if (error) return { error: `Could not add the product: ${friendly(error, parsed.value.sku)}` };
  refresh();
  return { message: `${parsed.value.name} added.`, resetKey: Date.now() };
}

export async function updateProduct(productId, _previous, formData) {
  if (!isUuid(productId)) return { error: "Unknown product." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const parsed = parseProductForm(formData);
  if (parsed.error) return parsed;
  const { data, error } = await shop.supabase.from("products").update(parsed.value).eq("id", productId).select("id");
  if (error) return { error: `Could not save: ${friendly(error, parsed.value.sku)}` };
  if (!data?.length) return { error: "That product was not found." };
  refresh();
  return { message: "Saved.", saved: Date.now() };
}

export async function setProductActive(productId, active) {
  if (!isUuid(productId)) return { error: "Unknown product." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const { error } = await shop.supabase.from("products").update({ active: Boolean(active) }).eq("id", productId);
  if (error) return { error: error.message };
  refresh();
  return { ok: true };
}

export async function deleteProduct(productId) {
  if (!isUuid(productId)) return { error: "Unknown product." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const { data, error } = await shop.supabase.from("products").delete().eq("id", productId).select("id");
  if (error?.code === "23503") return { error: "This product is on a quote, so it is kept for the record. Turn it off instead to hide it from new quotes." };
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Only the shop's owner or an admin can delete products. Turn it off instead." };
  refresh();
  return { ok: true };
}

export async function loadStarterProducts() {
  const shop = await shopForAction();
  if (shop.error) return shop;
  const rows = STARTER_CATALOG.map((product) => ({ ...product, organization_id: shop.organizationId }));
  const { error } = await shop.supabase.from("products").upsert(rows, { onConflict: "organization_id,sku", ignoreDuplicates: true });
  if (error) return { error: `Could not load the starter catalog: ${error.message}` };
  refresh();
  return { message: "Starter catalog loaded. Change the prices to match yours." };
}
