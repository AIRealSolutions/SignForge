"use client";

import { useActionState, useState, useTransition } from "react";
import { addCutter, removeCutter, takeBackCutterJob } from "./cutterActions";

export function AddCutterForm() {
  const [state, action, pending] = useActionState(addCutter, null);
  const [copied, setCopied] = useState(false);
  return (
    <>
      <form action={action} className="inlineForm" key={state?.resetKey || "add"}>
        <label>Cutter name<input defaultValue="GS-24" maxLength={60} name="name" required /></label>
        <button className="button secondary compact" disabled={pending} type="submit">{pending ? "Adding…" : "Add cutter"}</button>
      </form>
      {state?.error && <p className="formError" role="alert">{state.error}</p>}
      {state?.command && (
        <div className="cutterKey" role="status">
          <p><strong>{state.name} added.</strong> On the Raspberry Pi, open a Terminal, go to the engine folder (<code>cd ~/SignForge/engine</code>) and paste this line. It is shown only once; if you lose it, remove the cutter and add it again.</p>
          <pre>{state.command}</pre>
          <button className="button secondary compact" onClick={async () => { await navigator.clipboard?.writeText(state.command); setCopied(true); }} type="button">{copied ? "Copied" : "Copy"}</button>
        </div>
      )}
    </>
  );
}

function SmallAction({ label, busyLabel, run, confirmText, danger }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  return (
    <>
      <button className={`linkButton${danger ? " danger" : ""}`} disabled={pending} onClick={() => {
        if (confirmText && !window.confirm(confirmText)) return;
        startTransition(async () => {
          const result = await run();
          if (result?.error) setError(result.error);
        });
      }} type="button">{pending ? busyLabel : label}</button>
      {error && <small className="formError">{error}</small>}
    </>
  );
}

export function RemoveCutter({ id, name }) {
  return <SmallAction busyLabel="Removing…" confirmText={`Remove ${name}? Its key stops working at once.`} danger label="Remove" run={() => removeCutter(id)} />;
}

export function TakeBackJob({ id }) {
  return <SmallAction busyLabel="Taking back…" label="Take back" run={() => takeBackCutterJob(id)} />;
}
