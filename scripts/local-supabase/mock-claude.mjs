// A stand-in for the Claude Messages API, for testing the design agent
// without an API key. Plays a short designer session: build, check, fix, finish.
// Run: node mock-claude.mjs 4599   then start Next with
//   ANTHROPIC_BASE_URL=http://127.0.0.1:4599 ANTHROPIC_API_KEY=test-key
import { createServer } from "node:http";

const port = Number(process.argv[2] || 4599);
const seen = [];
let id = 0;
const call = (name, input) => ({ type: "tool_use", id: `toolu_mock_${++id}`, name, input });
const text = (name, words, font, height, y, color) => call("add_text", { name, text: words, font, letter_height_inches: height, center_x_inches: 12, center_y_inches: y, color });

function salesReply(turn) {
  if (turn === 1) {
    return [
      call("add_catalog_line", { sku: "YS-1824-COR", quantity: 10, details: "Just Listed" }),
      call("add_catalog_line", { sku: "HW-HSTAKE", quantity: 10, details: "One per sign" }),
      call("add_catalog_line", { sku: "RD-0624-ALU", quantity: 2, details: "Agent name" }),
      call("add_catalog_line", { sku: "DEC-CUT-SQFT", quantity: 12, details: "Office window, about 3 x 4 ft" }),
      call("add_unpriced_line", { description: "4 x 8 ft job site sign", quantity: 1, details: "Asked about one; size and sides to confirm" }),
    ];
  }
  if (turn === 2) return [call("review_quote", {})];
  return [call("finish", { title: "Just Listed sign package", due_date: "", summary: "Ten Just Listed signs with stakes, two name riders and window lettering. The 4 x 8 sign needs a price.", questions_for_shop: "One- or two-sided signs? Exact date for Friday?" })];
}

function reply(body) {
  const turn = (body.messages.length + 1) / 2;
  if (body.tools?.some((tool) => tool.name === "add_catalog_line")) return salesReply(turn);
  if (turn === 1) {
    return [
      { type: "text", text: "Laying out the open house sign." },
      call("start_sign", { product_key: "18x24", blank: "White coroplast" }),
      text("Headline", "OPEN HOUSE", "Anton", 3.5, 5, "Royal Blue"),
      text("Hours", "SUNDAY 1-4 PM", "Archivo Black", 1.5, 9.5, "Black"),
      call("add_shape", { name: "Arrow", shape: "arrow", center_x_inches: 12, center_y_inches: 13, width_inches: 9, height_inches: 3, rotation_degrees: 0, color: "Red" }),
      text("Phone", "910-555-0142", "Archivo Black", 1.5, 17.5, "Black"),
    ];
  }
  if (turn === 2) return [call("check_layout", {})];
  if (turn === 3) return [call("move_element", { id: "agent-4", center_x_inches: 12, center_y_inches: 16 }), call("check_layout", {})];
  return [call("finish", { design_name: "Open house 18x24 (agent draft)", summary: "Blue Anton headline on top, hours under it, a red arrow and the phone number at the bottom.", questions_for_shop: "Should the arrow point left or right at this location?" })];
}

createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    if (req.method === "GET" && req.url === "/seen") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(seen));
    }
    const body = JSON.parse(raw || "{}");
    seen.push({ agent: body.tools?.some((tool) => tool.name === "add_catalog_line") ? "sales" : "design", beta: req.headers["anthropic-beta"], key: Boolean(req.headers["x-api-key"] || req.headers.authorization), model: body.model, effort: body.output_config?.effort, fallbacks: body.fallbacks, tools: body.tools?.length, strict: body.tools?.every((tool) => tool.strict), messages: body.messages.length, lastUser: body.messages.at(-1) });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: `msg_mock_${seen.length}`, type: "message", role: "assistant", model: body.model, content: reply(body), stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }));
  });
}).listen(port, "127.0.0.1", () => console.log(`mock Claude on ${port}`));
