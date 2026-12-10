#!/usr/bin/env bash
# Local stand-in for Supabase, for end-to-end tests only (not for production).
# Real Postgres 16 + PostgREST + a tiny mock of Supabase Auth (gateway.mjs).
# Needs: PostgreSQL 16 binaries in /usr/lib/postgresql/16/bin and a "postgres"
# system user (run as root), Node 20+, and internet access once to fetch PostgREST.
#
#   bash scripts/local-supabase/start.sh      # prints the two env vars to use
#   bash scripts/local-supabase/stop.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
data=/var/lib/postgresql/signforge-local
bin=/usr/lib/postgresql/16/bin
mkdir -p "$here/.bin"
if [ ! -x "$here/.bin/postgrest" ]; then
  curl -sSL https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz | tar xJ -C "$here/.bin"
fi
if [ ! -d "$data" ]; then
  su postgres -s /bin/bash -c "$bin/initdb -D $data -A trust -U postgres >/dev/null"
  fresh=1
fi
su postgres -s /bin/bash -c "$bin/pg_ctl -D $data -o '-p 54329 -k /tmp' -l $data.log start" >/dev/null
sleep 2
psql_run() { psql -h /tmp -p 54329 -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
if [ "${fresh:-0}" = 1 ]; then
  psql_run -f "$here/stub.sql"
  psql_run -f "$here/storage-stub.sql"
  for f in "$repo"/supabase/migrations/*.sql; do psql_run -f "$f"; done
  psql_run -f "$repo/supabase/seed.sql"
fi
cat > "$here/.bin/pgrst.conf" <<CONF
db-uri = "postgres://authenticator@localhost:54329/postgres"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "signforge-local-test-secret-0123456789abcdef"
server-port = 54330
CONF
nohup "$here/.bin/postgrest" "$here/.bin/pgrst.conf" > "$here/.bin/postgrest.log" 2>&1 &
nohup node "$here/gateway.mjs" > "$here/.bin/gateway.log" 2>&1 &
sleep 1
anon=$(node --input-type=module -e "import { sign } from '$here/gateway.mjs'; console.log(sign({ role: 'anon', iat: 1700000000, exp: 2000000000 })); process.exit(0)" 2>/dev/null || true)
echo "NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321"
echo "NEXT_PUBLIC_SUPABASE_ANON_KEY=$anon"
