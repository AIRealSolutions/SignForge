import { planState } from "../../lib/billing";
import { formatMoney } from "../../lib/quotes";
import { ORDER_PILL, ORDER_STATUSES } from "../../lib/orders";
import { shopToday, summarize } from "../../lib/dashboard";
import { getShopContext } from "../../lib/supabase/server";

export const metadata = { title: "Dashboard · SignForge" };
export const dynamic = "force-dynamic";

function check(result, what) {
  if (result.error) throw new Error(`Could not load ${what}: ${result.error.message}`);
  return result.data;
}

// Fictional sample shop, shown only when Supabase is not connected.
function sampleData() {
  const now = new Date();
  const ago = (days) => new Date(now.getTime() - days * 86400000).toISOString();
  const today = shopToday(now);
  const inDays = (days) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
  return {
    shopName: "Sample Sign Shop",
    customerNames: { a: "Harbor Point Realty", b: "Dune Street Coffee", c: "Marsh Hen Builders" },
    quotes: [
      { id: "s-q1", number: "Q-1007", title: "Open house sign kit", status: "draft", customer_id: "a", created_at: ago(1) },
      { id: "s-q2", number: "Q-1006", title: "Storefront hours decal", status: "sent", customer_id: "b", created_at: ago(9), sent_at: ago(8) },
    ],
    quoteTotals: { "s-q1": 412.5, "s-q2": 96 },
    orders: [
      { id: "s-o1", number: "SO-1004", status: "approved", customer_id: "a", total: 278.2, amount_paid: 139.1, due_date: inDays(2), created_at: ago(4) },
      { id: "s-o2", number: "SO-1005", status: "awaiting_proof", customer_id: "c", total: 640, amount_paid: 320, due_date: inDays(6), created_at: ago(5) },
      { id: "s-o3", number: "SO-1003", status: "awaiting_artwork", customer_id: "b", total: 150, amount_paid: 0, due_date: inDays(-1), created_at: ago(7) },
    ],
    proofs: [{ id: "s-p1", order_id: "s-o2", status: "pending", created_at: ago(4) }],
    customerCount: 3,
    productCount: 10,
  };
}

async function loadShop(shop) {
  const { supabase, organizationId } = shop;
  const [quotes, orders, customerCount, productCount, intakes, plan] = await Promise.all([
    supabase.from("quotes").select("id, number, title, status, customer_id, created_at, sent_at").eq("organization_id", organizationId).in("status", ["draft", "sent"]).order("created_at", { ascending: false }).limit(200),
    supabase.from("orders").select("id, number, status, customer_id, total, amount_paid, due_date, created_at").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(300),
    supabase.from("customers").select("id", { count: "exact", head: true }).eq("organization_id", organizationId),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("organization_id", organizationId),
    supabase.from("client_intakes").select("id, status, source, business_name, project, created_at").eq("organization_id", organizationId).eq("status", "new").order("created_at", { ascending: false }).limit(50),
    supabase.from("shop_subscriptions").select("status, trial_ends_on, paid_through").eq("organization_id", organizationId).maybeSingle(),
  ]);
  const quoteRows = check(quotes, "quotes");
  const orderRows = check(orders, "orders");
  const openOrderIds = orderRows.filter((order) => !["completed", "canceled"].includes(order.status)).map((order) => order.id);
  const [totals, proofs] = await Promise.all([
    quoteRows.length ? supabase.from("quote_totals").select("quote_id, total").in("quote_id", quoteRows.map((quote) => quote.id)) : { data: [] },
    openOrderIds.length ? supabase.from("proofs").select("id, order_id, status, created_at").in("order_id", openOrderIds) : { data: [] },
  ]);
  const customerIds = [...new Set([...quoteRows, ...orderRows].map((row) => row.customer_id))];
  const customers = customerIds.length ? check(await supabase.from("customers").select("id, name").in("id", customerIds), "customers") : [];
  return {
    shopName: shop.membership.organization.name,
    customerNames: Object.fromEntries(customers.map((customer) => [customer.id, customer.name])),
    quotes: quoteRows,
    quoteTotals: Object.fromEntries(check(totals, "quote totals").map((row) => [row.quote_id, row.total])),
    orders: orderRows,
    proofs: check(proofs, "proofs"),
    // Empty until the 2026-12-11 database update is run.
    intakes: intakes.error ? [] : intakes.data,
    // Null until the 2026-12-12 database update is run.
    plan: plan.error ? null : plan.data,
    customerCount: customerCount.count ?? 0,
    productCount: productCount.count ?? 0,
  };
}

