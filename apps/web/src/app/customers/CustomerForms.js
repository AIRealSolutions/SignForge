"use client";

import { useActionState, useState, useTransition } from "react";
import { CUSTOMER_STATUSES, CUSTOMER_TYPES } from "../../lib/customers";
import { createCustomer, createShop, updateCustomerStatus } from "./actions";

function Feedback({ state }) {
  if (state?.error) return <p className="formError" role="alert">{state.error}</p>;
  if (state?.message) return <p className="formSuccess" role="status">{state.message}</p>;
  return null;
}

export function CreateShopForm() {
  const [state, action, pending] = useActionState(createShop, null);
  return (
    <form action={action} className="stackedForm">
      <label>Shop name<input maxLength={120} name="name" placeholder="Example: Coastal Sign Co." required /></label>
      <Feedback state={state} />
      <button className="button primary" disabled={pending} type="submit">{pending ? "Creating…" : "Create shop"}</button>
      <p className="formNote">You will be the shop's owner. You can invite staff later.</p>
    </form>
  );
}

export function AddCustomerForm() {
  const [state, action, pending] = useActionState(createCustomer, null);
  return (
    // Changing the key after a successful save clears the form.
    <form action={action} className="stackedForm" key={state?.resetKey || "new"}>
      <label>Business or customer name<input maxLength={160} name="name" placeholder="Example: Coastal Realty Group" required /></label>
      <label>Customer type
        <select defaultValue="brokerage" name="customer_type">
          {Object.entries(CUSTOMER_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <div className="formRow">
        <label>Contact name<input maxLength={120} name="contact_name" /></label>
        <label>Phone<input maxLength={40} name="phone" type="tel" /></label>
      </div>
      <label>Email<input maxLength={254} name="email" type="email" /></label>
      <label>Status
        <select defaultValue="lead" name="status">
          {Object.entries(CUSTOMER_STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="checkField"><input name="tax_exempt" type="checkbox" /> Tax exempt</label>
      <label>Notes<textarea maxLength={4000} name="notes" placeholder="Brand colors, preferred products, delivery notes…" rows="4" /></label>
      <Feedback state={state} />
      <button className="button primary" disabled={pending} type="submit">{pending ? "Saving…" : "Save customer"}</button>
    </form>
  );
}

export function StatusSelect({ customerId, status }) {
  const [value, setValue] = useState(status);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function change(event) {
    const next = event.target.value;
    const previous = value;
    setValue(next);
    setError("");
    startTransition(async () => {
      const result = await updateCustomerStatus(customerId, next);
      if (result?.error) {
        setValue(previous);
        setError(result.error);
      }
    });
  }

  return (
    <>
      <select aria-label="Customer status" className={`statusSelect status-${value}`} disabled={pending} onChange={change} value={value}>
        {Object.entries(CUSTOMER_STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {error && <small className="formError">{error}</small>}
    </>
  );
}
