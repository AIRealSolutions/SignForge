// Shared PGlite setup: Supabase's auth schema and roles stubbed, then every
// migration and the seed applied in order.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const here = path.dirname(fileURLToPath(import.meta.url));
const supabaseDir = path.resolve(here, "../../../../supabase");

export async function openDatabase(userIds) {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant usage on schema public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `);
  await db.exec(fs.readFileSync(path.resolve(supabaseDir, "../scripts/local-supabase/storage-stub.sql"), "utf8"));
  for (const id of userIds) await db.query("insert into auth.users (id) values ($1)", [id]);
  const migrations = fs.readdirSync(path.join(supabaseDir, "migrations")).filter((f) => f.endsWith(".sql")).sort();
  for (const file of migrations) await db.exec(fs.readFileSync(path.join(supabaseDir, "migrations", file), "utf8"));
  await db.exec(fs.readFileSync(path.join(supabaseDir, "seed.sql"), "utf8"));

  const helpers = {
    db,
    one: async (sql, params) => (await db.query(sql, params)).rows[0],
    all: async (sql, params) => (await db.query(sql, params)).rows,
    async as(userId, fn) {
      await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
      try {
        return await fn();
      } finally {
        await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
      }
    },
    async asAnon(fn) {
      await db.exec("set role anon; select set_config('request.jwt.claim.sub', '', false);");
      try {
        return await fn();
      } finally {
        await db.exec("reset role");
      }
    },
  };
  return helpers;
}
