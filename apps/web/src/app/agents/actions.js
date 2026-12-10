"use server";

import Anthropic, { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { draftDocument, runDesignAgent } from "../../lib/designAgent";
import { shopToday } from "../../lib/dashboard";
import { PRODUCT_SIZES } from "../../lib/products";
import { isUuid } from "../../lib/quotes";
import { quoteLineRows, runSalesAgent } from "../../lib/salesAgent";
import { followUpItems, replyItem, runServiceAgent } from "../../lib/serviceAgent";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

const MAX_BRIEF = 2000;
const MAX_REQUEST = 4000;

const newClient = () => new Anthropic({ maxRetries: 2, timeout: 120_000 });

async function shopForAction() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "The design agent saves its drafts once Supabase is connected." };
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first (Customers page)." };
  if (!process.env.ANTHROPIC_API_KEY) return { error: "The AI team is not switched on yet: add ANTHROPIC_API_KEY to the site's environment variables in Vercel, then redeploy." };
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
    const client = newClient();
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

/** Runs the Sales agent on a customer's request and saves a draft quote. */
export async function runSalesAgentAction(_previous, formData) {
  const request = String(formData.get("request") || "").trim();
  const customerId = String(formData.get("customerId") || "");
  const taxText = String(formData.get("taxPercent") ?? "").trim();
  const taxPercent = taxText === "" ? 0 : Number(taxText);
  if (request.length < 10) return { error: "Paste the customer's email or your call notes (what they want, how many, when)." };
  if (request.length > MAX_REQUEST) return { error: `Keep the request under ${MAX_REQUEST} characters.` };
  if (!isUuid(customerId)) return { error: "Choose the customer the quote is for." };
  if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent >= 25) return { error: "Tax rate must be between 0 and 25%." };

  const shop = await shopForAction();
  if (shop.error) return shop;

  const [customerResult, productsResult] = await Promise.all([
    shop.supabase.from("customers").select("name, tax_exempt").eq("id", customerId).maybeSingle(),
    shop.supabase.from("products").select("id, sku, name, category, description, width_inches, height_inches, material, base_price, setup_fee, turnaround_days, active").eq("organization_id", shop.organizationId).eq("active", true).order("name").limit(300),
  ]);
  if (customerResult.error || !customerResult.data) return { error: "That customer could not be found." };
  if (productsResult.error) return { error: `Could not load your products: ${productsResult.error.message}` };
  const customer = customerResult.data;
  const taxRate = customer.tax_exempt ? 0 : Math.round(taxPercent * 100) / 10000;

  let outcome;
  try {
    outcome = await runSalesAgent({ client: newClient(), request, catalog: productsResult.data, customerName: customer.name, shopName: shop.shopName, today: shopToday(), taxRate });
  } catch (error) {
    console.error("sales agent failed", error);
    return { error: apiProblem(error) };
  }
  if (!outcome.ok) return { error: outcome.error };

  const questions = outcome.result.questions && !/^none\.?$/i.test(outcome.result.questions) ? `\nQuestions: ${outcome.result.questions}` : "";
  const { data: quote, error } = await shop.supabase.from("quotes").insert({
    organization_id: shop.organizationId,
    customer_id: customerId,
    title: outcome.result.title,
    due_date: outcome.result.dueDate,
    tax_rate: taxRate,
    notes: `Drafted by the Sales agent. ${outcome.result.summary}${questions}`.slice(0, 4000),
  }).select("id, number").single();
  if (error) return { error: `The quote was drafted but could not be saved: ${error.message}` };

  const rows = quoteLineRows(outcome.draft).map((row) => ({ ...row, organization_id: shop.organizationId, quote_id: quote.id }));
  const lines = await shop.supabase.from("quote_lines").insert(rows);
  if (lines.error) {
    await shop.supabase.from("quotes").delete().eq("id", quote.id);
    return { error: `The quote lines could not be saved: ${lines.error.message}` };
  }

  revalidatePath("/quotes");
  revalidatePath("/dashboard");
  return {
    quoteId: quote.id,
    number: quote.number,
    title: outcome.result.title,
    summary: outcome.result.summary,
    questions: outcome.result.questions,
    lineCount: rows.length,
    unpriced: outcome.draft.lines.filter((line) => line.needsPrice).length,
    total: outcome.totals.total / 100,
    taxExempt: customer.tax_exempt,
    runKey: Date.now(),
  };
}

