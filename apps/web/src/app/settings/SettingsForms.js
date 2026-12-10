"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkLogo, logoPath } from "../../lib/shopSite";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";
import { addWebAddress, removeWebAddress, saveShopSettings, setShopLogo } from "./actions";

function Feedback({ state }) {
  if (state?.error) return <p className="formError" role="alert">{state.error}</p>;
  if (state?.message) return <p className="formSuccess" role="status">{state.message}</p>;
  return null;
}

/** Fields are controlled so they keep what was typed after saving. */
export function PublicInfoForm({ shop, canEdit }) {
  const [state, action, pending] = useActionState(saveShopSettings, null);
  const [values, setValues] = useState({
    tagline: shop.tagline || "", public_phone: shop.public_phone || "", public_email: shop.public_email || "", intake_open: shop.intake_open,
    brand_color: shop.brand_color || "", about: shop.about || "", service_area: shop.service_area || "", hours: shop.hours || "", street_address: shop.street_address || "",
  });
  const bind = (key) => ({ name: key, value: values[key], onChange: (event) => setValues((v) => ({ ...v, [key]: event.target.value })) });
  return (
    <form action={action} className="stackedForm">
      <fieldset disabled={!canEdit || pending} className="stackedForm" style={{ border: 0, margin: 0, padding: 0 }}>
        <label>Headline on your home page<input maxLength={200} placeholder="Signs that get you noticed." {...bind("tagline")} /></label>
        <div className="formRow">
          <label>Public phone<input maxLength={40} type="tel" {...bind("public_phone")} /></label>
          <label>Public email<input maxLength={254} type="email" {...bind("public_email")} /></label>
        </div>
        <label>About the shop (home page)<textarea maxLength={1500} placeholder="Family-owned sign shop in Wilmington since 2010. We design, print and install…" rows="4" {...bind("about")} /></label>
        <div className="formRow">
          <label>Service area<input maxLength={200} placeholder="Wilmington and Southeastern NC" {...bind("service_area")} /></label>
          <label>Brand color
            <span className="colorField">
              <input aria-label="Pick the brand color" onChange={(event) => setValues((v) => ({ ...v, brand_color: event.target.value }))} type="color" value={/^#[0-9a-f]{6}$/i.test(values.brand_color) ? values.brand_color : "#f59e0b"} />
              <input maxLength={7} placeholder="#f59e0b" {...bind("brand_color")} />
            </span>
          </label>
        </div>
        <div className="formRow">
          <label>Street address<textarea maxLength={300} rows="2" {...bind("street_address")} /></label>
          <label>Hours<textarea maxLength={300} placeholder={"Mon–Fri 8 am–5 pm\nSat by appointment"} rows="2" {...bind("hours")} /></label>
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

/** Uploads the shop's logo straight to its folder in the public shop-assets bucket, then saves it. */
export function LogoForm({ organizationId, logoUrl, canEdit }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function pick(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const problem = checkLogo({ type: file.type, size: file.size });
    if (problem) return setError(problem);
    setBusy(true);
    setError("");
    const path = logoPath(organizationId, file.type);
    const supabase = createSupabaseBrowserClient();
    const upload = await supabase.storage.from("shop-assets").upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false });
    const saved = upload.error ? { error: `The logo did not upload: ${upload.error.message}` } : await setShopLogo(path);
    setBusy(false);
    if (saved?.error) setError(saved.error);
    else router.refresh();
  }

  async function remove() {
    setBusy(true);
    const result = await setShopLogo(null);
    setBusy(false);
    if (result?.error) setError(result.error);
    else router.refresh();
  }

  return (
    <div className="stackedForm">
      <div className="logoPreview">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {logoUrl ? <img alt="Shop logo" src={logoUrl} /> : <span className="formNote">No logo yet: the shop's name is shown instead.</span>}
        {canEdit && (
          <>
            <label className="button secondary compact fileButton">{busy ? "Working…" : logoUrl ? "Replace logo" : "Upload logo"}<input accept=".png,.jpg,.jpeg,.webp" disabled={busy} onChange={pick} type="file" /></label>
            {logoUrl && <button className="linkButton danger" disabled={busy} onClick={remove} type="button">Remove</button>}
          </>
        )}
      </div>
      <p className="formNote">PNG, JPG or WEBP up to 2 MB. A wide logo on a transparent background looks best on the dark header.</p>
      {error && <p className="formError" role="alert">{error}</p>}
    </div>
  );
}
