"use server";

import Anthropic, { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import { revalidatePath } from "next/cache";
import { draftDocument, runDesignAgent } from "../../lib/designAgent";
import { PRODUCT_SIZES } from "../../lib/products";
import { isUuid } from "../../lib/quotes";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

const MAX_BRIEF = 2000;

async function shopForAction() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "The design agent saves its drafts once Supabase is connected." };
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first (Customers page)." };
  return { supabase, organizationId: membership.organization.id, shopName: membership.organization.name };
}

function apiProblem(error) {
  const status = error instanceof APIError ? error.status : undefined;
  if (status === 401 || status === 403) return "The Claude API key was refused. Check ANTHROPIC_API_KEY in Vercel.";
  if (status === 429 || status === 529) return "Claude is busy right now. Try again in a minute.";
  if (error instanceof APIConnectionError) return "Could not reach Claude. Try again in a minute.";
  return "The design agent hit a problem. Try again; if it keeps happening, check the server logs.";
}

/** Runs the Design agent on a brief and saves its draft as a design. */
export async function runDesignAgentAction(_previous, formData) {
  const brief = String(formData.get("brief") || "").trim();
  const productKey = String(formData.get("productKey") || "18x24");
  const orderId = String(formData.get("orderId") || "");
  const customerId = String(formData.get("customerId") || "");
  if (brief.length < 10) return { error: "Describe the sign in a sentence or two (what it is for and what it should say)." };
  if (brief.length > MAX_BRIEF) return { error: `Keep the brief under ${MAX_BRIEF} characters.` };
  if (!PRODUCT_SIZES[productKey]) return { error: "Unknown sign size." };
  if (orderId && !isUuid(orderId)) return { error: "Unknown order." };
  if (customerId && !isUuid(customerId)) return { error: "Unknown customer." };

  const shop = await shopForAction();
  if (shop.error) return shop;
  if (!process.env.ANTHROPIC_API_KEY) return { error: "The design agent is not switched on yet: add ANTHROPIC_API_KEY to the site's environment variables in Vercel, then redeploy." };

  let orderNumber;
  let customerKey = customerId;
  if (orderId) {
    const { data: order, error } = await shop.supabase.from("orders").select("number, customer_id").eq("id", orderId).maybeSingle();
    if (error || !order) return { error: "That order could not be found." };
    orderNumber = order.number;
    customerKey = order.customer_id;
  }
  let customer = null;
  if (customerKey) {
    const { data, error } = await shop.supabase.from("customers").select("name, brand_colors").eq("id", customerKey).maybeSingle();
    if (error || !data) return { error: "That customer could not be found." };
    customer = data;
  }

  let outcome;
  try {
    const client = new Anthropic({ maxRetries: 2, timeout: 120_000 });
    outcome = await runDesignAgent({
      client,
      brief,
      productKey,
      customerName: customer?.name,
      brandColors: (customer?.brand_colors || []).filter((color) => /^#[0-9a-f]{6}$/i.test(color)),
      orderNumber,
      shopName: shop.shopName,
    });
  } catch (error) {
    console.error("design agent failed", error);
    return { error: apiProblem(error) };
  }
  if (!outcome.ok) return { error: outcome.error };

  const { data, error } = await shop.supabase.from("designs").insert({
    organization_id: shop.organizationId,
    name: outcome.result.name,
    product_key: outcome.draft.productKey,
    order_id: orderId || null,
    document: draftDocument(outcome.draft),
  }).select("id").single();
  if (error) return { error: `The draft was made but could not be saved: ${error.message}` };

  revalidatePath("/orders");
  revalidatePath("/agents");
  return {
    designId: data.id,
    name: outcome.result.name,
    summary: outcome.result.summary,
    questions: outcome.result.questions,
    // People see layer names, not the ids the agent works with.
    review: outcome.review.map((issue) => ({ level: issue.level, message: issue.message.replace(/agent-\d+ \(([^)]*)\)/g, "$1") })),
    elements: outcome.draft.objects.length,
    runKey: Date.now(),
  };
}
