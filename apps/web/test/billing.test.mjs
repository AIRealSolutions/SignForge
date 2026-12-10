import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonths, parsePaymentForm, parseSubscriptionForm, planState } from "../src/lib/billing.js";

const today = "2026-12-11";

test("plan state: trial, ended trial, active, late, past due, canceled, free", () => {
  assert.deepEqual(planState({ status: "trial", trial_ends_on: "2027-01-10" }, today), { label: "Free trial, 30 days left", tone: "info", warning: null });
  assert.equal(planState({ status: "trial", trial_ends_on: "2026-12-14" }, today).warning, "Your SignForge free trial ends on 2026-12-14.");
  assert.equal(planState({ status: "trial", trial_ends_on: "2026-12-10" }, today).tone, "danger");
  assert.deepEqual(planState({ status: "active", paid_through: "2027-01-11" }, today), { label: "Active, paid through 2027-01-11", tone: "success", warning: null });
  assert.equal(planState({ status: "active", paid_through: "2026-12-08" }, today).warning, null);
  assert.match(planState({ status: "active", paid_through: "2026-11-30" }, today).warning, /paid through 2026-11-30/);
  assert.match(planState({ status: "past_due" }, today).warning, /past due/);
  assert.match(planState({ status: "canceled" }, today).warning, /canceled/);
  assert.equal(planState({ status: "comp" }, today).warning, null);
  assert.equal(planState(null, today).label, "No plan");
});

test("admin plan form", () => {
  const form = new FormData();
  form.set("status", "active");
  form.set("monthly_price", "149.999");
  form.set("billing_email", "Office@SignandScreen.example");
  form.set("paid_through", "2027-01-11");
  assert.deepEqual(parseSubscriptionForm(form).value, { plan: "standard", status: "active", monthly_price: 150, trial_ends_on: null, paid_through: "2027-01-11", billing_email: "office@signandscreen.example", notes: null });
  form.set("status", "free");
  assert.match(parseSubscriptionForm(form).error, /status/);
  form.set("status", "trial");
  form.set("monthly_price", "-1");
  assert.match(parseSubscriptionForm(form).error, /price/);
});

test("months are added safely and a payment extends paid-through", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-12-11", 1), "2027-01-11");
  assert.equal(addMonths("2026-11-30", 3), "2027-02-28");
  const form = new FormData();
  form.set("amount", "150");
  form.set("paid_on", "2026-12-11");
  form.set("months", "1");
  form.set("method", "Check");
  assert.equal(parsePaymentForm(form).value.covers_through, "2027-01-11");
  assert.equal(parsePaymentForm(form, { paidThrough: "2027-01-11" }).value.covers_through, "2027-02-11");
  assert.equal(parsePaymentForm(form, { paidThrough: "2026-10-01" }).value.covers_through, "2027-01-11");
  form.set("months", "0");
  assert.equal(parsePaymentForm(form).value.covers_through, null);
  form.set("amount", "0");
  assert.match(parsePaymentForm(form).error, /amount/);
});
