import { notFound } from "next/navigation";
import { SUBSCRIPTION_STATUSES, planState } from "../../lib/billing";
import { shopToday } from "../../lib/dashboard";
import { createSupabaseServerClient, getCurrentUser } from "../../lib/supabase/server";
import { PaymentForm, SubscriptionForm } from "./AdminForms";

export const metadata = { title: "SignForge admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const usd = (value) => `$${Number(value || 0).toFixed(2)}`;

/** SignForge's own back office: every shop that uses SignForge, its plan and payments. Platform admins only. */
export default async function AdminPage() {
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) notFound();
  const { data: isAdmin } = await supabase.rpc("is_platform_admin");
  if (isAdmin !== true) notFound();

  const today = shopToday();
  const { data: shops, error } = await supabase.rpc("platform_shops");
  if (error) throw new Error(`Could not load shops: ${error.message}`);
  const paying = shops.filter((shop) => shop.status === "active");
  const monthly = paying.reduce((sum, shop) => sum + Number(shop.monthly_price || 0), 0);
  const attention = shops.filter((shop) => ["danger", "warning"].includes(planState(shop, today).tone));

  return (
    <main className="appShell">
      <section className="pageHeader">
        <div>
          <p className="eyebrow">SignForge · Admin</p>
          <h1 className="pageTitle">Shops using SignForge</h1>
          <p className="pageIntro">Every shop account, its plan and what it has paid. Shops see their own plan in Settings but cannot change it. Invoices go out by hand for now; record each payment here.</p>
        </div>
      </section>

      <section className="metricGrid compactMetrics">
        <article className="metricCard"><span>Shops</span><strong>{shops.length}</strong><small>All accounts</small></article>
        <article className="metricCard"><span>Paying</span><strong>{paying.length}</strong><small>Active plans</small></article>
        <article className="metricCard"><span>Monthly revenue</span><strong>{usd(monthly)}</strong><small>Active plans</small></article>
        <article className="metricCard"><span>Need attention</span><strong>{attention.length}</strong><small>Late, ended or ending soon</small></article>
      </section>

      <section className="adminShops">
        {shops.map((shop) => {
          const state = planState(shop, today);
          return (
            <article className="panel" id={`shop-${shop.slug}`} key={shop.organization_id}>
              <div className="panelHeader">
                <div>
                  <p className="eyebrow">{shop.slug} · since {String(shop.created_at).slice(0, 10)}</p>
                  <h2>{shop.name}</h2>
                  <p className="formNote">Owner {shop.owner_email || "unknown"} · {shop.customers} customers · {shop.orders} orders · {usd(shop.monthly_price)}/month · last payment {shop.last_payment_on || "none"}</p>
                </div>
                <span className={`statusPill ${state.tone}`}>{shop.status ? state.label : "No plan"}</span>
              </div>
              <div className="adminForms">
                <div><h3>Plan</h3><SubscriptionForm shop={shop} /></div>
                <div><h3>Record a payment</h3><PaymentForm shop={shop} today={today} /></div>
              </div>
            </article>
          );
        })}
      </section>
      <p className="formNote">Statuses: {Object.values(SUBSCRIPTION_STATUSES).join(", ")}. Recording a payment that covers months sets the shop to Active and moves its paid-through date forward.</p>
    </main>
  );
}
