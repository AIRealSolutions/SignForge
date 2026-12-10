"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isUuid, MANUAL_TRANSITIONS, parseAcceptForm, parseLineForm, parseQuoteForm } from "../../lib/quotes";
import { STARTER_CATALOG } from "../../lib/starterCatalog";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

// Every action runs as the signed-in user. Row Level Security and the
// database's triggers (locked lines, accept_quote checks) still apply.
async function shopForAction() {
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first." };
  return { supabase, organizationId: membership.organization.id };
}

function refresh(quoteId) {
  revalidatePath("/quotes");
  if (quoteId) revalidatePath(`/quotes/${quoteId}`);
}

export async function createQuote(_previous, formData) {
  const shop = await shopForAction();
  if (shop.error) return shop;
  const parsed = parseQuoteForm(formData);
  if (parsed.error) return parsed;

  const { data, error } = await shop.supabase
    .from("quotes")
    .insert({ ...parsed.value, organization_id: shop.organizationId })
    .select("id")
    .single();
  if (error) return { error: `Could not create the quote: ${error.message}` };
  refresh();
  redirect(`/quotes/${data.id}`);
}

export async function addQuoteLine(quoteId, _previous, formData) {
  if (!isUuid(quoteId)) return { error: "Unknown quote." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const parsed = parseLineForm(formData);
  if (parsed.error) return parsed;

  const { data: last } = await shop.supabase
    .from("quote_lines")
    .select("position")
    .eq("quote_id", quoteId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await shop.supabase.from("quote_lines").insert({
    ...parsed.value,
    quote_id: quoteId,
    organization_id: shop.organizationId,
    position: (last?.position ?? 0) + 1,
  });
  if (error) return { error: `Could not add the line: ${error.message}` };
  refresh(quoteId);
  return { message: `Added ${parsed.value.description}.`, resetKey: Date.now() };
}

export async function deleteQuoteLine(quoteId, lineId) {
  if (!isUuid(quoteId) || !isUuid(lineId)) return { error: "Unknown line." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const { data, error } = await shop.supabase.from("quote_lines").delete().eq("id", lineId).eq("quote_id", quoteId).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Line not found." };
  refresh(quoteId);
  return { ok: true };
}

/** Changes a line's quantity and unit price. Setting a price clears the agent's PRICE NEEDED tag. */
export async function updateQuoteLine(quoteId, lineId, _previous, formData) {
  if (!isUuid(quoteId) || !isUuid(lineId)) return { error: "Unknown line." };
  const quantity = Number(formData.get("quantity"));
  const unitPrice = Number(String(formData.get("unit_price") ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) return { error: "Quantity must be a whole number from 1 to 100,000." };
  if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1000000) return { error: "Unit price must be between $0 and $1,000,000." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const { data: line, error: readError } = await shop.supabase.from("quote_lines").select("details").eq("id", lineId).eq("quote_id", quoteId).maybeSingle();
  if (readError || !line) return { error: "Line not found." };
  const patch = { quantity, unit_price: Math.round(unitPrice * 100) / 100 };
  if (unitPrice > 0 && line.details?.startsWith("PRICE NEEDED")) patch.details = line.details.replace(/^PRICE NEEDED:?\s*/, "") || null;
  const { error } = await shop.supabase.from("quote_lines").update(patch).eq("id", lineId).eq("quote_id", quoteId);
  if (error) return { error: `Could not save: ${error.message}` };
  refresh(quoteId);
  return { ok: true, savedKey: Date.now() };
}

export async function setQuoteStatus(quoteId, status) {
  if (!isUuid(quoteId)) return { error: "Unknown quote." };
  const shop = await shopForAction();
  if (shop.error) return shop;

  const { data: quote, error: readError } = await shop.supabase.from("quotes").select("status").eq("id", quoteId).maybeSingle();
  if (readError) return { error: readError.message };
  if (!quote) return { error: "Quote not found." };
  if (!MANUAL_TRANSITIONS[quote.status]?.includes(status)) {
    return { error: `A ${quote.status} quote cannot be marked ${status}.` };
  }

  const patch = { status };
  if (status === "sent") patch.sent_at = new Date().toISOString();
  const { error } = await shop.supabase.from("quotes").update(patch).eq("id", quoteId);
  if (error) return { error: error.message };
  refresh(quoteId);
  return { ok: true };
}

export async function acceptQuote(quoteId, _previous, formData) {
  if (!isUuid(quoteId)) return { error: "Unknown quote." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const parsed = parseAcceptForm(formData);
  if (parsed.error) return parsed;

  const { error } = await shop.supabase.rpc("accept_quote", {
    p_quote_id: quoteId,
    p_accepted_by: parsed.value.acceptedBy,
    p_deposit_percent: parsed.value.depositFraction,
  });
  if (error) return { error: error.message };
  refresh(quoteId);
  revalidatePath("/dashboard");
  return { message: "Quote accepted and order created." };
}

export async function loadStarterCatalog(quoteId) {
  const shop = await shopForAction();
  if (shop.error) return shop;
  const rows = STARTER_CATALOG.map((product) => ({ ...product, organization_id: shop.organizationId }));
  const { error } = await shop.supabase
    .from("products")
    .upsert(rows, { onConflict: "organization_id,sku", ignoreDuplicates: true });
  if (error) return { error: `Could not load the catalog: ${error.message}` };
  refresh(isUuid(quoteId) ? quoteId : null);
  return { ok: true };
}
