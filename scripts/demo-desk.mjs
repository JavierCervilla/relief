#!/usr/bin/env node
/**
 * A desk with sample data, for developing the web and for the living canvas (RELE-41). It runs the
 * BUILT desk (`npm run build`) on a throwaway store in a temp directory, serves the built web
 * (`web/dist`, `npm --prefix web run build`) on the same origin, and seeds units in every queue the
 * shell counts: three `proposed`, two `needs_review` and two `open`.
 *
 * Person login points at a stand-in issuer on the next port, which serves its metadata, an
 * «authorize» page with one link back, and a token that the demo desk takes for a person who is NOT
 * on its list: every state of «Sign in» can be reached, and none signs anyone in. To see the shell,
 * the script opens a session for `ada-example` (a fictional sample person, never a real one)
 * directly in the store and writes its cookie to `<dir>/session-cookie` (mode 600, never
 * printed): set it as `__Host-relevo_session` for `localhost` in the browser. Never point this
 * at a real store.
 *
 *   node scripts/demo-desk.mjs [--port=8787]
 */

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (path) => import(join(ROOT, "dist", path));

const { SqliteDeskStore } = await load("desk/store/sqlite-store.js");
const { SqliteTokenStore } = await load("desk/store/token-store.js");
const { SqliteSessionStore } = await load("desk/store/session-store.js");
const { createDeskHttpServer } = await load("http/server.js");
const { loadJoin } = await load("http/join.js");
const { resolveWebDir } = await load("http/web.js");

const portArg = process.argv.find((a) => a.startsWith("--port="));
const port = Number(portArg?.slice("--port=".length) ?? 8787);
const origin = `http://localhost:${port}`;
const dir = mkdtempSync(join(tmpdir(), "relevo-demo-"));
const db = join(dir, "desk.db");
const clock = () => new Date();

const example = JSON.parse(readFileSync(join(ROOT, "docs/contracts/examples/Unit.approved.json"), "utf8"));
const store = new SqliteDeskStore({ path: db, clock });
const unit = (n, state) => {
  const id = `U-relief-${String(n).padStart(4, "0")}`;
  const approval = state === "proposed" ? null : example.approval;
  return { ...structuredClone(example), id, unit_branch: `relevo/units/${id}`, state, approval };
};
for (const n of [12, 13, 14]) store.seed(unit(n, "proposed"));
for (const n of [10, 8]) store.seed(unit(n, "needs_review"));
for (const n of [9, 7]) store.seed(unit(n, "open"));

const sessions = new SqliteSessionStore({ path: db, clock });
const SUB = "user_01DEMOPERSON";
const opened = sessions.open(SUB, "ada-example", null);
writeFileSync(join(dir, "session-cookie"), opened.token, { mode: 0o600 });

const issuer = `http://127.0.0.1:${port + 1}`;
const NOT_LISTED = "demo-token-not-listed";
const verifier = {
  verify: async (token) =>
    token === NOT_LISTED ? { ok: true, sub: "user_01NOTLISTED", issuedAt: null } : { ok: false, why: "demo" },
};
const answer = (res, status, type, body) => {
  res.writeHead(status, { "Content-Type": type, "Access-Control-Allow-Origin": origin });
  res.end(body);
};
createServer((req, res) => {
  const url = new URL(req.url ?? "/", issuer);
  if (url.pathname === "/.well-known/oauth-authorization-server") {
    const meta = { authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` };
    return answer(res, 200, "application/json", JSON.stringify(meta));
  }
  if (url.pathname === "/token") return answer(res, 200, "application/json", JSON.stringify({ access_token: NOT_LISTED }));
  if (url.pathname !== "/authorize") return answer(res, 404, "text/plain", "no");
  const back = new URL(url.searchParams.get("redirect_uri") ?? origin);
  back.searchParams.set("code", "demo-code");
  back.searchParams.set("state", url.searchParams.get("state") ?? "");
  const page = `<!doctype html><title>Stand-in issuer</title><p>Stand-in issuer of the demo desk.</p><a href="${back.href.replaceAll('"', "&quot;")}">Come back as someone not on the desk</a>`;
  return answer(res, 200, "text/html; charset=utf-8", page);
}).listen(port + 1, "127.0.0.1");
const login = {
  verifier,
  sessions,
  people: new Map([[SUB, "ada-example"]]),
  webOrigin: origin,
  client: { issuer, clientId: "client_demo", resource: origin },
};
const webDir = resolveWebDir(process.env, join(ROOT, "web", "dist"));
const deps = {
  store,
  tokens: new SqliteTokenStore({ path: db, clock }),
  join: loadJoin(join(ROOT, "JOIN.md")),
  clock,
  login,
  ...(webDir === null ? {} : { web: { dir: webDir } }),
};
const server = createDeskHttpServer(deps);
server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`demo desk on ${origin} (web: ${webDir ?? "not built"})\n`);
  process.stdout.write(`session cookie in ${join(dir, "session-cookie")}\n`);
});
