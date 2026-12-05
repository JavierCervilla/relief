/**
 * Adversarial pass on person login and desk sessions (RELE-38). It attacks the README's promise:
 * the cookie authenticates as `human` with the handle of the people list, the token checks (RS256,
 * kid, iss, aud, exp/nbf with 30 s), the JWKS refetch floor, the CSRF rule and the login budgets.
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the desk held.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { SESSION_TTL_MS, SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { createAccessTokenVerifier } from "../../src/http/oauth/access-token.js";
import { REFETCH_MS } from "../../src/http/oauth/jwks.js";
import { AUDIENCE, claims, hs256WithPublicKey, ISSUER, jwks, jwksFetch, JWKS_URL, newIssuer, token } from "./oauth/fixture.js";
import { DeskHttp, JOIN, type CallOptions } from "./helpers.js";

const KEY = newIssuer("k1");
const WEB = "https://relevo.example.test";
const SESSION = "/desk/v1/session";
const COOKIE_RE = /__Host-relevo_session=([A-Za-z0-9_-]{43});/;
const ALICE = "user_01PERSON";

const open: Array<{ desk: DeskHttp; sessions: SqliteSessionStore }> = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const { desk, sessions } of open.splice(0)) {
    await desk.close();
    sessions.close();
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A file the desk keeps between two runs, as `RELEVO_DB` does. */
function dbFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "relevo-session-adv-"));
  dirs.push(dir);
  return join(dir, "desk.db");
}

interface Run {
  desk: DeskHttp;
  fetch: ReturnType<typeof jwksFetch>;
}

/** One run of the desk with login, on `path`, with `people` as RELEVO_PEOPLE, at `startMs`. */
async function deskRun(path: string, people: Map<string, string>, startMs?: number): Promise<Run> {
  const fetch = jwksFetch(() => jwks(KEY));
  let sessions: SqliteSessionStore | undefined;
  const desk = new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    if (startMs !== undefined) d.ms = startMs;
    sessions = new SqliteSessionStore({ path, clock: () => new Date(d.ms) });
    const verifier = createAccessTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, jwksUrl: JWKS_URL, fetch, now: () => d.ms });
    return { verifier, sessions, people, webOrigin: WEB };
  });
  await desk.listen();
  if (sessions === undefined) throw new Error("no session store");
  open.push({ desk, sessions });
  return { desk, fetch };
}

const access = (desk: DeskHttp, extra: Record<string, unknown> = {}) =>
  token(KEY, claims({ exp: desk.ms / 1000 + 600, iat: desk.ms / 1000, ...extra }));

async function login(desk: DeskHttp, extra: Record<string, unknown> = {}): Promise<string> {
  const answer = await desk.call("POST", SESSION, { token: access(desk, extra), agent: false });
  expect(answer.status).toBe(201);
  const cookie = COOKIE_RE.exec(String(answer.headers["set-cookie"]))?.[1];
  if (cookie === undefined) throw new Error("no session cookie");
  return cookie;
}

const withCookie = (cookie: string, options: CallOptions = {}): CallOptions => ({
  agent: false,
  ...options,
  headers: { cookie: `__Host-relevo_session=${cookie}`, ...options.headers },
});

