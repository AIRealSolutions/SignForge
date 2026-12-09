# SignForge database (Supabase)

`migrations/` holds the Postgres schema. `seed.sql` loads a demo shop with a real-estate sign catalog (no real customer data).

## What the schema covers (MVP 1)

| Table | Purpose |
| --- | --- |
| `organizations`, `organization_members` | Multi-tenant shops. Roles: owner, admin, staff. The creator of an organization becomes its owner. |
| `customers` | CRM: contacts, notes, tax status, brand colors |
| `products` | Catalog with sizes, materials, base price, setup fee and turnaround |
| `quotes`, `quote_lines`, `quote_totals` (view) | Quotes with per-line totals, tax and a computed total |
| `orders` | Created by `accept_quote(quote_id, accepted_by, deposit_percent)` with the deposit amount |
| `artwork_versions` | Immutable artwork files with SHA-256 |
| `proofs` | Customer approval. A decision records who and when, and an approval can't be undone. |
| `production_jobs` | The v0.1 production-job document. States match the Linux engine. |
| `audit_log` | Every insert, update and delete on business tables, with the acting user |

## Rules enforced by the database

- Row Level Security: members only see and change their own organization's rows. Anonymous visitors see nothing.
- Only owners and admins manage the team, and only they can delete products or production jobs.
- Cross-organization links are impossible (composite foreign keys).
- Quote lines are locked once a quote is accepted, declined or expired.
- **No production before approval:** a production job needs an approved proof for the same order, and its artwork checksum must match the approved artwork.

## Tests

`npm test` (from the repo root) runs the migration and seed in PGlite, an in-memory Postgres, with a stand-in for Supabase auth. It checks tenant isolation, roles and the whole quote → order → proof → production workflow. See `apps/web/test/database.test.mjs`.

## Applying to a Supabase project

Not applied anywhere yet. A Supabase project for SignForge has to be chosen first (see `docs/progress.md`).

With the Supabase CLI:

```bash
supabase link --project-ref <project-ref>
supabase db push            # applies migrations/
psql "$DATABASE_URL" -f supabase/seed.sql   # optional demo data
```

The web app will then need these Vercel environment variables:

```text
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY   # publishable key
```
