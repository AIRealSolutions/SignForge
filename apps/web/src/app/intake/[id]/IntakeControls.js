"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FILE_ACCEPT, FILE_KINDS, MAX_FILES, checkFile } from "../../../lib/intake";
import { typeOf, uploadIntakeFiles } from "../../start/uploadFiles";
import { convertIntake, setIntakeStatus, writeIntakeBrief } from "../actions";

/** Create customer / Archive / Reopen. */
export function IntakeActions({ intakeId, status, customerId }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const run = (work) => startTransition(async () => {
    setError("");
    const result = await work();
    if (result?.error) setError(result.error);
    else router.refresh();
  });
  return (
    <div className="stackedForm">
      {customerId
        ? <a className="button primary" href="/quotes">Start a quote</a>
        : <button className="button primary" disabled={pending} onClick={() => run(() => convertIntake(intakeId))} type="button">{pending ? "Working…" : "Create customer"}</button>}
      {status === "new" && !customerId && <button className="button secondary" disabled={pending} onClick={() => run(() => setIntakeStatus(intakeId, "archived"))} type="button">Archive (spam or not a fit)</button>}
      {status === "archived" && <button className="button secondary" disabled={pending} onClick={() => run(() => setIntakeStatus(intakeId, "new"))} type="button">Move back to New</button>}
      {error && <p className="formError" role="alert">{error}</p>}
    </div>
  );
}

/** Runs the receptionist on the request. Takes up to a minute or two. */
export function WriteBriefButton({ intakeId, again, enabled }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <div className="stackedForm">
      <button className={`button ${again ? "secondary" : "primary"}`} disabled={pending || !enabled} onClick={() => startTransition(async () => {
        setError("");
        const result = await writeIntakeBrief(intakeId);
        if (result?.error) setError(result.error);
        else router.refresh();
      })} type="button">
        {pending ? "Reading the request and files…" : again ? "Write the brief again" : "Write the designer's brief"}
      </button>
      {error && <p className="formError" role="alert">{error}</p>}
    </div>
  );
}

let nextKey = 1;

/** Staff add files to a request (a client emailed them, or an upload failed). */
export function AddFiles({ intakeId, existing }) {
  const router = useRouter();
  const [items, setItems] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const room = MAX_FILES - existing;

  function pick(event) {
    const picked = Array.from(event.target.files || []);
    event.target.value = "";
    const problems = [];
    const ok = [];
    for (const file of picked) {
      const problem = checkFile({ name: file.name, type: typeOf(file), size: file.size });
      if (problem) problems.push(problem);
      else if (ok.length + items.length < room) ok.push({ key: nextKey++, file, kind: "logo", status: "waiting" });
      else problems.push(`${file.name}: a request can have ${MAX_FILES} files at most.`);
    }
    setItems((list) => [...list, ...ok]);
    setMessage(problems.join(" "));
  }

  async function send() {
    setBusy(true);
    const failed = await uploadIntakeFiles(intakeId, items, (key, status) => setItems((list) => list.map((item) => (item.key === key ? { ...item, status } : item))), existing);
    setBusy(false);
    setMessage(failed.length ? `Did not upload: ${failed.join(", ")}.` : "");
    setItems((list) => list.filter((item) => item.status !== "sent"));
    router.refresh();
  }

  if (room <= 0) return <p className="formNote">This request has the most files it can hold ({MAX_FILES}).</p>;
  return (
    <div className="intakeForm">
      {items.length > 0 && (
        <ul className="fileList">
          {items.map((item) => (
            <li key={item.key}>
              <span className="fileName">{item.file.name}</span>
              <select aria-label={`What is ${item.file.name}?`} disabled={busy} onChange={(event) => setItems((list) => list.map((row) => (row.key === item.key ? { ...row, kind: event.target.value } : row)))} value={item.kind}>
                {Object.entries(FILE_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <span className={`fileStatus ${item.status}`}>{{ waiting: "Ready", uploading: "Uploading…", sent: "Sent", failed: "Failed" }[item.status]}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="heroActions">
        <label className="button secondary compact fileButton">Choose files<input accept={FILE_ACCEPT} disabled={busy} multiple onChange={pick} type="file" /></label>
        {items.length > 0 && <button className="button primary compact" disabled={busy} onClick={send} type="button">{busy ? "Uploading…" : `Upload ${items.length}`}</button>}
      </div>
      {message && <p className="formError" role="alert">{message}</p>}
    </div>
  );
}
