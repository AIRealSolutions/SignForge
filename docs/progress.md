# SignForge Progress

Last reviewed: 2026-12-09 (quick fixes applied)

This file tracks what is actually in the repository against the two planning documents:

- [`product-requirements.md`](product-requirements.md): product vision and MVP 1–5
- [`production-engine-roadmap.md`](production-engine-roadmap.md): Linux production engine, Milestones 1–10

Status key: ✅ done · 🟡 partial / UI mock only · ⬜ not started

## Snapshot

| Area | Status | Notes |
| --- | --- | --- |
| Web app shell (Next.js App Router) | 🟡 | Builds cleanly (`next build`, 8 static routes), and the site navigation renders. Dependencies are pinned with a committed lockfile. Plain JavaScript and CSS, no TypeScript, Tailwind or shadcn/ui yet. |
| Data layer (Supabase) | ⬜ | No Supabase project, migrations, auth or RLS. Every page uses hard-coded sample data. |
| Design Studio | 🟡 | Working client-side editor: SVG export, localStorage drafts. No production-job export yet. |
| Template library | 🟡 | Six static template cards. Templates do not load into the editor yet. |
| Production contract v0.1 | ✅ | JSON Schema plus a sample job. |
| Virtual cutter (web) | ✅ | Parses the job's SVG, builds a motion plan and animates playback. |
| Linux engine CLI v0.2 | ✅ | Rust CLI with a SQLite queue and state history. Verifies the artwork SHA-256. 4 unit tests. |
| Fake plotter adapter | ⬜ | Next engine milestone. |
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

1. The root `package.json` uses npm workspaces (and Vercel installs with `npm ci`), while `pnpm-workspace.yaml` and `turbo.json` are also present and unused. Pick one toolchain; the requirements doc says pnpm.
2. The lint, typecheck and test scripts are placeholders. No Vitest or Playwright yet.
3. Real contact details (name, email, phone) are hard-coded in sample data. Move them to seed data or the database before any public deployment.

Fixed on 2026-12-09:

- Deleted the duplicate `layout.jsx`. The site navigation now renders on every page.
- Pinned every dependency to an exact version and committed `package-lock.json`.
- (Correction: the Inventory nav link does work; `/dashboard` has an `#inventory` section.)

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
| 1. Production contract | 🟡 | Schema and sample are done, and the engine imports jobs without the web app. Still open: the Design Studio cannot export a production job, and nothing runs full JSON Schema validation (the engine uses hand-written checks). |
| 2. Virtual cutter | ✅ | Implemented in the web app (`/production/virtual-cutter`). The engine `simulate` command gives a simpler summary: element count, material length and run-time estimate. |
| 3. Linux CLI | ✅ | Commands: `status`, `import`, `queue`, `validate`, `simulate`, `set-state`, `history`, plus `--data-dir`. The planned `inspect` and `machines` are not implemented, and `validate` works on an imported job ID rather than a file. |
| 4. Local queue (SQLite) | ✅ | WAL-mode SQLite with `jobs`, `job_history`, `machines`, `materials` and `settings`. The state names differ from the roadmap (see below). |
| 5. Fake plotter adapter | ⬜ | **Next up.** |
| 6. Roland communication investigation | ⬜ | Needs the physical GS-24 |
| 7. Roland GS-24 adapter | ⬜ | |
| 8. Local web dashboard | ⬜ | |
| 9. Cloud connection | ⬜ | |
| 10. Appliance packaging | ⬜ | |

Implemented engine states: `imported, validated, queued, ready, simulating, operator_approved, running, paused, completed, failed, canceled`. The roadmap has been updated to match.

### Engine gaps found in review

- `set-state` accepts any transition, for example `imported` → `completed`. Add a transition table before any physical adapter exists.
- Test coverage is minimal: 4 unit tests covering validation and the checksum.

Fixed on 2026-12-09:

- The artwork SHA-256 is now verified at `import`, `validate` and `simulate`. A job whose artwork changed after approval is rejected. The sample job now carries its real digest instead of an all-zero placeholder.
- `engine/target/` is in `.gitignore`, and `Cargo.lock` is committed.

## Recommended next steps (in order)

1. ~~Quick fixes~~ (done 2026-12-09).
2. Engine safety: enforce allowed state transitions and expand `cargo test` coverage. (Checksum verification is done.)
3. Fake plotter adapter (engine Milestone 5), which completes Production Engine v0.1.
4. Design Studio "Export production job" that produces a v0.1 JSON file with the SHA-256 (closes Milestone 1).
5. Supabase foundation: project, migrations for organizations, users, customers, products, quotes, orders, artwork and jobs, Auth, and RLS. Then replace the static CRM and quote data.
6. Connect the MVP 1 vertical workflow end to end, then proofs and approval, then the Kanban board.
