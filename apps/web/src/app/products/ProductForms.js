"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { EMPTY_PRODUCT, PRODUCT_CATEGORIES, productFormValues, productSize } from "../../lib/catalog";
import { formatMoney } from "../../lib/quotes";
import { createProduct, deleteProduct, loadStarterProducts, setProductActive, updateProduct } from "./actions";

function Feedback({ state }) {
  if (state?.error) return <p className="formError" role="alert">{state.error}</p>;
  if (state?.message) return <p className="formSuccess" role="status">{state.message}</p>;
  return null;
}

/** The product fields. Controlled, so nothing is lost when the server sends back an error. */
function ProductFields({ values, setValues, compact }) {
  const field = (key) => ({ name: key, value: values[key], onChange: (event) => setValues((current) => ({ ...current, [key]: event.target.value })) });
  return (
    <>
      <label>Product name<input maxLength={160} placeholder="Example: 18 × 24 yard sign" required {...field("name")} /></label>
      <div className="formRow">
        <label>SKU<input maxLength={40} placeholder="YS-1824" required {...field("sku")} /></label>
        <label>Category
          <select {...field("category")}>
            {Object.entries(PRODUCT_CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <div className="formRow">
        <label>Price ($)<input inputMode="decimal" placeholder="32.00" required {...field("base_price")} /></label>
        <label>Setup fee ($)<input inputMode="decimal" placeholder="0" {...field("setup_fee")} /></label>
      </div>
      <div className="formRow">
        <label>Width (in)<input inputMode="decimal" placeholder="24" {...field("width_inches")} /></label>
        <label>Height (in)<input inputMode="decimal" placeholder="18" {...field("height_inches")} /></label>
      </div>
      <div className="formRow">
        <label>Material<input maxLength={120} placeholder="4mm coroplast" {...field("material")} /></label>
        <label>Turnaround (days)<input inputMode="numeric" placeholder="3" {...field("turnaround_days")} /></label>
      </div>
      {!compact && <label>Description<textarea maxLength={1000} placeholder="What the customer sees on the quote" rows="3" {...field("description")} /></label>}
      {compact && <label>Description<input maxLength={1000} {...field("description")} /></label>}
    </>
  );
}

export function AddProductForm() {
  const [values, setValues] = useState(EMPTY_PRODUCT);
  const [state, action, pending] = useActionState(createProduct, null);
  useEffect(() => { if (state?.resetKey) setValues(EMPTY_PRODUCT); }, [state?.resetKey]);
  return (
    <form action={action} className="stackedForm">
      <ProductFields setValues={setValues} values={values} />
      <Feedback state={state} />
      <button className="button primary" disabled={pending} type="submit">{pending ? "Adding…" : "Add product"}</button>
      <p className="formNote">Price is per item (per square foot for products sold that way). Quotes do not add the setup fee automatically yet; add it as its own line.</p>
    </form>
  );
}

export function LoadStarterButton() {
  const [state, setState] = useState(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="stackedForm">
      <button className="button secondary" disabled={pending} onClick={() => startTransition(async () => setState(await loadStarterProducts()))} type="button">{pending ? "Loading…" : "Load starter catalog (10 products)"}</button>
      <Feedback state={state} />
    </div>
  );
}

export function ProductRow({ product }) {
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(() => productFormValues(product));
  const [state, action, pending] = useActionState(updateProduct.bind(null, product.id), null);
  const [rowError, setRowError] = useState("");
  const [busy, startTransition] = useTransition();

  useEffect(() => { if (state?.saved) setEditing(false); }, [state?.saved]);
  useEffect(() => { if (!editing) setValues(productFormValues(product)); }, [product, editing]);

  function toggleActive() {
    setRowError("");
    startTransition(async () => {
      const result = await setProductActive(product.id, !product.active);
      if (result?.error) setRowError(result.error);
    });
  }

  function remove() {
    if (!window.confirm(`Delete ${product.name}? This cannot be undone.`)) return;
    setRowError("");
    startTransition(async () => {
      const result = await deleteProduct(product.id);
      if (result?.error) setRowError(result.error);
    });
  }

  if (editing) {
    return (
      <tr className="editingRow">
        <td colSpan={6}>
          <form action={action} className="stackedForm productEditForm">
            <ProductFields compact setValues={setValues} values={values} />
            <Feedback state={state} />
            <div className="formActions">
              <button className="button primary compact" disabled={pending} type="submit">{pending ? "Saving…" : "Save changes"}</button>
              <button className="button secondary compact" onClick={() => setEditing(false)} type="button">Cancel</button>
            </div>
          </form>
        </td>
      </tr>
    );
  }

  return (
    <tr className={product.active ? "" : "inactiveRow"}>
      <td>
        <strong>{product.name}</strong>
        <small className="cellNote">{product.sku}{product.material ? ` · ${product.material}` : ""}</small>
        {rowError && <small className="formError">{rowError}</small>}
      </td>
      <td>{PRODUCT_CATEGORIES[product.category] || product.category}</td>
      <td>{productSize(product)}</td>
      <td>{formatMoney(product.base_price)}{Number(product.setup_fee) > 0 && <small className="cellNote">+ {formatMoney(product.setup_fee)} setup</small>}</td>
      <td>{product.turnaround_days === null ? "—" : `${product.turnaround_days} day${product.turnaround_days === 1 ? "" : "s"}`}</td>
      <td className="rowActions">
        <button className="linkButton" onClick={() => setEditing(true)} type="button">Edit</button>
        <button aria-pressed={product.active} className={`toggleChip ${product.active ? "on" : ""}`} disabled={busy} onClick={toggleActive} title={product.active ? "Shown when adding quote lines" : "Hidden from new quotes"} type="button">{product.active ? "On" : "Off"}</button>
        <button className="linkButton danger" disabled={busy} onClick={remove} type="button">Delete</button>
      </td>
    </tr>
  );
}
