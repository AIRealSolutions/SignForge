// Local stand-in for Supabase's API gateway, for testing only:
// /rest/v1 -> PostgREST, /auth/v1 -> a minimal in-memory email/password auth,
// /storage/v1 -> a minimal Storage: raw-body uploads, signed links. Each storage
// request runs as the caller's database role, so the real RLS policies apply.
import http from "node:http";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";

const SECRET = "signforge-local-test-secret-0123456789abcdef";
const users = new Map(); // email -> { id, email, password }
const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
export function sign(payload) {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(payload);
  const sig = crypto.createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
function verify(token) {
  const [h, b, s] = (token || "").split(".");
  if (!s) return null;
  const expected = crypto.createHmac("sha256", SECRET).update(`${h}.${b}`).digest("base64url");
  if (expected !== s) return null;
  const payload = JSON.parse(Buffer.from(b, "base64url").toString());
  return payload.exp && payload.exp < Date.now() / 1000 ? null : payload;
}
const userJson = (u) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, email_confirmed_at: new Date().toISOString(), app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {}, identities: [], created_at: new Date().toISOString() });
function session(u) {
  const now = Math.floor(Date.now() / 1000);
  const access = sign({ sub: u.id, email: u.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600, session_id: crypto.randomUUID() });
  return { access_token: access, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: `r-${u.id}`, user: userJson(u) };
}
const send = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
const readBody = (req) => new Promise((resolve) => { const chunks = []; req.on("data", (c) => chunks.push(c)); req.on("end", () => resolve(Buffer.concat(chunks))); });

const FILES = path.join(path.dirname(fileURLToPath(import.meta.url)), ".files");

