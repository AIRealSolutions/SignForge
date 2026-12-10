"use server";

import Anthropic, { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import { revalidatePath } from "next/cache";
import { shopToday } from "../../lib/dashboard";
import { runReceptionAgent } from "../../lib/receptionAgent";
import { EPS_TYPE } from "../../lib/eps";
import { inspectEps } from "../../lib/epsPreview";
import { customerFromIntake, parseIntakeForm } from "../../lib/intake";
import { isUuid } from "../../lib/quotes";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

async function requireShop() {
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first." };
  return { supabase, user, organizationId: membership.organization.id, shopName: membership.organization.name };
}

/** Staff onboarding (phone call or walk-in). Saved straight to the inbox. */
export async function createStaffIntake(formData) {
  const shop = await requireShop();
  if (shop.error) return shop;
  const parsed = parseIntakeForm(formData);
  if (parsed.error) return { error: parsed.error };
  const { data, error } = await shop.supabase
    .from("client_intakes")
    .insert({ ...parsed.value, organization_id: shop.organizationId, source: "staff", created_by: shop.user.id })
    .select("id")
    .single();
  if (error) return { error: `Could not save: ${error.message}` };
  revalidatePath("/intake");
  return { intakeId: data.id };
}

/** Makes a lead customer from the request and links the two. */
export async function convertIntake(intakeId) {
  if (!isUuid(intakeId)) return { error: "Unknown request." };
  const shop = await requireShop();
  if (shop.error) return shop;
  const { data: intake, error } = await shop.supabase.from("client_intakes").select("*").eq("id", intakeId).maybeSingle();
  if (error || !intake) return { error: "Request not found." };
  if (intake.customer_id) return { customerId: intake.customer_id };

  const { data: customer, error: insertError } = await shop.supabase
    .from("customers")
    .insert({ ...customerFromIntake(intake), organization_id: intake.organization_id })
    .select("id")
    .single();
  if (insertError) return { error: `Could not create the customer: ${insertError.message}` };
  const { error: updateError } = await shop.supabase
    .from("client_intakes")
    .update({ status: "converted", customer_id: customer.id })
    .eq("id", intakeId);
  if (updateError) return { error: `Customer created, but the request was not updated: ${updateError.message}` };
  revalidatePath("/intake");
  revalidatePath(`/intake/${intakeId}`);
  revalidatePath("/customers");
  return { customerId: customer.id };
}

/** Archive (spam, duplicate, not a fit) or bring back to New. */
export async function setIntakeStatus(intakeId, status) {
  if (!isUuid(intakeId) || !["new", "archived"].includes(status)) return { error: "Unknown request." };
  const shop = await requireShop();
  if (shop.error) return shop;
  const { data, error } = await shop.supabase.from("client_intakes").update({ status }).eq("id", intakeId).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Request not found." };
  revalidatePath("/intake");
  revalidatePath(`/intake/${intakeId}`);
  return { ok: true };
}

/**
 * The receptionist reads the request and its files and writes the designer's
 * brief. Files are shown to Claude through signed links that expire in 10 minutes.
 */
export async function writeIntakeBrief(intakeId) {
  if (!isUuid(intakeId)) return { error: "Unknown request." };
  const shop = await requireShop();
  if (shop.error) return shop;
  if (!process.env.ANTHROPIC_API_KEY) return { error: "The AI team is not switched on yet: add ANTHROPIC_API_KEY to the site's environment variables in Vercel, then redeploy." };

  const { data: intake, error } = await shop.supabase
    .from("client_intakes")
    .select("*, intake_files(id, path, file_name, kind, content_type, size_bytes, created_at)")
    .eq("id", intakeId)
    .maybeSingle();
  if (error || !intake) return { error: "Request not found." };

  const stored = [...(intake.intake_files || [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const bucket = shop.supabase.storage.from("client-files");
  let urls = {};
  if (stored.length) {
    const { data: signed, error: signError } = await bucket.createSignedUrls(stored.map((file) => file.path), 600);
    if (signError) return { error: `Could not open the files: ${signError.message}` };
    urls = Object.fromEntries((signed || []).filter((row) => row.signedUrl).map((row) => [row.path, row.signedUrl]));
  }
  const files = await Promise.all(stored.map(async (file) => {
    let svgText = null;
    let epsInfo = null;
    let epsPreviewPng = null;
    if (file.content_type === "image/svg+xml") {
      const { data: blob } = await bucket.download(file.path);
      svgText = blob ? await blob.text() : null;
    }
    if (file.content_type === EPS_TYPE) {
      const { data: blob } = await bucket.download(file.path);
      if (blob) {
        const { info, png } = inspectEps(new Uint8Array(await blob.arrayBuffer()));
        epsInfo = info;
        epsPreviewPng = png ? png.toString("base64") : null;
      }
    }
    return { ...file, url: urls[file.path] || null, svgText, epsInfo, epsPreviewPng };
  }));

  let outcome;
  try {
    outcome = await runReceptionAgent({
      client: new Anthropic({ maxRetries: 2, timeout: 120_000 }),
      intake, files, shopName: shop.shopName, today: shopToday(),
    });
  } catch (problem) {
    const status = problem instanceof APIError ? problem.status : undefined;
    if (status === 401 || status === 403) return { error: "The Claude API key was refused. Check ANTHROPIC_API_KEY in Vercel." };
    if (status === 429 || status === 529) return { error: "Claude is busy right now. Try again in a minute." };
    if (status === 400) return { error: "Claude could not open one of the files. Try again; if it keeps happening, read the files yourself." };
    if (problem instanceof APIConnectionError) return { error: "Could not reach Claude. Try again in a minute." };
    console.error("Receptionist failed", problem);
    return { error: "The receptionist hit a problem. Try again; if it keeps happening, check the server logs." };
  }
  if (!outcome.ok) return { error: outcome.error };

  const { error: saveError } = await shop.supabase.from("client_intakes").update({ ai_brief: outcome.brief }).eq("id", intakeId);
  if (saveError) return { error: `The brief was written but not saved: ${saveError.message}` };
  revalidatePath(`/intake/${intakeId}`);
  revalidatePath("/intake");
  return { ok: true };
}
