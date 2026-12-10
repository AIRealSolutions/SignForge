import { notFound, redirect } from "next/navigation";
import { formatMoney, formatPercent, isUuid, QUOTE_STATUSES } from "../../../lib/quotes";
import { getShopContext } from "../../../lib/supabase/server";
import { AcceptQuoteForm, AddLineForm, DeleteLineButton, LoadCatalogButton, StatusButtons } from "../QuoteForms";

export const metadata = { title: "Quote · SignForge" };

const PILL = { draft: "warning", sent: "info", accepted: "success", declined: "", expired: "" };

function formatDate(value) {
  if (!value) return "—";
  return new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default async function QuotePage({ params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const shop = await getShopContext(`/quotes/${id}`);
  if (!shop) redirect("/quotes");
  const { supabase, organizationId } = shop;

  const { data: quote, error } = await supabase
    .from("quotes")
    .select("id, number, title, status, customer_id, due_date, tax_rate, notes, sent_at, accepted_at, accepted_by_name, created_at")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the quote: ${error.message}`);
  if (!quote) notFound();

  const [customerResult, linesResult, totalsResult, productsResult, orderResult] = await Promise.all([
    supabase.from("customers").select("name, contact_name, email, phone").eq("id", quote.customer_id).maybeSingle(),
    supabase.from("quote_lines").select("id, description, details, quantity, unit_price, line_total").eq("quote_id", id).order("position"),
    supabase.from("quote_totals").select("subtotal, tax, total").eq("quote_id", id).maybeSingle(),
    supabase.from("products").select("id, name, description, base_price").eq("organization_id", organizationId).eq("active", true).order("name"),
    supabase.from("orders").select("number, status, total, deposit_required, amount_paid").eq("quote_id", id).maybeSingle(),
  ]);
  for (const result of [customerResult, linesResult, totalsResult, productsResult, orderResult]) {
    if (result.error) throw new Error(`Could not load the quote: ${result.error.message}`);
  }

  const customer = customerResult.data;
  const lines = linesResult.data;
  const totals = totalsResult.data || { subtotal: 0, tax: 0, total: 0 };
  const products = productsResult.data;
  const order = orderResult.data;
  const editable = quote.status === "draft" || quote.status === "sent";

  return (
    <main className="appShell">
      <a className="backLink" href="/quotes">← All quotes</a>
      <section className="pageHeader">
        <div>
          <p className="eyebrow">Quote {quote.number} · Created {formatDate(quote.created_at)}</p>
          <h1 className="pageTitle">{quote.title}</h1>
          <p className="pageIntro">
            {customer?.name || "Unknown customer"}
            {customer?.contact_name ? ` · ${customer.contact_name}` : ""}
            {quote.due_date ? ` · Due ${formatDate(quote.due_date)}` : ""}
          </p>
        </div>
        <div className="quoteHeaderStatus">
          <span className={`statusPill ${PILL[quote.status] ?? ""}`}>{QUOTE_STATUSES[quote.status]}</span>
          <StatusButtons quoteId={quote.id} status={quote.status} />
        </div>
      </section>

      <section className="workspaceGrid">
        <div className="panel widePanel">
          <div className="panelHeader"><div><p className="eyebrow">Line items</p><h2>{lines.length} {lines.length === 1 ? "item" : "items"}</h2></div></div>
          {lines.length ? (
            <div className="tableWrap">
              <table className="dataTable">
                <thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Total</th>{editable && <th aria-label="Actions" />}</tr></thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.id}>
                      <td><strong>{line.description}</strong>{line.details && <small>{line.details}</small>}</td>
                      <td>{line.quantity}</td>
                      <td>{formatMoney(line.unit_price)}</td>
                      <td>{formatMoney(line.line_total)}</td>
                      {editable && <td><DeleteLineButton label={line.description} lineId={line.id} quoteId={quote.id} /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="formNote">No items yet. Add the first line with the form.</p>
          )}
          <dl className="quoteTotals">
            <div><dt>Subtotal</dt><dd>{formatMoney(totals.subtotal)}</dd></div>
            <div><dt>Sales tax ({formatPercent(quote.tax_rate)})</dt><dd>{formatMoney(totals.tax)}</dd></div>
            <div className="grandTotal"><dt>Total</dt><dd>{formatMoney(totals.total)}</dd></div>
          </dl>
          {quote.notes && <p className="formNote quoteNotes">{quote.notes}</p>}
        </div>

        <aside className="quoteSide">
          {editable && (
            <section className="panel">
              <div className="panelHeader"><div><p className="eyebrow">Pricing</p><h2>Add line</h2></div></div>
              {!products.length && <LoadCatalogButton quoteId={quote.id} />}
              <AddLineForm products={products} quoteId={quote.id} />
              <p className="formNote">Prices come from <a href="/products">Products</a>. Changing a price there does not change lines already on a quote.</p>
            </section>
          )}

          {editable && Number(totals.total) > 0 && (
            <section className="panel">
              <div className="panelHeader"><div><p className="eyebrow">Customer said yes</p><h2>Accept quote</h2></div></div>
              <AcceptQuoteForm quoteId={quote.id} total={totals.total} />
            </section>
          )}

          {quote.status === "accepted" && (
            <section className="panel">
              <div className="panelHeader"><div><p className="eyebrow">Accepted {formatDate(quote.accepted_at)}</p><h2>Order {order?.number || "created"}</h2></div></div>
              <p className="formNote">Accepted by {quote.accepted_by_name}. Lines are now locked.</p>
              {order && (
                <dl className="quoteTotals">
                  <div><dt>Order total</dt><dd>{formatMoney(order.total)}</dd></div>
                  <div><dt>Deposit required</dt><dd>{formatMoney(order.deposit_required)}</dd></div>
                  <div><dt>Paid so far</dt><dd>{formatMoney(order.amount_paid)}</dd></div>
                  <div className="grandTotal"><dt>Next step</dt><dd>{order.status === "awaiting_artwork" ? "Artwork" : order.status.replaceAll("_", " ")}</dd></div>
                </dl>
              )}
            </section>
          )}

          {!editable && quote.status !== "accepted" && (
            <section className="panel">
              <p className="formNote">This quote is {QUOTE_STATUSES[quote.status].toLowerCase()}. Move it back to draft to change it.</p>
            </section>
          )}
        </aside>
      </section>
    </main>
  );
}
