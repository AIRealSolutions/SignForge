# SignForge Progress

Last updated: 2026-12-11

This file tracks what is actually in the repository against the two planning documents:

- [`product-requirements.md`](product-requirements.md): product vision and MVP 1–5
- [`production-engine-roadmap.md`](production-engine-roadmap.md): Linux production engine, Milestones 1–10

Status key: ✅ done · 🟡 partial / UI mock only · ⬜ not started

## For the schedule agent

**Business model (Marc, 2026-12-11):** SignForge is its own product and business; Marc is buying **SignForgeOnline.com** for it (the software, its own home page, staff sign-in for every shop). Sign and Screen (signandscreen.com) is a separate company and SignForge's first paying customer shop; other sign shops can buy SignForge later. The demo shop belongs to SignForge, not to Sign and Screen: it gets SignForge's own domain once Marc buys one (until then the Vercel address). Shops are invoiced by hand for now (no Stripe); the SignForge admin page records plans and payments.

**Current state:** Marc chose the Supabase project `ebtfpimmkbcqjeyjjygj` (https://ebtfpimmkbcqjeyjjygj.supabase.co) on 2026-12-10. Marc ran the schema SQL in that project on 2026-12-10 (reported by Marc; Claude still cannot reach the project to verify). Built and tested without it: engine v0.3, Design Studio production export, the MVP 1 database schema, and **login plus a live Customers page** that switch on as soon as the Supabase values are set in Vercel.

**Built and waiting to be tried:** login, Customers, **Quotes** and the **new Design Studio canvas** (all merged to `main` on 2026-12-10). Design Studio **pen tool, node editing, convert to curves and Weld / Cut out** merged to `main` on 2026-12-10: try them on the live site. **Outline, inline, drop shadow and block shadow** for two-color signs merged to `main` on 2026-12-10 too. **Break apart, Break here, Combine and Join** for paths merged to `main` on 2026-12-10 as well. **Saving designs to Supabase, customer proof links and an Orders page** merged to `main` on 2026-12-10; Marc ran their SQL in Supabase the same day. **The desktop layout for the Design Studio** that Marc picked (menu bar, icon tools, tabbed dock, Production panel, status bar) merged to `main` on 2026-12-10: try it on the home computer. **The Dashboard on real data, a Products and prices page, and the AI team page with a Design agent merged to `main` on 2026-12-10; the Design agent needs `ANTHROPIC_API_KEY` (item 1g).** **The Sales agent (request → draft quote) and editing quantity and price on quote lines merged to `main` on 2026-12-10.** **The Customer service agent (follow-ups and replies) merged to `main` on 2026-12-10.** **The Receptionist (client onboarding: signandscreen.com home page, Start your project form with logo and photo uploads, Inbox, AI designer's brief, Settings for web addresses) and SignForge billing (Admin page, shop plans and payments) merged to `main` on 2026-12-11.** **Shop websites (Sign and Screen's own home page: logo, brand color, about, contact; shared header on the Start your project form) merged to `main` on 2026-12-11; its SQL (`20261213000000_shop_website.sql`, item 5b) was sent to Marc and is not confirmed run yet — until then Settings asks for the update.** Marc ran both earlier SQL updates in Supabase on 2026-12-11 (a second full run failed with "already exists", which confirms the first run applied); his admin row check returned 0 at last report, so confirm item 6(b). **Current focus:** item 0 (try a proof on the live site), then item 1c (Supabase URL settings), then items 1d and 1e on the live site. **In parallel, for the cutter:** item 4 (put the engine on the Raspberry Pi and run the GS-24 probe). Plans: [`design-studio-plan.md`](design-studio-plan.md) (sign-design system, phases D1–D6) and [`raspberry-pi-plotter.md`](raspberry-pi-plotter.md) (Pi to GS-24).

**Waiting on Marc** (most urgent first):

| # | Task | Where | Time | Unblocks |
| --- | --- | --- | --- | --- |
| 0 | ~~Run the designs-and-proofs SQL~~ (done by Marc 2026-12-10; not verified by Claude). Now try it: on an order, **New design for this order** → **Save to shop** → **Send proof**, open the link on your phone and approve it. Report any error to Claude. | Live site | 15 min | Confirms saved designs, proofs and Orders work live |
| 1 | Optional: give Claude access to project `ebtfpimmkbcqjeyjjygj` (reconnect the Supabase connector with that project's organization, or transfer the project into the main organization). Lets Claude verify the schema, run Supabase's security advisors and apply future migrations itself. | Claude settings or Supabase dashboard | 5–10 min | Claude can manage the database directly |
| 1b | ~~Supabase values in Vercel~~ (done 2026-12-10, Production only; tick Preview too if branch previews should log in) | — | — | — |
| 1c | ~~Supabase URL settings~~ (done by Marc 2026-12-10) | — | — | — |
| 1d | Signed in on the live site 2026-12-10 (account confirmed by SQL because Supabase's built-in email hit its limit). Still to do: create the shop and a test customer, then a quote → order → proof. Report any error to Claude. | Live site | 20 min | Confirms live data end to end |
| 1f | Before staff or customers sign up: connect a real email sender (for example Resend) to Supabase so confirmation emails are not limited to a few per hour. Claude will walk through it; needs DNS records at GoDaddy. | Supabase, Resend, GoDaddy | 20–30 min | Reliable sign-up and (later) proof emails |
| 1g | Create an API key at console.anthropic.com (Settings → API keys; needs a Console account with billing, separate from claude.ai), add it in Vercel → Project → Settings → Environment Variables as `ANTHROPIC_API_KEY` (Production; **not** `NEXT_PUBLIC_`), redeploy, then try **Team → Make a draft**, **Draft a quote** and **Draft follow-ups**. Each draft uses some API credit (billed by Anthropic per use). | Anthropic Console, Vercel | 10 min | Switches on the Design, Sales and Customer service agents |
| 1e | Merged 2026-12-10. On the live site: open a quote, click **Load starter catalog**, add lines, accept the quote. Also try the Design Studio: drag, resize, rotate, undo. Report any error to Claude. | Live site | 20 min | Confirms quotes → orders work end to end, and the new editor |
| 2 | Open the live site (merged to `main` on 2026-12-10, so Vercel should have deployed it). Check: the top navigation shows; the Design Studio has a "Production export" panel; "Send to Virtual Cutter" opens the cutter with "CHECKSUM VERIFIED" | Computer | 5 min | Confirms the deploy and the `npm ci` install change on Vercel |
| 3 | Decide: keep npm (current, working) or switch to pnpm (what the requirements doc says) | Anywhere | 2 min | Toolchain cleanup |
| 5 | **Receptionist and signandscreen.com** (merged 2026-12-11): (a) ~~run the client-intake SQL~~ (done by Marc 2026-12-11); (b) on the live site, **Settings**: fill in phone, email and headline, then add `signandscreen.com` and `www.signandscreen.com`; (c) Vercel → Project → Settings → Domains: add `signandscreen.com` and `www.signandscreen.com`; (d) GoDaddy DNS for signandscreen.com: the A record and CNAME records Vercel shows on that page (usually A `@` → 76.76.21.21 and CNAME `www` → cname.vercel-dns.com); (e) Supabase → Authentication → URL Configuration: Site URL `https://signandscreen.com`, add the redirect URL `https://signandscreen.com/**` (keep the Vercel address too); (f) the demo shop is SignForge's, not Sign and Screen's: skip `demo.signandscreen.com`; it gets SignForge's own domain later (see item 6). Then open signandscreen.com, click **Start your project**, send a test request with a logo, and in **Inbox** click **Write the designer's brief**. | Supabase, Vercel, GoDaddy, live site | 45 min | Clients onboard themselves on signandscreen.com |
| 5b | **Sign and Screen's website** (merged 2026-12-11): run `supabase/migrations/20261213000000_shop_website.sql` in the Supabase SQL Editor, then in **Settings** upload the logo, pick the brand color and fill in about, service area, address and hours. signandscreen.com then opens Sign and Screen's own home page (logo, menu, Call, Start your project, about and contact) in its colors. When SignForgeOnline.com is bought: add it in Vercel, set Supabase's Site URL to `https://signforgeonline.com`, and keep `https://signandscreen.com/**` as a redirect URL. | Supabase, live site | 15 min | signandscreen.com looks like Sign and Screen's own site |
| 6 | **SignForge billing** (merged 2026-12-11): (a) ~~run the billing SQL~~ (done by Marc 2026-12-11); (b) **check:** the admin count was 0 at last report. Run `select email from auth.users;`, then make yourself a SignForge admin by running, with your own login email: `insert into public.platform_admins (user_id) select id from auth.users where email = '<your email>';` (c) sign in, click **Admin** (top right), set Sign and Screen's status and monthly price, and record each payment when its invoice is paid. Later: buy a domain for SignForge itself (sales page, sign-up and the demo shop), and decide whether to move from hand invoices to Stripe. | Supabase, live site | 10 min | SignForge bills shops; shops see their plan in Settings |
| 4 | **Raspberry Pi at the GS-24**, following [`raspberry-pi-plotter.md`](raspberry-pi-plotter.md): (a) Step 1, install Rust and build the engine on the Pi, run the fake-plotter demo (30 min, cutter not needed); (b) Step 2, plug in the GS-24, run `bash engine/tools/pi-probe.sh` and paste the file it writes to Claude (15 min, sends nothing to the cutter). | Shop, Pi next to the cutter | 45 min | Claude writes the Roland adapter (Milestone 7), then the first test cut |
| 4b | After the adapter is written: an hour at the GS-24 with scrap vinyl for the first test cut (small square and triangle) | Shop, at the cutter | ~1 hr | First real cut |

## Snapshot

| Area | Status | Notes |
| --- | --- | --- |
| Web app shell (Next.js App Router) | 🟡 | Builds cleanly, and the navigation renders. Dependencies are pinned with a lockfile. Plain JavaScript and CSS, no TypeScript, Tailwind or shadcn/ui yet. |
| Database schema (Supabase) | ✅ | MVP 1 migration and seed applied by Marc to project `ebtfpimmkbcqjeyjjygj` via the SQL Editor on 2026-12-10 (not verified by Claude). Tested locally in PGlite. |
| Login (Supabase Auth) | 🟡 | Email/password sign-in and sign-up, email confirmation route, sign-out, header account menu, session-refresh proxy. Tested in the browser against an unreachable Supabase address only; **not yet tested against the real project**. |
| Design Studio | 🟡 | **Desktop layout built (on `main`):** menu bar, command bar, icon tool strip, document tab, swatch strip, right dock with Layers/Object/History and Color/Effects/Shop tabs, Production panel with Send to production, status bar with W/H/X/Y and zoom slider; fills the window on wide screens. **Phase D1 done** (see [`design-studio-plan.md`](design-studio-plan.md)): real-size SVG canvas with inch rulers, grid, snap and center guides, resize and rotate handles, inches in the properties, align, arrange, lock, undo/redo, keyboard shortcuts, 11 vinyl colors, sign blank colors, vinyl-by-color sizes, autosave. Plus **production-job export** (text outlined, one vinyl color per job, SHA-256, approval, hand-off to the Virtual Cutter). **D5 saving and proofs built (on `main`, SQL applied):** Save to shop, open saved designs, link a design to an order, Send proof (immutable artwork version with SHA-256), approved artwork opens with the approval filled in. **D2 first half built (on `main`):** pen tool, node editing, convert to curves, multi-select, Weld / Cut out / Overlap. **Outline, inline, drop and block shadows built (on `main`).** **Break apart, Break here, Combine, Join ends and Join lines built (on `main`).** Next: open a design from a quote line, then D4 import and trace. |
| AI team (`/agents`) | 🟡 | **On `main` (merged 2026-12-10).** Design agent built: a graphic designer that lays out a first draft from a brief with SignForge's own tools and layout checks, saves it as a design, and lists questions and warnings for review. **Sales agent built (on `main`):** turns a pasted email or call notes into a draft quote from the shop's catalog; prices only from Products, setup fees added once, anything else at $0 marked PRICE NEEDED. **Customer service agent built (on `main`):** drafts follow-ups (proofs waiting 3+ days, quotes sent 7+ days ago, orders ready for pickup) and replies to a pasted customer message; every link, phone number, amount and quote/order number is checked against the shop's records; drafts open in the person's own email or messages app (nothing is sent by SignForge, and drafts are not saved). Production and Bookkeeping agents are planned. See [`agent-team.md`](agent-team.md). Needs `ANTHROPIC_API_KEY` (Waiting on Marc 1g). |
| Client onboarding (Receptionist) | 🟡 | **On `main` (merged 2026-12-11).** Shop home page on its own web address (signandscreen.com) or `/?shop=<slug>`; public **Start your project** form (`/start`) with up to 10 logos, photos or PDFs uploaded straight to a private storage bucket; staff **Inbox** (`/intake`) with New client form for phone calls, file previews, Create customer (lead) and Archive; the AI receptionist reads the request and pictures and writes the designer's brief (wording, colors, style, files, questions), flags phone numbers the client did not give, and sends it to the Design agent; **Settings** (`/settings`) for public details, the on/off switch and web addresses; new requests on the Dashboard. Needs the 2026-12-11 SQL and domain setup (Waiting on Marc 5). |
| Shop websites | 🟡 | **On `main` (merged 2026-12-11).** A shop's home page and Start your project form share its own header (logo or name, menu, Call, Start your project) and footer (address, contact, staff sign-in, "Powered by SignForge"), in the shop's brand color (button text picks black or white for contrast). Home page: hero, what we make, how it works, about us with address, hours, phone, email and service area. Settings: logo upload (PNG/JPG/WEBP, 2 MB, public `shop-assets` bucket, owners/admins only, old logo removed on replace), brand color, about, service area, address, hours. The SignForge staff menu is hidden on shop pages, including `/?shop=<slug>` (flag set by the proxy, never trusted from the browser). Needs the 2026-12-13 SQL (Waiting on Marc 5b). |
| SignForge billing (shops pay SignForge) | 🟡 | **On `main` (merged 2026-12-11).** Platform admins (added by SQL), every shop gets a plan (`shop_subscriptions`: trial 30 days, active, past due, canceled, free) and payment records (`shop_payments`); a payment that covers months makes the shop Active and moves paid-through forward. `/admin` (SignForge admins only, 404 for everyone else): all shops with owner, customers, orders, plan form and Record payment, plus paying shops and monthly revenue. Shops see their plan and payments in Settings (read only) and a Dashboard warning when the trial ended, a payment is late or the plan is canceled. Invoices by hand; nothing is locked yet when unpaid. Needs the 2026-12-12 SQL (Waiting on Marc 6). |
| Template library | 🟡 | Six static template cards. Templates do not load into the editor yet. |
| Production contract v0.1 | ✅ | JSON Schema, sample job, and schema tests (valid jobs pass, broken ones are rejected). |
| Virtual cutter (web) | ✅ | Accepts jobs from the Design Studio, verifies the checksum, reads curves and letter outlines, previews unapproved jobs with a warning. |
| Orders and proofs | 🟡 | Built (on `main`): `/orders` list with metrics, order detail (status, next step, saved designs, proof history with comments, money), customer proof page `/p/<token>` (no login; watermark, checklist, approve with name and tick, or request changes with a comment), staff can record a phone approval. Approval moves the order to "Artwork approved". SQL applied by Marc 2026-12-10; not yet tried on the live site (Waiting on Marc #0). No emails sent yet; staff copy the link. |
| Linux engine v0.3 | ✅ | SQLite queue, enforced state transitions, SHA-256 check, SVG motion planner, operator approval, fake plotter with pause/resume/cancel. |
| Roland GS-24 | ⬜ | Plan written for the Raspberry Pi ([`raspberry-pi-plotter.md`](raspberry-pi-plotter.md)). Read-only probe script ready: `engine/tools/pi-probe.sh`. Waiting on Marc #4. |
| Tests | ✅ | `npm test`: 169 web tests (including Design Studio geometry, snapping, undo, paths, weld, outlines, shadows, saved designs and proofs) (export, parser, schema, database, customer and quote validation, login redirects). `cargo test` in `engine/`: 22 tests. |
| Deployment | 🟡 | `vercel.json` installs with `npm ci` and builds `apps/web`. No Supabase environment variables yet. |

## Web application: `apps/web`

| Route | What exists |
| --- | --- |
| `/` | SignForge landing page; on a shop's web address (signandscreen.com) or with `?shop=<slug>`, that shop's home page for clients (no staff menu unless signed in) |
| `/start` | Public Start your project form with file uploads (no login, no staff menu) |
| `/intake`, `/intake/new`, `/intake/[id]` | Inbox of client requests, staff New client form, request detail with files, AI brief, Create customer |
| `/settings` | Shop public details, online requests on/off, web addresses, and the shop's SignForge plan and payments (read only) |
| `/admin` | SignForge admins only: every shop, its plan and payments |
| `/dashboard` | Live: open quotes, proofs with customers, open orders, balance to collect; a ranked "Needs you" list (past due, customer replies, ready to cut, needs artwork, follow-ups after 3 days for proofs and 7 for quotes); pipeline; latest orders; getting-started checklist. Fictional sample shop without Supabase |
| `/products` | Live: products and prices: starter catalog, add, edit, search, turn on/off (off = hidden from new quotes), delete (owners/admins; products on a quote are kept). Starter catalog shown without Supabase |
| `/agents` | Team page: the Design agent form (brief, size, order or customer) and result (summary, questions, checks, Review in Design Studio), plus the department roster |
| `/login` | Sign in / create account. Explains what is missing while Supabase is not configured. |
| `/customers` | Without Supabase: fictional sample data with a banner. With Supabase: requires login, offers "Create your shop" for new users, then lists, searches and adds customers and changes status inline. |
| `/quotes` | Without Supabase: fictional sample quotes. With Supabase: the shop's quotes with totals and pipeline metrics, plus a New quote form (customer, title, due date, sales tax %). |
| `/quotes/[id]` | Quote builder: add lines from the catalog (price fills in) or custom, edit quantity and price in place, remove lines, subtotal/tax/total, mark sent/declined/expired/back to draft, accept with a deposit % (creates the order via `accept_quote()`), order summary once accepted. Empty catalog shows **Load starter catalog**. |
| `/design` | Interactive editor plus the **Production export** panel and a **Shop** panel (save, link to order, send proof, open saved designs). `?design=`, `?order=` and `?artwork=` open a saved design, start one for an order, or open approved artwork |
| `/orders` | Orders list with metrics (needs login and the new SQL) |
| `/orders/[id]` | Order detail: status and next step, designs, proofs with copy-link, record phone approval, money |
| `/p/[token]` | Customer proof page, no login, no site navigation, not indexed by search engines |
| `/design/templates` | Phase 1 template library (static cards) |
| `/production/virtual-cutter` | Loads a v0.1 job (from a file, pasted, or sent by the Design Studio), verifies the checksum and plays the cut plan back |

Shared code in `apps/web/src/lib/`: `cutGeometry.js` (SVG path parser matching the engine), `productionJob.js` (job builder), `fonts.js`, `customers.js` (form validation), `supabase/` (config, server client, current user and shop).

### Known issues

1. The root `package.json` uses npm workspaces (and Vercel installs with `npm ci`), while `pnpm-workspace.yaml` and `turbo.json` are also present and unused (Waiting on Marc #3).
2. No lint yet. One browser script (`scripts/local-supabase/proof-flow.e2e.cjs`) runs by hand against the local stand-in; it is not in `npm test`. Unit and database tests run with `node --test`.
3. Real contact details are still in the Quotes sample page and the editor's starting design (the Dashboard sample is fictional now). The Customers sample data is now fictional.
6. Customers can be added and their status changed, but not yet edited or deleted. A user belongs to one shop; staff invitations are not built.
4. The web Virtual Cutter does not draw the weed border or apply rotation to fit the roll; the engine does. Its estimates can differ slightly from `signforge-engine simulate`.
5. Editor text sizing on screen depends on zoom, so the on-screen preview is close to the cut size, not exact.

## MVP 1 checklist: vinyl and real-estate workflow

| # | Requirement | Status |
| --- | --- | --- |
| 1 | Authentication and multi-tenant organizations | 🟡 Schema, RLS, login page and create-your-shop built; needs the Supabase project |
| 2 | Customer CRM | 🟡 Live page built (list, search, add, status); needs the Supabase project; no edit/delete yet |
| 3 | Real-estate sign product catalog | 🟡 Products page built (on `main`): add, edit, search, on/off, delete; quotes do not add setup fees automatically yet |
| 4 | Quote creation and acceptance | 🟡 Live list and builder built (needs merge + live test) |
| 5 | Order conversion | 🟡 Accepting a quote creates the order with its deposit; Orders list and detail built |
| 6 | Artwork upload and versioning | 🟡 Design Studio saves designs and creates numbered, immutable artwork versions (SVG kept in the database, checked to be static); no file upload or storage bucket yet |
| 7 | Proof comments and approval | 🟡 Built: customer proof link, approve or request changes with a comment, phone approvals, superseded links; SQL applied, live test pending |
| 8 | Deposit-ready payment architecture | 🟡 Orders track deposit required and amount paid; no Stripe |
| 9 | Production Kanban board | 🟡 `production_jobs` table with engine states; dashboard is a mock |
| 10 | Vinyl and sign-blank inventory | ⬜ |
| 11 | SVG and PDF production export | 🟡 SVG and production-job export done; PDF not started |
| 12 | Audit logging and role-based access | 🟡 Audit log and owner/admin/staff roles in the schema |

The database enforces the core rule from the requirements: no production job without an approved proof whose artwork checksum matches.

MVP 2–5 (cutter bridge, apparel, sublimation, storefront/SaaS) have not started.

## Production engine roadmap

| Milestone | Status | Notes |
| --- | --- | --- |
| 1. Production contract | ✅ | Design Studio exports v0.1 jobs, the engine imports them, schema validation is tested. |
| 2. Virtual cutter | ✅ | Web preview plus the engine motion planner (`engine/src/motion.rs`). |
| 3. Linux CLI | ✅ | All planned commands plus `approve`, `run`, `pause`, `resume`, `cancel`. |
| 4. Local queue (SQLite) | ✅ | Allowed transitions enforced; re-import refused once approved. |
| 5. Fake plotter adapter | ✅ | Command logs with pause, resume and cancel. |
| 6. Roland communication investigation | 🟡 | Probe script ready (`engine/tools/pi-probe.sh`, read-only). Needs Marc to run it on the Pi with the GS-24 connected (Waiting on Marc #4) |
| 7. Roland GS-24 adapter | ⬜ | After 6 |
| 8. Local web dashboard | ⬜ | |
| 9. Cloud connection | ⬜ | Needs the Supabase project; `production_jobs` table is ready for it |
| 10. Appliance packaging | ⬜ | |

**Production Engine v0.1 target reached.** Verified end to end: a job exported by the Design Studio code imports, validates, simulates, is approved and runs on the fake plotter (14 cut paths, 1,310 log lines).

### Engine known limits

- Unsupported SVG features (transforms, arcs, `<use>`) are rejected rather than converted. The Design Studio export avoids them.
- No blade-offset compensation or overcut yet. That depends on what the GS-24 does itself (Milestone 6).

## Next steps (in order)

1. ~~Apply the schema~~ (Marc, 2026-12-10). Still to do: Supabase security advisors (needs Claude access, Waiting on Marc #1).
2. ~~Login and create-your-shop~~ (built 2026-12-10; verify on the live site once Supabase is set up).
3. ~~Quotes page on live data~~ (built 2026-12-10). Still to do: customer edit/delete, product catalog page, printable/emailable quote for customers.
4. **Design Studio:** ~~pen tool, node editing, weld~~ (built 2026-12-10). ~~contour/outline and shadows~~ (built 2026-12-10). ~~break/join paths~~ (built 2026-12-10). ~~save designs and proofs~~ (built 2026-12-10). Next: open from a quote line, D4 import and trace ([`design-studio-plan.md`](design-studio-plan.md)).
5. **Artwork and proofs:** ~~proof page with customer approval~~ (built 2026-12-10). Still to do: email the proof link. ~~Upload of customer files~~ (built 2026-12-11 with the Receptionist).
6. **Production board:** Kanban of `production_jobs`; create jobs from approved proofs.
7. Roland GS-24 adapter on the Raspberry Pi, as soon as the probe results come back ([`raspberry-pi-plotter.md`](raspberry-pi-plotter.md)).

## Build log

- **2026-12-11: shop websites merged to `main`.** `npm ci`, 169 web tests, 22 engine tests and the production build passed first.

- **2026-12-11: shop websites, on the branch.** Marc: SignForgeOnline.com is the software; Sign and Screen is a licensed user and signandscreen.com should feel like the sign shop's own home page. Migration `20261213000000_shop_website.sql` (brand color, logo, about, service area, hours, address; `public_shop()` returns them; public `shop-assets` bucket with owner/admin-only uploads per shop folder). `ShopSite` frame on `/` and `/start`, richer shop home page, Settings logo upload and details, `lib/shopSite.js`. 4 new tests (169 web). Browser-tested (`shop-site.e2e.cjs`): details saved, SVG logo refused, logo replaced and the old file removed, desktop and phone home page with logo and brand-colored buttons, form page in the shop frame, Contact link, `?shop=` link with no staff menu, SignForge's own home page unchanged and the flag cannot be faked; receptionist and billing browser tests still pass; no console errors.

- **2026-12-11: Receptionist and SignForge billing merged to `main`.** `npm ci`, 165 web tests, 22 engine tests and the production build passed first. Marc ran both SQL updates in Supabase the same day.

- **2026-12-11: SignForge billing, on the branch.** Marc: SignForge is its own business and Sign and Screen pays for it; invoices by hand for now. Migration `20261212000000_platform_billing.sql`: `platform_admins`, `is_platform_admin()`, `shop_subscriptions` (30-day trial for every new and existing shop), `shop_payments` (a payment with a covers-through date makes the shop Active and extends paid-through; free shops stay free), `platform_shops()` for the admin page; shops can read but never change their plan. `lib/billing.js` (plan state and warnings, admin forms, month math). `/admin`, plan panel in Settings, Dashboard warning, Settings and Admin links in the account menu. 5 new tests (165 web). Browser-tested (`billing.e2e.cjs`): new shop on a 30-day trial, owner gets 404 on /admin, admin made by SQL sets $149/month and records a check, shop sees Active and the payment, ended trial warns on the Dashboard; the receptionist and proof-flow browser tests still pass; no console errors. Docs: the demo shop is SignForge's, so `demo.signandscreen.com` was dropped from Marc's steps.

- **2026-12-11: Receptionist (client onboarding), on the branch.** Migration `20261211000000_client_intake.sql`: shop public details and on/off switch, `organization_domains` (web address → shop), `public_shop()`, `client_intakes` and `intake_files` with RLS, `submit_intake()` (30 web requests an hour per shop), uploads only into a request's own folder for an hour (10 files), `attach_intake_file()`, private `client-files` bucket (10 MB, pictures and PDF) with storage policies; visitors can never read anything back. Pages: shop home page by host, `/start`, `/intake`, `/intake/new`, `/intake/[id]`, `/settings`; Dashboard "New client" items; Receptionist on the Team page; the Design agent form takes `?brief=&customer=`. `lib/receptionAgent.js`: pictures sent to Claude as 10-minute signed links, PDFs as documents, SVG logos as text, HEIC listed by name; strict `file_brief` tool, every file must be described by its real name, hex colors checked, unknown phone numbers flagged. 21 new tests (160 web). Local stand-in gained a storage service (`storage-stub.sql`, uploads, signed links, downloads, CORS). Browser-tested (`intake.e2e.cjs`): settings and web address, the shop home page and form on `<shop>.localhost` (phone size), bad file refused, PNG and SVG uploaded, visitor cannot read requests, Dashboard and Inbox, picture preview, brief written (Claude stand-in fetched the signed picture link and got the SVG text), hand-off to the Design agent, customer created as a lead, staff New client with a file, requests turned off; no console errors.

- **2026-12-10: Customer service agent merged to `main`.** `npm ci`, 139 web tests, 22 engine tests and the production build passed first.

- **2026-12-10: Customer service agent.** `lib/serviceAgent.js`: picks today's follow-ups from the shop's records (latest proof pending 3+ days, quotes sent 7+ days ago, orders ready, with balances) or builds a reply item from one customer's open quotes and orders; tools draft_message, skip_item, finish; drafts with a link, phone number, dollar amount or Q-/SO- number not in the records are sent back to the agent, a proof follow-up must carry the proof link, texts are 480 characters at most, and the channel must match the contact on file. Team page: Today's follow-ups / Reply to a customer, editable message cards with Open in email (mailto), Open in messages (sms) and Copy. 8 new tests. Browser-tested with the stand-in Claude (`service-agent.e2e.cjs`, aged records put in with SQL): nothing-to-do message, three follow-ups (email, email, text to the phone on file), the agent's first proof draft without the link was refused and fixed, edit + copy, a reply with the proof link; the Sales and Design agent tests still pass; no console errors.

- **2026-12-10: Sales agent and quote line editing merged to `main`.** `npm ci`, 131 web tests, 22 engine tests and the production build passed first.

- **2026-12-10: Sales agent and quote line editing.** The agent loop moved to `lib/agentLoop.js`, shared by every agent. `lib/salesAgent.js`: estimator tools (add catalog line by SKU, add unpriced line, change quantity, remove line, review quote, finish); the catalog price is always used, setup fees are added once per product, unknown items go on at $0 marked PRICE NEEDED, due dates in the past are refused. The quote is saved as a draft with the agent's summary and questions in its notes. Quote lines now have Edit / Set price in place; setting a price clears PRICE NEEDED, and the quote page warns while any line still needs one. 10 new tests. Browser-tested with the stand-in Claude (`sales-agent.e2e.cjs`): refuses with no catalog, drafts Q-1003 with 6 lines ($605.62 with 7% tax), Set price $180 → $798.22, 12 stakes → $812.13; the Design agent and proof-flow tests still pass; no console errors.

- **2026-12-10: Dashboard, Products and Team (Design agent) merged to `main`.** `npm ci`, 121 web tests, 22 engine tests and the production build passed first.

- **2026-12-10: AI team page and Design agent.** Marc asked for an agentic team by department, starting with a graphic designer that makes documents in SignForge. Built `lib/designAgent.js` (Claude tool loop with strict tools: start sign, add text, add shape, move, remove, check layout, finish; server-side refusal fallbacks on; 12-turn and 4-minute limits), real font widths for measuring text (`lib/fontMetrics.js`), the `/agents` page and server action that saves the draft as a design. 12 new tests with scripted Claude replies. Browser-tested with a stand-in Claude server (`mock-claude.mjs`, `agents.e2e.cjs`): draft saved, opens in the Design Studio with 4 layers, text widths within 0.3 inch of the browser's, no console errors. Plan for the other departments: [`agent-team.md`](agent-team.md).

- **2026-12-10: Dashboard on live data and Products page.** Dashboard summary logic in `lib/dashboard.js` (4 tests), product checks in `lib/catalog.js` (4 tests). Browser-tested against the local stand-in: the proof flow now ends on the dashboard (1 open order, $278.20 to collect, "Cut SO-…" at the top of the list); new `scripts/local-supabase/products.e2e.cjs` covers the starter catalog, editing (a bad price keeps what was typed), turning off (hidden from new quotes), duplicate SKU, search, delete, and refusing to delete a product used on a quote; no console errors. Removed the placeholder Inventory menu link; added Products to the menu.

- **2026-12-10: Marc signed in on the live site.** Supabase's built-in email stopped sending after a few tries, so the account was confirmed in the SQL Editor. Custom email sender added to Waiting on Marc (1f).

- **2026-12-10: sign-up link fixes (merged to `main`; tests 101 web, 22 engine and the build passed first).** Marc's first live sign-up reached the site but did not sign him in. Email links that land on the home page (`/?code=`) now go on to `/auth/confirm`; expired-link errors go to the login page; the login page explains that opening the email in another browser or device cannot sign you in, but the email is confirmed, so sign in with the password. Failed links are logged in Vercel's function logs. 1 new test.

- **2026-12-10: desktop layout merged to `main`.** Tests (100 web, 22 engine) and the production build passed before the merge.

- **2026-12-10: Design Studio desktop layout.** Layout Marc picked for the home computer: menu bar (File, Edit, View, Arrange, Path, Effects, Trace, Production, Window, Help), command bar with status pill and production target, icon tool strip, document tab, vinyl swatch strip, tabbed right dock, Production panel, status bar, shortcuts dialog, History panel (jump to any step), Ctrl S / Ctrl A / zoom shortcuts, zoom that fits the sign to the window. Trace, Import, Bleed, Nesting and print-and-cut show greyed out until built. 1 new test. Browser-tested at 1600, 1000 and 390 px wide; the full proof flow (`proof-flow.e2e.cjs`) passes on the new layout; no console errors.

- **2026-12-10: designs-and-proofs SQL applied.** Marc ran `20261210000000_designs_and_proofs.sql` in the SQL Editor of `ebtfpimmkbcqjeyjjygj`.

- **2026-12-10: saved designs and proofs merged to `main`.** Tests (99 web, 22 engine) and the production build passed before the merge. Marc still needs to run the new SQL (Waiting on Marc #0).

- **2026-12-10: saved designs, customer proofs and Orders.** New migration `20261210000000_designs_and_proofs.sql`: `designs` table, design snapshot and static SVG on `artwork_versions`, secret `share_token` on proofs, `create_proof()`, `proof_for_customer()`, `decide_proof()`, approval moves the order on. Design Studio Shop panel, `/orders`, `/orders/[id]`, customer page `/p/<token>`. 14 new tests (database rules in PGlite, proof SVG). Tested end to end in a browser against a local Postgres 16 + PostgREST stand-in for Supabase (`scripts/local-supabase/`, see its README): sign-up, shop, quote, order, save design, proof v1, customer requests changes, proof v2, old link replaced, approval, order "Artwork approved", approved artwork opens with the approval filled in, Virtual Cutter checksum verified; no console errors. Also checked that both pages show a friendly message when the new SQL has not been run.

- **2026-12-10: break and join merged to `main`.** Tests (85 web, 22 engine) and the production build passed before the merge.
- **2026-12-10: break and join paths.** Break here (node editing), Break apart (letter holes stay with their letter), Combine (shapes unchanged), Join ends and Join lines. 8 new tests. Browser-tested: OPEN HOUSE converted and broken into 9 letters, recombined; two pen lines joined then closed; a node broken; the job went to the Virtual Cutter with the checksum verified; no console errors.
- **2026-12-10: outlines and shadows merged to `main`.** Tests (77 web, 22 engine) and the production build passed before the merge.
- **2026-12-10: outlines and shadows.** Design Studio "Outline and shadow" panel: outline or inline at a set distance with round, sharp or clipped corners, full or knocked out; drop and block shadows at any angle with knockout and gap; works on several objects at once; shows the vinyl area added. Uses `clipper-lib`. 10 new tests (areas checked against hand calculations). Browser-tested on text and shapes; a red outline job went to the Virtual Cutter with the checksum verified; no console errors.
- **2026-12-10: Design Studio D2 merged to `main`.** Tests (67 web, 22 engine) and the production build passed before the merge.
- **2026-12-10: Design Studio D2, first half.** Pen tool with curves, node editing (move, handles, smooth/corner, add, delete), convert text and shapes to curves, Shift-click multi-select and group move, Weld / Cut out / Overlap with `polygon-clipping`. Path objects export to production jobs. 13 new tests. Browser-tested (draw, edit nodes, weld, convert, undo, Virtual Cutter checksum verified, no console errors); an exported job with welded and converted shapes ran on the engine's fake plotter (14 paths, 174 in cut).
- **2026-12-10: Quotes and Design Studio D1 merged to `main`.** Tests (54 web, 22 engine) and the production build passed before the merge.
- **2026-12-10: Design Studio D1 and two plans.** The canvas is now real-size SVG with inch rulers, grid, snap, center guides, resize and rotate handles, inch fields, align, arrange, lock, undo/redo (100 steps), keyboard shortcuts, more vinyl colors, sign blank colors, vinyl-by-color sizes and autosave. 12 new tests; browser-tested (drag, resize, undo, nudge, align, rotate, reload restore, hand-off to the Virtual Cutter with checksum verified, no console errors). New plans: `design-studio-plan.md` (phases D1–D6) and `raspberry-pi-plotter.md`, plus the read-only GS-24 probe script `engine/tools/pi-probe.sh`.
- **2026-12-10: Quotes on live data.** Quotes list and builder, starter catalog, accept-to-order with deposit. 11 new tests. Browser-tested without Supabase (sample data, login redirects, 404 for bad IDs); the live builder has not been tried against the real project yet.
- **2026-12-10: login merged to `main`.** Supabase values set in Vercel (Production). Tests (31 web, 22 engine) and build passed before the merge.
- **2026-12-10: schema applied.** Marc ran the migration and seed in the SQL Editor of `ebtfpimmkbcqjeyjjygj`.
- **2026-12-10: login and live Customers page.** Supabase Auth with server actions, confirmation and sign-out routes, session proxy (Next.js 16 `proxy.js`), create-your-shop, customer list/search/add/status. Falls back to fictional sample data when Supabase is not configured. 7 new tests; browser-tested in both modes.
- **2026-12-10: merged to `main`.** All work through the database schema is on `main`; tests (24 web, 22 engine) and the production build passed before the merge.
- **2026-12-10: Supabase project chosen** (`ebtfpimmkbcqjeyjjygj`). Not reachable from Claude's session yet, so the schema is not applied. Added `apps/web/.env.example`.
- **2026-12-09: database schema.** Supabase migration for MVP 1 with RLS, `accept_quote()`, proof and production guards, and an audit log. Demo seed catalog. 10 database tests run in PGlite. Not yet applied to a project.
- **2026-12-09: Design Studio production export.** Text outlined with opentype.js and bundled OFL fonts (Archivo Black, Arimo, Anton, Gelasio replace Arial Black, Arial, Impact, Georgia). Per-color cut SVG, SHA-256, approval capture, hand-off to the Virtual Cutter (now with checksum check and curve support). Browser-tested end to end. Engine accepts the schema's `local_path` source kind.
- **2026-12-09: engine v0.3.** State transitions, SVG motion planner, `inspect`, `machines`, `approve`, fake plotter `run` with pause/resume/cancel. Sample job orientation set to `auto` (24-inch art plus weed border does not fit a 24-inch roll as designed).
- **2026-12-09: quick fixes.** Removed the duplicate layout (navigation now renders), pinned dependencies, `npm ci` on Vercel, engine verifies the artwork SHA-256.
- **2026-12-09: progress tracking started.** Reviewed the repo against both planning docs.
