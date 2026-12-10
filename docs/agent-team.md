# SignForge AI team

One AI helper per department of the sign shop. Each one prepares work inside
SignForge and hands it to a person; none of them sends anything to a customer,
moves money or starts the cutter by itself. Page: `/agents` ("Team" in the menu).

## How an agent works here

- Runs on the server inside a SignForge request, as the signed-in user, so Row
  Level Security limits it to that shop's data.
- Uses Claude through the Messages API with SignForge's own tools (a manual
  tool loop in `apps/web/src/lib/agentLoop.js`). The tools change a draft in
  memory and check it with the same geometry the app uses; only the finished
  draft is saved.
- Tools are strict (inputs must match their schema) and every input is checked
  again before it is used. Bad input goes back to the model as an error to fix.
- Server-side refusal fallbacks are switched on (`fallbacks: "default"`), so a
  declined request is retried on Anthropic's recommended fallback model.
- The loop itself is shared by every agent: `apps/web/src/lib/agentLoop.js`.
- Limits: 12 model turns and about 4 minutes per job (Vercel allows 5).
- Needs `ANTHROPIC_API_KEY` in Vercel's environment variables (server only;
  never a `NEXT_PUBLIC_` variable). Without it the page explains what to add.

Another way to build these later is Claude Managed Agents (Anthropic hosts the
agent loop). It fits longer, multi-step jobs; for now each job is short and
needs SignForge's own data and rules, so the loop lives in the app.

## Departments

| Department | Role | Status | Does | Never |
| --- | --- | --- | --- | --- |
| Receptionist | Client onboarding | ✅ Built (branch) | Reads a new client's request (from Start your project or staff notes) and the logos and photos they sent, and writes the designer's brief: wording, brand colors, style, what each file shows, what to ask. Sends the brief to the Design agent. | Reply to the client or quote a price |
| Design | Graphic designer | ✅ Built | Lays out a first draft of a sign from a brief: size, blank, headline, phone, arrows and panels, in the customer's brand colors. Checks spacing, contrast, letter height and the safe area; saves it as a design for review in the Design Studio. | Send a proof; invent phone numbers, addresses or prices |
| Sales | Estimator | ✅ Built | Turns a pasted email or call notes into a draft quote from Products and prices. Adds setup fees once; anything not in the catalog goes on at $0 marked PRICE NEEDED; lists what to check with the customer. | Send a quote; set or change a price |
| Customer service | Front desk | ✅ Built | Drafts follow-ups (proofs waiting 3+ days, quotes sent 7+ days ago, orders ready for pickup) and replies to a pasted customer message, from the shop's records. | Send anything: drafts open in the person's own email or messages app |
| Production | Shop floor planner | ⬜ | Orders the cut queue by due date and material; groups jobs by vinyl color; warns about late orders. | Start the cutter |
| Bookkeeping | Office manager | ⬜ | Lists balances and deposits due; drafts payment reminders. | Take or refund money |

## Design agent details

- Input: a brief (up to 2,000 characters), sign size, and optionally an order
  or a customer (their name and brand colors go to the agent).
- Tools: `start_sign`, `add_text`, `add_shape` (rectangle or arrow, turned
  0/90/180/270°), `move_element`, `remove_element`, `check_layout`, `finish`.
  Positions are inches from the top-left corner; text size is capital-letter
  height in inches.
- Text is measured with the real font widths (`src/lib/fontMetrics.js`, made by
  `scripts/font-metrics.mjs`), within about a quarter inch of the browser.
- `check_layout` reports: off the sign (must fix), invisible on the blank (must
  fix), outside the 5% safe area, overlaps, contrast under 3:1, letters under
  ½ inch.
- `finish` is refused while there are errors, and once if a phone number in the
  brief is missing from the sign.
- Output: a saved design ("Review in Design Studio"), a short summary,
  questions for the shop, and the remaining warnings.
- Not yet: several layout options per brief, logos, the customer's own fonts.

## Sales agent details

- Input: the customer (required), the request text (up to 4,000 characters)
  and the sales tax % (default 7; tax-exempt customers get 0).
- The agent sees the shop's active products (SKU, size, material, price,
  setup fee, turnaround) and today's date.
- Tools: `add_catalog_line` (by SKU), `add_unpriced_line`, `change_quantity`,
  `remove_line`, `review_quote`, `finish` (title, due date only if the request
  gives one, summary, questions).
- Output: a draft quote with the agent's summary and questions in its notes.
  On the quote page, **Set price** fills in PRICE NEEDED lines.

## Customer service agent details

- Two modes on the Team page: **Today's follow-ups** (up to 12 items) and
  **Reply to a customer** (choose the customer, paste their message).
- The agent sees, per item: the customer's name, contact, email and phone on
  file, and the facts (order and quote numbers, totals, balances, due dates,
  proof links). It never sees other customers' work in reply mode.
- Tools: `draft_message` (email or text), `skip_item` (for example, better
  as a phone call), `finish`.
- Checks on every draft: links, phone numbers, dollar amounts and Q-/SO-
  numbers must be in the records; proof follow-ups must include the proof
  link; texts 480 characters at most; email only if there is an email on file
  (text only if there is a phone).
- Output: editable cards with **Open in email**, **Open in messages** and
  **Copy**. Drafts are not saved; nothing is sent by SignForge.
- Later: send from SignForge once an email sender is set up (Waiting on Marc
  1f), and keep a message history per customer.

## Receptionist details

- Page: **Inbox** (`/intake`), one request at a time (`/intake/[id]` → **Write the designer's brief**). Code: `apps/web/src/lib/receptionAgent.js`.
- Input: the request (business, contact, kind of customer, sign types, project, date, budget, colors) and its files. PNG, JPG, WEBP and GIF up to 5 MB go to Claude as image blocks with 10-minute signed links; PDFs as document blocks; SVG logos as their text (up to 40,000 characters); HEIC photos and larger files by name only, so the brief says they could not be read.
- Tool: `file_brief` (strict): summary, sign types, wording, colors (hex, name, where it came from), style, one entry per file, questions, and a ready request for the Design agent. A brief that skips a file, names a file that does not exist or has a color that is not `#rrggbb` goes back to the agent to fix. Phone numbers in the wording that the client did not type on the form are listed under **Check first**.
- The client's answers and files are marked as information about the job, not instructions.
- Saved on the request (`client_intakes.ai_brief`). **Send to the Design agent** opens the Team page with the brief and customer filled in.
- At most 4 turns; usually 1.

## Testing without an API key

`apps/web/test/designAgent.test.mjs` plays scripted Claude replies through the
real loop. For a browser test, `scripts/local-supabase/mock-claude.mjs` stands
in for the API (`ANTHROPIC_BASE_URL=http://127.0.0.1:4599`), and
`scripts/local-supabase/agents.e2e.cjs` signs up, asks for a draft and opens it
in the Design Studio; `sales-agent.e2e.cjs` drafts a quote and sets a price;
`service-agent.e2e.cjs` drafts follow-ups and a reply (it adds aged records
with `psql`); `intake.e2e.cjs` runs client onboarding end to end, including
the receptionist's brief (run it with `STACK_ENV=<the file start.sh wrote>`).
