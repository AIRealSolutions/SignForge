// Production board: turning an approved proof into cut jobs, and the job states
// staff move them through. Pure (no Supabase, no fonts loaded here), so it can
// be tested.
//
// States mirror engine/src/states.rs and production_allowed_next() in
// supabase/migrations/20261215000000_production_board.sql. Keep all three in step.

import { buildProductionJob } from "./productionJob.js";
import { PRODUCT_SIZES } from "./products.js";
import { VINYL_COLORS } from "./studio.js";
import { normalizeFont } from "./fonts.js";

export const ALLOWED_NEXT = {
  imported: ["validated", "failed", "canceled"],
  validated: ["validated", "queued", "simulating", "failed", "canceled"],
  queued: ["validated", "simulating", "ready", "failed", "canceled"],
  simulating: ["ready", "failed"],
  ready: ["validated", "queued", "simulating", "operator_approved", "failed", "canceled"],
  operator_approved: ["ready", "running", "canceled"],
  running: ["paused", "completed", "failed", "canceled"],
  paused: ["running", "failed", "canceled"],
  failed: ["validated", "canceled"],
  completed: [],
  canceled: [],
};

export const JOB_STATUSES = {
  imported: "New",
  validated: "Checked",
  queued: "Queued",
  ready: "Ready to cut",
  simulating: "Simulating",
  operator_approved: "Loaded on cutter",
  running: "Cutting",
  paused: "Paused",
  completed: "Cut",
  failed: "Problem",
  canceled: "Canceled",
};

/** Board columns, left to right. Every state is in exactly one column. */
export const BOARD_COLUMNS = [
  { key: "todo", label: "To check", statuses: ["imported", "validated", "failed"], hint: "Check the cut file before it goes in the queue." },
  { key: "queue", label: "Queue", statuses: ["queued", "simulating", "ready"], hint: "Checked and waiting for the cutter." },
  { key: "cutting", label: "On the cutter", statuses: ["operator_approved", "running", "paused"], hint: "Vinyl loaded or cutting now." },
  { key: "done", label: "Cut", statuses: ["completed"], hint: "Weed, mask and apply." },
];

/**
 * The buttons a job card shows: the usual next step first. Only moves the
 * engine allows are offered; the database refuses any other.
 */
export const ACTIONS = {
  imported: [{ to: "validated", label: "Checked: cut file looks right", primary: true }],
  validated: [{ to: "queued", label: "Add to cutter queue", primary: true }],
  queued: [{ to: "ready", label: "Ready to cut", primary: true }],
  simulating: [{ to: "ready", label: "Simulation done", primary: true }],
  ready: [{ to: "operator_approved", label: "Vinyl loaded, approve cut", primary: true }, { to: "queued", label: "Back to queue" }],
  operator_approved: [{ to: "running", label: "Start cutting", primary: true }, { to: "ready", label: "Not yet" }],
  running: [{ to: "completed", label: "Cut finished", primary: true }, { to: "paused", label: "Pause" }],
  paused: [{ to: "running", label: "Resume", primary: true }],
  failed: [{ to: "validated", label: "Fixed, check again", primary: true }],
  completed: [],
  canceled: [],
};

/** Moves offered under "More": problems and cancel, where allowed. */
export function sideActions(status) {
  const out = [];
  if (ALLOWED_NEXT[status]?.includes("failed")) out.push({ to: "failed", label: "Report a problem" });
  if (ALLOWED_NEXT[status]?.includes("canceled")) out.push({ to: "canceled", label: "Cancel job" });
  return out;
}

export function canMove(from, to) {
  return Boolean(ALLOWED_NEXT[from]?.includes(to));
}

export function columnFor(status) {
  return BOARD_COLUMNS.find((column) => column.statuses.includes(status))?.key || null;
}

/** Groups job rows into board columns; canceled jobs are left off the board. */
export function groupJobs(jobs) {
  const columns = Object.fromEntries(BOARD_COLUMNS.map((column) => [column.key, []]));
  for (const job of jobs) {
    const key = columnFor(job.status);
    if (key) columns[key].push(job);
  }
  // Problems first, then the earliest due, then the oldest.
  const due = (job) => job.due_at || "9999";
  for (const list of Object.values(columns)) {
    list.sort((a, b) => (a.status === "failed") !== (b.status === "failed")
      ? (a.status === "failed" ? -1 : 1)
      : due(a).localeCompare(due(b)) || String(a.created_at).localeCompare(String(b.created_at)) || String(a.job_code || "").localeCompare(String(b.job_code || "")));
  }
  return columns;
}

/** The vinyl colors of an approved design that have something visible to cut. */
export function cutColors(objects) {
  const seen = [];
  for (const object of objects || []) {
    if (!object?.visible || !object.color || seen.includes(object.color)) continue;
    if (object.type === "text" && !String(object.text || "").trim()) continue;
    seen.push(object.color);
  }
  // Keep the design's own value: the cut SVG picks objects by exact color.
  return seen.map((value) => ({ name: VINYL_COLORS.find((color) => color.value.toLowerCase() === value.toLowerCase())?.name || value, value }));
}

