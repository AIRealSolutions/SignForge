import { planState } from "../../lib/billing";
import { shopToday } from "../../lib/dashboard";
import { INTAKE_UPDATE_MESSAGE, isMissingSchema } from "../../lib/supabase/config";
import { getShopContext } from "../../lib/supabase/server";
import { AddWebAddressForm, PublicInfoForm, RemoveWebAddress } from "./SettingsForms";

export const metadata = { title: "Settings · SignForge" };
export const dynamic = "force-dynamic";

/** The shop's public face: home page details, the Start your project switch, and its web addresses. */
export default async function SettingsPage() {
  const context = await getShopContext("/settings");
  if (!context) {
    return <main className="appShell"><section className="pageHeader"><div><h1 className="pageTitle">Settings</h1></div></section><p className="demoBanner">Settings need Supabase. See <code>apps/web/.env.example</code>.</p></main>;
  }
  const { supabase, membership, organizationId } = context;
  const [shop, domains, plan, payments] = await Promise.all([
    supabase.from("organizations").select("name, slug, tagline, public_phone, public_email, intake_open").eq("id", organizationId).maybeSingle(),
    supabase.from("organization_domains").select("hostname, created_at").eq("organization_id", organizationId).order("created_at"),
    supabase.from("shop_subscriptions").select("plan, status, monthly_price, trial_ends_on, paid_through").eq("organization_id", organizationId).maybeSingle(),
    supabase.from("shop_payments").select("id, amount, paid_on, covers_through, method").eq("organization_id", organizationId).order("paid_on", { ascending: false }).limit(12),
  ]);
  const planInfo = plan.error ? null : plan.data;
  const state = planInfo ? planState(planInfo, shopToday()) : null;
  if (isMissingSchema(shop.error) || isMissingSchema(domains.error)) {
    return <main className="appShell"><section className="pageHeader"><div><h1 className="pageTitle">Settings</h1></div></section><p className="formError">{INTAKE_UPDATE_MESSAGE}</p></main>;
  }
  if (shop.error) throw new Error(`Could not load settings: ${shop.error.message}`);
  const canEdit = ["owner", "admin"].includes(membership.role);
  const hosts = domains.data || [];

  return (
    <main className="appShell">
      <section className="pageHeader">
        <div>
          <p className="eyebrow">{shop.data.name} · Settings</p>
          <h1 className="pageTitle">Your public pages</h1>
          <p className="pageIntro">What clients see on your home page and the Start your project form. Requests land in the <a href="/intake">Inbox</a>.</p>
        </div>
      </section>

      <section className="workspaceGrid">
        <div className="panel">
          <div className="panelHeader"><div><p className="eyebrow">Home page</p><h2>Public details</h2></div></div>
          <PublicInfoForm canEdit={canEdit} shop={shop.data} />
        </div>

        <aside className="panel">
          <div className="panelHeader"><div><p className="eyebrow">Links</p><h2>Your clients' links</h2></div></div>
          <dl className="briefList">
            {hosts.map((host) => (
              <div key={host.hostname}><dt>{host.hostname}</dt><dd><a href={`https://${host.hostname}/`}>Home page</a> · <a href={`https://${host.hostname}/start`}>Start your project</a></dd></div>
            ))}
            <div><dt>Works on any address</dt><dd><a href={`/?shop=${shop.data.slug}`}>Home page preview</a> · <a href={`/start?shop=${shop.data.slug}`}>Start your project</a></dd></div>
          </dl>
        </aside>

        <div className="panel widePanel">
          <div className="panelHeader"><div><p className="eyebrow">Domains</p><h2>Web addresses</h2></div></div>
          <p className="formNote">When someone opens one of these addresses, the home page is your shop's page and Start your project sends requests to your inbox. Staff sign in on the same address. Each address must also be added to the project in Vercel and pointed there in your DNS (GoDaddy).</p>
          {hosts.length > 0 && (
            <table className="dataTable">
              <tbody>{hosts.map((host) => <tr key={host.hostname}><td><strong>{host.hostname}</strong></td><td>{canEdit && <RemoveWebAddress hostname={host.hostname} />}</td></tr>)}</tbody>
            </table>
          )}
          {canEdit ? <AddWebAddressForm /> : <p className="formNote">Only the owner or an admin can add web addresses.</p>}
        </div>

        <div className="panel widePanel" id="plan">
          <div className="panelHeader">
            <div><p className="eyebrow">SignForge subscription</p><h2>Your plan</h2></div>
            {state && <span className={`statusPill ${state.tone}`}>{state.label}</span>}
          </div>
          {planInfo ? (
            <>
              <p className="formNote">{planInfo.plan} plan{Number(planInfo.monthly_price) > 0 ? ` · $${Number(planInfo.monthly_price).toFixed(2)} a month` : ""}{planInfo.trial_ends_on && planInfo.status === "trial" ? ` · trial ends ${planInfo.trial_ends_on}` : ""}{planInfo.paid_through ? ` · paid through ${planInfo.paid_through}` : ""}. SignForge sends invoices by email; questions about billing go to SignForge.</p>
              {state.warning && <p className="formError">{state.warning}</p>}
              {payments.data?.length > 0 && (
                <table className="dataTable">
                  <thead><tr><th>Paid on</th><th>Amount</th><th>Covers through</th></tr></thead>
                  <tbody>{payments.data.map((payment) => <tr key={payment.id}><td>{payment.paid_on}</td><td>${Number(payment.amount).toFixed(2)}{payment.method ? ` (${payment.method})` : ""}</td><td>{payment.covers_through || "—"}</td></tr>)}</tbody>
                </table>
              )}
            </>
          ) : <p className="formNote">Plan details appear after the 2026-12-12 database update.</p>}
        </div>
      </section>
    </main>
  );
}
