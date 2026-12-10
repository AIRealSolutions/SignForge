"use client";

import { useActionState, useState, useTransition } from "react";
import { formatMoney, MANUAL_TRANSITIONS, QUOTE_STATUSES } from "../../lib/quotes";
import { acceptQuote, addQuoteLine, createQuote, deleteQuoteLine, loadStarterCatalog, setQuoteStatus } from "./actions";

function Feedback({ state }) {
  if (state?.error) return <p className="formError" role="alert">{state.error}</p>;
  if (state?.message) return <p className="formSuccess" role="status">{state.message}</p>;
  return null;
}

export function NewQuoteForm({ customers, defaultTaxPercent = 7 }) {
  const [state, action, pending] = useActionState(createQuote, null);
  if (!customers.length) {
    return <p className="formNote">Add a customer first on the <a href="/customers">Customers</a> page.</p>;
  }
  return (
    <form action={action} className="stackedForm">
      <label>Customer
        <select defaultValue="" name="customer_id" required>
          <option disabled value="">Choose a customer</option>
          {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
        </select>
      </label>
      <label>Title<input maxLength={160} name="title" placeholder="Example: Listing sign package" required /></label>
      <div className="formRow">
        <label>Due date<input name="due_date" type="date" /></label>
        <label>Sales tax %<input defaultValue={defaultTaxPercent} max="24.99" min="0" name="tax_percent" step="0.01" type="number" /></label>
      </div>
      <label>Notes<textarea maxLength={4000} name="notes" placeholder="Install address, artwork notes, delivery…" rows="3" /></label>
      <Feedback state={state} />
      <button className="button primary" disabled={pending} type="submit">{pending ? "Creating…" : "Create quote"}</button>
    </form>
  );
}

export function AddLineForm({ quoteId, products }) {
  const [state, action, pending] = useActionState(addQuoteLine.bind(null, quoteId), null);
  return (
    <form action={action} className="stackedForm">
      {/* A new key after each successful add clears the fields. */}
      <LineFields key={state?.resetKey || "line"} products={products} />
      <Feedback state={state} />
      <button className="button primary" disabled={pending} type="submit">{pending ? "Adding…" : "Add line"}</button>
    </form>
  );
}

function LineFields({ products }) {
  const [productId, setProductId] = useState("");
  const [description, setDescription] = useState("");
  const [details, setDetails] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [quantity, setQuantity] = useState(1);

  function chooseProduct(event) {
    const id = event.target.value;
    setProductId(id);
    const product = products.find((p) => p.id === id);
    if (product) {
      setDescription(product.name);
      setDetails(product.description || "");
      setUnitPrice(String(product.base_price));
    }
  }

  const lineTotal = Number(quantity) * Number(unitPrice);
  return (
    <>
      <label>From catalog
        <select name="product_id" onChange={chooseProduct} value={productId}>
          <option value="">Custom item</option>
          {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {formatMoney(product.base_price)}</option>)}
        </select>
      </label>
      <label>Description<input maxLength={200} name="description" onChange={(e) => setDescription(e.target.value)} required value={description} /></label>
      <label>Details<input maxLength={300} name="details" onChange={(e) => setDetails(e.target.value)} placeholder="Material, sides, colors…" value={details} /></label>
      <div className="formRow">
        <label>Quantity<input max="100000" min="1" name="quantity" onChange={(e) => setQuantity(e.target.value)} required step="1" type="number" value={quantity} /></label>
        <label>Unit price<input max="1000000" min="0" name="unit_price" onChange={(e) => setUnitPrice(e.target.value)} required step="0.01" type="number" value={unitPrice} /></label>
      </div>
      {Number.isFinite(lineTotal) && unitPrice !== "" && <p className="formNote">Line total: {formatMoney(lineTotal)}</p>}
    </>
  );
}

export function LoadCatalogButton({ quoteId }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  return (
    <div className="stackedForm">
      <p className="formNote">Your catalog is empty. Load 10 common real-estate sign products (yard signs, riders, stakes, banners) to price quotes faster. You can still add custom lines.</p>
      <button
        className="button secondary"
        disabled={pending}
        onClick={() => startTransition(async () => {
          const result = await loadStarterCatalog(quoteId);
          setError(result?.error || "");
        })}
        type="button"
      >
        {pending ? "Loading…" : "Load starter catalog"}
      </button>
      {error && <p className="formError" role="alert">{error}</p>}
    </div>
  );
}

export function DeleteLineButton({ quoteId, lineId, label }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  return (
    <>
      <button
        aria-label={`Remove ${label}`}
        className="linkButton dangerLink"
        disabled={pending}
        onClick={() => startTransition(async () => {
          const result = await deleteQuoteLine(quoteId, lineId);
          setError(result?.error || "");
        })}
        type="button"
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {error && <small className="formError">{error}</small>}
    </>
  );
}

const ACTION_LABELS = { sent: "Mark as sent", draft: "Back to draft", declined: "Mark declined", expired: "Mark expired" };

export function StatusButtons({ quoteId, status }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const options = MANUAL_TRANSITIONS[status] || [];
  if (!options.length) return null;
  return (
    <div className="statusActions">
      {options.map((next) => (
        <button
          className={`button ${next === "sent" ? "primary" : "secondary"} compact`}
          disabled={pending}
          key={next}
          onClick={() => startTransition(async () => {
            const result = await setQuoteStatus(quoteId, next);
            setError(result?.error || "");
          })}
          type="button"
        >
          {ACTION_LABELS[next] || QUOTE_STATUSES[next]}
        </button>
      ))}
      {error && <p className="formError" role="alert">{error}</p>}
    </div>
  );
}

export function AcceptQuoteForm({ quoteId, total }) {
  const [state, action, pending] = useActionState(acceptQuote.bind(null, quoteId), null);
  const [deposit, setDeposit] = useState(50);
  return (
    <form action={action} className="stackedForm">
      <label>Accepted by<input maxLength={120} name="accepted_by" placeholder="Customer's name" required /></label>
      <label>Deposit %<input max="100" min="0" name="deposit_percent" onChange={(e) => setDeposit(e.target.value)} step="1" type="number" value={deposit} /></label>
      <p className="formNote">Deposit due: {formatMoney((Number(total) * Number(deposit || 0)) / 100)} of {formatMoney(total)}</p>
      <Feedback state={state} />
      <button className="button primary" disabled={pending} type="submit">{pending ? "Accepting…" : "Accept quote and create order"}</button>
    </form>
  );
}
