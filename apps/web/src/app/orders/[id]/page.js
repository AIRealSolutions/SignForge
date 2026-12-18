import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { formatMoney, isUuid } from "../../../lib/quotes";
import { ORDER_PILL, ORDER_STATUSES, PROOF_STATUSES, nextStep } from "../../../lib/orders";
import { getShopContext } from "../../../lib/supabase/server";
import { PRODUCTION_UPDATE_MESSAGE, SCHEMA_UPDATE_MESSAGE, isMissingSchema } from "../../../lib/supabase/config";
import { CopyLink, RecordApprovalForm } from "../OrderForms";
import { StartProductionForm } from "../../production/ProductionForms";
import { JOB_STATUSES, cutColors, jobSummary } from "../../../lib/production";

export const metadata = { title: "Order · SignForge" };
export const dynamic = "force-dynamic";

function check(result, what) {
  if (isMissingSchema(result.error)) throw new Error(SCHEMA_UPDATE_MESSAGE);
  if (result.error) throw new Error(`Could not load ${what}: ${result.error.message}`);
  return result.data;
}

const formatDate = (value) => (value ? new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");

export default async function OrderPage({ params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const shop = await getShopContext(`/orders/${id}`);
  if (!shop) redirect("/orders");
  const { supabase, organizationId } = shop;

  const order = check(await supabase.from("orders").select("id, number, status, customer_id, quote_id, total, deposit_required, amount_paid, due_date, created_at").eq("id", id).eq("organization_id", organizationId).maybeSingle(), "the order");
  if (!order) notFound();

  let loaded;
  try {
    loaded = await Promise.all([
    supabase.from("customers").select("name, contact_name, email, phone").eq("id", order.customer_id).maybeSingle().then((r) => check(r, "the customer")),
    order.quote_id ? supabase.from("quotes").select("id, number, title").eq("id", order.quote_id).maybeSingle().then((r) => check(r, "the quote")) : null,
    supabase.from("designs").select("id, name, updated_at").eq("order_id", id).order("updated_at", { ascending: false }).then((r) => check(r, "designs")),
    supabase.from("artwork_versions").select("id, version, file_name, created_at").eq("order_id", id).order("version", { ascending: false }).then((r) => check(r, "artwork")),
    supabase.from("proofs").select("id, artwork_version_id, status, decided_by_name, decided_at, customer_comment, share_token, created_at").eq("order_id", id).then((r) => check(r, "proofs")),
    ]);
  } catch (error) {
    if (error.message !== SCHEMA_UPDATE_MESSAGE) throw error;
    return (
      <main className="appShell">
        <a className="backLink" href="/orders">← All orders</a>
        <section className="panel"><h1 className="pageTitle">Order {order.number}</h1><p className="formError">{SCHEMA_UPDATE_MESSAGE}</p></section>
      </main>
    );
  }
  const [customer, quote, designs, artwork, proofs] = loaded;
  const list = await headers();
  const origin = `${list.get("x-forwarded-proto") || "https"}://${list.get("x-forwarded-host") || list.get("host")}`;
  const proofFor = Object.fromEntries(proofs.map((proof) => [proof.artwork_version_id, proof]));
  const latestVersion = artwork[0]?.version;
  const approved = artwork.find((item) => proofFor[item.id]?.status === "approved");

  // Production jobs (the 2026-12-15 update). Without it, the section says what to run.
  const jobsResult = await supabase.from("production_jobs").select("id, job_code, status, proof_id, job").eq("order_id", id).order("created_at");
  const productionReady = !jobsResult.error;
  const jobs = jobsResult.data || [];
  const approvedProof = approved ? proofFor[approved.id] : null;
  const activeJobs = jobs.filter((job) => job.status !== "canceled" && job.proof_id === approvedProof?.id);
  const approvedIsLatest = approved && approved.version === latestVersion;
  let approvedColors = 0;
  if (approved && productionReady && !activeJobs.length) {
    const snapshot = await supabase.from("artwork_versions").select("design").eq("id", approved.id).maybeSingle();
    approvedColors = cutColors(snapshot.data?.design?.objects).length;
  }
  const canStart = productionReady && approvedIsLatest && !activeJobs.length && approvedColors > 0 && !["completed", "canceled"].includes(order.status);

  return (
    <main className="appShell">
      <a className="backLink" href="/orders">← All orders</a>
      <section className="pageHeader">
        <div>
          <p className="eyebrow">Order {order.number} · Created {formatDate(order.created_at)}</p>
          <h1 className="pageTitle">{customer?.name || "Customer"}</h1>
          <p className="pageIntro">
            {quote ? <>From quote <a href={`/quotes/${quote.id}`}>{quote.number}</a> · {quote.title}</> : "No quote"}
            {order.due_date ? ` · Due ${formatDate(order.due_date)}` : ""}
          </p>
        </div>
        <div className="quoteHeaderStatus">
          <span className={`statusPill ${ORDER_PILL[order.status] ?? ""}`}>{ORDER_STATUSES[order.status]}</span>
          <p className="formNote">{nextStep(order.status)}</p>
        </div>
      </section>

      <section className="workspaceGrid">
        <div className="panel widePanel">
          <div className="panelHeader">
            <div><p className="eyebrow">Artwork</p><h2>Designs and proofs</h2></div>
            <a className="button primary compact" href={`/design?order=${order.id}`}>New design for this order</a>
          </div>
          {approved && <p className="formSuccess orderCallout">
            Proof v{approved.version} is approved. {activeJobs.length ? <>Its cut jobs are on the <a href="/production">production board</a>.</> : <>Start production below to put its cut jobs on the <a href="/production">production board</a>.</>} You can also <a href={`/design?artwork=${approved.id}`}>open the approved artwork</a> in the Design Studio.
          </p>}
          {designs.length > 0 && <>
            <h3 className="subheading">Saved designs</h3>
            <ul className="plainList">
              {designs.map((design) => <li key={design.id}><a href={`/design?design=${design.id}`}>{design.name}</a> <small>updated {formatDate(design.updated_at)}</small></li>)}
            </ul>
          </>}
          <h3 className="subheading">Proofs sent</h3>
          {artwork.length ? (
            <div className="tableWrap">
              <table className="dataTable">
                <thead><tr><th>Version</th><th>Status</th><th>Customer answer</th><th>Link</th></tr></thead>
                <tbody>
                  {artwork.map((item) => {
                    const proof = proofFor[item.id];
                    const replaced = item.version !== latestVersion && proof?.status === "pending";
                    return (
                      <tr key={item.id}>
                        <td><strong>v{item.version}</strong><small>{item.file_name} · {formatDate(item.created_at)}</small></td>
                        <td>{proof ? <span className={`statusPill ${proof.status === "approved" ? "success" : proof.status === "pending" ? "info" : ""}`}>{replaced ? "Replaced" : PROOF_STATUSES[proof.status]}</span> : "—"}</td>
                        <td>
                          {proof?.decided_by_name && <><strong>{proof.decided_by_name}</strong><small>{formatDate(proof.decided_at)}</small></>}
                          {proof?.customer_comment && <blockquote className="proofComment">{proof.customer_comment}</blockquote>}
                          {proof?.status === "pending" && !replaced && <RecordApprovalForm orderId={order.id} proofId={proof.id} />}
                        </td>
                        <td>{proof && <><a href={`/p/${proof.share_token}`} rel="noreferrer" target="_blank">Open</a> · <CopyLink link={`${origin}/p/${proof.share_token}`} /></>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className="formNote">No proofs yet. Open the Design Studio, link the design to this order and click <strong>Send proof</strong>.</p>}

          <h3 className="subheading">Production</h3>
          {!productionReady
            ? <p className="formError">{isMissingSchema(jobsResult.error) ? PRODUCTION_UPDATE_MESSAGE : `Could not load production jobs: ${jobsResult.error.message}`}</p>
            : <>
              {jobs.length > 0 && (
                <ul className="productionList">
                  {jobs.map((job) => {
                    const info = jobSummary(job);
                    return <li key={job.id}><span className="swatch" style={{ background: info.colorHex }} /><strong>{info.colorName}</strong><span className={`statusPill ${job.status === "completed" ? "success" : job.status === "canceled" || job.status === "failed" ? "" : "info"}`}>{JOB_STATUSES[job.status]}</span><small>{job.job_code} · proof v{info.version}</small></li>;
                  })}
                </ul>
              )}
              {canStart && <StartProductionForm colorCount={approvedColors} orderId={order.id} />}
              {!jobs.length && !canStart && <p className="formNote">{approved && !approvedIsLatest ? "A newer proof was sent after the approved one. Production starts when the customer approves the latest proof." : approved && !approvedColors ? "The approved design has nothing visible to cut." : "Production starts once the customer approves a proof."}</p>}
              {activeJobs.length > 0 && <p className="formNote">Move the jobs on the <a href="/production">production board</a>. The order is marked Ready when every color is cut.</p>}
            </>}
        </div>

        <aside className="panel">
          <div className="panelHeader"><div><p className="eyebrow">Money</p><h2>{formatMoney(order.total)}</h2></div></div>
          <dl className="quoteTotals">
            <div><dt>Deposit required</dt><dd>{formatMoney(order.deposit_required)}</dd></div>
            <div><dt>Paid</dt><dd>{formatMoney(order.amount_paid)}</dd></div>
            <div><dt>Balance</dt><dd>{formatMoney(Math.max(0, order.total - order.amount_paid))}</dd></div>
          </dl>
          {customer && <>
            <p className="eyebrow">Customer</p>
            <p className="formNote">{[customer.contact_name, customer.phone, customer.email].filter(Boolean).join(" · ") || "No contact details"}</p>
          </>}
        </aside>
      </section>
    </main>
  );
}