async function siteOrigin() {
  const list = await headers();
  const origin = list.get("origin");
  if (origin) return origin;
  const host = list.get("x-forwarded-host") || list.get("host");
  return host ? `https://${host}` : "";
}

const OPEN_ORDER_STATUSES = ["awaiting_artwork", "awaiting_proof", "approved", "in_production", "ready"];
const CUSTOMER_FIELDS = "id, name, contact_name, email, phone";

/** Loads quotes, orders, proofs and totals, for the whole shop or one customer. */
async function loadWork(shop, customerId) {
  const scope = (query) => (customerId ? query.eq("customer_id", customerId) : query);
  const [quotes, orders] = await Promise.all([
    scope(shop.supabase.from("quotes").select("id, number, title, status, customer_id, sent_at, created_at, due_date").eq("organization_id", shop.organizationId).in("status", customerId ? ["draft", "sent"] : ["sent"])).limit(200),
    scope(shop.supabase.from("orders").select("id, number, status, customer_id, total, amount_paid, due_date, created_at").eq("organization_id", shop.organizationId).in("status", OPEN_ORDER_STATUSES)).limit(300),
  ]);
  if (quotes.error || orders.error) throw new Error((quotes.error || orders.error).message);
  const [totals, proofs] = await Promise.all([
    quotes.data.length ? shop.supabase.from("quote_totals").select("quote_id, total").in("quote_id", quotes.data.map((quote) => quote.id)) : { data: [] },
    orders.data.length ? shop.supabase.from("proofs").select("order_id, status, created_at, share_token").in("order_id", orders.data.map((order) => order.id)) : { data: [] },
  ]);
  if (totals.error || proofs.error) throw new Error((totals.error || proofs.error).message);
  return { quotes: quotes.data, orders: orders.data, proofs: proofs.data, quoteTotals: Object.fromEntries(totals.data.map((row) => [row.quote_id, Number(row.total)])) };
}

/** Runs the Customer service agent: today's follow-ups, or a reply to one customer. Nothing is sent. */
export async function runServiceAgentAction(_previous, formData) {
  const mode = formData.get("mode") === "reply" ? "reply" : "followups";
  const customerId = String(formData.get("customerId") || "");
  const message = String(formData.get("message") || "").trim();
  if (mode === "reply") {
    if (!isUuid(customerId)) return { error: "Choose the customer you are replying to." };
    if (message.length < 5) return { error: "Paste the customer's message." };
    if (message.length > 4000) return { error: "Keep the message under 4,000 characters." };
  }
  const shop = await shopForAction();
  if (shop.error) return shop;
  const origin = await siteOrigin();

  let items;
  try {
    if (mode === "reply") {
      const { data: customer, error } = await shop.supabase.from("customers").select(CUSTOMER_FIELDS).eq("id", customerId).maybeSingle();
      if (error || !customer) return { error: "That customer could not be found." };
      items = [replyItem({ customer, message, origin, ...(await loadWork(shop, customerId)) })];
    } else {
      const work = await loadWork(shop, null);
      const ids = [...new Set([...work.quotes, ...work.orders].map((row) => row.customer_id))];
      const { data: rows, error } = ids.length ? await shop.supabase.from("customers").select(CUSTOMER_FIELDS).in("id", ids) : { data: [] };
      if (error) return { error: `Could not load customers: ${error.message}` };
      items = followUpItems({ ...work, customers: Object.fromEntries(rows.map((row) => [row.id, row])), origin });
      if (!items.length) return { message: "Nothing to follow up on right now: no proofs waiting 3+ days, no quotes sent 7+ days ago without an answer, no orders ready for pickup.", runKey: Date.now() };
    }
  } catch (error) {
    console.error("service agent: loading failed", error);
    return { error: "Could not load the shop's quotes and orders." };
  }

  let outcome;
  try {
    outcome = await runServiceAgent({ client: newClient(), items, shopName: shop.shopName, today: shopToday() });
  } catch (error) {
    console.error("service agent failed", error);
    return { error: apiProblem(error) };
  }
  if (!outcome.ok) return { error: outcome.error };
  return { mode, messages: outcome.messages, skipped: outcome.skipped, summary: outcome.summary, runKey: Date.now() };
}
