// A stand-in for the Claude Messages API, for testing the design agent
// without an API key. Plays a short designer session: build, check, fix, finish.
// Run: node mock-claude.mjs 4599   then start Next with
//   ANTHROPIC_BASE_URL=http://127.0.0.1:4599 ANTHROPIC_API_KEY=test-key
import { createServer } from "node:http";

const port = Number(process.argv[2] || 4599);
const seen = [];
const seenFull = [];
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

// Customer service: reads item ids and facts from the request, drafts each one.
// The first proof draft leaves out the link on purpose, to check the refusal.
function serviceReply(body, turn) {
  const first = body.messages[0].content;
  const ids = [...first.matchAll(/^([FR]\d+): /gm)].map((m) => m[1]);
  const link = (first.match(/https?:\/\/\S+\/p\/[\w-]+/) || [""])[0];
  const balance = (first.match(/Balance due at pickup: (\$[\d,]+\.\d{2})/) || [])[1];
  const quoteNo = (first.match(/Quote (Q-\d+)/) || [])[1];
  const quoteTotal = (first.match(/Quote total (\$[\d,]+\.\d{2})/) || [])[1];
  const orderNo = (first.match(/Order (SO-\d+)/) || [])[1];
  if (turn === 1) {
    return ids.map((key) => {
      const block = first.split(`${key}: `)[1].split(/\n\n/)[0];
      if (block.startsWith("Reply")) return call("draft_message", { item_id: key, channel: "email", subject: "Your signs", body: `Hi Dana, thanks for asking. Your proof for ${orderNo} is ready for you here: ${link} You can approve it or ask for changes from that page. Sound Side Signs` });
      if (block.includes("Proof for")) return call("draft_message", { item_id: key, channel: "email", subject: "Your proof is waiting", body: "Hi Dana, just checking in on your proof. Let us know what you think! Sound Side Signs" });
      if (block.includes("Quote")) return call("draft_message", { item_id: key, channel: "email", subject: "Following up on your quote", body: `Hi Dana, following up on quote ${quoteNo} for ${quoteTotal}. Happy to answer questions or adjust it. Sound Side Signs` });
      if (block.includes("is ready")) return call("draft_message", { item_id: key, channel: "text", subject: "", body: `Hi, your order is ready for pickup. Balance due ${balance}. When would you like to come by? - Sound Side Signs` });
      return call("skip_item", { item_id: key, reason: "Better as a phone call." });
    });
  }
  if (turn === 2) {
    const fixes = ids.filter((key) => first.split(`${key}: `)[1].startsWith("Proof for")).map((key) => call("draft_message", { item_id: key, channel: "email", subject: "Your proof is waiting", body: `Hi Dana, your proof is ready here: ${link} You can approve it or ask for changes from that page. Sound Side Signs` }));
    return [...fixes, call("finish", { summary: "Drafted every follow-up." })];
  }
  return [call("finish", { summary: "Done." })];
}

// The receptionist: describes every file it was shown, by name.
function receptionReply(body) {
  const first = body.messages[0].content;
  const names = first.filter((block) => block.type === "text").map((block) => block.text.match(/^File \d+: (.+?) \(the client says/)?.[1]).filter(Boolean);
  return [call("file_brief", {
    summary: "A coffee shop wants window lettering that matches its navy and gold logo.",
    sign_types: ["Window lettering"],
    wording: ["Cape Fear Coffee", "Open 7 days", "910-555-0199"],
    colors: [{ hex: "#0a3d62", name: "navy", source: "client" }, { hex: "#f5b700", name: "gold", source: "logo" }],
    style: "Keep the rounded lettering from the old sign; logo centered above the name.",
    files: names.map((name) => ({ file_name: name, shows: `Mock look at ${name}`, use: "Use as reference." })),
    questions: ["How wide is the window?", "White or gold vinyl for the hours?"],
    design_request: "Window lettering: 'Cape Fear Coffee' in navy #0a3d62 with the gold #f5b700 logo above it, 'Open 7 days' underneath.",
  })];
}

function reply(body) {
  if (body.tools?.some((tool) => tool.name === "file_brief")) return receptionReply(body);
  const turn = (body.messages.length + 1) / 2;
  if (body.tools?.some((tool) => tool.name === "draft_message")) return serviceReply(body, turn);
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
  req.on("end", async () => {
    if (req.method === "GET" && req.url === "/seen") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(seen));
    }
    const body = JSON.parse(raw || "{}");
    if (req.url === "/seen-full") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(seenFull)); }
    seenFull.push(body);
    // Like Claude, fetch each picture and document link the request carries.
    const fetched = [];
    for (const message of body.messages || []) {
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block.source?.type === "url") fetched.push((await fetch(block.source.url).catch(() => ({ status: 0 }))).status);
      }
    }
    seen.push({ fetched, agent: body.tools?.some((tool) => tool.name === "file_brief") ? "reception" : body.tools?.some((tool) => tool.name === "add_catalog_line") ? "sales" : body.tools?.some((tool) => tool.name === "draft_message") ? "service" : "design", beta: req.headers["anthropic-beta"], key: Boolean(req.headers["x-api-key"] || req.headers.authorization), model: body.model, effort: body.output_config?.effort, fallbacks: body.fallbacks, tools: body.tools?.length, strict: body.tools?.every((tool) => tool.strict), messages: body.messages.length, lastUser: body.messages.at(-1) });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: `msg_mock_${seen.length}`, type: "message", role: "assistant", model: body.model, content: reply(body), stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }));
  });
}).listen(port, "127.0.0.1", () => console.log(`mock Claude on ${port}`));
