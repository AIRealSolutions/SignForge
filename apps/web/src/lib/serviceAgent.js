// The Customer service agent: the shop's front desk. It drafts follow-ups
// (proofs and quotes with no answer, orders ready for pickup) and replies to a
// customer's message, using only what SignForge knows. A person reads, edits
// and sends every message; nothing is sent from here.
//
// Every draft is checked: links, phone numbers, dollar amounts and quote or
// order numbers must come from the shop's records, and a proof follow-up must carry the proof link.

import { PROOF_FOLLOW_UP_DAYS, QUOTE_FOLLOW_UP_DAYS } from "./dashboard.js";
import { findPhoneNumbers } from "./designAgent.js";
import { ORDER_STATUSES } from "./orders.js";
import { MAX_TURNS, TIME_BUDGET_MS, runToolLoop, strictTool } from "./agentLoop.js";

export const MAX_ITEMS = 12;
export const TEXT_LIMIT = 480;
const DAY = 24 * 60 * 60 * 1000;
const OPEN_ORDER = new Set(["awaiting_artwork", "awaiting_proof", "approved", "in_production", "ready"]);

const usd = (value) => `$${(Math.round(Number(value || 0) * 100) / 100).toFixed(2)}`;
const days = (fromIso, now) => Math.floor((now.getTime() - new Date(fromIso).getTime()) / DAY);
const digits = (text) => String(text || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

function contactLines(customer) {
  return [
    `Customer: ${customer.name}${customer.contact_name ? ` (contact: ${customer.contact_name})` : ""}.`,
    `On file: email ${customer.email || "none"}, phone ${customer.phone || "none"}.`,
  ];
}

function latestProofs(proofs) {
  const latest = {};
  for (const proof of proofs) {
    if (!latest[proof.order_id] || proof.created_at > latest[proof.order_id].created_at) latest[proof.order_id] = proof;
  }
  return latest;
}

const proofLink = (origin, proof) => `${origin}/p/${proof.share_token}`;

/**
 * Follow-ups due today, oldest first within each kind. Customers are
 * { [id]: { name, contact_name, email, phone } }.
 */
export function followUpItems({ quotes = [], quoteTotals = {}, orders = [], proofs = [], customers = {}, now = new Date(), origin = "" }) {
  const items = [];
  const add = (item) => items.push({ ...item, key: `F${items.length + 1}` });
  const customer = (id) => customers[id] || { name: "Customer" };
  const open = orders.filter((order) => OPEN_ORDER.has(order.status));
  const latest = latestProofs(proofs);

  for (const order of open) {
    const proof = latest[order.id];
    if (!proof || proof.status !== "pending" || !proof.share_token) continue;
    const waited = days(proof.created_at, now);
    if (waited < PROOF_FOLLOW_UP_DAYS) continue;
    const link = proofLink(origin, proof);
    add({
      kind: "proof", customerId: order.customer_id, customer: customer(order.customer_id), href: `/orders/${order.id}`,
      title: `Proof for ${order.number} waiting ${waited} days`,
      facts: [`Order ${order.number}. A proof was sent ${waited} days ago and the customer has not approved it or asked for changes.`, `Proof link (must be in the message): ${link}`, order.due_date ? `The order is due ${order.due_date}.` : "No due date set."],
      links: [link], amounts: [], requiredLink: link,
    });
  }
  for (const quote of quotes) {
    if (quote.status !== "sent") continue;
    const waited = days(quote.sent_at || quote.created_at, now);
    if (waited < QUOTE_FOLLOW_UP_DAYS) continue;
    const total = quoteTotals[quote.id];
    add({
      kind: "quote", customerId: quote.customer_id, customer: customer(quote.customer_id), href: `/quotes/${quote.id}`,
      title: `Quote ${quote.number} sent ${waited} days ago`,
      facts: [`Quote ${quote.number}: "${quote.title}", sent ${waited} days ago, no answer yet.`, total != null ? `Quote total ${usd(total)}.` : "", quote.due_date ? `The customer wanted it by ${quote.due_date}.` : ""].filter(Boolean),
      links: [], amounts: total != null ? [usd(total)] : [],
    });
  }
  for (const order of open) {
    if (order.status !== "ready") continue;
    const balance = Math.max(0, Number(order.total || 0) - Number(order.amount_paid || 0));
    add({
      kind: "pickup", customerId: order.customer_id, customer: customer(order.customer_id), href: `/orders/${order.id}`,
      title: `${order.number} is ready`,
      facts: [`Order ${order.number} is finished and ready for pickup or install.`, balance > 0 ? `Balance due at pickup: ${usd(balance)}.` : "Paid in full."],
      links: [], amounts: balance > 0 ? [usd(balance)] : [],
    });
  }
  return items.slice(0, MAX_ITEMS);
}

/** One item for replying to a message from a customer, with what the shop knows about their work. */
export function replyItem({ customer, message, quotes = [], quoteTotals = {}, orders = [], proofs = [], origin = "" }) {
  const facts = [`The customer wrote: """${String(message).trim()}"""`];
  const links = [];
  const amounts = [];
  const latest = latestProofs(proofs);
  for (const quote of quotes.filter((item) => item.status === "draft" || item.status === "sent")) {
    const total = quoteTotals[quote.id];
    facts.push(`Quote ${quote.number} "${quote.title}": ${quote.status === "sent" ? "sent, waiting for their answer" : "still being prepared by the shop"}${total != null ? `, total ${usd(total)}` : ""}.`);
    if (total != null) amounts.push(usd(total));
  }
  for (const order of orders.filter((item) => OPEN_ORDER.has(item.status))) {
    const balance = Math.max(0, Number(order.total || 0) - Number(order.amount_paid || 0));
    const proof = latest[order.id];
    let line = `Order ${order.number}: ${ORDER_STATUSES[order.status]}${order.due_date ? `, due ${order.due_date}` : ""}, total ${usd(order.total)}, paid ${usd(order.amount_paid)}, balance ${usd(balance)}.`;
    amounts.push(usd(order.total), usd(order.amount_paid), usd(balance));
    if (proof?.status === "pending" && proof.share_token) {
      const link = proofLink(origin, proof);
      line += ` Proof waiting for their answer: ${link}`;
      links.push(link);
    } else if (proof) {
      line += ` Latest proof: ${proof.status === "approved" ? "approved" : "they asked for changes"}.`;
    }
    facts.push(line);
  }
  if (facts.length === 1) facts.push("The customer has no open quotes or orders.");
  return { key: "R1", kind: "reply", customerId: customer.id, customer, title: `Reply to ${customer.name}`, href: customer.id ? "/customers" : "", facts, links, amounts };
}

export function createServiceDraft(items) {
  return { items, drafts: {}, skipped: {}, result: null };
}

export const SERVICE_TOOLS = [
  strictTool("draft_message", "Write the message for one item. Drafting the same item again replaces the earlier draft.", {
    item_id: { type: "string", description: "The item's id, like F1 or R1." },
    channel: { type: "string", enum: ["email", "text"], description: `email, or text (SMS, ${TEXT_LIMIT} characters at most). Use what the customer has on file; prefer email.` },
    subject: { type: "string", description: "Email subject. Empty string for a text." },
    body: { type: "string", description: "The message, ready to send: greeting, the point, the next step, and the shop's name as the sign-off." },
  }),
  strictTool("skip_item", "Leave an item without a message, with the reason (for example, it should be a phone call).", {
    item_id: { type: "string", description: "The item's id." },
    reason: { type: "string", description: "One sentence for the shop." },
  }),
  strictTool("finish", "Hand the drafts to the shop. Every item must be drafted or skipped first.", {
    summary: { type: "string", description: "One or two sentences for the shop about the drafts." },
  }),
];

/** Problems with a draft that the agent must fix before it is accepted. */
export function checkMessage(item, { channel, subject, body }) {
  const problems = [];
  const text = String(body || "");
  const known = [...item.facts, item.customer.phone || "", item.customer.email || ""].join(" ");
  for (const url of text.match(/https?:\/\/[^\s)>\]]+/g) || []) {
    const clean = url.replace(/[.,;:!?'"]+$/, "");
    if (!item.links.includes(clean)) problems.push(`The link ${clean} is not from the shop's records. Use only the links given.`);
  }
  for (const phone of findPhoneNumbers(text)) {
    if (!digits(known).includes(digits(phone))) problems.push(`The phone number ${phone} is not in the shop's records. Do not add phone numbers.`);
  }
  for (const amount of text.match(/\$\s?\d[\d,]*(?:\.\d{1,2})?/g) || []) {
    const value = usd(amount.replace(/[$,\s]/g, ""));
    if (!item.amounts.includes(value)) problems.push(`The amount ${amount} is not in the facts. Use only the amounts given.`);
  }
  for (const reference of new Set(text.match(/\b(?:Q|SO)-\d+\b/g) || [])) {
    if (!new RegExp(`\\b${reference}\\b`).test(item.facts.join(" "))) problems.push(`${reference} is not one of this customer's quotes or orders. Use the numbers given.`);
  }
  if (item.requiredLink && !text.includes(item.requiredLink)) problems.push(`Include the proof link ${item.requiredLink} so the customer can answer.`);
  if (channel === "text" && text.length > TEXT_LIMIT) problems.push(`A text must be ${TEXT_LIMIT} characters or fewer (this one is ${text.length}).`);
  if (channel === "email" && !String(subject || "").trim()) problems.push("An email needs a subject.");
  return problems;
}

/** Runs one tool call. Returns { content, isError, done }. */
export function runServiceTool(draft, name, input) {
  const fail = (message) => ({ content: message, isError: true });
  const item = draft.items.find((entry) => entry.key === String(input.item_id || "").trim().toUpperCase());

  switch (name) {
    case "draft_message": {
      if (!item) return fail(`No item ${input.item_id}.`);
      if (!["email", "text"].includes(input.channel)) return fail("Channel must be email or text.");
      const body = String(input.body || "").trim();
      if (body.length < 20) return fail("The message is too short.");
      if (body.length > 3000) return fail("Keep the message under 3,000 characters.");
      const { email, phone } = item.customer;
      if (input.channel === "email" && !email && phone) return fail("This customer has no email on file but has a phone number. Write a text instead.");
      if (input.channel === "text" && !phone && email) return fail("This customer has no phone on file. Write an email instead.");
      const problems = checkMessage(item, { channel: input.channel, subject: input.subject, body });
      if (problems.length) return fail(`Fix and draft again:\n${problems.join("\n")}`);
      draft.drafts[item.key] = {
        channel: input.channel,
        to: input.channel === "email" ? email || "" : phone || "",
        subject: input.channel === "email" ? String(input.subject).trim().slice(0, 150) : "",
        body,
      };
      delete draft.skipped[item.key];
      return { content: `Draft for ${item.key} saved.${draft.drafts[item.key].to ? "" : " Note: no email or phone on file; the shop will add one."}` };
    }
    case "skip_item": {
      if (!item) return fail(`No item ${input.item_id}.`);
      draft.skipped[item.key] = String(input.reason || "").trim().slice(0, 300) || "Skipped.";
      delete draft.drafts[item.key];
      return { content: `Skipped ${item.key}.` };
    }
    case "finish": {
      const open = draft.items.filter((entry) => !draft.drafts[entry.key] && !draft.skipped[entry.key]);
      if (open.length) return fail(`Still to draft or skip: ${open.map((entry) => entry.key).join(", ")}.`);
      draft.result = { summary: String(input.summary || "").trim().slice(0, 600) };
      return { content: "Handed to the shop.", done: true };
    }
    default:
      return fail(`Unknown tool ${name}.`);
  }
}

export function serviceSystemPrompt() {
  return [
    "You are the front desk of a small sign shop. You write short, friendly messages to the shop's customers: follow-ups and replies. A person at the shop reads and edits each message and sends it themselves.",
    "",
    "Rules:",
    "- Use only the facts given for each item. Never make up dates, prices, hours, addresses, phone numbers or links, and never promise anything the facts do not say. If the customer asks something the facts do not answer, say the shop will check and get back to them.",
    "- Proof follow-ups must include the proof link exactly as given, and say the customer can approve it or ask for changes from that page.",
    "- Quote follow-ups: mention the quote number, offer to answer questions or adjust it. Do not pressure.",
    "- Ready orders: say it is ready, mention any balance due, and ask when they would like to pick it up (the shop's hours are not known to you).",
    "- Greet the contact by first name when one is given, otherwise the customer name. Sign off with the shop's name. Plain words, no emojis, no marketing language. Emails: 40 to 120 words. Texts: one or two sentences.",
    "- Prefer email when there is an email on file; use a text when only a phone number is on file.",
    "- If an item would be better as a phone call (for example, an upset customer), skip it and say why.",
    "",
    "Draft every item in one turn, then call finish. If a draft is refused, fix exactly what the error says and draft it again.",
  ].join("\n");
}

export function serviceRequestMessage({ items, shopName, today }) {
  const blocks = items.map((item) => [`${item.key}: ${item.title}`, ...contactLines(item.customer), ...item.facts].join("\n"));
  return [`Today is ${today}. Shop name for the sign-off: ${shopName || "the shop"}.`, "", ...blocks.flatMap((block) => [block, ""])].join("\n").trim();
}

/** Runs the agent over the items. Returns { ok, messages, skipped, summary, turns } or { ok: false, error }. */
export async function runServiceAgent({ client, items, shopName, today, effort = "medium", maxTurns = MAX_TURNS, timeBudgetMs = TIME_BUDGET_MS, now = Date.now }) {
  if (!items.length) return { ok: false, error: "Nothing to follow up on right now." };
  const draft = createServiceDraft(items);
  const loop = await runToolLoop({
    client,
    system: serviceSystemPrompt(),
    tools: SERVICE_TOOLS,
    firstMessage: serviceRequestMessage({ items, shopName, today }),
    runTool: (name, input) => runServiceTool(draft, name, input),
    hasWork: () => Object.keys(draft.drafts).length > 0,
    nudge: "Please draft the messages with the tools now, then call finish.",
    effort, maxTurns, timeBudgetMs, now,
  });
  if (loop.status === "refused") return { ok: false, error: "The customer service agent declined. Try again or write these by hand." };
  if (!Object.keys(draft.drafts).length && !Object.keys(draft.skipped).length) return { ok: false, error: `The customer service agent did not finish: ${loop.reason}` };
  const messages = items.filter((item) => draft.drafts[item.key]).map((item) => ({
    key: item.key, kind: item.kind, title: item.title, href: item.href, customerName: item.customer.name, ...draft.drafts[item.key],
  }));
  const skipped = items.filter((item) => draft.skipped[item.key]).map((item) => ({ key: item.key, title: item.title, href: item.href, customerName: item.customer.name, reason: draft.skipped[item.key] }));
  const unfinished = items.filter((item) => !draft.drafts[item.key] && !draft.skipped[item.key]).map((item) => ({ key: item.key, title: item.title, href: item.href, customerName: item.customer.name, reason: "The agent did not get to this one." }));
  return { ok: true, messages, skipped: [...skipped, ...unfinished], summary: draft.result?.summary || `The agent stopped early (${String(loop.reason || "").toLowerCase()}).`, turns: loop.turns };
}

/** mailto: and sms: links that open the person's own email or messages app with the draft filled in. */
export function sendLinks({ channel, to, subject, body }) {
  if (channel === "email") return `mailto:${encodeURIComponent(to || "")}?subject=${encodeURIComponent(subject || "")}&body=${encodeURIComponent(body)}`;
  return `sms:${(to || "").replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(body)}`;
}
