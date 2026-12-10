"use client";

import { useActionState, useState, useTransition } from "react";
import { addWebAddress, removeWebAddress, saveShopSettings } from "./actions";

function Feedback({ state }) {
  if (state?.error) return <p className="formError" role="alert">{state.error}</p>;
  if (state?.message) return <p className="formSuccess" role="status">{state.message}</p>;
  return null;
}

/** Fields are controlled so they keep what was typed after saving. */
export function PublicInfoForm({ shop, canEdit }) {
  const [state, action, pending] = useActionState(saveShopSettings, null);
  const [values, setValues] = useState({ tagline: shop.tagline || "", public_phone: shop.public_phone || "", public_email: shop.public_email || "", intake_open: shop.intake_open });
  const bind = (key) => ({ name: key, value: values[key], onChange: (event) => setValues((v) => ({ ...v, [key]: event.target.value })) });
  return (
    <form action={action} className="stackedForm">
      <fieldset disabled={!canEdit || pending} className="stackedForm" style={{ border: 0, margin: 0, padding: 0 }}>
        <label>Headline on your home page<input maxLength={200} placeholder="Signs that get you noticed." {...bind("tagline")} /></label>
        <div className="formRow">
          <label>Public phone<input maxLength={40} type="tel" {...bind("public_phone")} /></label>
          <label>Public email<input maxLength={254} type="email" {...bind("public_email")} /></label>
        </div>
        <label className="checkField">
          <input checked={values.intake_open} name="intake_open" onChange={(event) => setValues((v) => ({ ...v, intake_open: event.target.checked }))} type="checkbox" />
          Take new client requests online (Start your project)
        </label>
      </fieldset>
      <Feedback state={state} />
      {canEdit ? <button className="button primary" disabled={pending} type="submit">{pending ? "Saving…" : "Save"}</button> : <p className="formNote">Only the owner or an admin can change these.</p>}
    </form>
  );
}

export function AddWebAddressForm() {
  const [state, action, pending] = useActionState(addWebAddress, null);
  return (
    <form action={action} className="stackedForm" key={state?.resetKey || "add"}>
      <label>Web address<input maxLength={253} name="hostname" placeholder="signandscreen.com" required /></label>
      <Feedback state={state} />
      <button className="button secondary" disabled={pending} type="submit">{pending ? "Adding…" : "Add web address"}</button>
    </form>
  );
}

export function RemoveWebAddress({ hostname }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  return (
    <>
      <button className="linkButton danger" disabled={pending} onClick={() => startTransition(async () => {
        const result = await removeWebAddress(hostname);
        if (result?.error) setError(result.error);
      })} type="button">{pending ? "Removing…" : "Remove"}</button>
      {error && <small className="formError">{error}</small>}
    </>
  );
}