/** Runs SQL as the caller (anon or a signed-in user). Variables are passed safely as psql vars. */
function sqlAs(claims, sql, vars = {}) {
  const role = claims?.role === "authenticated" ? "authenticated" : "anon";
  const args = ["-h", "/tmp", "-p", "54329", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-qtA"];
  for (const [key, value] of Object.entries({ ...vars, claims: JSON.stringify(claims || { role: "anon" }) })) args.push("-v", `${key}=${value}`);
  const script = `begin;\nset local role ${role};\nselect set_config('request.jwt.claims', :'claims', true);\n${sql}\ncommit;\n`;
  return execFileSync("psql", args, { input: script, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}
const claimsOf = (req) => verify((req.headers.authorization || "").replace(/^Bearer /, ""));
const sendRaw = (res, code, type, buffer) => { res.writeHead(code, { "content-type": type, "content-length": buffer.length }); res.end(buffer); };

function storage(req, res, url, raw) {
  const rest = decodeURIComponent(url.pathname.slice("/storage/v1/object/".length));
  const claims = claimsOf(req);
  try {
    if (req.method === "POST" && rest.startsWith("sign/")) {
      const [bucket, ...parts] = rest.slice(5).split("/");
      const body = raw.length ? JSON.parse(raw.toString()) : {};
      const exp = Math.floor(Date.now() / 1000) + Number(body.expiresIn || 60);
      const signOne = (name) => {
        const visible = sqlAs(claims, "select count(*) from storage.objects where bucket_id = :'bucket' and name = :'name';", { bucket, name });
        if (!visible.endsWith("1")) return null;
        return `/object/sign/${bucket}/${name}?token=${sign({ url: `${bucket}/${name}`, exp })}`;
      };
      if (parts.length) {
        const signed = signOne(parts.join("/"));
        return signed ? send(res, 200, { signedURL: signed }) : send(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
      }
      return send(res, 200, (body.paths || []).map((name) => { const signed = signOne(name); return { path: name, signedURL: signed, error: signed ? null : "Either the object does not exist or you do not have access to it" }; }));
    }
    if (req.method === "GET" && rest.startsWith("sign/")) {
      const key = rest.slice(5);
      const token = verify(url.searchParams.get("token"));
      if (!token || token.url !== key) return send(res, 400, { statusCode: "400", error: "InvalidJWT", message: "invalid signature" });
      const type = execFileSync("psql", ["-h", "/tmp", "-p", "54329", "-U", "postgres", "-qtA", "-v", `bucket=${key.split("/")[0]}`, "-v", `name=${key.split("/").slice(1).join("/")}`], { input: "select metadata->>'mimetype' from storage.objects where bucket_id = :'bucket' and name = :'name';", encoding: "utf8" }).trim();
      const download = url.searchParams.get("download");
      if (download !== null) res.setHeader("content-disposition", `attachment; filename="${(download || key.split("/").pop()).replace(/["\\\r\n]/g, "")}"`);
      return sendRaw(res, 200, type || "application/octet-stream", fs.readFileSync(path.join(FILES, key)));
    }
    if (req.method === "GET" && rest.startsWith("public/")) {
      // Public buckets (shop logos): anyone may read.
      const [bucket, ...parts] = rest.slice(7).split("/");
      const name = parts.join("/");
      const row = execFileSync("psql", ["-h", "/tmp", "-p", "54329", "-U", "postgres", "-qtA", "-v", `bucket=${bucket}`, "-v", `name=${name}`], { input: "select o.metadata->>'mimetype' from storage.objects o join storage.buckets b on b.id = o.bucket_id where b.public and o.bucket_id = :'bucket' and o.name = :'name';", encoding: "utf8" }).trim();
      if (!row) return send(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
      return sendRaw(res, 200, row, fs.readFileSync(path.join(FILES, bucket, name)));
    }
    if (req.method === "DELETE") {
      // remove(): deletes the objects the caller may delete (RLS).
      const bucket = rest.split("/")[0];
      const body = raw.length ? JSON.parse(raw.toString()) : {};
      const removed = [];
      for (const name of body.prefixes || []) {
        const out = sqlAs(claims, "delete from storage.objects where bucket_id = :'bucket' and name = :'name' returning 'gone';", { bucket, name });
        if (out.includes("gone")) { removed.push({ name, bucket_id: bucket }); fs.rmSync(path.join(FILES, bucket, name), { force: true }); }
      }
      return send(res, 200, removed);
    }
    if (req.method === "GET" && !rest.startsWith("public/")) {
      // download() (GET object/<bucket>/<path>, or object/authenticated/…): the
      // caller must be allowed to read the object (RLS select).
      const [bucket, ...parts] = rest.replace(/^authenticated\//, "").split("/");
      const name = parts.join("/");
      const type = sqlAs(claims, "select 'type:' || (metadata->>'mimetype') from storage.objects where bucket_id = :'bucket' and name = :'name';", { bucket, name }).split("\n").find((line) => line.startsWith("type:"))?.slice(5);
      if (!type) return send(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
      return sendRaw(res, 200, type, fs.readFileSync(path.join(FILES, bucket, name)));
    }
    if (req.method === "POST") {
      const [bucket, ...parts] = rest.split("/");
      const name = parts.join("/");
      const type = String(req.headers["content-type"] || "application/octet-stream").split(";")[0];
      const limits = execFileSync("psql", ["-h", "/tmp", "-p", "54329", "-U", "postgres", "-qtA", "-v", `bucket=${bucket}`], { input: "select coalesce(file_size_limit, 0) || '|' || coalesce(array_to_string(allowed_mime_types, ','), '') from storage.buckets where id = :'bucket';", encoding: "utf8" }).trim();
      if (!limits) return send(res, 400, { statusCode: "404", error: "Bucket not found", message: "Bucket not found" });
      const [maxSize, types] = limits.split("|");
      if (Number(maxSize) && raw.length > Number(maxSize)) return send(res, 413, { statusCode: "413", error: "Payload too large", message: "The object exceeded the maximum allowed size" });
      if (types && !types.split(",").includes(type)) return send(res, 400, { statusCode: "415", error: "invalid_mime_type", message: `mime type ${type} is not supported` });
      const metadata = JSON.stringify({ size: raw.length, mimetype: type });
      sqlAs(claims, "insert into storage.objects (bucket_id, name, owner, metadata) values (:'bucket', :'name', auth.uid(), :'metadata'::jsonb);", { bucket, name, metadata });
      fs.mkdirSync(path.dirname(path.join(FILES, bucket, name)), { recursive: true });
      fs.writeFileSync(path.join(FILES, bucket, name), raw);
      return send(res, 200, { Id: crypto.randomUUID(), Key: `${bucket}/${name}` });
    }
  } catch (error) {
    const message = String(error.stderr || error.message);
    if (/row-level security|violates/.test(message)) return send(res, 400, { statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" });
    if (/duplicate key/.test(message)) return send(res, 400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
    return send(res, 500, { statusCode: "500", error: "internal", message });
  }
  return send(res, 404, { msg: `not mocked: ${req.method} ${url.pathname}` });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  // Browsers upload files straight to storage, so allow cross-origin calls like Supabase does.
  res.setHeader("access-control-allow-origin", req.headers.origin || "*");
  res.setHeader("access-control-allow-headers", req.headers["access-control-request-headers"] || "*");
  res.setHeader("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("access-control-expose-headers", "content-range, x-supabase-api-version");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const raw = await readBody(req);
  if (url.pathname.startsWith("/rest/v1")) {
    const headers = { ...req.headers, host: "localhost:54330" };
    delete headers["content-length"];
    const upstream = await fetch(`http://localhost:54330${url.pathname.slice(8) || "/"}${url.search}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : raw });
    const out = Buffer.from(await upstream.arrayBuffer());
    const h = Object.fromEntries(upstream.headers);
    delete h["content-encoding"]; delete h["transfer-encoding"]; h["content-length"] = out.length;
    res.writeHead(upstream.status, h);
    return res.end(out);
  }
  if (url.pathname.startsWith("/storage/v1/object/")) return storage(req, res, url, raw);
  const json = raw.length ? JSON.parse(raw.toString()) : {};
  if (url.pathname === "/auth/v1/signup") {
    if (users.has(json.email)) return send(res, 422, { code: 422, error_code: "user_already_exists", msg: "User already registered" });
    const u = { id: crypto.randomUUID(), email: json.email, password: json.password };
    execFileSync("psql", ["-h", "/tmp", "-p", "54329", "-U", "postgres", "-qc", `insert into auth.users (id, email) values ('${u.id}', '${u.email.replace(/'/g, "")}')`]);
    users.set(u.email, u);
    return send(res, 200, session(u));
  }
  if (url.pathname === "/auth/v1/token") {
    if (url.searchParams.get("grant_type") === "password") {
      const u = users.get(json.email);
      if (!u || u.password !== json.password) return send(res, 400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
      return send(res, 200, session(u));
    }
    const u = [...users.values()].find((x) => `r-${x.id}` === json.refresh_token);
    return u ? send(res, 200, session(u)) : send(res, 400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
  }
  if (url.pathname === "/auth/v1/user") {
    const claims = verify((req.headers.authorization || "").replace(/^Bearer /, ""));
    const u = claims && [...users.values()].find((x) => x.id === claims.sub);
    return u ? send(res, 200, userJson(u)) : send(res, 401, { code: 401, error_code: "bad_jwt", msg: "invalid JWT" });
  }
  if (url.pathname === "/auth/v1/logout") return send(res, 204);
  if (url.pathname.endsWith("/jwks.json")) return send(res, 200, { keys: [] });
  send(res, 404, { msg: `not mocked: ${req.method} ${url.pathname}` });
});

// Listen only when run directly, so start.sh can import sign() to make the anon key.
if (process.argv[1] === fileURLToPath(import.meta.url)) server.listen(54321, () => console.log("gateway on 54321"));
