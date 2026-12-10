import { formatMoney } from "../../lib/quotes";
import { ORDER_PILL, ORDER_STATUSES, nextStep } from "../../lib/orders";
import { getShopContext } from "../../lib/supabase/server";

export const metadata = { title: "Orders · SignForge" };
export const dynamic = "force-dynamic";

function check(result) {
  if (result.error) throw new Error(`Could not load orders: ${result.error.message}`);
  return result.data;
}

export default async function OrdersPage() {
  const shop = await getShopContext("/orders");
  if (!shop) {
    return (
      <main className="appShell">
        <section className="pageHeader"><div><p className="eyebrow">Production</p><h1 className="pageTitle">Orders</h1>
          <p className="pageIntro">Orders appear here when a quote is accepted. This page needs the Supabase connection, which is not set up on this copy of SignForge.</p></div></section>
      </main>
    );
  }
  const { supabase, organizationId } = shop;
  const orders = check(await supabase.from("orders").select("id, number, status, customer_id, total, deposit_required, amount_paid, due_date, created_at").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(200));
  const customerIds = [...new Set(orders.map((order) => order.customer_id))];
  const customers = customerIds.length ? check(await supabase.from("customers").select("id, name").in("id", customerIds)) : [];
  const names = Object.fromEntries(customers.map((customer) => [customer.id, customer.name]));
  const open = orders.filter((order) => !["completed", "canceled"].includes(order.status));
  const count = (status) => orders.filter((order) => order.status === status).length;

  return (
    <main className="appShell">
      <section className="pageHeader">
        <div><p className="eyebrow">Production</p><h1 className="pageTitle">Orders</h1><p className="pageIntro">Accepted quotes become orders. Design the artwork, send a proof, and export the approved job to the cutter.</p></div>
      </section>
      <section className="metricGrid">
        <div className="metricCard"><span>Open orders</span><strong>{open.length}</strong></div>
        <div className="metricCard"><span>Need artwork</span><strong>{count("awaiting_artwork")}</strong></div>
        <div className="metricCard"><span>Proof sent</span><strong>{count("awaiting_proof")}</strong></div>
        <div className="metricCard"><span>Approved, ready to cut</span><strong>{count("approved")}</strong></div>
      </section>
      <section className="panel">
        {orders.length ? (
          <div className="tableWrap">
            <table className="dataTable">
              <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Next step</th><th>Total</th></tr></thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td><a className="rowLink" href={`/orders/${order.id}`}>{order.number}</a></td>
                    <td>{names[order.customer_id] || "—"}</td>
                    <td><span className={`statusPill ${ORDER_PILL[order.status] ?? ""}`}>{ORDER_STATUSES[order.status]}</span></td>
                    <td>{nextStep(order.status)}</td>
                    <td>{formatMoney(order.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="formNote">No orders yet. Accept a quote on the <a href="/quotes">Quotes</a> page to create one.</p>}
      </section>
    </main>
  );
}
