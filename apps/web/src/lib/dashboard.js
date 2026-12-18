// Turns the shop's quotes, orders and proofs into the dashboard: headline
// numbers, a "needs you" list and the pipeline. Pure, so it can be tested.

const DAY = 24 * 60 * 60 * 1000;
const OPEN_ORDER = new Set(["awaiting_artwork", "awaiting_proof", "approved", "in_production", "ready"]);

export const PROOF_FOLLOW_UP_DAYS = 3;
export const QUOTE_FOLLOW_UP_DAYS = 7;

/** Today's date (YYYY-MM-DD) where the shop is. Shops are in North Carolina for now. */
export function shopToday(now = new Date(), timeZone = "America/New_York") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function daysBetween(fromIso, now) {
  return Math.floor((now.getTime() - new Date(fromIso).getTime()) / DAY);
}

function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const money = (value) => Number(value) || 0;

/**
 * quotes: [{ id, number, title, status, customer_id, created_at, sent_at }]
 * quoteTotals: { [quoteId]: total }
 * orders: [{ id, number, status, customer_id, total, amount_paid, due_date, created_at }]
 * proofs: [{ id, order_id, status, created_at, decided_at }]
 * customerNames: { [customerId]: name }
 */
export function summarize({ quotes = [], quoteTotals = {}, orders = [], proofs = [], intakes = [], customerNames = {}, now = new Date(), today = shopToday(now) }) {
  const name = (id) => customerNames[id] || "Customer";
  const openQuotes = quotes.filter((quote) => quote.status === "draft" || quote.status === "sent");
  const openOrders = orders.filter((order) => OPEN_ORDER.has(order.status));
  const weekEnd = addDays(today, 7);

  // The latest proof of each order is the one that counts.
  const latestProof = {};
  for (const proof of proofs) {
    const current = latestProof[proof.order_id];
    if (!current || proof.created_at > current.created_at) latestProof[proof.order_id] = proof;
  }
  const waiting = Object.values(latestProof).filter((proof) => proof.status === "pending" && openOrders.some((order) => order.id === proof.order_id));
  const staleProofs = waiting.filter((proof) => daysBetween(proof.created_at, now) >= PROOF_FOLLOW_UP_DAYS);

  const stats = {
    openQuotes: { count: openQuotes.length, value: openQuotes.reduce((sum, quote) => sum + money(quoteTotals[quote.id]), 0) },
    waitingOnCustomers: { count: waiting.length, stale: staleProofs.length },
    openOrders: {
      count: openOrders.length,
      dueThisWeek: openOrders.filter((order) => order.due_date && order.due_date <= weekEnd).length,
      overdue: openOrders.filter((order) => order.due_date && order.due_date < today).length,
    },
    balanceDue: openOrders.reduce((sum, order) => sum + Math.max(0, money(order.total) - money(order.amount_paid)), 0),
  };

  // Most urgent first: overdue work, then customer replies, then the next step of each job.
  const attention = [];
  const orderLink = (order) => `/orders/${order.id}`;
  for (const order of openOrders) {
    if (order.due_date && order.due_date < today) {
      attention.push({ rank: 0, kind: "overdue", href: orderLink(order), title: `${order.number} is past due`, detail: `${name(order.customer_id)} · was due ${order.due_date}` });
    }
  }
  for (const order of openOrders) {
    const proof = latestProof[order.id];
    if (proof?.status === "changes_requested" && order.status !== "ready") {
      attention.push({ rank: 1, kind: "changes", href: orderLink(order), title: `Changes requested on ${order.number}`, detail: `${name(order.customer_id)} replied to proof. Update the design and send a new proof.` });
    } else if (order.status === "approved") {
      attention.push({ rank: 2, kind: "cut", href: orderLink(order), title: `Start production on ${order.number}`, detail: `${name(order.customer_id)} approved the artwork. Put the cut jobs on the production board.` });
    } else if (order.status === "awaiting_artwork" && !proof) {
      attention.push({ rank: 3, kind: "design", href: orderLink(order), title: `Design artwork for ${order.number}`, detail: `${name(order.customer_id)}${order.due_date ? ` · due ${order.due_date}` : ""}` });
    } else if (order.status === "ready") {
      const balance = Math.max(0, money(order.total) - money(order.amount_paid));
      attention.push({ rank: 4, kind: "pickup", href: orderLink(order), title: `${order.number} is ready`, detail: `Let ${name(order.customer_id)} know${balance ? `; balance due ${balance.toFixed(2)}` : ""}.` });
    }
  }
  for (const proof of staleProofs) {
    const order = openOrders.find((item) => item.id === proof.order_id);
    const days = daysBetween(proof.created_at, now);
    attention.push({ rank: 5, kind: "follow-proof", href: orderLink(order), title: `Follow up on the proof for ${order.number}`, detail: `${name(order.customer_id)} has not answered in ${days} days.` });
  }
  for (const quote of openQuotes) {
    if (quote.status === "draft") {
      attention.push({ rank: 6, kind: "draft-quote", href: `/quotes/${quote.id}`, title: `Finish quote ${quote.number}`, detail: `${name(quote.customer_id)} · ${quote.title}` });
    } else if (daysBetween(quote.sent_at || quote.created_at, now) >= QUOTE_FOLLOW_UP_DAYS) {
      attention.push({ rank: 7, kind: "follow-quote", href: `/quotes/${quote.id}`, title: `Follow up on quote ${quote.number}`, detail: `Sent to ${name(quote.customer_id)} ${daysBetween(quote.sent_at || quote.created_at, now)} days ago.` });
    }
  }
  // New clients waiting for an answer (Start your project or taken by staff).
  for (const intake of intakes.filter((row) => row.status === "new")) {
    const project = String(intake.project || "");
    attention.push({ rank: 1, kind: "intake", href: `/intake/${intake.id}`, title: `New client: ${intake.business_name}`, detail: `${intake.source === "web" ? "From your website" : "Taken by staff"} · ${project.length > 80 ? `${project.slice(0, 80)}…` : project}` });
  }
  attention.sort((a, b) => a.rank - b.rank);

  const count = (status) => orders.filter((order) => order.status === status).length;
  const pipeline = [
    { label: "Quotes out", count: openQuotes.length, href: "/quotes" },
    { label: "Need artwork", count: count("awaiting_artwork"), href: "/orders" },
    { label: "Proof sent", count: count("awaiting_proof"), href: "/orders" },
    { label: "Approved", count: count("approved"), href: "/orders" },
    { label: "In production", count: count("in_production"), href: "/production" },
    { label: "Ready", count: count("ready"), href: "/orders" },
  ];

  return { stats, attention, pipeline };
}
