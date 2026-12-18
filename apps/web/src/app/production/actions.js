"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { ACTIONS, buildJobsForArtwork, canMove, fontsForDesign, sideActions } from "../../lib/production";
import { isUuid } from "../../lib/quotes";
import { loadServerFonts } from "../../lib/serverFonts";
import { PRODUCTION_UPDATE_MESSAGE, isMissingSchema } from "../../lib/supabase/config";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";

async function shopForAction() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Supabase is not set up yet." };
  const user = await getCurrentUser(supabase);
  if (!user) return { error: "Your session has expired. Sign in again." };
  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) return { error: "Create your shop first." };
  return { supabase, user, organizationId: membership.organization.id, shopName: membership.organization.name };
}

async function siteOrigin() {
  const list = await headers();
  const host = list.get("x-forwarded-host") || list.get("host");
  return host ? `${list.get("x-forwarded-proto") || "https"}://${host}` : null;
}

function plainDbError(error) {
  const message = error?.message || "";
  if (/production_jobs_one_per_color|duplicate key/i.test(message)) return "Cut jobs for this proof already exist. Cancel a job first to make it again.";
  if (/guard_production_job|production_allowed_next/.test(message) || isMissingSchema(error)) return PRODUCTION_UPDATE_MESSAGE;
  return message || "Something went wrong.";
}

/**
 * Makes the cut jobs for an order's approved proof: one per vinyl color, built
 * from the approved artwork's saved snapshot (never the editable design).
 */
export async function startProduction(orderId, _previous, formData) {
  if (!isUuid(orderId)) return { error: "Unknown order." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const { supabase } = shop;
  const copies = Math.min(100, Math.max(1, Math.floor(Number(formData?.get?.("copies")) || 1)));
  const rollWidth = Number(formData?.get?.("rollWidth")) || 24;

  const schema = await supabase.rpc("production_allowed_next", { p_from: "imported" });
  if (schema.error) return { error: isMissingSchema(schema.error) ? PRODUCTION_UPDATE_MESSAGE : schema.error.message };

  const { data: order, error: orderError } = await supabase.from("orders")
    .select("id, number, status, customer_id, due_date").eq("id", orderId).eq("organization_id", shop.organizationId).maybeSingle();
  if (orderError) return { error: orderError.message };
  if (!order) return { error: "Order not found." };
  if (["completed", "canceled"].includes(order.status)) return { error: `This order is ${order.status}.` };

  const { data: proofs, error: proofError } = await supabase.from("proofs")
    .select("id, status, decided_by_name, decided_at, artwork:artwork_versions(id, version, sha256, design)")
    .eq("order_id", orderId).eq("status", "approved");
  if (proofError) return { error: proofError.message };
  const approved = (proofs || []).filter((proof) => proof.artwork).sort((a, b) => b.artwork.version - a.artwork.version)[0];
  if (!approved) return { error: "No approved proof yet. The customer approves the proof first." };

  const { data: newer } = await supabase.from("artwork_versions").select("version").eq("order_id", orderId).gt("version", approved.artwork.version).limit(1);
  if (newer?.length) return { error: `A newer proof (v${newer[0].version}) was sent after v${approved.artwork.version} was approved. Wait for the customer to answer it.` };

  const { data: existing, error: existingError } = await supabase.from("production_jobs")
    .select("id, status").eq("proof_id", approved.id).neq("status", "canceled");
  if (existingError) return { error: plainDbError(existingError) };
  if (existing?.length) return { error: "Cut jobs for this proof are already on the production board." };

  const { data: customer } = await supabase.from("customers").select("name").eq("id", order.customer_id).maybeSingle();

  let jobs;
  try {
    const fonts = await loadServerFonts(fontsForDesign(approved.artwork.design?.objects), await siteOrigin());
    jobs = await buildJobsForArtwork({
      artwork: approved.artwork,
      proof: approved,
      order,
      customerName: customer?.name || "Customer",
      shopName: shop.shopName,
      fonts,
      copies,
      rollWidthInches: [15, 24].includes(rollWidth) ? rollWidth : 24,
    });
  } catch (error) {
    return { error: `Could not make the cut files: ${error.message}` };
  }

  const rows = jobs.map((job) => ({
    organization_id: shop.organizationId,
    order_id: order.id,
    proof_id: approved.id,
    job_code: job.jobId,
    job,
    artwork_sha256: job.artwork.sha256.toLowerCase(),
    due_at: job.dueAt,
  }));
  const { error } = await supabase.from("production_jobs").insert(rows);
  if (error) return { error: plainDbError(error) };
  revalidatePath(`/orders/${orderId}`);
  revalidatePath("/production");
  revalidatePath("/dashboard");
  return { done: true, count: rows.length };
}

/** Moves a job to its next state. The database checks the move is allowed. */
export async function moveJob(jobId, to) {
  if (!isUuid(jobId)) return { error: "Unknown job." };
  const shop = await shopForAction();
  if (shop.error) return shop;
  const { supabase } = shop;
  const { data: job, error: loadError } = await supabase.from("production_jobs")
    .select("id, status, order_id").eq("id", jobId).eq("organization_id", shop.organizationId).maybeSingle();
  if (loadError) return { error: plainDbError(loadError) };
  if (!job) return { error: "That job no longer exists." };
  const offered = [...(ACTIONS[job.status] || []), ...sideActions(job.status)].some((action) => action.to === to);
  if (!offered || !canMove(job.status, to)) return { error: `This job is ${job.status} and cannot move to ${to}. Reload the board.` };

  const patch = { status: to };
  if (to === "operator_approved" || to === "running") patch.assigned_to = shop.user.id;
  const { data, error } = await supabase.from("production_jobs").update(patch).eq("id", jobId).eq("status", job.status).select("id").maybeSingle();
  if (error) return { error: plainDbError(error) };
  if (!data) return { error: "Someone else moved this job. Reload the board." };
  revalidatePath("/production");
  revalidatePath(`/orders/${job.order_id}`);
  revalidatePath("/dashboard");
  return { done: true };
}