/** Fonts needed to outline the design's visible text. */
export function fontsForDesign(objects) {
  return [...new Set((objects || []).filter((object) => object?.visible && object.type === "text").map((object) => normalizeFont(object.fontFamily)))];
}

const pad = (value) => String(value).padStart(2, "0");

/**
 * Job code: SF-<order number>-V<artwork version>-<color number>-<random>.
 * Unique across every shop (job_code is unique in the database) and inside the
 * contract's ^SF-[A-Z0-9-]{4,40}$ pattern.
 */
export function makeProductionJobCode({ orderNumber, version, colorIndex, random }) {
  const order = String(orderNumber || "ORDER").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 16) || "ORDER";
  const tail = String(random || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "X";
  return `SF-${order}-V${version}-${pad(colorIndex + 1)}-${tail}`;
}

/**
 * Builds one approved v0.1 job per vinyl color from an approved artwork
 * version. `artwork` is the artwork_versions row: { id, version, sha256, design }
 * where design is the immutable snapshot { objects, substrate, mirrored, productKey }.
 * `fonts` maps font names to parsed opentype.js fonts.
 */
export async function buildJobsForArtwork({
  artwork,
  proof,
  order,
  customerName,
  shopName,
  fonts,
  copies = 1,
  rollWidthInches = 24,
  machine = "roland_gs24",
  now = new Date(),
  random = () => Math.random().toString(36).slice(2, 8),
}) {
  const design = artwork?.design;
  if (!design || !Array.isArray(design.objects)) throw new Error("This proof has no saved design to cut from.");
  const productKey = design.productKey;
  const size = PRODUCT_SIZES[productKey];
  if (!size) throw new Error(`Unknown sign size "${productKey}".`);
  const objects = design.objects.map((object) => (object.type === "text" ? { ...object, fontFamily: normalizeFont(object.fontFamily) } : object));
  const colors = cutColors(objects);
  if (!colors.length) throw new Error("The approved design has nothing visible to cut.");
  const approvedBy = proof?.decided_by_name || "Customer";
  const approvedAt = proof?.decided_at ? new Date(proof.decided_at).toISOString() : now.toISOString();

  const jobs = [];
  for (const [index, color] of colors.entries()) {
    const job = await buildProductionJob({
      objects,
      productKey,
      product: size,
      color: color.value,
      colorName: color.name,
      fonts,
      customerName,
      approvedBy,
      copies,
      mirror: Boolean(design.mirrored),
      rollWidthInches,
      now,
    });
    job.jobId = makeProductionJobCode({ orderNumber: order.number, version: artwork.version, colorIndex: index, random: random() });
    job.dueAt = order.due_date ? new Date(`${order.due_date}T17:00:00Z`).toISOString() : null;
    job.approval = { status: "approved", approvedArtworkVersion: artwork.version, approvedAt, approvedBy };
    job.customer = { ...job.customer, customerId: order.customer_id || job.customer.customerId, organizationName: shopName || null };
    job.product.quantity = 1;
    job.product.notes = `${order.number}, proof v${artwork.version}, color ${index + 1} of ${colors.length}.`;
    job.artwork.version = artwork.version;
    job.artwork.colorCount = 1;
    if (machine === "roland_gs24") {
      job.machine = { ...job.machine, targetType: "roland_gs24", profileId: "roland-gs24-default" };
    }
    job.metadata = {
      ...job.metadata,
      sourceApplication: "SignForge production board",
      orderId: order.id,
      orderNumber: order.number,
      proofId: proof?.id || null,
      artworkVersionId: artwork.id,
      approvedArtworkSha256: artwork.sha256,
      colorIndex: index + 1,
      colorTotal: colors.length,
    };
    jobs.push(job);
  }
  return jobs;
}

/** Due date shown on a card, and whether it is late. `today` is YYYY-MM-DD. */
export function dueLabel(dueAt, today) {
  if (!dueAt) return null;
  const day = String(dueAt).slice(0, 10);
  const date = new Date(`${day}T12:00:00`);
  const text = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return { text, late: day < today, today: day === today };
}

/** What a job card shows, read from the stored job document. */
export function jobSummary(job) {
  const doc = job.job || {};
  return {
    colorName: doc.material?.colorName || "Vinyl",
    colorHex: doc.material?.colorHex || "#999999",
    size: doc.product ? `${doc.product.widthInches} × ${doc.product.heightInches} in` : "",
    copies: doc.production?.copies || 1,
    mirror: Boolean(doc.production?.mirror),
    productName: doc.product?.name || "",
    customer: doc.customer?.displayName || "",
    orderNumber: doc.metadata?.orderNumber || "",
    version: doc.approval?.approvedArtworkVersion || doc.artwork?.version || 1,
    colorIndex: doc.metadata?.colorIndex || 1,
    colorTotal: doc.metadata?.colorTotal || 1,
  };
}

/** True for light vinyl colors, which need a dark background to be seen. */
export function isLightColor(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!match) return false;
  const n = parseInt(match[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 160;
}
