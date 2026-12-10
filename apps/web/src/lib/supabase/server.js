import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseConfig } from "./config";

/** Supabase client for server components, server actions and route handlers. Returns null when Supabase is not configured. */
export async function createSupabaseServerClient() {
  const config = getSupabaseConfig();
  if (!config) return null;
  const cookieStore = await cookies();
  return createServerClient(config.url, config.key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server components cannot set cookies. The proxy refreshes the session instead.
        }
      },
    },
  });
}

/** The signed-in user's verified claims, or null. */
export async function getCurrentUser(supabase) {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return { id: data.claims.sub, email: data.claims.email ?? null };
}

/** The user's first organization membership, with the organization's name. */
export async function getCurrentMembership(supabase, userId) {
  const { data, error } = await supabase
    .from("organization_members")
    .select("role, organization:organizations(id, name, slug)")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not load your shop: ${error.message}`);
  return data?.organization ? { role: data.role, organization: data.organization } : null;
}

/**
 * For pages that need a signed-in shop member. Returns null when Supabase is
 * not configured (the page shows sample data). Otherwise redirects to login,
 * or to the create-your-shop step on /customers, as needed.
 */
export async function getShopContext(returnTo) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  const user = await getCurrentUser(supabase);
  if (!user) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) redirect("/customers");
  return { supabase, user, membership, organizationId: membership.organization.id };
}

/**
 * For pages that work without an account but add shop features when signed in
 * (the Design Studio). Never redirects. `reason` says why there is no shop:
 * "not-configured", "signed-out" or "no-shop".
 */
export async function getOptionalShop() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { shop: null, reason: "not-configured" };
  const user = await getCurrentUser(supabase);
  if (!user) return { shop: null, reason: "signed-out" };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { shop: null, reason: "no-shop" };
  return { shop: { supabase, user, membership, organizationId: membership.organization.id }, reason: null };
}
