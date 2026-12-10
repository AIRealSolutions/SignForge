"use client";

import { useActionState, useState } from "react";
import { SUBSCRIPTION_STATUSES } from "../../lib/billing";
import { recordPayment, saveSubscription } from "./actions";

function Feedback({ state }) {
  if (state?.error) return <p className="formError" role="alert">{state.error}</p>;
  if (state?.message) return <p className="formSuccess" role="status">{state.message}</p>;
  return null;
}

/** Plan, price and dates for one shop. Controlled so values stay after saving. */
export function SubscriptionForm({ shop }) {
  const [state, action, pending] = useActionState(saveSubscription.bind(null, shop.organization_id), null);
  const [values, setValues] = useState({
    plan: shop.plan || "standard", status: shop.status || "trial", monthly_price: String(shop.monthly_price ?? 0),
    trial_ends_on: shop.trial_ends_on || "", paid_through: shop.paid_through || "", billing_email: shop.billing_email || "", notes: shop.notes || "",
  });
  const bind = (key) => ({ name: key, value: values[key], onChange: (event) => setValues((v) => ({ ...v, [key]: event.target.value })) });
  return (
    <form action={action} className="stackedForm">
      <div className="formRow">
        <label>Status<select {...bind("status")}>{Object.entries(SUBSCRIPTION_STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Monthly price ($)<input inputMode="decimal" {...bind("monthly_price")} /></label>
      </div>
      <div className="formRow">
        <label>Plan<input maxLength={40} {...bind("plan")} /></label>
        <label>Billing email<input maxLength={254} type="email" {...bind("billing_email")} /></label>
      </div>
      <div className="formRow">
        <label>Trial ends<input type="date" {...bind("trial_ends_on")} /></label>
        <label>Paid through<input type="date" {...bind("paid_through")} /></label>
      </div>
      <label>Notes (only SignForge admins see these)<textarea maxLength={2000} rows="2" {...bind("notes")} /></label>
      <Feedback state={state} />
      <button className="button secondary compact" disabled={pending} type="submit">{pending ? "Saving…" : "Save plan"}</button>
    </form>
  );
}

export function PaymentForm({ shop, today }) {
  const [state, action, pending] = useActionState(recordPayment.bind(null, shop.organization_id), null);
  return (
    <form action={action} className="stackedForm" key={state?.resetKey || "pay"}>
      <div className="formRow">
        <label>Amount ($)<input defaultValue={Number(shop.monthly_price) > 0 ? String(shop.monthly_price) : ""} inputMode="decimal" name="amount" required /></label>
        <label>Paid on<input defaultValue={today} name="paid_on" required type="date" /></label>
      </div>
      <div className="formRow">
        <label>Months it covers<input defaultValue="1" max="24" min="0" name="months" type="number" /></label>
        <label>Method<input maxLength={40} name="method" placeholder="Check, ACH, card…" /></label>
      </div>
      <label>Note<input maxLength={500} name="note" placeholder="Invoice number" /></label>
      <Feedback state={state} />
      <button className="button primary compact" disabled={pending} type="submit">{pending ? "Recording…" : "Record payment"}</button>
    </form>
  );
}
