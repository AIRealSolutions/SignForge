import { redirect } from "next/navigation";
import { CUSTOMER_STATUSES, CUSTOMER_TYPES } from "../../lib/customers";
import { SAMPLE_CUSTOMERS } from "../../lib/sampleData";
import { createSupabaseServerClient, getCurrentMembership, getCurrentUser } from "../../lib/supabase/server";
import { AddCustomerForm, CreateShopForm, StatusSelect } from "./CustomerForms";

export const metadata = { title: "Customers · SignForge" };

function Metrics({ customers }) {
  const count = (status) => customers.filter((c) => c.status === status).length;
  return (
    <section className="metricGrid compactMetrics">
      <article className="metricCard"><span>Total customers</span><strong>{customers.length}</strong><small>All accounts</small></article>
      <article className="metricCard"><span>Active</span><strong>{count("active")}</strong><small>Current accounts</small></article>
      <article className="metricCard"><span>Leads</span><strong>{count("lead")}</strong><small>Not yet ordered</small></article>
      <article className="metricCard"><span>Inactive</span><strong>{count("inactive")}</strong><small>Paused or past</small></article>
    </section>
  );
}

function CustomerTable({ customers, live, query }) {
  return (
    <div className="panel widePanel">
      <div className="panelHeader">
        <div><p className="eyebrow">Account directory</p><h2>Customer list</h2></div>
        {live && (
          <form className="toolbar" method="get">
            <input aria-label="Search customers" defaultValue={query} name="q" placeholder="Search name, contact or email" />
            <button className="button secondary compact" type="submit">Search</button>
          </form>
        )}
      </div>
      {customers.length ? (
        <div className="tableWrap">
          <table className="dataTable">
            <thead><tr><th>Customer</th><th>Primary contact</th><th>Status</th></tr></thead>
            <tbody>
              {customers.map((customer) => (
                <tr key={customer.id}>
                  <td><strong>{customer.name}</strong><small>{CUSTOMER_TYPES[customer.customer_type] || customer.customer_type}{customer.tax_exempt ? " · Tax exempt" : ""}</small></td>
                  <td><strong>{customer.contact_name || "—"}</strong><small>{[customer.email, customer.phone].filter(Boolean).join(" · ") || "No contact details"}</small></td>
                  <td>
                    {live
                      ? <StatusSelect customerId={customer.id} status={customer.status} />
                      : <span className={`statusPill ${customer.status === "lead" ? "warning" : "success"}`}>{CUSTOMER_STATUSES[customer.status]}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="formNote">{query ? `No customers match “${query}”.` : "No customers yet. Add your first one with the form."}</p>
      )}
    </div>
  );
}

function Header({ shopName }) {
  return (
    <section className="pageHeader">
      <div>
        <p className="eyebrow">{shopName ? `${shopName} · Customers` : "Customer relationship management"}</p>
        <h1 className="pageTitle">Customers</h1>
        <p className="pageIntro">Manage brokerages, businesses, schools, churches, contractors, and repeat buyers from one place.</p>
      </div>
      <a className="button primary" href="#new-customer">Add customer</a>
    </section>
  );
}

export default async function CustomersPage({ searchParams }) {
  const supabase = await createSupabaseServerClient();

  // Supabase not connected yet: show fictional sample data.
  if (!supabase) {
    return (
      <main className="appShell">
        <Header />
        <p className="demoBanner">Sample data. Customers are saved once Supabase is connected.</p>
        <Metrics customers={SAMPLE_CUSTOMERS} />
        <section className="workspaceGrid">
          <CustomerTable customers={SAMPLE_CUSTOMERS} live={false} />
          <aside className="panel" id="new-customer">
            <div className="panelHeader"><div><p className="eyebrow">New account</p><h2>Add customer</h2></div></div>
            <p className="formNote">Adding customers needs Supabase. See <code>apps/web/.env.example</code>.</p>
          </aside>
        </section>
      </main>
    );
  }

  const user = await getCurrentUser(supabase);
  if (!user) redirect("/login?next=/customers");

  const membership = await getCurrentMembership(supabase, user.id);
  if (!membership) {
    return (
      <main className="appShell authShell">
        <section className="panel authPanel">
          <p className="eyebrow">Welcome to SignForge</p>
          <h1 className="pageTitle">Create your shop</h1>
          <p className="formNote">Your customers, quotes and production jobs belong to your shop. Only its members can see them.</p>
          <CreateShopForm />
        </section>
      </main>
    );
  }

  const params = await searchParams;
  const query = String(params?.q || "").trim().slice(0, 80);
  let request = supabase
    .from("customers")
    .select("id, name, customer_type, contact_name, email, phone, status, tax_exempt")
    .eq("organization_id", membership.organization.id)
    .order("name");
  if (query) {
    // Strip characters that have meaning in PostgREST filter syntax.
    const term = query.replace(/[%,()*\\]/g, " ");
    request = request.or(`name.ilike.%${term}%,contact_name.ilike.%${term}%,email.ilike.%${term}%`);
  }
  const { data: customers, error } = await request;
  if (error) throw new Error(`Could not load customers: ${error.message}`);

  return (
    <main className="appShell">
      <Header shopName={membership.organization.name} />
      <Metrics customers={customers} />
      <section className="workspaceGrid">
        <CustomerTable customers={customers} live query={query} />
        <aside className="panel" id="new-customer">
          <div className="panelHeader"><div><p className="eyebrow">New account</p><h2>Add customer</h2></div></div>
          <AddCustomerForm />
        </aside>
      </section>
    </main>
  );
}
