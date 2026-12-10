import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_MODEL, DESIGN_TOOLS, checkLayout, contrastRatio, createDraft, draftDocument, elementBox,
  findPhoneNumbers, fontSizeForLetterHeight, measureText, resolveColor, runDesignAgent, runTool,
} from "../src/lib/designAgent.js";
import { parseDesignInput } from "../src/lib/proof.js";
import { PRODUCT_KEYS, PRODUCT_SIZES } from "../src/lib/products.js";

const text = (overrides = {}) => ({ name: "Headline", text: "OPEN HOUSE", font: "Anton", letter_height_inches: 4, center_x_inches: 12, center_y_inches: 7, color: "White", ...overrides });

test("tools are strict and every property is required", () => {
  for (const tool of DESIGN_TOOLS) {
    assert.equal(tool.strict, true, tool.name);
    assert.equal(tool.input_schema.additionalProperties, false, tool.name);
    assert.deepEqual(tool.input_schema.required.sort(), Object.keys(tool.input_schema.properties).sort(), tool.name);
  }
  assert.deepEqual(DESIGN_TOOLS.map((tool) => tool.name), ["start_sign", "add_text", "add_shape", "move_element", "remove_element", "check_layout", "finish"]);
});

test("letter height sets the font size; widths come from the real fonts", () => {
  const size = fontSizeForLetterHeight("Anton", 4);
  const box = measureText("OPEN HOUSE", "Anton", size);
  assert.ok(box.width > 12 && box.width < 22, `width ${box.width}`);
  // Wider font, same height: wider line.
  const wide = measureText("OPEN HOUSE", "Archivo Black", fontSizeForLetterHeight("Archivo Black", 4));
  assert.ok(wide.width > box.width);
});

test("add_text places the text in the studio's percent model", () => {
  const draft = createDraft("18x24", "#111827");
  const result = runTool(draft, "add_text", text());
  assert.equal(result.isError, undefined);
  const [object] = draft.objects;
  assert.equal(object.type, "text");
  assert.equal(object.x, 50);
  assert.equal(Number(object.y.toFixed(3)), 38.889);
  assert.equal(object.color, "#ffffff");
  assert.equal(object.fontFamily, "Anton");
  assert.match(result.content, /^Added agent-1/);
});

test("bad input comes back as an error the agent can fix", () => {
  const draft = createDraft();
  assert.equal(runTool(draft, "add_text", text({ color: "Hot Pink" })).isError, true);
  assert.equal(runTool(draft, "add_text", text({ center_x_inches: 40 })).isError, true);
  assert.equal(runTool(draft, "add_text", text({ text: "   " })).isError, true);
  assert.equal(runTool(draft, "move_element", { id: "agent-9", center_x_inches: 1, center_y_inches: 1 }).isError, true);
  assert.equal(runTool(draft, "nope", {}).isError, true);
  assert.equal(draft.objects.length, 0);
});

test("brand colors and vinyl names both resolve", () => {
  assert.equal(resolveColor("royal blue"), "#1d4ed8");
  assert.equal(resolveColor("#AABBCC"), "#aabbcc");
  assert.equal(resolveColor("teal"), null);
  assert.ok(contrastRatio("#ffffff", "#111827") > 15);
});

test("check_layout finds off-sign, unreadable and overlapping elements", () => {
  const draft = createDraft("18x24", "#111827");
  runTool(draft, "add_text", text({ text: "A VERY LONG HEADLINE THAT CANNOT FIT", letter_height_inches: 4 }));
  runTool(draft, "add_text", text({ name: "Ghost", text: "BLACK ON BLACK", letter_height_inches: 1, center_y_inches: 14, color: "Black" }));
  runTool(draft, "add_text", text({ name: "Tiny", text: "fine print", letter_height_inches: 0.3, center_y_inches: 7.5 }));
  const issues = checkLayout(draft);
  const has = (level, id, pattern) => issues.some((issue) => issue.level === level && issue.id === id && pattern.test(issue.message));
  assert.ok(has("error", "agent-1", /runs off the sign/));
  assert.ok(has("error", "agent-2", /will not show/));
  assert.ok(has("warning", "agent-3", /too small/));
  assert.ok(has("warning", "agent-3", /overlap/));
});

test("rotated arrows use their turned box", () => {
  const draft = createDraft("18x24");
  runTool(draft, "add_shape", { name: "Arrow", shape: "arrow", center_x_inches: 12, center_y_inches: 9, width_inches: 8, height_inches: 3, rotation_degrees: 90, color: "Safety Orange" });
  const box = elementBox(draft.objects[0], PRODUCT_SIZES["18x24"]);
  assert.ok(Math.abs(box.w - 3) < 1e-3 && Math.abs(box.h - 8) < 1e-3, `${box.w} × ${box.h}`);
});

