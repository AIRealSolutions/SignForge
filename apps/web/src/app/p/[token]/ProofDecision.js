"use client";

import { useActionState, useState } from "react";
import { decideProof } from "./actions";

export default function ProofDecision({ token }) {
  const [state, formAction, pending] = useActionState(decideProof.bind(null, token), null);
  const [mode, setMode] = useState("approve");
  // Controlled fields: React clears uncontrolled ones after every submit, which
  // would wipe the customer's name when the shop's server reports a problem.
  const [name, setName] = useState("");
  const [comment, setComment] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  if (state?.done) {
    return <p className="formSuccess">{state.done === "approved" ? "Thank you. Your approval has been sent to the shop." : "Thank you. The shop has your changes and will send a new proof."}</p>;
  }
  return (
    <form action={formAction} className="proofForm">
      <div className="segmented" role="radiogroup" aria-label="Your answer">
        <button aria-checked={mode === "approve"} className={mode === "approve" ? "segmentActive" : ""} onClick={() => setMode("approve")} role="radio" type="button">Approve</button>
        <button aria-checked={mode === "changes"} className={mode === "changes" ? "segmentActive" : ""} onClick={() => setMode("changes")} role="radio" type="button">Request changes</button>
      </div>
      <input name="decision" type="hidden" value={mode} />
      <label className="fieldLabel">Your name<input autoComplete="name" maxLength={120} name="name" onChange={(event) => setName(event.target.value)} required value={name} /></label>
      {mode === "changes"
        ? <label className="fieldLabel">What should change?<textarea maxLength={4000} name="comment" onChange={(event) => setComment(event.target.value)} required rows={4} value={comment} /></label>
        : <label className="checkField"><input checked={confirmed} name="confirm" onChange={(event) => setConfirmed(event.target.checked)} type="checkbox" /> I checked the spelling, phone numbers, colors and size. Make the sign as shown.</label>}
      {state?.error && <p className="formError">{state.error}</p>}
      <button className="button primary" disabled={pending} type="submit">{pending ? "Sending…" : mode === "approve" ? "Approve proof" : "Send changes"}</button>
    </form>
  );
}
