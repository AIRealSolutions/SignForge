"use client";

import { useActionState, useEffect, useState } from "react";
import { sendLinks } from "../../lib/serviceAgent";
import { runServiceAgentAction } from "./actions";

const KIND_LABEL = { proof: "Proof follow-up", quote: "Quote follow-up", pickup: "Ready for pickup", reply: "Reply" };

/** One drafted message. Edits stay here; Copy and Open use the edited text. */
function MessageCard({ message }) {
  const [subject, setSubject] = useState(message.subject);
  const [body, setBody] = useState(message.body);
  const [to, setTo] = useState(message.to);
  const [copied, setCopied] = useState(false);
  const isEmail = message.channel === "email";

  async function copy() {
    try {
      await navigator.clipboard.writeText(isEmail ? `Subject: ${subject}\n\n${body}` : body);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <article className="messageCard">
      <header>
        <div>
          <p className="eyebrow">{KIND_LABEL[message.kind] || "Message"} · {isEmail ? "Email" : "Text"}</p>
          <h3>{message.customerName}</h3>
          <p className="formNote">{message.title}{message.href && <> · <a href={message.href}>Open</a></>}</p>
        </div>
      </header>
      <label>{isEmail ? "To (email)" : "To (phone)"}<input onChange={(event) => setTo(event.target.value)} placeholder={isEmail ? "Not on file: add an email" : "Not on file: add a phone"} value={to} /></label>
      {isEmail && <label>Subject<input onChange={(event) => setSubject(event.target.value)} value={subject} /></label>}
      <label>Message<textarea onChange={(event) => setBody(event.target.value)} rows={isEmail ? 7 : 3} value={body} /></label>
      <div className="agentActions">
        <a className="button primary compact" href={sendLinks({ channel: message.channel, to, subject, body })}>{isEmail ? "Open in email" : "Open in messages"}</a>
        <button className="button compact" onClick={copy} type="button">{copied ? "Copied" : "Copy"}</button>
        {!isEmail && <span className="formNote">{body.length} characters</span>}
      </div>
    </article>
  );
}

function Results({ state }) {
  if (state?.message) return <p className="formSuccess" role="status">{state.message}</p>;
  if (!state?.messages) return null;
  return (
    <section className="agentResult" aria-live="polite">
      <p className="eyebrow">{state.messages.length} draft{state.messages.length === 1 ? "" : "s"} ready · nothing has been sent</p>
      {state.summary && <p>{state.summary}</p>}
      {state.skipped.length > 0 && (
        <ul className="agentChecks">
          {state.skipped.map((item) => <li className="warning" key={item.key}>{item.customerName}: {item.title}. {item.reason}</li>)}
        </ul>
      )}
      <div className="messageList">
        {state.messages.map((message) => <MessageCard key={`${state.runKey}-${message.key}`} message={message} />)}
      </div>
    </section>
  );
}

export default function ServiceAgentForm({ customers, enabled }) {
  const [state, action, pending] = useActionState(runServiceAgentAction, null);
  const [mode, setMode] = useState("followups");
  const [customerId, setCustomerId] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => { if (state?.mode === "reply" && state.messages) setMessage(""); }, [state?.runKey, state?.mode, state?.messages]);

  return (
    <div className="serviceAgent">
      <div className="agentTabs" role="tablist" aria-label="What to draft">
        <button aria-selected={mode === "followups"} className={mode === "followups" ? "active" : ""} onClick={() => setMode("followups")} role="tab" type="button">Today's follow-ups</button>
        <button aria-selected={mode === "reply"} className={mode === "reply" ? "active" : ""} onClick={() => setMode("reply")} role="tab" type="button">Reply to a customer</button>
      </div>
      <form action={action} className="stackedForm">
        <input name="mode" type="hidden" value={mode} />
        {mode === "followups" ? (
          <p className="formNote">Drafts a message for every proof waiting 3 or more days, every quote sent a week ago without an answer, and every order ready for pickup.</p>
        ) : (
          <>
            <label>Customer
              <select name="customerId" onChange={(event) => setCustomerId(event.target.value)} required value={customerId}>
                <option value="">Choose a customer</option>
                {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
              </select>
            </label>
            <label>Their message
              <textarea maxLength={4000} name="message" onChange={(event) => setMessage(event.target.value)} placeholder="Example: Hi, any update on my signs? We need them before Saturday." required rows="4" value={message} />
            </label>
          </>
        )}
        {state?.error && <p className="formError" role="alert">{state.error}</p>}
        <button className="button primary" disabled={!enabled || pending} type="submit">
          {pending ? "Writing… (about a minute)" : mode === "followups" ? "Draft follow-ups" : "Draft a reply"}
        </button>
      </form>
      <Results state={state} />
    </div>
  );
}
