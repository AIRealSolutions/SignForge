"use client";

import { useEffect, useRef, useState } from "react";
import { CUSTOMER_TYPES, FILE_ACCEPT, FILE_KINDS, MAX_FILES, SIGN_TYPES, checkFile, parseColors } from "../../lib/intake";
import { typeOf, uploadIntakeFiles } from "./uploadFiles";

let nextKey = 1;

// What a client has typed is kept in their own browser for a few days, so
// leaving the page (a tap on the wrong link, a dropped connection) loses nothing.
const DRAFT_DAYS = 3;
const NOT_SAVED = new Set(["files_picker", "website"]);

export function draftFields(form) {
  const fields = {};
  for (const element of form.elements) {
    if (!element.name || NOT_SAVED.has(element.name) || element.type === "file") continue;
    if (element.type === "checkbox") {
      if (element.checked) (fields[element.name] ||= []).push(element.value);
    } else if (element.value && !(element.name === "customer_type" && element.value === "business")) {
      fields[element.name] = element.value;
    }
  }
  return fields;
}

function readDraft(key) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) || "null");
    if (!saved?.fields || Date.now() - saved.at > DRAFT_DAYS * 86400000) return null;
    return saved.fields;
  } catch {
    return null;
  }
}

function writeDraft(key, fields) {
  try {
    if (Object.keys(fields).length) window.localStorage.setItem(key, JSON.stringify({ at: Date.now(), fields }));
    else window.localStorage.removeItem(key);
  } catch {
    // Private browsing or storage full: the form still works, it just is not kept.
  }
}

/**
 * The onboarding form. `submit(formData)` saves the request and returns
 * { intakeId } (or { error }); the files then go straight from the browser to
 * the request's private folder in storage, and are recorded on the request.
 * Used on the public "Start your project" page and on the staff New client page.
 */
