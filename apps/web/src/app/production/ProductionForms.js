"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { VIRTUAL_CUTTER_HANDOFF_KEY } from "../../lib/productionJob";
import { moveJob, startProduction } from "./actions";

/** The buttons on a job card. */
export function JobActions({ jobId, actions, more }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(null);

  function go(to) {
    setError("");
    startTransition(async () => {
      const result = await moveJob(jobId, to);
      if (result?.error) setError(result.error);
      setConfirming(null);
      router.refresh();
    });
  }

  return (
    <div className="jobActions">
      {actions.map((action) => (
        <button className={`button compact ${action.primary ? "primary" : "secondary"}`} disabled={pending} key={action.to} onClick={() => go(action.to)} type="button">{action.label}</button>
      ))}
      {more.length > 0 && (
        <details className="jobMore">
          <summary>More</summary>
          <div className="jobMoreItems">{more.map((action) => (confirming === action.to
            ? <span className="inlineForm" key={action.to}><span className="formNote">{action.label}?</span><button className="button compact secondary" disabled={pending} onClick={() => go(action.to)} type="button">Yes</button><button className="linkButton" onClick={() => setConfirming(null)} type="button">No</button></span>
            : <button className="linkButton" disabled={pending} key={action.to} onClick={() => setConfirming(action.to)} type="button">{action.label}</button>))}</div>
        </details>
      )}
      {error && <p className="formError">{error}</p>}
    </div>
  );
}

/** Opens a job in the Virtual Cutter (same hand-off as the Design Studio). */
export function OpenInCutter({ jobId }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function open() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/production/jobs/${jobId}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await response.text());
      localStorage.setItem(VIRTUAL_CUTTER_HANDOFF_KEY, await response.text());
      window.location.href = "/production/virtual-cutter";
    } catch (failure) {
      setError(failure.message || "Could not open the job");
      setBusy(false);
    }
  }
  return (
    <>
      <button className="linkButton" disabled={busy} onClick={open} type="button">Preview cut</button>
      {error && <span className="formError">{error}</span>}
    </>
  );
}

/** Order page: make the cut jobs for the approved proof. */
export function StartProductionForm({ orderId, colorCount }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(async (previous, formData) => {
    const result = await startProduction(orderId, previous, formData);
    if (result?.done) router.refresh();
    return result;
  }, null);
  const [copies, setCopies] = useState("1");
  const [rollWidth, setRollWidth] = useState("24");
  if (state?.done) return <p className="formSuccess">{state.count} cut {state.count === 1 ? "job" : "jobs"} added to the <a href="/production">production board</a>.</p>;
  return (
    <form action={formAction} className="startProduction">
      <label>Copies of each color<input inputMode="numeric" max={100} min={1} name="copies" onChange={(event) => setCopies(event.target.value)} type="number" value={copies} /></label>
      <label>Vinyl roll<select name="rollWidth" onChange={(event) => setRollWidth(event.target.value)} value={rollWidth}><option value="24">24 in</option><option value="15">15 in</option></select></label>
      <button className="button primary compact" disabled={pending} type="submit">{pending ? "Making cut files…" : `Start production${colorCount ? ` (${colorCount} ${colorCount === 1 ? "color" : "colors"})` : ""}`}</button>
      {state?.error && <p className="formError">{state.error}</p>}
    </form>
  );
}
