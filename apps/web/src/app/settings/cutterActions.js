"use server";

import { revalidatePath } from "next/cache";
import { cutterConnectCommand } from "../../lib/cutters";
import { getSupabaseConfig } from "../../lib/supabase/config";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

async function shopMember() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Supabase is not set up yet." };
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first." };
  return { supabase, organizationId: membership.organization.id, role: membership.role };
}

/** Adds a cutter and returns its key and the command to paste on the Pi (shown once). */
export async function addCutter(_previous, formData) {
  const shop = await shopMember();
  if (shop.error) return shop;
  const name = String(formData.get("name") || "").trim().slice(0, 60);
  if (!name) return { error: "Give the cutter a name, like GS-24." };
  const { data, error } = await shop.supabase.rpc("add_cutter", { p_org: shop.organizationId, p_name: name });
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { name, command: cutterConnectCommand(getSupabaseConfig(), data), resetKey: Date.now() };
}

export async function removeCutter(cutterId) {
  const shop = await shopMember();
  if (shop.error) return shop;
  const { error } = await shop.supabase.rpc("remove_cutter", { p_cutter: String(cutterId) });
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { ok: true };
}

export async function takeBackCutterJob(jobId) {
  const shop = await shopMember();
  if (shop.error) return shop;
  const { error } = await shop.supabase.rpc("cancel_cutter_job", { p_job: String(jobId) });
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { ok: true };
}
