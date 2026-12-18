import { ACTIONS, BOARD_COLUMNS, JOB_STATUSES, dueLabel, groupJobs, isLightColor, jobSummary, sideActions } from "../../lib/production";
import { shopToday } from "../../lib/dashboard";
import { getShopContext } from "../../lib/supabase/server";
import { PRODUCTION_UPDATE_MESSAGE, isMissingSchema } from "../../lib/supabase/config";
import { JobActions, OpenInCutter } from "./ProductionForms";

export const metadata = { title: "Production · SignForge" };
export const dynamic = "force-dynamic";

const DONE_DAYS = 14;

function Header({ children }) {
  return (
    <section className="pageHeader">
      <div>
        <p className="eyebrow">Production</p>
        <h1 className="pageTitle">Production board</h1>
        <p className="pageIntro">Every approved proof becomes one cut job per vinyl color. Check it, queue it, load the vinyl and cut. The order moves to Ready when its last color is cut.</p>
      </div>
      {children}
    </section>
  );
}

function cutPreview(job) {
  const svg = job.job?.artwork?.source?.inlineSvg;
  if (!svg) return null;
  // Shown as an image, so nothing in the SVG can run.
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function JobCard({ job, today }) {
  const info = jobSummary(job);
  const due = dueLabel(job.due_at, today);
  const preview = cutPreview(job);
  return (
    <article className={`jobCard ${job.status === "failed" ? "problem" : ""}`}>
      <header>
        <span className="swatch" style={{ background: info.colorHex }} title={info.colorName} />
        <div>
          <strong>{info.orderNumber || "Order"} · {info.colorName}</strong>
          <small>{info.customer}</small>
        </div>
        <span className={`statusPill ${job.status === "failed" ? "" : job.status === "completed" ? "success" : "info"}`}>{JOB_STATUSES[job.status]}</span>
      </header>
      {preview && <img alt={`Cut file: ${info.colorName}`} className={`cutThumb ${isLightColor(info.colorHex) ? "onDark" : ""}`} src={preview} />}
      <p className="jobFacts">
        {info.size} · {info.copies} {info.copies === 1 ? "copy" : "copies"}{info.mirror ? " · mirrored" : ""} · proof v{info.version}
        {info.colorTotal > 1 ? ` · color ${info.colorIndex} of ${info.colorTotal}` : ""}
      </p>
      <p className="jobFacts">
        <code>{job.job_code}</code>
        {due && <span className={due.late && job.status !== "completed" ? "late" : ""}> · due {due.today ? "today" : due.text}</span>}
      </p>
      <p className="jobLinks">
        <a href={`/orders/${job.order_id}`}>Order</a> · <a download href={`/production/jobs/${job.id}`}>Download job file</a> · <OpenInCutter jobId={job.id} />
      </p>
      {(ACTIONS[job.status]?.length > 0 || sideActions(job.status).length > 0) && (
        <JobActions actions={ACTIONS[job.status] || []} jobId={job.id} more={sideActions(job.status)} />
      )}
    </article>
  );
}

export default async function ProductionPage() {
  const shop = await getShopContext("/production");
  if (!shop) {
    return (
      <main className="appShell">
        <Header><a className="button secondary" href="/production/virtual-cutter">Open the Virtual Cutter</a></Header>
        <section className="panel"><p className="formNote">The production board needs the Supabase connection, which is not set up on this copy of SignForge. The Virtual Cutter still works with exported job files.</p></section>
      </main>
    );
  }
  const { supabase, organizationId } = shop;
  const since = new Date(Date.now() - DONE_DAYS * 86400000).toISOString();
  const result = await supabase.from("production_jobs")
    .select("id, job_code, status, due_at, created_at, updated_at, order_id, job")
    .eq("organization_id", organizationId)
    .neq("status", "canceled")
    .or(`status.neq.completed,updated_at.gte.${since}`)
    .order("created_at", { ascending: true })
    .limit(300);
  const schemaCheck = await supabase.rpc("production_allowed_next", { p_from: "imported" });
  if (result.error || schemaCheck.error) {
    const error = result.error || schemaCheck.error;
    if (!isMissingSchema(error)) throw new Error(`Could not load the production board: ${error.message}`);
    return (
      <main className="appShell">
        <Header />
        <section className="panel"><p className="formError">{PRODUCTION_UPDATE_MESSAGE}</p></section>
      </main>
    );
  }
  const jobs = result.data;
  const columns = groupJobs(jobs);
  const today = shopToday();
  const problems = jobs.filter((job) => job.status === "failed").length;
  const { data: approvedOrders } = await supabase.from("orders").select("id, number").eq("organization_id", organizationId).eq("status", "approved").limit(50);
  const waiting = (approvedOrders || []).filter((order) => !jobs.some((job) => job.order_id === order.id));

  return (
    <main className="appShell wideShell">
      <Header><a className="button secondary" href="/production/virtual-cutter">Open the Virtual Cutter</a></Header>
      <section className="metricGrid">
        <div className="metricCard"><span>To check</span><strong>{columns.todo.length}</strong>{problems > 0 && <small>{problems} with a problem</small>}</div>
        <div className="metricCard"><span>In the queue</span><strong>{columns.queue.length}</strong></div>
        <div className="metricCard"><span>On the cutter</span><strong>{columns.cutting.length}</strong></div>
        <div className="metricCard"><span>Cut, last {DONE_DAYS} days</span><strong>{columns.done.length}</strong></div>
      </section>
      {waiting.length > 0 && (
        <section className="panel orderCallout">
          <p className="formNote">
            Approved and not started: {waiting.map((order, index) => <span key={order.id}>{index ? ", " : ""}<a href={`/orders/${order.id}`}>{order.number}</a></span>)}. Open the order and click <strong>Start production</strong>.
          </p>
        </section>
      )}
      <section className="board">
        {BOARD_COLUMNS.map((column) => (
          <div className="boardColumn" key={column.key}>
            <header><h2>{column.label}</h2><span>{columns[column.key].length}</span></header>
            <p className="formNote">{column.hint}</p>
            {columns[column.key].length
              ? columns[column.key].map((job) => <JobCard job={job} key={job.id} today={today} />)
              : <p className="boardEmpty">Nothing here.</p>}
          </div>
        ))}
      </section>
    </main>
  );
}
