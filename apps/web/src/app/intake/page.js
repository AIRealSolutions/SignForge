import { CUSTOMER_TYPES, INTAKE_STATUSES } from "../../lib/intake";
import { INTAKE_UPDATE_MESSAGE, isMissingSchema } from "../../lib/supabase/config";
import { getShopContext } from "../../lib/supabase/server";

export const metadata = { title: "Inbox · SignForge" };
export const dynamic = "force-dynamic";

function when(value) {
  return new Date(value).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** New client requests from the Start your project form and from staff. */
export default async function IntakeInboxPage({ searchParams }) {
  const context = await getShopContext("/intake");
  const status = INTAKE_STATUSES[(await searchParams)?.status] ? (await searchParams).status : "new";

  if (!context) {
    return (
      <main className="appShell">
        <section className="pageHeader"><div><p className="eyebrow">Receptionist</p><h1 className="pageTitle">Inbox</h1></div></section>
        <p className="demoBanner">The inbox needs Supabase. See <code>apps/web/.env.example</code>.</p>
      </main>
    );
  }

  const { supabase, membership, organizationId } = context;
  const [list, counts, shop] = await Promise.all([
    supabase.from("client_intakes")
      .select("id, status, source, business_name, contact_name, email, phone, customer_type, project, needed_by, created_at, ai_brief, intake_files(count)")
      .eq("organization_id", organizationId).eq("status", status)
      .order("created_at", { ascending: false }).limit(100),
    supabase.from("client_intakes").select("status").eq("organization_id", organizationId),
    supabase.from("organizations").select("slug, intake_open, organization_domains(hostname)").eq("id", organizationId).maybeSingle(),
  ]);
  const missing = isMissingSchema(list.error) || isMissingSchema(shop.error);
  if (list.error && !missing) throw new Error(`Could not load the inbox: ${list.error.message}`);
  const intakes = list.data || [];
  const count = (key) => (counts.data || []).filter((row) => row.status === key).length;
  const domain = shop.data?.organization_domains?.[0]?.hostname;
  const publicLink = domain ? `https://${domain}/start` : shop.data ? `/start?shop=${shop.data.slug}` : null;

  return (
    <main className="appShell">
      <section className="pageHeader">
        <div>
          <p className="eyebrow">{membership.organization.name} · Receptionist</p>
          <h1 className="pageTitle">Inbox</h1>
          <p className="pageIntro">New clients who filled in Start your project, and clients you took down on the phone. Open one to read the AI brief, see their logos and photos, and make them a customer.</p>
        </div>
        <a className="button primary" href="/intake/new">New client</a>
      </section>

      {missing && <p className="formError">{INTAKE_UPDATE_MESSAGE}</p>}

      {!missing && (
        <>
          <section className="panel">
            <p className="formNote">
              Your clients' link: {publicLink ? <a href={publicLink}>{publicLink}</a> : "—"}
              {shop.data && !shop.data.intake_open && " (turned off in Settings)"}
              {" · "}<a href="/settings">Settings</a>
            </p>
          </section>

          <nav className="agentTabs" aria-label="Request status">
            {Object.entries(INTAKE_STATUSES).map(([key, label]) => (
              <a aria-current={key === status ? "page" : undefined} className={key === status ? "active" : ""} href={`/intake?status=${key}`} key={key}>{label} ({count(key)})</a>
            ))}
          </nav>

          <div className="panel widePanel">
            {intakes.length ? (
              <div className="tableWrap">
                <table className="dataTable">
                  <thead><tr><th>Client</th><th>Wants</th><th>Received</th></tr></thead>
                  <tbody>
                    {intakes.map((intake) => (
                      <tr key={intake.id}>
                        <td>
                          <a href={`/intake/${intake.id}`}><strong>{intake.business_name}</strong></a>
                          <small>{[intake.contact_name, CUSTOMER_TYPES[intake.customer_type], intake.email || intake.phone].filter(Boolean).join(" · ")}</small>
                        </td>
                        <td>
                          <span>{intake.project.length > 110 ? `${intake.project.slice(0, 110)}…` : intake.project}</span>
                          <small>{[intake.intake_files?.[0]?.count ? `${intake.intake_files[0].count} file${intake.intake_files[0].count === 1 ? "" : "s"}` : "No files", intake.needed_by && `by ${intake.needed_by}`, intake.ai_brief && "Brief ready"].filter(Boolean).join(" · ")}</small>
                        </td>
                        <td><span>{when(intake.created_at)}</span><small>{intake.source === "web" ? "Website" : "Staff"}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="formNote">{status === "new" ? "No new requests. Share your clients' link, or add one yourself with New client." : "Nothing here."}</p>
            )}
          </div>
        </>
      )}
    </main>
  );
}
