import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { createSupabaseServerClient } from "./server";

/** The host this request came in on (signandscreen.com, demo.signandscreen.com…), lowercased, no port. */
export async function requestHost() {
  const list = await headers();
  return String(list.get("x-forwarded-host") || list.get("host") || "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
}

/**
 * The shop whose public pages this request is for: by ?shop=<slug>, or by the
 * web address the shop added in Settings. Null when neither matches (or before
 * the 2026-12-11 database update).
 */
export const getPublicShop = cache(async (slug = null) => {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("public_shop", { p_host: await requestHost(), p_slug: slug || null });
  if (error) return null;
  return (Array.isArray(data) ? data[0] : data) || null;
});
