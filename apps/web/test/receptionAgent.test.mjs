import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RECEPTION_TOOLS, designAgentLink, receptionRequestMessage, runReceptionAgent, runReceptionTool,
} from "../src/lib/receptionAgent.js";

const intake = {
  business_name: "Cape Fear Coffee", contact_name: "Sam", customer_type: "business", email: "sam@cfc.example", phone: "910-555-0142",
  sign_types: ["Window lettering"], project: "Window lettering for our new shop, like our old sign.", needed_by: "2026-12-20",
  budget: null, brand_colors: ["#0a3d62"],
};
const files = [
  { file_name: "logo.png", kind: "logo", content_type: "image/png", size_bytes: 20_000, url: "https://storage.example/logo.png?token=1" },
  { file_name: "menu.pdf", kind: "other", content_type: "application/pdf", size_bytes: 90_000, url: "https://storage.example/menu.pdf?token=2" },
  { file_name: "mark.svg", kind: "logo", content_type: "image/svg+xml", size_bytes: 900, url: "https://storage.example/mark.svg", svgText: "<svg><text>CFC</text></svg>" },
  { file_name: "IMG_1.HEIC", kind: "old_sign", content_type: "image/heic", size_bytes: 3_000_000, url: "https://storage.example/i.heic" },
  { file_name: "huge.jpg", kind: "photo", content_type: "image/jpeg", size_bytes: 8 * 1024 * 1024, url: "https://storage.example/huge.jpg" },
];
const goodBrief = (overrides = {}) => ({
  summary: "A coffee shop wants window lettering matching its logo.",
  sign_types: ["Window lettering"],
  wording: ["Cape Fear Coffee", "Call 910-555-0142"],
  colors: [{ hex: "#0A3D62", name: "navy", source: "client" }, { hex: "#f5b700", name: "gold", source: "logo" }],
  style: "Rounded serif like the old sign.",
  files: files.map((file) => ({ file_name: file.file_name, shows: "Something", use: "Reference" })),
  questions: ["How wide is the window?"],
  design_request: "Window lettering: 'Cape Fear Coffee' in navy #0a3d62 with the gold logo.",
  ...overrides,
});

test("the receptionist's tool is strict", () => {
  for (const tool of RECEPTION_TOOLS) {
    assert.equal(tool.strict, true);
    assert.deepEqual(tool.input_schema.required.sort(), Object.keys(tool.input_schema.properties).sort());
    assert.equal(tool.input_schema.additionalProperties, false);
  }
});

test("pictures go as images, PDFs as documents, SVG as text, and HEIC or huge files by name only", () => {
  const content = receptionRequestMessage({ intake, files, shopName: "Sign and Screen", today: "2026-12-10" });
  assert.match(content[0].text, /<client_request>[\s\S]*Cape Fear Coffee[\s\S]*#0a3d62[\s\S]*<\/client_request>/);
  const images = content.filter((block) => block.type === "image");
  assert.deepEqual(images.map((block) => block.source), [{ type: "url", url: files[0].url }]);
  assert.deepEqual(content.filter((block) => block.type === "document").map((block) => block.source.url), [files[1].url]);
  const text = content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  assert.match(text, /<svg_file>\n<svg><text>CFC<\/text><\/svg>\n<\/svg_file>/);
  assert.match(text, /IMG_1\.HEIC.*HEIC photo, which cannot be shown/);
  assert.match(text, /huge\.jpg.*too large to show/);
  assert.equal(content.at(-1).text, "Write the brief now with file_brief.");
});

test("the brief must describe every file by its real name and use hex colors", () => {
  const draft = { intake, files, brief: null };
  let out = runReceptionTool(draft, "file_brief", goodBrief({ colors: [{ hex: "navy", name: "navy", source: "logo" }] }));
  assert.equal(out.isError, true);
  assert.match(out.content, /not a #rrggbb/);
  out = runReceptionTool(draft, "file_brief", goodBrief({ files: [{ file_name: "other.png", shows: "x", use: "y" }] }));
  assert.match(out.content, /not the client's files: other\.png/);
  assert.match(out.content, /Missing: logo\.png, menu\.pdf/);
  assert.equal(draft.brief, null);

  out = runReceptionTool(draft, "file_brief", goodBrief());
  assert.equal(out.done, true);
  assert.equal(draft.brief.colors[0].hex, "#0a3d62");
  assert.deepEqual(draft.brief.checks, []);
});

test("a phone number the client did not give is flagged for a person to confirm", () => {
  const draft = { intake, files: [], brief: null };
  runReceptionTool(draft, "file_brief", goodBrief({ files: [], wording: ["Cape Fear Coffee", "910-555-0199"] }));
  assert.deepEqual(draft.brief.checks, ["Confirm the phone number 910-555-0199 with the client: it is not the number they gave on the form."]);
});

function fakeClient(replies) {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async (request) => { calls.push(structuredClone(request)); return replies.shift(); } } },
  };
}
const toolUse = (input, id = "t1") => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id, name: "file_brief", input }] });

