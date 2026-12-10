"use client";

import { useActionState, useState } from "react";
import { REQUEST_EXAMPLES } from "../../lib/agentTeam";
import { formatMoney } from "../../lib/quotes";
import { runSalesAgentAction } from "./actions";

function Result({ state }) {
  if (!state?.quoteId) return null;
  return (
    <section className="agentResult" aria-live="polite">
      <p className="eyebrow">Draft quote {state.number}</p>
      <h3>{state.title}</h3>
      {state.summary && <p>{state.summary}</p>}
      {state.questions && !/^none\.?$/i.test(state.questions) && (
        <div className="agentQuestions">
          <strong>Check with the customer</strong>
          <p>{state.questions}</p>
        </div>
      )}
      <ul className="agentChecks">
        <li className="ok">{state.lineCount} lines · {formatMoney(state.total)} total{state.taxExempt ? " (customer is tax exempt)" : ""}</li>
        {state.unpriced > 0 && <li className="warning">{state.unpriced} line{state.unpriced === 1 ? "" : "s"} marked PRICE NEEDED at $0: set the price before sending.</li>}
      </ul>
      <div className="agentActions">
        <a className="button primary" href={`/quotes/${state.quoteId}`}>Review the quote</a>
        <span className="formNote">Saved as a draft. Nothing is sent to the customer.</span>
      </div>
    </section>
  );
}

export default function SalesAgentForm({ customers, enabled, defaultTaxPercent = 7 }) {
  const [state, action, pending] = useActionState(runSalesAgentAction, null);
  const [request, setRequest] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [taxPercent, setTaxPercent] = useState(String(defaultTaxPercent));

  return (
    <div className="agentWork">
      <form action={action} className="stackedForm">
        <label>Customer
          <select name="customerId" onChange={(event) => setCustomerId(event.target.value)} required value={customerId}>
            <option value="">Choose a customer</option>
            {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
          </select>
        </label>
        <label>What did they ask for? (paste the email or your call notes)
          <textarea maxLength={4000} name="request" onChange={(event) => setRequest(event.target.value)} placeholder="Example: Hi, I need 10 Just Listed yard signs with stakes and 2 name riders by next Friday." required rows="6" value={request} />
        </label>
        <div className="agentExamples" aria-label="Example requests">
          {REQUEST_EXAMPLES.map((example, index) => (
            <button className="chip" key={index} onClick={() => setRequest(example)} type="button">Example {index + 1}</button>
          ))}
        </div>
        <label>Sales tax %
          <input inputMode="decimal" name="taxPercent" onChange={(event) => setTaxPercent(event.target.value)} value={taxPercent} />
        </label>
        {state?.error && <p className="formError" role="alert">{state.error}</p>}
        <button className="button primary" disabled={!enabled || pending} type="submit">{pending ? "Pricing… (about a minute)" : "Draft a quote"}</button>
        <p className="formNote">Prices come only from your Products page. Anything not in your catalog is added at $0 marked PRICE NEEDED.</p>
      </form>
      <Result state={state} />
    </div>
  );
}
