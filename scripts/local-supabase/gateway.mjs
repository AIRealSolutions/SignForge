// Local stand-in for Supabase's API gateway, for testing only:
// /rest/v1 -> PostgREST, /auth/v1 -> a minimal in-memory email/password auth.
import http from "node:http";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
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
