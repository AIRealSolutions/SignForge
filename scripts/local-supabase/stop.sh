#!/usr/bin/env bash
# Stops the local Supabase stand-in. Add --wipe to delete its database.
pkill -f "scripts/local-supabase/gateway.mjs" || true
pkill -f "scripts/local-supabase/.bin/postgrest" || true
su postgres -s /bin/bash -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/lib/postgresql/signforge-local stop" >/dev/null 2>&1 || true
if [ "${1:-}" = "--wipe" ]; then rm -rf /var/lib/postgresql/signforge-local /var/lib/postgresql/signforge-local.log "$(dirname "$0")/.files"; fi
