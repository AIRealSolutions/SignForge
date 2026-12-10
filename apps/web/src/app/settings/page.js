import { planState } from "../../lib/billing";
import { shopToday } from "../../lib/dashboard";
import { getSupabaseConfig, isMissingSchema } from "../../lib/supabase/config";
import { getShopContext } from "../../lib/supabase/server";
import { logoUrl } from "../../lib/shopSite";
import { AddWebAddressForm, LogoForm, PublicInfoForm, RemoveWebAddress } from "./SettingsForms";
import { AddCutterForm, RemoveCutter, TakeBackJob } from "./CutterForms";
import { cutterJobLabel, seenLabel } from "../../lib/cutters";

export const metadata = { title: "Settings · SignForge" };
export const dynamic = "force-dynamic";

/** The shop's public face: home page details, the Start your project switch, and its web addresses. */
export default async function SettingsPage() {
  const context = await getShopContext("/settings");
  if (!context) {
    return <main className="appShell"><section className="pageHeader"><div><h1 className="pageTitle">Settings</h1></div></section><p className="demoBanner">Settings need Supabase. See <code>apps/web/.env.example</code>.</p></main>;
  }
  const { supabase, membership, organizationId } = context;
  const [shop, domains, plan, payments, cutters, cutterJobs] = await Promise.all([
    supabase.from("organizations").select("name, slug, tagline, public_phone, public_email, intake_open, brand_color, logo_path, about, service_area, hours, street_address").eq("id", organizationId).maybeSingle(),
    supabase.from("organization_domains").select("hostname, created_at").eq("organization_id", organizationId).order("created_at"),
    supabase.from("shop_subscriptions").select("plan, status, monthly_price, trial_ends_on, paid_through").eq("organization_id", organizationId).maybeSingle(),
    supabase.from("shop_payments").select("id, amount, paid_on, covers_through, method").eq("organization_id", organizationId).order("paid_on", { ascending: false }).limit(12),
    supabase.from("cutters").select("id, name, last_seen_at, created_at").eq("organization_id", organizationId).order("created_at"),
    supabase.from("cutter_jobs").select("id, job_code, status, note, cutter_id, created_at, job->product->>name").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(15),
  ]);
  const cuttersReady = !cutters.error && !cutterJobs.error;
  const cutterName = Object.fromEntries((cutters.data || []).map((c) => [c.id, c.name]));
  const planInfo = plan.error ? null : plan.data;
  const state = planInfo ? planState(planInfo, shopToday()) : null;
  if (isMissingSchema(shop.error) || isMissingSchema(domains.error)) {
    const SHOP_SITE_UPDATE_MESSAGE = "The database needs the latest update. Run the newest SQL file from Claude (supabase/migrations/20261213000000_shop_website.sql, and 20261211/20261212 if not run yet) in the Supabase SQL Editor.";
    return <main className="appShell"><section className="pageHeader"><div><h1 className="pageTitle">Settings</h1></div></section><p className="formError">{SHOP_SITE_UPDATE_MESSAGE}</p></main>;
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
          <div className="panelHeader"><div><p className="eyebrow">Home page</p><h2>Your website</h2></div></div>
          <h3>Logo</h3>
          <LogoForm canEdit={canEdit} logoUrl={logoUrl(getSupabaseConfig()?.url, shop.data.logo_path)} organizationId={organizationId} />
          <h3>Details</h3>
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

        <div className="panel widePanel" id="cutters">
          <div className="panelHeader"><div><p className="eyebrow">Production</p><h2>Cutters</h2></div></div>
          {!cuttersReady ? (
            <p className="formNote">Sending jobs to a cutter over the internet needs the 2026-12-15 database update (supabase/migrations/20261215000000_cutter_queue.sql).</p>
          ) : (
            <>
              <p className="formNote">The Raspberry Pi next to your cutter picks up jobs sent from the Design Studio (choose the cutter as the Device, then Send to production). Nothing cuts until someone at the cutter types the job ID to approve it.</p>
              {cutters.data.length > 0 && (
                <table className="dataTable">
                  <tbody>{cutters.data.map((c) => <tr key={c.id}><td><strong>{c.name}</strong></td><td>{seenLabel(c.last_seen_at)}</td><td>{canEdit && <RemoveCutter id={c.id} name={c.name} />}</td></tr>)}</tbody>
                </table>
              )}
              {canEdit ? <AddCutterForm /> : <p className="formNote">Only the owner or an admin can add a cutter.</p>}
              {cutterJobs.data.length > 0 && (
                <>
                  <h3>Recent jobs sent</h3>
                  <table className="dataTable">
                    <thead><tr><th>Job</th><th>What</th><th>Cutter</th><th>Status</th><th></th></tr></thead>
                    <tbody>{cutterJobs.data.map((j) => (
                      <tr key={j.id}>
                        <td><code>{j.job_code}</code></td>
                        <td>{j.name || "—"}</td>
                        <td>{cutterName[j.cutter_id] || "—"}</td>
                        <td><span className={`statusPill ${j.status === "failed" ? "danger" : j.status === "completed" ? "success" : j.status === "received" ? "warning" : "info"}`}>{cutterJobLabel(j.status)}</span>{j.note && <small className="formNote"> {j.note}</small>}</td>
                        <td>{j.status === "sent" && <TakeBackJob id={j.id} />}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </>
              )}
            </>
          )}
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