describe("A7 · the people list is the authority of a session", () => {
  // The README: «La lista de personas vive en una variable de entorno, y cambiarla exige reiniciar el
  // desk», and «La cookie autentica como human con el handle de esa lista». An operator who takes a
  // person off the list and restarts expects them out; the store kept their session for 12 h.
  // Fixed in RELE-38 round 2: every session request is checked against the current list.
  it("a person taken off RELEVO_PEOPLE and a restart later no longer authenticates with the old cookie", async () => {
    const path = dbFile();
    const first = await deskRun(path, new Map([[ALICE, "alice"]]));
    const cookie = await login(first.desk);
    const restartAt = first.desk.ms + 60_000;
    await first.desk.close();
    open.splice(0).forEach(({ sessions }) => sessions.close());

    const second = await deskRun(path, new Map([["user_01OTHER", "bob"]]), restartAt);
    // The person's own login is refused now: they are not on the desk.
    const relogin = await second.desk.call("POST", SESSION, { token: access(second.desk), agent: false });
    expect(relogin.status).toBe(403);
    // Their cookie from before the restart must not still speak for them.
    const who = await second.desk.call("GET", SESSION, withCookie(cookie));
    expect(who.status).toBe(401);
    const unit = await second.desk.call("GET", "/desk/v1/units/U-relief-0001", withCookie(cookie));
    expect(unit.status).toBe(401);
  });

  it("a handle the operator moved to another sub stops being the old sub's after a restart", async () => {
    const path = dbFile();
    const first = await deskRun(path, new Map([[ALICE, "alice"]]));
    const cookie = await login(first.desk);
    const restartAt = first.desk.ms + 60_000;
    await first.desk.close();
    open.splice(0).forEach(({ sessions }) => sessions.close());

    // The operator fixes a mistake: «alice» is someone else's sub; the old sub is now «mallory».
    const second = await deskRun(path, new Map([["user_01REALALICE", "alice"], [ALICE, "mallory"]]), restartAt);
    const who = await second.desk.call("GET", SESSION, withCookie(cookie));
    expect(who.status === 401 || who.body.handle === "mallory").toBe(true);
  });

  it("probe: a person still on the list keeps their session across a restart", async () => {
    const path = dbFile();
    const first = await deskRun(path, new Map([[ALICE, "alice"]]));
    const cookie = await login(first.desk);
    const restartAt = first.desk.ms + 60_000;
    await first.desk.close();
    open.splice(0).forEach(({ sessions }) => sessions.close());
    const second = await deskRun(path, new Map([[ALICE, "alice"]]), restartAt);
    const who = await second.desk.call("GET", SESSION, withCookie(cookie));
    expect(who.status).toBe(200);
    expect(who.body.handle).toBe("alice");
  });
});

describe("A2/A3 · token checks at their edges (probes)", () => {
  it("alg none, HS256 with the public key and kid __proto__ are 401", async () => {
    const { desk } = await deskRun(":memory:", new Map([[ALICE, "alice"]]));
    const body = claims({ exp: desk.ms / 1000 + 600 });
    const head = (h: unknown) => Buffer.from(JSON.stringify(h)).toString("base64url");
    const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
    const none = `${head({ alg: "none", kid: "k1" })}.${payload}.`;
    const noneSig = `${head({ alg: "none", kid: "k1" })}.${payload}.AA`;
    const bad = [none, noneSig, hs256WithPublicKey(KEY, body), token(KEY, body, { kid: "__proto__" }), token(KEY, body, { alg: "rs256" })];
    for (const t of bad) {
      const answer = await desk.call("POST", SESSION, { token: t, agent: false });
      expect(answer.status).toBe(401);
    }
  });

  it("exp as a string, exp 31 s past, nbf 31 s ahead are 401; 29 s either way and aud as an array log in", async () => {
    const { desk } = await deskRun(":memory:", new Map([[ALICE, "alice"]]));
    const nowS = () => desk.ms / 1000;
    const refused: Array<() => Record<string, unknown>> = [
      () => ({ exp: String(nowS() + 600) }),
      () => ({ exp: nowS() - 31 }),
      () => ({ nbf: nowS() + 31 }),
      () => ({ aud: [`${AUDIENCE}/`] }),
      () => ({ iss: `${ISSUER}/` }),
      () => ({ sub: "" }),
    ];
    for (const extra of refused) {
      const answer = await desk.call("POST", SESSION, { token: access(desk, extra()), agent: false, burst: true });
      expect(answer.status).toBe(401);
    }
    const accepted: Array<() => Record<string, unknown>> = [
      () => ({ exp: nowS() - 29 }),
      () => ({ nbf: nowS() + 29 }),
      () => ({ aud: ["other", AUDIENCE] }),
    ];
    for (const extra of accepted) {
      desk.ms += 2_000;
      const answer = await desk.call("POST", SESSION, { token: access(desk, extra()), agent: false, burst: true });
      expect(answer.status).toBe(201);
    }
  });
});

