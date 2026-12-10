import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SERVICE_TOOLS, checkMessage, createServiceDraft, followUpItems, replyItem, runServiceAgent, runServiceTool, sendLinks,
} from "../src/lib/serviceAgent.js";

const now = new Date("2026-12-10T15:00:00Z");
const ago = (days) => new Date(now.getTime() - days * 86400000).toISOString();
const customers = {
  c1: { id: "c1", name: "Harbor Realty", contact_name: "Dana Smith", email: "dana@harbor.example", phone: "910-555-0100" },
  c2: { id: "c2", name: "Cape Fear Coffee", contact_name: null, email: null, phone: "910-555-0199" },
  c3: { id: "c3", name: "No Contact LLC", email: null, phone: null },
};
const ORIGIN = "https://signforge.example";
const data = {
  orders: [
    { id: "o1", number: "SO-1001", status: "awaiting_proof", customer_id: "c1", total: 200, amount_paid: 100, due_date: "2026-12-20" },
    { id: "o2", number: "SO-1002", status: "ready", customer_id: "c2", total: 150, amount_paid: 50 },
    { id: "o3", number: "SO-1003", status: "awaiting_proof", customer_id: "c1", total: 80, amount_paid: 0 },
    { id: "o4", number: "SO-1004", status: "completed", customer_id: "c3", total: 10, amount_paid: 10 },
  ],
  proofs: [
    { order_id: "o1", status: "changes_requested", created_at: ago(9), share_token: "old" },
    { order_id: "o1", status: "pending", created_at: ago(4), share_token: "tok-1" },
    { order_id: "o3", status: "pending", created_at: ago(1), share_token: "tok-3" }, // too soon
  ],
  quotes: [
    { id: "q1", number: "Q-1001", title: "Listing signs", status: "sent", customer_id: "c3", sent_at: ago(8), created_at: ago(9) },
    { id: "q2", number: "Q-1002", title: "Banner", status: "sent", customer_id: "c1", sent_at: ago(2), created_at: ago(2) },
    { id: "q3", number: "Q-1003", title: "Draft", status: "draft", customer_id: "c1", created_at: ago(20) },
  ],
  quoteTotals: { q1: 412.5, q2: 75 },
  customers, now, origin: ORIGIN,
};

test("service tools are strict", () => {
  for (const tool of SERVICE_TOOLS) {
    assert.equal(tool.strict, true);
    assert.deepEqual(tool.input_schema.required.sort(), Object.keys(tool.input_schema.properties).sort());
  }
});

test("follow-ups: stale proofs (latest only), quotes sent a week ago, ready orders", () => {
  const items = followUpItems(data);
  assert.deepEqual(items.map((item) => [item.key, item.kind, item.title]), [
    ["F1", "proof", "Proof for SO-1001 waiting 4 days"],
    ["F2", "quote", "Quote Q-1001 sent 8 days ago"],
    ["F3", "pickup", "SO-1002 is ready"],
  ]);
  assert.equal(items[0].requiredLink, `${ORIGIN}/p/tok-1`);
  assert.deepEqual(items[1].amounts, ["$412.50"]);
  assert.deepEqual(items[2].amounts, ["$100.00"]);
});

