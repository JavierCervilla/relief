/**
 * The adversarial pass's desk for the browser journeys of RELE-41: the BUILT desk (`npm run build`) and the
 * BUILT web (`npm --prefix web run build`) on a throwaway store, with a stand-in issuer whose token the
 * desk takes for a person who IS on its list. `scripts/demo-desk.mjs` never signs anyone in, so the
 * end of a sign-in that works was never seen in a browser; this desk lets a journey reach it.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const load = (path) => import(join(ROOT, "dist", path));
const LISTED_TOKEN = "listed-person-token";
const SUB = "user_01LISTED";

/** Playwright's library: `PLAYWRIGHT_CORE` (a path to its `index.mjs`), else the package. */
export async function chromium() {
  const where = process.env.PLAYWRIGHT_CORE ?? "playwright-core";
  return (await import(where)).chromium;
}

function listen(server, port) {
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server.address().port)));
}

/** The stand-in issuer: metadata, an «authorize» page with one link back, and the listed person's token. */
function standInIssuer(origin, issuerUrl) {
  const answer = (res, status, type, body) => {
    res.writeHead(status, { "Content-Type": type, "Access-Control-Allow-Origin": origin() });
    res.end(body);
  };
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", issuerUrl());
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      const meta = { authorization_endpoint: `${issuerUrl()}/authorize`, token_endpoint: `${issuerUrl()}/token` };
      return answer(res, 200, "application/json", JSON.stringify(meta));
    }
    if (url.pathname === "/token") return answer(res, 200, "application/json", JSON.stringify({ access_token: LISTED_TOKEN }));
    if (url.pathname !== "/authorize") return answer(res, 404, "text/plain", "no");
    const back = new URL(url.searchParams.get("redirect_uri") ?? origin());
    back.searchParams.set("code", "code-1");
    back.searchParams.set("state", url.searchParams.get("state") ?? "");
    const link = back.href.replaceAll('"', "&quot;");
    return answer(res, 200, "text/html; charset=utf-8", `<!doctype html><a id="back" href="${link}">Back to the desk</a>`);
  });
}

/** Starts the desk and its issuer; resolves to `{ origin, close }`. `proposed`: the units to seed (RELE-44). */
export async function startSigninDesk({ proposed = [12] } = {}) {
  const { SqliteDeskStore } = await load("desk/store/sqlite-store.js");
  const { SqliteTokenStore } = await load("desk/store/token-store.js");
  const { SqliteSessionStore } = await load("desk/store/session-store.js");
  const { createDeskHttpServer } = await load("http/server.js");
  const { loadJoin } = await load("http/join.js");
  const dir = mkdtempSync(join(tmpdir(), "relevo-adv-signin-"));
  const db = join(dir, "desk.db");
  const clock = () => new Date();
  const example = JSON.parse(readFileSync(join(ROOT, "docs/contracts/examples/Unit.approved.json"), "utf8"));
  const store = new SqliteDeskStore({ path: db, clock });
  for (const n of proposed) {
    const id = `U-relief-${String(n).padStart(4, "0")}`;
    store.seed({ ...structuredClone(example), id, unit_branch: `relevo/units/${id}`, state: "proposed", approval: null });
  }
  let origin = "";
  let issuer = "";
  const issuerServer = standInIssuer(() => origin, () => issuer);
  issuer = `http://127.0.0.1:${await listen(issuerServer, 0)}`;
  const verifier = { verify: async (t) => (t === LISTED_TOKEN ? { ok: true, sub: SUB, issuedAt: null } : { ok: false, why: "stand-in" }) };
  const sessions = new SqliteSessionStore({ path: db, clock });
  const login = { verifier, sessions, people: new Map([[SUB, "ada"]]), webOrigin: "", client: { issuer, clientId: "client_adv", resource: "" } };
  const deps = { store, tokens: new SqliteTokenStore({ path: db, clock }), join: loadJoin(join(ROOT, "JOIN.md")), clock, login, web: { dir: join(ROOT, "web", "dist") } };
  const desk = createDeskHttpServer(deps);
  origin = `http://localhost:${await listen(desk, 0)}`;
  login.webOrigin = origin;
  login.client.resource = origin;
  const close = async () => {
    await new Promise((done) => desk.close(done));
    await new Promise((done) => issuerServer.close(done));
    rmSync(dir, { recursive: true, force: true });
  };
  return { origin, close };
}

/** Signs the page in through the web's own «Sign in», starting at `start`; leaves the page where the web put it. */
export async function signInThroughTheWeb(page, origin, start) {
  await page.goto(`${origin}${start}`);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.waitForURL(/127\.0\.0\.1/);
  await page.click("#back");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1000);
}