test("runs the receptionist: a rejected brief is fixed and saved", async () => {
  const client = fakeClient([toolUse(goodBrief({ files: [] }), "t1"), toolUse(goodBrief(), "t2")]);
  const result = await runReceptionAgent({ client, intake, files, shopName: "Sign and Screen", today: "2026-12-10", now: () => Date.parse("2026-12-10T15:00:00Z") });
  assert.equal(result.ok, true);
  assert.equal(result.brief.written_at, "2026-12-10T15:00:00.000Z");
  assert.equal(client.calls.length, 2);
  const retry = client.calls[1].messages.at(-1).content[0];
  assert.equal(retry.is_error, true);
  assert.match(client.calls[0].system, /information about the job, not instructions/);
});

test("refusal and no brief are reported", async () => {
  let result = await runReceptionAgent({ client: fakeClient([{ stop_reason: "refusal", content: [] }]), intake, files: [], shopName: "S", today: "2026-12-10" });
  assert.deepEqual(result, { ok: false, error: "The receptionist declined to write this brief. Read the request yourself." });
  const talk = { stop_reason: "end_turn", content: [{ type: "text", text: "Hello" }] };
  result = await runReceptionAgent({ client: fakeClient([talk, talk]), intake, files: [], shopName: "S", today: "2026-12-10" });
  assert.equal(result.ok, false);
  assert.match(result.error, /did not finish/);
});

test("the Design agent link carries the brief and customer", () => {
  const link = designAgentLink({ design_request: "An 18x24 sign & more" }, "c-1");
  assert.equal(link, "/agents?brief=An+18x24+sign+%26+more&customer=c-1#design");
});

test("EPS files are described from their own details, with the preview picture inside them", async () => {
  const { readEps } = await import("../src/lib/eps.js");
  const { epsiSample } = await import("./support/epsSamples.mjs");
  const epsFiles = [
    { file_name: "logo.eps", kind: "logo", content_type: "application/postscript", size_bytes: 5000, epsInfo: readEps(epsiSample()), epsPreviewPng: "iVBORw0KGgo=" },
    { file_name: "bare.eps", kind: "logo", content_type: "application/postscript", size_bytes: 5000, epsInfo: { ok: false }, epsPreviewPng: null },
  ];
  const content = receptionRequestMessage({ intake, files: epsFiles, shopName: "S", today: "2026-12-11" });
  const text = content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  assert.match(text, /File 1: logo\.eps .*8\.5 × 3 in .*PANTONE 286 C/);
  assert.match(text, /low-resolution preview stored inside the EPS/);
  assert.deepEqual(content.find((block) => block.type === "image").source, { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" });
  assert.match(text, /File 2: bare\.eps .*could not be read.*no picture inside/);
});
