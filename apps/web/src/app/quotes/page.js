import { formatMoney, QUOTE_STATUSES } from "../../lib/quotes";
import { SAMPLE_QUOTES } from "../../lib/sampleData";
import { getShopContext } from "../../lib/supabase/server";
import { NewQuoteForm } from "./QuoteForms";

export const metadata = { title: "Quotes · SignForge" };

const PILL = { draft: "warning", sent: "info", accepted: "success", declined: "", expired: "" };

function StatusPill({ status }) {
  return <span className={`statusPill ${PILL[status] ?? ""}`}>{QUOTE_STATUSES[status] || status}</span>;
}

function Metrics({ quotes }) {
  const open = quotes.filter((q) => q.status === "draft" || q.status === "sent");
  const accepted = quotes.filter((q) => q.status === "accepted");
  const sum = (list) => list.reduce((total, q) => total + Number(q.total || 0), 0);
  return (
    <section className="metricGrid compactMetrics">
      <article className="metricCard"><span>Open quotes</span><strong>{open.length}</strong><small>{formatMoney(sum(open))} in draft or sent</small></article>
      <article className="metricCard"><span>Awaiting reply</span><strong>{quotes.filter((q) => q.status === "sent").length}</strong><small>Sent to customers</small></article>
      <article className="metricCard"><span>Accepted</span><strong>{accepted.length}</strong><small>{formatMoney(sum(accepted))} won</small></article>
      <article className="metricCard"><span>All quotes</span><strong>{quotes.length}</strong><small>Including declined</small></article>
    </section>
  );
}

function QuoteTable({ quotes, live }) {
  if (!quotes.length) return <p className="formNote">No quotes yet. Create your first one with the form.</p>;
  return (
    <div className="tableWrap">
      <table className="dataTable">
        <thead><tr><th>Quote</th><th>Customer</th><th>Total</th><th>Status</th></tr></thead>
        <tbody>
          {quotes.map((quote) => (
            <tr key={quote.id}>
              <td>
                {live ? <a className="rowLink" href={`/quotes/${quote.id}`}><strong>{quote.number}</strong></a> : <strong>{quote.number}</strong>}
                <small>{quote.title}</small>
              </td>
              <td>{quote.customer}</td>
              <td>{formatMoney(quote.total)}</td>
              <td><StatusPill status={quote.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Header({ shopName }) {
  return (
    <section className="pageHeader">
      <div>
        <p className="eyebrow">{shopName ? `${shopName} · Quotes` : "Pricing and estimating"}</p>
        <h1 className="pageTitle">Quotes</h1>
        <p className="pageIntro">Price signs, decals, apparel and sublimation jobs from your catalog, then turn accepted quotes into orders.</p>
      </div>
      <a className="button primary" href="#new-quote">New quote</a>
    </section>
  );
}

export default async function QuotesPage() {
  const shop = await getShopContext("/quotes");

  if (!shop) {
    return (
      <main className="appShell">
        <Header />
        <p className="demoBanner">Sample data. Quotes are saved once Supabase is connected.</p>
        <Metrics quotes={SAMPLE_QUOTES} />
        <section className="workspaceGrid">
          <div className="panel widePanel">
            <div className="panelHeader"><div><p className="eyebrow">Pipeline</p><h2>Recent quotes</h2></div></div>
            <QuoteTable live={false} quotes={SAMPLE_QUOTES} />
          </div>
          <aside className="panel" id="new-quote">
            <div className="panelHeader"><div><p className="eyebrow">Estimate</p><h2>New quote</h2></div></div>
            <p className="formNote">Creating quotes needs Supabase. See <code>apps/web/.env.example</code>.</p>
          </aside>
        </section>
      </main>
    );
  }

  const { supabase, organizationId, membership } = shop;
  const [quotesResult, customersResult] = await Promise.all([
    supabase.from("quotes").select("id, number, title, status, customer_id, created_at").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(200),
    supabase.from("customers").select("id, name, status").eq("organization_id", organizationId).order("name"),
  ]);
  if (quotesResult.error) throw new Error(`Could not load quotes: ${quotesResult.error.message}`);
  if (customersResult.error) throw new Error(`Could not load customers: ${customersResult.error.message}`);

  const quoteIds = quotesResult.data.map((q) => q.id);
  const totalsResult = quoteIds.length
    ? await supabase.from("quote_totals").select("quote_id, total").in("quote_id", quoteIds)
    : { data: [] };
  if (totalsResult.error) throw new Error(`Could not load quote totals: ${totalsResult.error.message}`);

  const customerNames = new Map(customersResult.data.map((c) => [c.id, c.name]));
  const totals = new Map(totalsResult.data.map((t) => [t.quote_id, t.total]));
  const quotes = quotesResult.data.map((q) => ({
    ...q,
    customer: customerNames.get(q.customer_id) || "Unknown customer",
    total: totals.get(q.id) ?? 0,
  }));
  const activeCustomers = customersResult.data.filter((c) => c.status !== "inactive");

  return (
    <main className="appShell">
      <Header shopName={membership.organization.name} />
      <Metrics quotes={quotes} />
      <section className="workspaceGrid">
        <div className="panel widePanel">
          <div className="panelHeader"><div><p className="eyebrow">Pipeline</p><h2>Recent quotes</h2></div></div>
          <QuoteTable live quotes={quotes} />
        </div>
        <aside className="panel" id="new-quote">
          <div className="panelHeader"><div><p className="eyebrow">Estimate</p><h2>New quote</h2></div></div>
          <NewQuoteForm customers={activeCustomers} />
        </aside>
      </section>
    </main>
  );
}