const KIND_LABEL = {
  overdue: "Past due",
  intake: "New client",
  changes: "Customer replied",
  cut: "Ready to cut",
  design: "Needs artwork",
  pickup: "Ready",
  "follow-proof": "Follow up",
  "draft-quote": "Draft quote",
  "follow-quote": "Follow up",
};
const KIND_PILL = { intake: "info", overdue: "danger", changes: "warning", cut: "success", design: "info", pickup: "success", "follow-proof": "warning", "draft-quote": "", "follow-quote": "warning" };

export default async function DashboardPage() {
  const shop = await getShopContext("/dashboard");
  const sample = !shop;
  const data = sample ? sampleData() : await loadShop(shop);
  const { stats, attention, pipeline } = summarize(data);
  const names = data.customerNames;
  const recent = data.orders.slice(0, 8);
  const dateLine = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric" }).format(new Date());

  const setup = [
    { done: data.customerCount > 0, label: "Add your first customer", href: "/customers" },
    { done: data.productCount > 0, label: "Load the starter catalog (open any quote)", href: "/quotes" },
    { done: data.quotes.length > 0 || data.orders.length > 0, label: "Write a quote", href: "/quotes" },
    { done: data.orders.length > 0, label: "Accept a quote to create an order", href: "/quotes" },
    { done: data.proofs.length > 0 || data.orders.some((order) => order.status !== "awaiting_artwork"), label: "Design the sign and send a proof", href: "/orders" },
  ];
  const setupLeft = setup.filter((step) => !step.done).length;
  const planWarning = data.plan ? planState(data.plan, shopToday()).warning : null;

  return (
    <main className="dashboardShell">
      {planWarning && <p className="formError planWarning" role="alert">{planWarning} <a href="/settings#plan">Your plan</a></p>}
      {sample && <p className="demoBanner">Sample data: Supabase is not connected on this copy of SignForge, so this dashboard shows a made-up shop.</p>}
      <section className="dashboardHeader">
        <div>
          <p className="eyebrow">{data.shopName}</p>
          <h1 className="dashboardTitle">Today</h1>
          <p className="lede">{dateLine}. {attention.length ? `${attention.length} thing${attention.length === 1 ? "" : "s"} need${attention.length === 1 ? "s" : ""} you.` : "Nothing is waiting on you."}</p>
        </div>
        <div className="dashboardActions">
          <a className="button secondary" href="/customers">Add customer</a>
          <a className="button secondary" href="/design">Design Studio</a>
          <a className="button primary" href="/quotes">New quote</a>
        </div>
      </section>

      <section className="statGrid" aria-label="Business overview">
        <a className="statCard statLink" href="/quotes">
          <p>Open quotes</p>
          <strong>{stats.openQuotes.count}</strong>
          <span>{formatMoney(stats.openQuotes.value)} quoted</span>
        </a>
        <a className="statCard statLink" href="/orders">
          <p>Proofs with customers</p>
          <strong>{stats.waitingOnCustomers.count}</strong>
          <span>{stats.waitingOnCustomers.stale ? `${stats.waitingOnCustomers.stale} waiting 3+ days` : "None waiting long"}</span>
        </a>
        <a className="statCard statLink" href="/orders">
          <p>Open orders</p>
          <strong>{stats.openOrders.count}</strong>
          <span>{stats.openOrders.overdue ? `${stats.openOrders.overdue} past due · ` : ""}{stats.openOrders.dueThisWeek} due this week</span>
        </a>
        <a className="statCard statLink" href="/orders">
          <p>Balance to collect</p>
          <strong>{formatMoney(stats.balanceDue)}</strong>
          <span>On open orders</span>
        </a>
      </section>

      <section className="dashColumns">
        <div className="dashMain">
        <article className="panel">
          <div className="panelHeading">
            <div><p className="eyebrow">To do</p><h2>Needs you</h2></div>
          </div>
          {attention.length ? <ul className="todoList">
            {attention.slice(0, 12).map((item, index) => (
              <li key={`${item.kind}-${index}`}>
                <a href={item.href}>
                  <span className={`statusPill ${KIND_PILL[item.kind]}`}>{KIND_LABEL[item.kind]}</span>
                  <span><strong>{item.title}</strong><small>{item.detail}</small></span>
                  <span aria-hidden="true" className="todoArrow">→</span>
                </a>
              </li>
            ))}
          </ul> : <p className="formNote">You are caught up. New quotes, customer replies and approved jobs will show up here.</p>}
          {attention.length > 12 && <p className="formNote">And {attention.length - 12} more on the <a href="/orders">Orders</a> and <a href="/quotes">Quotes</a> pages.</p>}
        </article>


        <article className="panel">
          <div className="panelHeading">
            <div><p className="eyebrow">Orders</p><h2>Latest orders</h2></div>
            <a href="/orders">All orders</a>
          </div>
          {recent.length ? <div className="tableWrap">
            <table className="dataTable">
              <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Due</th><th>Total</th></tr></thead>
              <tbody>
                {recent.map((order) => (
                  <tr key={order.id}>
                    <td>{sample ? order.number : <a className="rowLink" href={`/orders/${order.id}`}>{order.number}</a>}</td>
                    <td>{names[order.customer_id] || "—"}</td>
                    <td><span className={`statusPill ${ORDER_PILL[order.status] ?? ""}`}>{ORDER_STATUSES[order.status]}</span></td>
                    <td>{order.due_date || "—"}</td>
                    <td>{formatMoney(order.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div> : <p className="formNote">No orders yet. Accept a quote to create one.</p>}
        </article>
        </div>
        <div className="dashSide">
        <article className="panel">
          <div className="panelHeading"><div><p className="eyebrow">Workflow</p><h2>Pipeline</h2></div></div>
          <div className="pipelineList">
            {pipeline.map((step) => (
              <a className="pipelineItem" href={step.href} key={step.label}><span>{step.label}</span><strong>{step.count}</strong></a>
            ))}
          </div>
        </article>

        <article className="panel">
          {setupLeft ? <>
            <div className="panelHeading"><div><p className="eyebrow">Getting started</p><h2>{setupLeft} step{setupLeft === 1 ? "" : "s"} left</h2></div></div>
            <ul className="setupList">
              {setup.map((step) => (
                <li className={step.done ? "done" : ""} key={step.label}>
                  <span aria-hidden="true">{step.done ? "✓" : "○"}</span>
                  {step.done ? <span>{step.label}</span> : <a href={step.href}>{step.label}</a>}
                </li>
              ))}
            </ul>
          </> : <>
            <div className="panelHeading"><div><p className="eyebrow">Shortcuts</p><h2>Jump to</h2></div></div>
            <ul className="setupList">
              <li><span aria-hidden="true">→</span><a href="/customers">Customers</a></li>
              <li><span aria-hidden="true">→</span><a href="/design">Design Studio</a></li>
              <li><span aria-hidden="true">→</span><a href="/production/virtual-cutter">Virtual Cutter</a></li>
            </ul>
          </>}
        </article>
        </div>
      </section>
    </main>
  );
}
