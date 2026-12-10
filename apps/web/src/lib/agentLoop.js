// The tool loop every SignForge agent runs on. Each agent supplies its
// instructions, tools and a `runTool(name, input)` that changes its draft in
// memory; this file talks to Claude and feeds the tool results back.
//
// No network code here: `client` is an Anthropic client (or a test stand-in
// with the same `beta.messages.create`).

export const AGENT_MODEL = "claude-opus-5-5";
export const MAX_TURNS = 12;
export const TIME_BUDGET_MS = 240_000;

/**
 * Returns { status, turns, reason } where status is
 * "done" (a tool reported done), "stopped" (ran out of turns or time, or the
 * agent stopped without finishing) or "refused".
 */
export async function runToolLoop({
  client, system, tools, firstMessage, runTool, effort = "medium",
  maxTurns = MAX_TURNS, timeBudgetMs = TIME_BUDGET_MS, now = Date.now,
  hasWork = () => false, nudge = "Please do the job with the tools now, then call finish.",
}) {
  const started = now();
  const messages = [{ role: "user", content: firstMessage }];
  let nudged = false;

  for (let turn = 1; turn <= maxTurns; turn += 1) {
    if (now() - started > timeBudgetMs) return { status: "stopped", turns: turn - 1, reason: "Ran out of time." };
    const response = await client.beta.messages.create({
      model: AGENT_MODEL,
      max_tokens: 16000,
      system,
      tools,
      messages,
      output_config: { effort },
      // If Claude declines, Anthropic retries on its recommended fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    if (response.stop_reason === "refusal") return { status: "refused", turns: turn, reason: "Declined." };
    if (response.stop_reason === "max_tokens") return { status: "stopped", turns: turn, reason: "The agent's reply was cut off." };

    const calls = response.content.filter((block) => block.type === "tool_use");
    messages.push({ role: "assistant", content: response.content });

    if (!calls.length) {
      if (hasWork() || nudged) return { status: "stopped", turns: turn, reason: "The agent stopped without calling finish." };
      nudged = true;
      messages.push({ role: "user", content: nudge });
      continue;
    }

    // Run every call, then send all results back in one message.
    const results = [];
    let done = false;
    for (const call of calls) {
      const outcome = runTool(call.name, call.input || {});
      results.push({ type: "tool_result", tool_use_id: call.id, content: outcome.content, ...(outcome.isError ? { is_error: true } : {}) });
      if (outcome.done) done = true;
    }
    if (done) return { status: "done", turns: turn };
    messages.push({ role: "user", content: results });
  }
  return { status: "stopped", turns: maxTurns, reason: "Used every turn it was allowed." };
}

/** Builds a strict tool: every property required, nothing extra allowed. */
export function strictTool(name, description, properties) {
  return {
    name,
    description,
    strict: true,
    input_schema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  };
}
