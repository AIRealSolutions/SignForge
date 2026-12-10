"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { parseDesignInput } from "../../lib/proof";
import { PRODUCT_KEYS } from "../../lib/products";
import { isUuid } from "../../lib/quotes";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

async function shopForAction() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Supabase is not set up yet." };
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first (Customers page)." };
  return { supabase, organizationId: membership.organization.id };
}

async function siteOrigin() {
  const list = await headers();
  const origin = list.get("origin");
  if (origin) return origin;
  const host = list.get("x-forwarded-host") || list.get("host");
  return host ? `https://${host}` : "";
}

/** Saves a new design or updates an existing one. Returns { id } or { error }. */
export async function saveDesign(designId, input) {
  const shop = await shopForAction();
  if (shop.error) return shop;
  const parsed = parseDesignInput(input, PRODUCT_KEYS);
  if (parsed.error) return parsed;
  const { name, productKey, orderId, document } = parsed.value;
  const row = { name, product_key: productKey, order_id: orderId, document };

  if (designId) {
    if (!isUuid(designId)) return { error: "Unknown design." };
    const { data, error } = await shop.supabase.from("designs").update(row).eq("id", designId).select("id").maybeSingle();
    if (error) return { error: `Could not save: ${error.message}` };
    if (!data) return { error: "That design no longer exists. Save it as a new design." };
    revalidatePath("/orders");
    return { id: data.id };
  }
  const { data, error } = await shop.supabase.from("designs").insert({ ...row, organization_id: shop.organizationId }).select("id").single();
  if (error) return { error: `Could not save: ${error.message}` };
  revalidatePath("/orders");
  return { id: data.id };
}

/**
 * Snapshots the saved design as the order's next artwork version and opens a
 * proof. `svg` is the proof artwork made in the browser (all text outlined).
 * Returns { link, version } or { error }.
 */
export async function sendProof(designId, svg) {
  const shop = await shopForAction();
  if (shop.error) return shop;
  if (!isUuid(designId)) return { error: "Save the design first." };
  if (typeof svg !== "string" || !svg.startsWith("<svg")) return { error: "The proof artwork is missing." };
  const { data, error } = await shop.supabase.rpc("create_proof", { p_design_id: designId, p_svg: svg });
  if (error) return { error: error.message || "Could not create the proof." };
  revalidatePath("/orders");
  return { link: `${await siteOrigin()}/p/${data.share_token}`, version: data.version };
}

/** Sends an approved production job to one of the shop's cutters over the internet. */
export async function sendToCutter(cutterId, job) {
  const shop = await shopForAction();
  if (shop.error) return shop;
  if (!isUuid(cutterId)) return { error: "Choose a cutter." };
  if (!job || typeof job !== "object" || job.approval?.status !== "approved") return { error: "Only approved artwork goes to the cutter." };
  const { error } = await shop.supabase.rpc("send_cutter_job", { p_cutter: cutterId, p_job: job });
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { ok: true };
}
