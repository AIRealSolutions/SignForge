# SignForge Progress

Last updated: 2026-12-09

This file tracks what is actually in the repository against the two planning documents:

- [`product-requirements.md`](product-requirements.md): product vision and MVP 1–5
- [`production-engine-roadmap.md`](production-engine-roadmap.md): Linux production engine, Milestones 1–10

Status key: ✅ done · 🟡 partial / UI mock only · ⬜ not started

## For the schedule agent

**Current focus:** Design Studio "Export production job" (closes engine Milestone 1), then the Supabase foundation for MVP 1.

**Waiting on Marc** (things only Marc can do, most urgent first):

| # | Task | Where | Time | Unblocks |
| --- | --- | --- | --- | --- |
| 1 | Review and merge branch `claude/plan-progress-review-r4t5lx` into `main` on GitHub | Computer | 10 min | Vercel deploys the nav fix, pinned dependencies and the new engine |
| 2 | After the merge, open the live Vercel site and check that the top navigation shows and every page loads | Computer or phone | 5 min | Confirms the `npm ci` install change works on Vercel |
| 3 | Decide: keep npm (current, working) or switch to pnpm (what the requirements doc says) | Anywhere | 2 min | Toolchain cleanup |

Nothing is blocked on Marc for the build itself yet. The next steps below can continue without him until the Supabase step.

## Snapshot

| Area | Status | Notes |
| --- | --- | --- |
| Web app shell (Next.js App Router) | 🟡 | Builds cleanly (8 static routes), and the site navigation renders. Dependencies are pinned with a committed lockfile. Plain JavaScript and CSS, no TypeScript, Tailwind or shadcn/ui yet. |
| Data layer (Supabase) | ⬜ | No Supabase project, migrations, auth or RLS. Every page uses hard-coded sample data. |
| Design Studio | 🟡 | Working client-side editor: SVG export, localStorage drafts. No production-job export yet. |
| Template library | 🟡 | Six static template cards. Templates do not load into the editor yet. |
| Production contract v0.1 | ✅ | JSON Schema plus a sample job with a real artwork checksum. |
| Virtual cutter (web) | ✅ | Parses the job's SVG, builds a motion plan and animates playback. |
| Linux engine v0.3 | ✅ | Rust CLI: SQLite queue, enforced state transitions, SHA-256 check, SVG motion planner, operator approval, fake plotter with pause/resume/cancel. 22 unit tests. |
| Roland GS-24 | ⬜ | Not investigated on hardware yet. |
| Deployment | 🟡 | `vercel.json` installs with `npm ci` from the root lockfile and builds `apps/web`. No environment variables or domain configured in the repo. |

## Web application: `apps/web`

| Route | What exists |
| --- | --- |
| `/` | Landing page with module cards and Design Studio links |
| `/dashboard` | Stat cards, job table and pipeline counts (static sample data) |
| `/customers` | CRM table of three sample customers (static) |
| `/quotes` | Quote builder layout with sample line items and recent quotes (static, form not wired up) |
| `/design` | Interactive editor: 18×24, 6×24 and 24×36 sizes, text and shapes, drag, layers, visibility, mirror, safe area, zoom, save/load draft (localStorage), export SVG |
| `/design/templates` | Phase 1 template library (static cards) |
| `/production/virtual-cutter` | Loads or pastes a v0.1 production job, parses the SVG paths, computes cut and travel distance, blade lifts, run time and fit warnings, and plays the plan back |

### Known issues