test("finish refuses errors, then asks once about a missing phone number", () => {
  const draft = createDraft("18x24", "#111827");
  const context = { brief: "Open house sign. Call 910-555-0142." };
  const finish = { design_name: "Open house", summary: "Big headline.", questions_for_shop: "None" };
  assert.match(runTool(draft, "finish", finish, context).content, /empty/);
  runTool(draft, "add_text", text());
  const missing = runTool(draft, "finish", finish, context);
  assert.equal(missing.isError, true);
  assert.match(missing.content, /910-555-0142/);
  const second = runTool(draft, "finish", finish, context);
  assert.equal(second.done, true);
  assert.equal(draft.result.name, "Open house");
});

test("phone numbers are found in common formats", () => {
  assert.deepEqual(findPhoneNumbers("Call (910) 555-0142 or 910.555.0199 today"), ["(910) 555-0142", "910.555.0199"]);
  assert.deepEqual(findPhoneNumbers("no numbers here, 2024"), []);
});

/** A stand-in for the Claude client that plays back scripted replies. */
function scriptedClient(replies) {
  const requests = [];
  return {
    requests,
    beta: { messages: { create: async (request) => {
      requests.push(structuredClone(request));
      const reply = replies[requests.length - 1];
      if (!reply) throw new Error("no more scripted replies");
      return reply;
    } } },
  };
}

let nextId = 0;
const call = (name, input) => ({ type: "tool_use", id: `toolu_${++nextId}`, name, input });
const reply = (content, stop_reason = "tool_use") => ({ stop_reason, content });

test("the agent loop builds, checks, fixes and saves a sign", async () => {
  const client = scriptedClient([
    reply([
      { type: "text", text: "Laying it out." },
      call("start_sign", { product_key: "18x24", blank: "White coroplast" }),
      call("add_text", text({ text: "OPEN HOUSE", color: "#0a3d62" })),
      call("add_text", text({ name: "Phone", text: "910-555-0142", font: "Archivo Black", letter_height_inches: 2, center_y_inches: 16.5, color: "Black" })),
    ]),
    reply([call("check_layout", {})]),
    reply([call("move_element", { id: "agent-2", center_x_inches: 12, center_y_inches: 14 }), call("check_layout", {})]),
    reply([call("finish", { design_name: "Harbor open house", summary: "Navy headline, phone below.", questions_for_shop: "Is there an address?" })]),
  ]);
  const outcome = await runDesignAgent({ client, brief: "Open house this Sunday, call 910-555-0142", customerName: "Harbor Point Realty", brandColors: ["#0a3d62"] });

  assert.equal(outcome.ok, true);
  assert.equal(outcome.turns, 4);
  assert.equal(outcome.result.name, "Harbor open house");
  assert.equal(outcome.draft.objects.length, 2);
  assert.equal(outcome.review.filter((issue) => issue.level === "error").length, 0);

  // Request shape: model, explicit effort, strict tools, server-side fallbacks.
  const first = client.requests[0];
  assert.equal(first.model, AGENT_MODEL);
  assert.deepEqual(first.output_config, { effort: "medium" });
  assert.equal(first.fallbacks, "default");
  assert.deepEqual(first.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(first.tool_choice, undefined);
  assert.match(first.messages[0].content, /Harbor Point Realty/);
  assert.match(first.messages[0].content, /#0a3d62/);

  // Second request: whole assistant turn echoed, then all results in one user message.
  const second = client.requests[1];
  assert.equal(second.messages[1].role, "assistant");
  assert.equal(second.messages[1].content.length, 4);
  assert.equal(second.messages[2].role, "user");
  assert.equal(second.messages[2].content.length, 3);
  assert.ok(second.messages[2].content.every((block) => block.type === "tool_result"));

  // The check told the agent the phone number runs off the bottom.
  assert.match(client.requests[2].messages[4].content[0].content, /ERROR: agent-2 \(Phone\) runs off the sign/);

  // The document saves like any studio design.
  const saved = parseDesignInput({ name: outcome.result.name, productKey: outcome.draft.productKey, document: draftDocument(outcome.draft) }, PRODUCT_KEYS);
  assert.equal(saved.error, undefined);
  assert.equal(saved.value.document.substrate, "#f8fafc");
});

test("a refusal or an empty run is reported, not saved", async () => {
  const refused = await runDesignAgent({ client: scriptedClient([reply([], "refusal")]), brief: "x" });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /declined/);

  const idle = await runDesignAgent({ client: scriptedClient([reply([{ type: "text", text: "Sure!" }], "end_turn"), reply([{ type: "text", text: "Done." }], "end_turn")]), brief: "x" });
  assert.equal(idle.ok, false);
});

test("the loop stops at the turn limit and keeps what was placed", async () => {
  const loops = Array.from({ length: 3 }, () => reply([call("check_layout", {})]));
  loops[0] = reply([call("add_text", text())]);
  const outcome = await runDesignAgent({ client: scriptedClient(loops), brief: "x", maxTurns: 3 });
  assert.equal(outcome.ok, true);
  assert.match(outcome.result.name, /unfinished/);
  assert.equal(outcome.draft.objects.length, 1);
});
