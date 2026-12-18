# Local Supabase stand-in (testing only)

Runs the real SignForge migrations on real Postgres 16 with PostgREST, plus
`gateway.mjs`, a tiny in-memory mock of Supabase Auth (email and password,
no email confirmation). It lets the whole app, including login, quotes,
orders, designs and customer proofs, be tested in a browser without a cloud
project. Never use it for real data.

```bash
bash scripts/local-supabase/start.sh          # prints the env vars
cd apps/web
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=<printed key> npx next build
NEXT_PUBLIC_SUPABASE_URL=... NEXT_PUBLIC_SUPABASE_ANON_KEY=... npx next start -p 3124
node scripts/local-supabase/proof-flow.e2e.cjs   # Playwright: sign-up through approved cut job
node scripts/local-supabase/production.e2e.cjs   # approved proof -> cut jobs -> board -> order Ready (JOB_DIR keeps the job files)
STACK_ENV=/path/to/env node scripts/local-supabase/intake.e2e.cjs   # client onboarding, uploads, receptionist (needs mock-claude.mjs)
bash scripts/local-supabase/stop.sh --wipe
```

`proof-flow.e2e.cjs` covers: sign up, create shop, customer, quote with the
starter catalog, accept to an order, design for the order, proof v1, customer
asks for changes, proof v2 (old link shows "Replaced"), customer approves,
order shows approved, approved artwork opens with the approval filled in,
cut job reaches the Virtual Cutter approved with the checksum verified, and
editing the approved artwork removes the approval.

Storage: `storage-stub.sql` adds a minimal `storage` schema, and `gateway.mjs` serves uploads, signed links and downloads under `/storage/v1/object/` with RLS (files are kept in `.files/`, removed by `stop.sh --wipe`). It allows cross-origin calls so browser uploads work.