1. The root `package.json` uses npm workspaces (and Vercel installs with `npm ci`), while `pnpm-workspace.yaml` and `turbo.json` are also present and unused. Pick one toolchain (see Waiting on Marc #3).
2. The web lint, typecheck and test scripts are placeholders. No Vitest or Playwright yet.
3. Real contact details (name, email, phone) are hard-coded in sample data. Move them to seed data or the database before any public deployment.
4. The web virtual cutter understands fewer SVG features than the engine (no curves, circles or multiple subpaths in one path), so its estimates can differ from `signforge-engine simulate`.

## MVP 1 checklist: vinyl and real-estate workflow

| # | Requirement | Status |
| --- | --- | --- |
| 1 | Authentication and multi-tenant organizations | ⬜ |
| 2 | Customer CRM | 🟡 UI mock |
| 3 | Real-estate sign product catalog | 🟡 Sizes in editor and templates only |
| 4 | Quote creation and acceptance | 🟡 UI mock |
| 5 | Order conversion | ⬜ |
| 6 | Artwork upload and versioning | ⬜ (design export only) |
| 7 | Proof comments and approval | ⬜ |
| 8 | Deposit-ready payment architecture | ⬜ |
| 9 | Production Kanban board | 🟡 Pipeline counts on dashboard, no board |
| 10 | Vinyl and sign-blank inventory | ⬜ |
| 11 | SVG and PDF production export | 🟡 SVG done, PDF not started |
| 12 | Audit logging and role-based access | ⬜ (engine has local job history only) |

The end-to-end workflow (customer → quote → accept → order → artwork → proof → production) has not been connected yet. It is blocked on the data layer.

MVP 2–5 (cutter bridge, apparel, sublimation, storefront/SaaS) have not started. A Phase 1 apparel template card is the only exception.

## Production engine roadmap

| Milestone | Status | Notes |
| --- | --- | --- |
| 1. Production contract | 🟡 | Schema and sample are done, and the engine imports jobs without the web app. Still open: Design Studio export (in progress) and full JSON Schema validation (the engine uses hand-written checks). |
| 2. Virtual cutter | ✅ | Web preview plus the engine motion planner (`engine/src/motion.rs`). |
| 3. Linux CLI | ✅ | All planned commands, including `inspect` and `machines`, plus `approve`, `run`, `pause`, `resume`, `cancel`. |
| 4. Local queue (SQLite) | ✅ | WAL-mode SQLite with history. Allowed transitions are enforced, and re-import is refused once a job is approved. |
| 5. Fake plotter adapter | ✅ | `run` writes `MOVE / BLADE_DOWN / CUT / BLADE_UP` logs and supports pause, resume and cancel. |
| 6. Roland communication investigation | ⬜ | **Needs Marc at the GS-24.** Not scheduled yet; the cloud workflow comes first. |
| 7. Roland GS-24 adapter | ⬜ | After 6 |
| 8. Local web dashboard | ⬜ | |
| 9. Cloud connection | ⬜ | Needs Supabase |
| 10. Appliance packaging | ⬜ | |

**Production Engine v0.1 target is reached:** import, validate, preview, queue, and run through a fake adapter.

### Engine known limits

- Unsupported SVG features (transforms, arcs, `<use>`) are rejected rather than converted. The Design Studio export must avoid them.
- The motion plan does not yet apply blade-offset compensation or overcut. Those depend on how the GS-24 handles them itself (Milestone 6).
- No JSON Schema validation yet. The engine's checks are hand-written.

## Next steps (in order)

1. **Design Studio "Export production job"** (in progress). Build a v0.1 job with the SHA-256 in the browser and hand it to the virtual cutter. This closes Milestone 1.
2. **Supabase foundation.** Write migrations for organizations, members, customers, products, quotes, orders, artwork versions and production jobs, with RLS. Needs Marc to pick or create the Supabase project before anything is applied.
3. Replace the static CRM and quote pages with Supabase data, then connect the MVP 1 workflow end to end.
4. Proofs and approval, then the production Kanban board.
5. Roland GS-24 investigation (Milestone 6) when Marc has time at the cutter.

## Build log

- **2026-12-09: engine v0.3.** Enforced state transitions, SVG motion planner (curves, circles, subpaths, mirror, orientation, copies, weed border, passes), `inspect`, `machines`, `approve`, fake plotter `run` with pause/resume/cancel. Sample job orientation set to `auto` because the 24-inch-wide artwork plus a weed border does not fit a 24-inch roll as designed. 22 tests.
- **2026-12-09: quick fixes.** Removed the duplicate `layout.jsx` (navigation now renders), pinned dependencies with a lockfile, `npm ci` on Vercel, engine verifies the artwork SHA-256, sample job got its real digest.
- **2026-12-09: progress tracking started.** Reviewed the repo against both planning docs.
