"use client";

import { useActionState, useState } from "react";
import { BRIEF_EXAMPLES } from "../../lib/agentTeam";
import { PRODUCT_SIZES } from "../../lib/products";
import { runDesignAgentAction } from "./actions";

function Result({ state }) {
  if (!state?.designId) return null;
  const errors = state.review.filter((issue) => issue.level === "error");
  const warnings = state.review.filter((issue) => issue.level === "warning");
  return (
    <section className="agentResult" aria-live="polite">
      <p className="eyebrow">Draft ready for review</p>
      <h3>{state.name}</h3>
      {state.summary && <p>{state.summary}</p>}
      {state.questions && !/^none\.?$/i.test(state.questions) && (
        <div className="agentQuestions">
          <strong>Questions for you</strong>
          <p>{state.questions}</p>
        </div>
      )}
      <ul className="agentChecks">
        {errors.map((issue, index) => <li className="error" key={`e${index}`}>{issue.message}</li>)}
        {warnings.map((issue, index) => <li className="warning" key={`w${index}`}>{issue.message}</li>)}
        {!errors.length && !warnings.length && <li className="ok">Layout check: no problems found.</li>}
      </ul>
      <div className="agentActions">
        <a className="button primary" href={`/design?design=${state.designId}`}>Review in Design Studio</a>
        <span className="formNote">{state.elements} elements placed. Nothing is sent to the customer until you send a proof.</span>
      </div>
    </section>
  );
}

export default function DesignAgentForm({ orders, customers, enabled, keyMissing, startBrief = "", startCustomerId = "" }) {
  const [state, action, pending] = useActionState(runDesignAgentAction, null);
  const [brief, setBrief] = useState(startBrief);
  const [productKey, setProductKey] = useState("18x24");
  const [orderId, setOrderId] = useState("");
  const [customerId, setCustomerId] = useState(startCustomerId);
  const disabled = !enabled || pending;

  return (
    <div className="agentWork">
      <form action={action} className="stackedForm">
        <label>What should the sign say and do?
          <textarea
            maxLength={2000}
            name="brief"
            onChange={(event) => setBrief(event.target.value)}
            placeholder="Example: Open house sign for Sunday 1–4 PM, arrow pointing right, call 910-555-0142."
            required
            rows="5"
            value={brief}
          />
        </label>
        <div className="agentExamples" aria-label="Example briefs">
          {BRIEF_EXAMPLES.map((example, index) => (
            <button className="chip" key={index} onClick={() => setBrief(example)} type="button">Example {index + 1}</button>
          ))}
        </div>
        <div className="formRow">
          <label>Sign size
            <select name="productKey" onChange={(event) => setProductKey(event.target.value)} value={productKey}>
              {Object.entries(PRODUCT_SIZES).map(([key, size]) => <option key={key} value={key}>{size.label}</option>)}
            </select>
          </label>
          <label>For order (optional)
            <select name="orderId" onChange={(event) => setOrderId(event.target.value)} value={orderId}>
              <option value="">No order</option>
              {orders.map((order) => <option key={order.id} value={order.id}>{order.label}</option>)}
            </select>
          </label>
        </div>
        {!orderId && (
          <label>Customer (optional, for brand colors)
            <select name="customerId" onChange={(event) => setCustomerId(event.target.value)} value={customerId}>
              <option value="">No customer</option>
              {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
            </select>
          </label>
        )}
        {state?.error && <p className="formError" role="alert">{state.error}</p>}
        <button className="button primary" disabled={disabled} type="submit">{pending ? "Designing… (about a minute)" : "Make a draft"}</button>
        {keyMissing && <p className="formNote">Switched off until ANTHROPIC_API_KEY is added in Vercel.</p>}
        {!enabled && !keyMissing && <p className="formNote">Sign in to your shop to use the design agent.</p>}
      </form>
      <Result state={state} />
    </div>
  );
}
