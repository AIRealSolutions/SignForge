"use client";

import { useActionState, useState } from "react";
import { recordApproval } from "./actions";

export function CopyLink({ link }) {
  const [copied, setCopied] = useState(false);
  return (
    <button className="linkButton" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { window.prompt("Copy the proof link", link); } }} type="button">
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}

export function RecordApprovalForm({ orderId, proofId }) {
  const [state, formAction, pending] = useActionState(recordApproval.bind(null, orderId, proofId), null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [how, setHow] = useState("by phone");
  if (state?.done) return <span className="formSuccess">Approval recorded</span>;
  if (!open) return <button className="linkButton" onClick={() => setOpen(true)} type="button">Record approval…</button>;
  return (
    <form action={formAction} className="inlineForm">
      <input aria-label="Approved by" maxLength={120} name="name" onChange={(event) => setName(event.target.value)} placeholder="Customer's name" required value={name} />
      <select aria-label="How" name="how" onChange={(event) => setHow(event.target.value)} value={how}><option>by phone</option><option>by email</option><option>in person</option></select>
      <button className="button primary compact" disabled={pending} type="submit">Save</button>
      {state?.error && <span className="formError">{state.error}</span>}
    </form>
  );
}