export default function IntakeForm({ submit, staff = false, shopName, contactLine, doneHref, draftKey = null }) {
  const formRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [fileError, setFileError] = useState("");
  const [colors, setColors] = useState("");
  const [error, setError] = useState("");
  const [phase, setPhase] = useState("form"); // form | sending | done
  const [result, setResult] = useState(null);
  const [restored, setRestored] = useState(false);

  // Put back what was typed last time (files cannot be kept; they are picked again).
  useEffect(() => {
    if (!draftKey || !formRef.current) return;
    const fields = readDraft(draftKey);
    if (!fields) return;
    for (const element of formRef.current.elements) {
      if (!element.name || NOT_SAVED.has(element.name) || element.name === "brand_colors") continue;
      const value = fields[element.name];
      if (element.type === "checkbox") element.checked = Array.isArray(value) && value.includes(element.value);
      else if (typeof value === "string") element.value = value;
    }
    if (typeof fields.brand_colors === "string") setColors(fields.brand_colors);
    setRestored(true);
  }, [draftKey]);

  function keepDraft() {
    if (draftKey && formRef.current) writeDraft(draftKey, draftFields(formRef.current));
  }

  function startOver() {
    formRef.current?.reset();
    setColors("");
    setFiles([]);
    setRestored(false);
    if (draftKey) writeDraft(draftKey, {});
  }

  function addFiles(event) {
    const picked = Array.from(event.target.files || []);
    event.target.value = "";
    const problems = [];
    const room = MAX_FILES - files.length;
    if (picked.length > room) problems.push(`You can send ${MAX_FILES} files at most.`);
    const added = [];
    for (const file of picked.slice(0, Math.max(room, 0))) {
      const problem = checkFile({ name: file.name, type: typeOf(file), size: file.size });
      if (problem) problems.push(problem);
      else added.push({ key: nextKey++, file, kind: files.length + added.length === 0 ? "logo" : "old_sign", status: "waiting" });
    }
    setFiles((list) => [...list, ...added]);
    setFileError(problems.join(" "));
  }

  const setKind = (key, kind) => setFiles((list) => list.map((item) => (item.key === key ? { ...item, kind } : item)));
  const removeFile = (key) => setFiles((list) => list.filter((item) => item.key !== key));
  const mark = (key, change) => setFiles((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));

  async function send(event) {
    event.preventDefault();
    // Read the fields before the form is disabled (disabled fields are left out).
    const formData = new FormData(formRef.current);
    formData.delete("files_picker");
    setError("");
    setPhase("sending");
    let saved;
    try {
      saved = await submit(formData);
    } catch {
      saved = { error: "We could not send your request just now. Please try again." };
    }
    if (saved?.error) {
      setError(saved.error);
      setPhase("form");
      return;
    }
    if (draftKey) writeDraft(draftKey, {});
    const failed = saved?.intakeId && files.length
      ? await uploadIntakeFiles(saved.intakeId, files, (key, status) => mark(key, { status }))
      : [];
    setResult({ intakeId: saved?.intakeId, failed, name: formData.get("contact_name") || formData.get("business_name") });
    setPhase("done");
  }

  if (phase === "done") {
    return (
      <section className="panel intakeDone" role="status">
        <p className="eyebrow">{staff ? "Saved" : "Request sent"}</p>
        <h2>{staff ? `${result.name} is in the inbox.` : `Thank you${result.name ? `, ${result.name}` : ""}! We have your request.`}</h2>
        {!staff && <p className="lede">{shopName} will look it over and get back to you, usually within one business day.{contactLine ? ` ${contactLine}` : ""}</p>}
        {result.failed.length > 0 && (
          <p className="formError">These files did not upload: {result.failed.join(", ")}. {staff ? "Open the request to add them again." : "Please email them to us, or bring them by."}</p>
        )}
        <div className="heroActions">
          {staff && result.intakeId && <a className="button primary" href={`/intake/${result.intakeId}`}>Open the request</a>}
          {doneHref && <a className="button secondary" href={doneHref}>{staff ? "Back to the inbox" : "Back to the home page"}</a>}
        </div>
      </section>
    );
  }

  const sending = phase === "sending";
  const swatches = parseColors([colors]);

  return (
    <form className="intakeForm" onChange={keepDraft} onSubmit={send} ref={formRef}>
      {restored && (
        <p className="formNote draftNote" role="status">
          We kept what you typed last time{files.length ? "" : " (pick your files again)"}.{" "}
          <button className="linkButton" onClick={startOver} type="button">Start over</button>
        </p>
      )}
      <fieldset className="panel" disabled={sending}>
        <legend>{staff ? "Who is the client?" : "About you"}</legend>
        <div className="stackedForm">
          <label>Business name (or your name if it is for you)<input autoComplete="organization" maxLength={160} name="business_name" required /></label>
          <div className="formRow">
            <label>Contact name<input autoComplete="name" maxLength={120} name="contact_name" /></label>
            <label>What kind of customer
              <select defaultValue="business" name="customer_type">
                {Object.entries(CUSTOMER_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          <div className="formRow">
            <label>Email<input autoComplete="email" maxLength={254} name="email" type="email" /></label>
            <label>Phone<input autoComplete="tel" maxLength={40} name="phone" type="tel" /></label>
          </div>
          <p className="formNote">An email or a phone number is enough.</p>
          {/* Spam trap: hidden from people, filled in by bots. */}
          <label aria-hidden="true" className="trapField">Website<input autoComplete="off" name="website" tabIndex={-1} /></label>
        </div>
      </fieldset>

      <fieldset className="panel" disabled={sending}>
        <legend>What do you need?</legend>
        <div className="stackedForm">
          <div className="signTypeGrid" role="group" aria-label="Sign types">
            {SIGN_TYPES.map((type) => (
              <label className="checkField" key={type}><input name="sign_types" type="checkbox" value={type} /> {type}</label>
            ))}
          </div>
          <label>Tell us about the project
            <textarea maxLength={4000} name="project" placeholder="Example: 20 yard signs for open houses with our logo, phone number and an arrow. We would also like a matching banner." required rows="5" />
          </label>
          <div className="formRow">
            <label>Needed by (optional)<input name="needed_by" type="date" /></label>
            <label>Budget (optional)<input maxLength={80} name="budget" placeholder="Example: about $500" /></label>
          </div>
          <label>Brand colors (optional)
            <input maxLength={200} name="brand_colors" onChange={(event) => setColors(event.target.value)} placeholder="Example: #0a3d62, #f5b700" value={colors} />
          </label>
          {swatches.length > 0 && (
            <div className="swatchRow" aria-label="Colors entered">
              {swatches.map((color) => <span key={color} style={{ background: color }} title={color} />)}
            </div>
          )}
          <label>How did you hear about us? (optional)<input maxLength={120} name="heard_from" /></label>
        </div>
      </fieldset>

      <fieldset className="panel" disabled={sending}>
        <legend>Logos and pictures</legend>
        <p className="formNote">Send your logo, a photo of a sign you have now, or a photo of where the new sign goes. It helps our designer get it right the first time. Pictures, PDFs or EPS files (pictures and PDFs up to 10 MB, EPS up to 25 MB), {MAX_FILES} files at most.</p>
        {files.length > 0 && (
          <ul className="fileList">
            {files.map((item) => (
              <li key={item.key}>
                <span className="fileName">{item.file.name}</span>
                <select aria-label={`What is ${item.file.name}?`} onChange={(event) => setKind(item.key, event.target.value)} value={item.kind}>
                  {Object.entries(FILE_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                {phase === "form"
                  ? <button className="linkButton" onClick={() => removeFile(item.key)} type="button">Remove</button>
                  : <span className={`fileStatus ${item.status}`}>{{ waiting: "Waiting", uploading: "Uploading…", sent: "Sent", failed: "Failed" }[item.status]}</span>}
              </li>
            ))}
          </ul>
        )}
        {files.length < MAX_FILES && (
          <label className="button secondary compact fileButton">
            {files.length ? "Add more files" : "Choose files"}
            <input accept={FILE_ACCEPT} multiple name="files_picker" onChange={addFiles} type="file" />
          </label>
        )}
        {fileError && <p className="formError" role="alert">{fileError}</p>}
      </fieldset>

      {error && <p className="formError" role="alert">{error}</p>}
      <button className="button primary" disabled={sending} type="submit">
        {sending ? (files.length ? "Sending your request and files…" : "Sending…") : staff ? "Save to the inbox" : "Send my request"}
      </button>
    </form>
  );
}