describe("A5/A9 · forged kids against the JWKS floor and the login budgets (probes)", () => {
  it("200 forged kids over 400 s cost at most one JWKS fetch a minute and leave one login key", async () => {
    const { desk, fetch } = await deskRun(":memory:", new Map([[ALICE, "alice"]]));
    const startMs = desk.ms;
    for (let i = 0; i < 200; i += 1) {
      const answer = await desk.call("POST", SESSION, { token: token(KEY, claims(), { kid: `forged-${i}` }), agent: false });
      expect(answer.status).toBe(401);
    }
    const minutes = Math.ceil((desk.ms - startMs) / REFETCH_MS);
    expect(fetch.calls).toBeLessThanOrEqual(minutes + 1);
    expect(desk.limiters.login.size).toBe(1);
    expect(desk.limiters.loginBySub.size).toBe(0);
  });

  it("a drained shared budget answers 429 to a real person, then lets them in once it refills", async () => {
    const { desk } = await deskRun(":memory:", new Map([[ALICE, "alice"]]));
    for (let i = 0; i < 25; i += 1) await desk.call("POST", SESSION, { token: "x.y.z", agent: false, burst: true });
    const held = await desk.call("POST", SESSION, { token: access(desk), agent: false, burst: true });
    expect(held.status).toBe(429);
    desk.ms += 2_000;
    const later = await desk.call("POST", SESSION, { token: access(desk), agent: false, burst: true });
    expect(later.status).toBe(201);
  });
});

describe("A1/A6 · session lifecycle (probes)", () => {
  it("one session revoked leaves the other; a session dies at exactly 12 h", async () => {
    const { desk } = await deskRun(":memory:", new Map([[ALICE, "alice"]]));
    const a = await login(desk);
    const b = await login(desk);
    const end = await desk.call("DELETE", SESSION, withCookie(a, { headers: { origin: WEB, "x-relevo-intent": "end" } }));
    expect(end.status).toBe(204);
    expect((await desk.call("GET", SESSION, withCookie(a))).status).toBe(401);
    expect((await desk.call("DELETE", SESSION, withCookie(a, { headers: { origin: WEB, "x-relevo-intent": "end" } }))).status).toBe(401);
    const live = await desk.call("GET", SESSION, withCookie(b));
    expect(live.status).toBe(200);
    const expiresAt = Date.parse(String(live.body.expires_at));
    desk.ms = expiresAt - 2_000 - 1;
    expect((await desk.call("GET", SESSION, withCookie(b))).status).toBe(200);
    desk.ms = expiresAt - 2_000;
    expect((await desk.call("GET", SESSION, withCookie(b))).status).toBe(401);
    expect(expiresAt - SESSION_TTL_MS).toBeGreaterThan(0);
  });

  it("logout CSRF: a look-alike Origin, a null Origin or a blank intent are 403 and the session lives", async () => {
    const { desk } = await deskRun(":memory:", new Map([[ALICE, "alice"]]));
    const cookie = await login(desk);
    const tries = [
      { origin: `${WEB}.evil.test`, "x-relevo-intent": "end" },
      { origin: "null", "x-relevo-intent": "end" },
      { origin: `${WEB}/`, "x-relevo-intent": "end" },
      { origin: WEB, "x-relevo-intent": "   " },
      { origin: WEB.toUpperCase(), "x-relevo-intent": "end" },
    ];
    for (const headers of tries) {
      const answer = await desk.call("DELETE", SESSION, withCookie(cookie, { headers }));
      expect(answer.status).toBe(403);
      expect(answer.body.error).toBe("forbidden_origin");
    }
    expect((await desk.call("GET", SESSION, withCookie(cookie))).status).toBe(200);
  });
});
