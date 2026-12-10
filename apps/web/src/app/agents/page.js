import { AGENT_TEAM } from "../../lib/agentTeam";
import { getShopContext } from "../../lib/supabase/server";
import DesignAgentForm from "./DesignAgentForm";
import SalesAgentForm from "./SalesAgentForm";
import ServiceAgentForm from "./ServiceAgentForm";

export const metadata = { title: "Team · SignForge" };
export const dynamic = "force-dynamic";
// An agent works for up to about four minutes.
export const maxDuration = 300;

const OPEN_ORDER_STATUSES = ["awaiting_artwork", "awaiting_proof", "approved"];

async function loadChoices(shop) {
  const { supabase, organizationId } = shop;
  const [orders, customers] = await Promise.all([
    supabase.from("orders").select("id, number, customer_id").eq("organization_id", organizationId).in("status", OPEN_ORDER_STATUSES).order("created_at", { ascending: false }).limit(100),
    supabase.from("customers").select("id, name").eq("organization_id", organizationId).order("name").limit(500),
  ]);
  if (orders.error) throw new Error(`Could not load orders: ${orders.error.message}`);
  if (customers.error) throw new Error(`Could not load customers: ${customers.error.message}`);
  const names = Object.fromEntries(customers.data.map((customer) => [customer.id, customer.name]));
  return {
    orders: orders.data.map((order) => ({ id: order.id, label: `${order.number} · ${names[order.customer_id] || "Customer"}` })),
    customers: customers.data,
  };
}

export default async function AgentsPage({ searchParams }) {
  const shop = await getShopContext("/agents");
  // The receptionist's "Send to the Design agent" link fills in the brief.
  const params = (await searchParams) || {};
  const startBrief = String(params.brief || "").slice(0, 1500);
  const keyMissing = !process.env.ANTHROPIC_API_KEY;
  const choices = shop ? await loadChoices(shop) : { orders: [], customers: [] };

  return (
    <main className="appShell">
      <section className="pageHeader">
        <div>
          <p className="eyebrow">Team</p>
          <h1 className="pageTitle">Your AI team</h1>
          <p className="pageIntro">One helper per department. Each one prepares work and hands it to you; nothing goes to a customer until a person sends it.</p>
        </div>
      </section>

      {!shop && <p className="demoBanner">Sample mode: Supabase is not connected, so the agents cannot save drafts here.</p>}
      {shop && keyMissing && <p className="demoBanner">The AI team is ready but switched off: add ANTHROPIC_API_KEY in Vercel (Settings → Environment Variables), then redeploy.</p>}

      <section className="panel agentPanel" id="design">
        <div className="panelHeading">
          <div>
            <p className="eyebrow">Design · Graphic designer</p>
            <h2>Ask for a first draft</h2>
          </div>
        </div>
        <DesignAgentForm customers={choices.customers} startBrief={startBrief} startCustomerId={choices.customers.some((c) => c.id === params.customer) ? params.customer : ""} enabled={Boolean(shop) && !keyMissing} keyMissing={Boolean(shop) && keyMissing} orders={choices.orders} />
      </section>

      <section className="panel agentPanel" id="sales">
        <div className="panelHeading">
          <div>
            <p className="eyebrow">Sales · Estimator</p>
            <h2>Turn a request into a draft quote</h2>
          </div>
        </div>
        <SalesAgentForm customers={choices.customers} enabled={Boolean(shop) && !keyMissing} />
      </section>

      <section className="panel agentPanel" id="service">
        <div className="panelHeading">
          <div>
            <p className="eyebrow">Customer service · Front desk</p>
            <h2>Draft follow-ups and replies</h2>
          </div>
        </div>
        <ServiceAgentForm customers={choices.customers} enabled={Boolean(shop) && !keyMissing} />
      </section>

      <section className="agentTeam" aria-label="Departments">
        {AGENT_TEAM.map((agent) => (
          <article className={`panel agentCard ${agent.status}`} key={agent.key}>
            <div className="agentCardTop">
              <h3>{agent.name}</h3>
              <span className={`agentStatus ${agent.status}`}>{agent.status === "ready" ? "Working" : "Coming next"}</span>
            </div>
            <p className="agentRole">{agent.role}</p>
            <p>{agent.does}</p>
            <p className="formNote">{agent.never}</p>
            {agent.href && <a className="button secondary compact" href={agent.href}>Open the inbox</a>}
          </article>
        ))}
      </section>
    </main>
  );
}