test("drafts with made-up links, phones or amounts are sent back", () => {
  const [proof, quote] = followUpItems(data);
  const bad = checkMessage(proof, { channel: "email", subject: "Your proof", body: "Hi Dana, see https://evil.example/x and call 910-555-7777. It's $50 off!" });
  assert.equal(bad.length, 4); // link, phone, amount, missing proof link
  assert.deepEqual(checkMessage(proof, { channel: "email", subject: "Your proof", body: `Hi Dana, your proof is at ${ORIGIN}/p/tok-1. Call us at 910-555-0100.` }), []);
  assert.deepEqual(checkMessage(quote, { channel: "email", subject: "Quote", body: "Quote Q-1001 for $412.50 is ready when you are." }), []);
  assert.match(checkMessage(quote, { channel: "text", subject: "", body: "x".repeat(500) })[0], /480/);
  assert.match(checkMessage(quote, { channel: "email", subject: "Quote", body: "Following up on quote Q-1002." })[0], /Q-1002 is not one of this customer's/);
  assert.deepEqual(checkMessage(quote, { channel: "email", subject: "Quote", body: "Following up on quote Q-1001 (not Q-10011)." }).length, 1);
});

test("channel must match what is on file; every item handled before finish", () => {
  const draft = createServiceDraft(followUpItems(data));
  const proofBody = `Hi Dana, a quick reminder that your proof for SO-1001 is ready: ${ORIGIN}/p/tok-1 You can approve it or ask for changes there. Thanks, Sound Side Signs`;
  assert.equal(runServiceTool(draft, "draft_message", { item_id: "F3", channel: "email", subject: "Ready", body: "Your order SO-1002 is ready for pickup. Balance due $100.00." }).isError, true);
  assert.equal(runServiceTool(draft, "draft_message", { item_id: "f1", channel: "email", subject: "Your proof", body: proofBody }).isError, undefined);
  assert.equal(draft.drafts.F1.to, "dana@harbor.example");
  assert.match(runServiceTool(draft, "finish", { summary: "" }).content, /F2, F3/);
  runServiceTool(draft, "skip_item", { item_id: "F2", reason: "No contact on file; call them." });
  runServiceTool(draft, "draft_message", { item_id: "F3", channel: "text", subject: "", body: "Hi, your order SO-1002 is ready. Balance due $100.00. When would you like to pick it up? - Sound Side Signs" });
  assert.equal(draft.drafts.F3.to, "910-555-0199");
  assert.equal(runServiceTool(draft, "finish", { summary: "Two drafts." }).done, true);
});

test("reply item carries the customer's open work and links", () => {
  const item = replyItem({ customer: customers.c1, message: "Any update on my signs?", ...data, quotes: data.quotes.filter((q) => q.customer_id === "c1"), orders: data.orders.filter((o) => o.customer_id === "c1") });
  assert.equal(item.key, "R1");
  assert.ok(item.facts[0].includes("Any update on my signs?"));
  assert.ok(item.facts.some((fact) => fact.includes("SO-1001: Proof sent, due 2026-12-20") && fact.includes(`${ORIGIN}/p/tok-1`)));
  assert.ok(item.amounts.includes("$100.00"));
  assert.ok(item.links.includes(`${ORIGIN}/p/tok-3`));
});

test("send links open the person's own email or messages app", () => {
  assert.equal(sendLinks({ channel: "email", to: "a@b.example", subject: "Hi there", body: "Line 1\nLine 2" }), "mailto:a%40b.example?subject=Hi%20there&body=Line%201%0ALine%202");
  assert.equal(sendLinks({ channel: "text", to: "(910) 555-0100", body: "Ready" }), "sms:9105550100?&body=Ready");
});

let id = 0;
const call = (name, input) => ({ type: "tool_use", id: `toolu_${++id}`, name, input });
function scriptedClient(replies) {
  const requests = [];
  return { requests, beta: { messages: { create: async (request) => { requests.push(structuredClone(request)); return replies[requests.length - 1]; } } } };
}

test("the agent loop fixes a refused draft and hands over the rest", async () => {
  const items = followUpItems(data);
  const client = scriptedClient([
    { stop_reason: "tool_use", content: [
      call("draft_message", { item_id: "F1", channel: "email", subject: "Your proof", body: "Hi Dana, just checking in on your proof for SO-1001. Let us know! Sound Side Signs" }),
      call("skip_item", { item_id: "F2", reason: "No email or phone on file." }),
      call("draft_message", { item_id: "F3", channel: "text", subject: "", body: "Hi, SO-1002 is ready. Balance due $100.00. When can you pick it up? - Sound Side Signs" }),
    ] },
    { stop_reason: "tool_use", content: [call("draft_message", { item_id: "F1", channel: "email", subject: "Your proof", body: `Hi Dana, your proof for SO-1001 is here: ${ORIGIN}/p/tok-1 Approve it or ask for changes from that page. Sound Side Signs` }), call("finish", { summary: "Two follow-ups; one customer needs a call." })] },
  ]);
  const outcome = await runServiceAgent({ client, items, shopName: "Sound Side Signs", today: "2026-12-10" });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.turns, 2);
  assert.deepEqual(outcome.messages.map((m) => [m.key, m.channel, m.to]), [["F1", "email", "dana@harbor.example"], ["F3", "text", "910-555-0199"]]);
  assert.deepEqual(outcome.skipped.map((s) => s.key), ["F2"]);
  // The refusal reached the model as an error result
  const results = client.requests[1].messages[2].content;
  assert.equal(results[0].is_error, true);
  assert.match(results[0].content, /Include the proof link/);
  assert.match(client.requests[0].messages[0].content, /Shop name for the sign-off: Sound Side Signs/);
  assert.match(client.requests[0].messages[0].content, /contact: Dana Smith/);
});

test("nothing to do means no call to Claude", async () => {
  const client = scriptedClient([]);
  const outcome = await runServiceAgent({ client, items: [], today: "2026-12-10" });
  assert.equal(outcome.ok, false);
  assert.equal(client.requests.length, 0);
});
