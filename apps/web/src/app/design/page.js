import styles from "./DesignStudioClient.module.css";
import DesignStudioClient from "./DesignStudioClient";
import { PRODUCT_SIZES } from "../../lib/products";
import { isUuid } from "../../lib/quotes";
import { getOptionalShop } from "../../lib/supabase/server";
import { SCHEMA_UPDATE_MESSAGE, isMissingSchema } from "../../lib/supabase/config";

export const metadata = { title: "Design Studio · SignForge" };
export const dynamic = "force-dynamic";

const OPEN_ORDER_STATUSES = ["awaiting_artwork", "awaiting_proof", "approved"];

class SchemaMissing extends Error {}

function check(result, what) {
  if (isMissingSchema(result.error)) throw new SchemaMissing(SCHEMA_UPDATE_MESSAGE);
  if (result.error) throw new Error(`Could not load ${what}: ${result.error.message}`);
  return result.data;
}

/** Everything the Design Studio needs from the shop, or a reason it has none. */
async function loadCloud(searchParams) {
  const { shop, reason } = await getOptionalShop();
  if (!shop) return { enabled: false, reason };
  const { supabase, organizationId } = shop;

  const [designs, orders] = await Promise.all([
    supabase.from("designs").select("id, name, order_id, updated_at").eq("organization_id", organizationId).order("updated_at", { ascending: false }).limit(50).then((r) => check(r, "designs")),
    supabase.from("orders").select("id, number, status, customer_id").eq("organization_id", organizationId).in("status", OPEN_ORDER_STATUSES).order("created_at", { ascending: false }).limit(100).then((r) => check(r, "orders")),
  ]);

  const customerIds = [...new Set(orders.map((order) => order.customer_id))];
  const customers = customerIds.length
    ? check(await supabase.from("customers").select("id, name").in("id", customerIds), "customers")
    : [];
  const customerName = Object.fromEntries(customers.map((customer) => [customer.id, customer.name]));
  const orderOptions = orders.map((order) => ({ id: order.id, label: `${order.number} · ${customerName[order.customer_id] || "Customer"}`, customerName: customerName[order.customer_id] || "" }));

  const cloud = { enabled: true, designs, orders: orderOptions, initialDesign: null, approval: null, presetOrderId: null };

  if (isUuid(searchParams.design)) {
    const design = check(await supabase.from("designs").select("id, name, order_id, product_key, document").eq("id", searchParams.design).maybeSingle(), "the design");
    if (design) cloud.initialDesign = { id: design.id, name: design.name, orderId: design.order_id, productKey: design.product_key, document: design.document };
  } else if (isUuid(searchParams.artwork)) {
    // Approved artwork, opened from an order for production.
    const artwork = check(await supabase.from("artwork_versions").select("id, order_id, version, design, design_id").eq("id", searchParams.artwork).maybeSingle(), "the artwork");
    if (artwork?.design) {
      const proof = check(await supabase.from("proofs").select("status, decided_by_name, decided_at").eq("artwork_version_id", artwork.id).eq("status", "approved").maybeSingle(), "the proof");
      const order = check(await supabase.from("orders").select("number, customer_id").eq("id", artwork.order_id).maybeSingle(), "the order");
      const customer = order ? check(await supabase.from("customers").select("name").eq("id", order.customer_id).maybeSingle(), "the customer") : null;
      cloud.initialDesign = {
        id: null,
        name: `${order?.number || "Order"} artwork v${artwork.version}`,
        orderId: artwork.order_id,
        productKey: PRODUCT_SIZES[artwork.design.productKey] ? artwork.design.productKey : "18x24",
        document: artwork.design,
      };
      if (proof) cloud.approval = { by: proof.decided_by_name, at: proof.decided_at, version: artwork.version, orderNumber: order?.number || "", customerName: customer?.name || "" };
    }
  } else if (isUuid(searchParams.order)) {
    cloud.presetOrderId = searchParams.order;
  }
  return cloud;
}

export default async function DesignStudioPage({ searchParams }) {
  void styles;
  let cloud;
  try {
    cloud = await loadCloud(await searchParams);
  } catch (error) {
    if (!(error instanceof SchemaMissing)) throw error;
    cloud = { enabled: false, reason: "needs-update" };
  }
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", padding: ".75rem 1.25rem", borderBottom: "1px solid #2b3441", background: "#151920", color: "#aeb6c3", fontSize: ".86rem", fontWeight: 700 }}>
        <span>Design Studio · drag, snap, align and cut-ready export</span>
        <a style={{ color: "#f59e0b", textDecoration: "none" }} href="/design/templates">Browse production templates →</a>
      </div>
      <DesignStudioClient cloud={cloud} />
    </>
  );
}
