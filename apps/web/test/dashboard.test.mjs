import { test } from "node:test";
import assert from "node:assert/strict";
import { shopToday, summarize } from "../src/lib/dashboard.js";

const now = new Date("2026-12-10T15:00:00Z");
const daysAgo = (days) => new Date(now.getTime() - days * 86400000).toISOString();
const customerNames = { c1: "Harbor Realty", c2: "Dune Coffee" };

test("shop date follows North Carolina, not UTC", () => {
  assert.equal(shopToday(new Date("2026-12-11T03:00:00Z")), "2026-12-10");
  assert.equal(shopToday(new Date("2026-12-11T06:00:00Z")), "2026-12-11");
});

test("an empty shop has zeros and nothing to do", () => {
  const result = summarize({ now });
  assert.equal(result.stats.openQuotes.count, 0);
  assert.equal(result.stats.balanceDue, 0);
  assert.deepEqual(result.attention, []);
  assert.equal(result.pipeline.every((step) => step.count === 0), true);
});

test("headline numbers count only open work", () => {
  const result = summarize({
    now,
    customerNames,
    quotes: [
      { id: "q1", number: "Q-1001", title: "Yard signs", status: "draft", customer_id: "c1", created_at: daysAgo(1) },
      { id: "q2", number: "Q-1002", title: "Window", status: "sent", customer_id: "c2", created_at: daysAgo(2), sent_at: daysAgo(2) },
      { id: "q3", number: "Q-1003", title: "Old", status: "accepted", customer_id: "c2", created_at: daysAgo(20) },
    ],
    quoteTotals: { q1: "100.50", q2: 200, q3: 999 },
    orders: [
      { id: "o1", number: "SO-1", status: "awaiting_artwork", customer_id: "c1", total: "300", amount_paid: "100", due_date: "2026-12-12", created_at: daysAgo(1) },
      { id: "o2", number: "SO-2", status: "completed", customer_id: "c2", total: "500", amount_paid: "0", due_date: "2026-12-01", created_at: daysAgo(30) },
      { id: "o3", number: "SO-3", status: "ready", customer_id: "c2", total: "80", amount_paid: "80", due_date: "2026-12-30", created_at: daysAgo(5) },
    ],
  });
  assert.deepEqual(result.stats.openQuotes, { count: 2, value: 300.5 });
  assert.deepEqual(result.stats.openOrders, { count: 2, dueThisWeek: 1, overdue: 0 });
  assert.equal(result.stats.balanceDue, 200);
  assert.deepEqual(result.pipeline.map((step) => step.count), [2, 1, 0, 0, 0, 1]);
});

test("the to-do list puts overdue work and customer replies first", () => {
  const result = summarize({
    now,
    customerNames,
    quotes: [
      { id: "q1", number: "Q-1001", title: "Yard signs", status: "draft", customer_id: "c1", created_at: daysAgo(1) },
      { id: "q2", number: "Q-1002", title: "Window", status: "sent", customer_id: "c2", created_at: daysAgo(9), sent_at: daysAgo(8) },
      { id: "q4", number: "Q-1004", title: "Fresh", status: "sent", customer_id: "c2", created_at: daysAgo(1), sent_at: daysAgo(1) },
    ],
    orders: [
      { id: "late", number: "SO-1", status: "awaiting_artwork", customer_id: "c1", total: 10, amount_paid: 0, due_date: "2026-12-09" },
      { id: "changes", number: "SO-2", status: "awaiting_proof", customer_id: "c2", total: 10, amount_paid: 0 },
      { id: "cut", number: "SO-3", status: "approved", customer_id: "c1", total: 10, amount_paid: 0 },
      { id: "quiet", number: "SO-4", status: "awaiting_proof", customer_id: "c2", total: 10, amount_paid: 0 },
      { id: "fresh", number: "SO-5", status: "awaiting_proof", customer_id: "c2", total: 10, amount_paid: 0 },
    ],
    proofs: [
      { id: "p1", order_id: "changes", status: "pending", created_at: daysAgo(6) },
      { id: "p2", order_id: "changes", status: "changes_requested", created_at: daysAgo(2) },
      { id: "p3", order_id: "quiet", status: "pending", created_at: daysAgo(4) },
      { id: "p4", order_id: "fresh", status: "pending", created_at: daysAgo(1) },
    ],
  });
  assert.deepEqual(result.attention.map((item) => item.kind), ["overdue", "changes", "cut", "design", "follow-proof", "draft-quote", "follow-quote"]);
  assert.equal(result.attention[0].href, "/orders/late");
  assert.match(result.attention[4].detail, /Dune Coffee has not answered in 4 days/);
  assert.equal(result.stats.waitingOnCustomers.count, 2);
  assert.equal(result.stats.waitingOnCustomers.stale, 1);
  assert.equal(result.stats.openOrders.overdue, 1);
});

test("new client requests show near the top of the to-do list", () => {
  const now = new Date("2026-12-10T15:00:00Z");
  const result = summarize({
    now,
    intakes: [
      { id: "i1", status: "new", source: "web", business_name: "Cape Fear Coffee", project: "Window lettering for the new shop" },
      { id: "i2", status: "archived", source: "web", business_name: "Spam", project: "x" },
    ],
    orders: [{ id: "o1", number: "SO-1", status: "awaiting_artwork", customer_id: "c1", due_date: "2026-12-01" }],
  });
  assert.deepEqual(result.attention.map((item) => item.kind), ["overdue", "intake", "design"]);
  assert.equal(result.attention[1].href, "/intake/i1");
  assert.equal(result.attention[1].detail, "From your website · Window lettering for the new shop");
});
