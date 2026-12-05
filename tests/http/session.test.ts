/**
 * Person sessions over HTTP (RELE-38): the login, the cookie as a `human` caller, the CSRF rule, the
 * session's rate budget, and a desk without login that behaves as before.
 */

import { afterEach, describe, expect, it } from "vitest";

import { ErrorResponseSchema, SessionResponseSchema } from "../../src/desk/protocol.js";
import { SESSION_TTL_MS, SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { hashToken } from "../../src/desk/store/token-store.js";
import { createAccessTokenVerifier } from "../../src/http/oauth/access-token.js";
import { LOGIN_BURST, LOGIN_REFILL_MS, SESSION_BURST } from "../../src/http/rate-limit.js";
import { unitFixture } from "../desk/store/helpers.js";
import { AUDIENCE, claims, ISSUER, jwks, jwksFetch, JWKS_URL, newIssuer, token } from "./oauth/fixture.js";
import { DeskHttp, JOIN, rawRequest, type CallOptions } from "./helpers.js";

const KEY = newIssuer("k1");
const WEB = "https://relevo.example.test";
const PEOPLE = new Map([["user_01PERSON", "alice"]]);
const SESSION = "/desk/v1/session";
const COOKIE_RE = /^__Host-relevo_session=([A-Za-z0-9_-]{43}); Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200$/;

let desk: DeskHttp;
let sessions: SqliteSessionStore | undefined;
afterEach(async () => {
  await desk.close();
  sessions?.close();
  sessions = undefined;
});

async function withLogin(): Promise<DeskHttp> {
  return new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = createAccessTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUrl: JWKS_URL,
      fetch: jwksFetch(() => jwks(KEY)),
      now: () => d.ms,
    });
    return { verifier, sessions, people: PEOPLE, webOrigin: WEB };
  }).listen();
}

/** An access token valid at the desk's current clock. */
const access = (extra: Record<string, unknown> = {}) => token(KEY, claims({ exp: desk.ms / 1000 + 600, ...extra }));

async function login(extra: Record<string, unknown> = {}): Promise<string> {
  const answer = await desk.call("POST", SESSION, { token: access(extra), agent: false });
  expect(answer.status).toBe(201);
  const cookie = COOKIE_RE.exec(String(answer.headers["set-cookie"]))?.[1];
  if (cookie === undefined) throw new Error(`no session cookie: ${String(answer.headers["set-cookie"])}`);
  return cookie;
}

const withCookie = (cookie: string, options: CallOptions = {}): CallOptions => ({
  agent: false,
  ...options,
  headers: { cookie: `theme=dark; __Host-relevo_session=${cookie}`, ...options.headers },
});
const write = { origin: WEB, "x-relevo-intent": "end-session" };

describe("POST /desk/v1/session", () => {
  it("trades a valid access token for a session cookie, and stores only its sha256", async () => {
    desk = await withLogin();
    const answer = await desk.call("POST", SESSION, { token: access(), agent: false });
    expect(answer.status).toBe(201);
    expect(SessionResponseSchema.parse(answer.body)).toEqual({
      handle: "alice",
      expires_at: new Date(desk.ms + SESSION_TTL_MS).toISOString(),
    });
    const cookie = COOKIE_RE.exec(String(answer.headers["set-cookie"]))?.[1] ?? "";
    expect(cookie).toHaveLength(43);
    expect(sessions?.find(cookie)).toEqual({ sub: "user_01PERSON", handle: "alice", tokenHash: hashToken(cookie), expiresAt: desk.ms + SESSION_TTL_MS });
  });

  it("answers 403 not_on_desk with the sub of a valid person who is not on the list", async () => {
    desk = await withLogin();
    const answer = await desk.call("POST", SESSION, { token: access({ sub: "user_01STRANGER" }), agent: false });
    expect(answer.status).toBe(403);
    expect(ErrorResponseSchema.parse(answer.body)).toMatchObject({ error: "not_on_desk", sub: "user_01STRANGER" });
    expect(answer.headers["set-cookie"]).toBeUndefined();
  });

  it("answers 401 to an invalid or missing token, and never echoes the token", async () => {
    desk = await withLogin();
    const bad = [access({ iss: "https://evil.example.test" }), access({ sub_profile: "ai_agent" }), "not-a-jwt"];
    for (const t of bad) {
      const answer = await desk.call("POST", SESSION, { token: t, agent: false });
      expect(answer.status).toBe(401);
      expect(answer.text.includes(t)).toBe(false);
      expect(answer.body).toEqual({ error: "unauthorized", message: "the access token is not valid for this desk" });
    }
    expect((await desk.call("POST", SESSION, { agent: false })).status).toBe(401);
    // A desk token is not an access token.
    expect((await desk.call("POST", SESSION, { token: desk.tokens.mint("human"), agent: false })).status).toBe(401);
  });

  it("refuses an Origin that is not the web's, and a repeated one", async () => {
    desk = await withLogin();
    const other = await desk.call("POST", SESSION, { token: access(), agent: false, headers: { origin: "https://evil.example.test" } });
    expect(other.status).toBe(403);
    expect(other.body.error).toBe("forbidden_origin");
    const head = `POST ${SESSION} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${access()}\r\nOrigin: ${WEB}\r\nOrigin: ${WEB}\r\n`;
    expect((await rawRequest(desk.port, head)).status).toBe(403);
    const same = await desk.call("POST", SESSION, { token: access(), agent: false, headers: { origin: WEB } });
    expect(same.status).toBe(201);
  });

  it("counts a person's logins by their verified sub: two tokens of one person share it, others do not", async () => {
    desk = await withLogin();
    expect((await desk.call("POST", SESSION, { token: access(), agent: false })).status).toBe(201);
    const again = await desk.call("POST", SESSION, { token: access({ jti: "another-token" }), agent: false, burst: true });
    expect(again.status).toBe(429);
    expect(again.headers["retry-after"]).toBe("2");
    expect(again.body.message).toBe("one login every 2 s per person");
    const stranger = await desk.call("POST", SESSION, { token: access({ sub: "user_01STRANGER" }), agent: false, burst: true });
    expect(stranger.status).toBe(403);
    expect(desk.limiters.loginBySub.size).toBe(2);
  });

  it("garbage tokens only spend the one shared login budget: no key per token, and 401 then 429", async () => {
    desk = await withLogin();
    const statuses = new Map<number, number>();
    for (let i = 0; i < 3_000; i++) {
      const garbage = `${Buffer.from(`{"alg":"RS256","kid":"k${i}"}`).toString("base64url")}.e30.c2ln`;
      const { status } = await desk.call("POST", SESSION, { token: garbage, agent: false, burst: true });
      statuses.set(status, (statuses.get(status) ?? 0) + 1);
    }
    // The README promises a burst of 20 and 2 a second: literals, so a changed constant goes red.
    expect({ LOGIN_BURST, LOGIN_REFILL_MS }).toEqual({ LOGIN_BURST: 20, LOGIN_REFILL_MS: 500 });
    expect(Object.fromEntries(statuses)).toEqual({ 401: 20, 429: 2_980 });
    expect({ login: desk.limiters.login.size, bySub: desk.limiters.loginBySub.size, interval: desk.limiters.interval.size }).toEqual({
      login: 1,
      bySub: 0,
      interval: 0,
    });
    // The shared budget refills, and a real person then logs in.
    desk.ms += 500;
    expect((await desk.call("POST", SESSION, { token: access(), agent: false, burst: true })).status).toBe(201);
  });
});

describe("the session cookie", () => {
  it("GET /desk/v1/session returns its handle and expiry; no, unknown or expired cookie is 401", async () => {
    desk = await withLogin();
    const cookie = await login();
    const answer = await desk.call("GET", SESSION, withCookie(cookie));
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ handle: "alice", expires_at: new Date(desk.ms - 2_000 + SESSION_TTL_MS).toISOString() });
    expect((await desk.call("GET", SESSION, { agent: false })).status).toBe(401);
    expect((await desk.call("GET", SESSION, withCookie("A".repeat(43)))).status).toBe(401);
    desk.ms += SESSION_TTL_MS;
    expect((await desk.call("GET", SESSION, withCookie(cookie))).status).toBe(401);
  });

  it("authenticates as human with its handle where human may read, and nowhere else", async () => {
    desk = await withLogin();
    desk.store.seed(unitFixture(1));
    const cookie = await login();
    expect((await desk.call("GET", "/desk/v1/join", withCookie(cookie))).status).toBe(200);
    expect((await desk.call("GET", "/desk/v1/units/U-relief-0001", withCookie(cookie))).status).toBe(200);
    const next = await desk.call("POST", "/desk/v1/next", withCookie(cookie, { body: {}, headers: write }));
    expect(next.status).toBe(403);
    expect(next.body.error).toBe("forbidden_scope");
  });

  it("is ignored when an Authorization header is present: the bearer decides", async () => {
    desk = await withLogin();
    const cookie = await login();
    const reader = desk.tokens.mint("reader");
    // A reader token with a session cookie is a reader: the session route is not theirs.
    expect((await desk.call("GET", SESSION, withCookie(cookie, { token: reader }))).status).toBe(401);
    // A wrong token does not fall back to the cookie.
    const wrong = await desk.call("GET", "/desk/v1/join", withCookie(cookie, { token: `rlv_${"B".repeat(43)}` }));
    expect(wrong.status).toBe(401);
  });

  it("a desk-token human token does not reach the session routes", async () => {
    desk = await withLogin();
    const human = desk.tokens.mint("human");
    expect((await desk.call("GET", SESSION, { token: human, agent: false })).status).toBe(401);
    expect((await desk.call("GET", "/desk/v1/join", { token: human, agent: false })).status).toBe(200);
  });

  it("two session cookies authenticate nobody", async () => {
    desk = await withLogin();
    const a = await login();
    const b = await login({ jti: "second" });
    const both = { agent: false, headers: { cookie: `__Host-relevo_session=${a}; __Host-relevo_session=${b}` } };
    expect((await desk.call("GET", SESSION, both)).status).toBe(401);
    const head = `GET ${SESSION} HTTP/1.1\r\nHost: x\r\nCookie: __Host-relevo_session=${a}\r\nCookie: __Host-relevo_session=${a}\r\n`;
    expect((await rawRequest(desk.port, head)).status).toBe(401);
    expect((await desk.call("GET", SESSION, withCookie(a))).status).toBe(200);
  });

  it("DELETE needs the web's Origin and X-Relevo-Intent, then revokes the session and clears the cookie", async () => {
    desk = await withLogin();
    const cookie = await login();
    const refusals = [{}, { origin: WEB }, { "x-relevo-intent": "x" }, { ...write, origin: "https://evil.example.test" }, { ...write, "x-relevo-intent": " " }];
    for (const headers of refusals) {
      const answer = await desk.call("DELETE", SESSION, withCookie(cookie, { headers }));
      expect({ headers, status: answer.status, error: answer.body.error }).toEqual({ headers, status: 403, error: "forbidden_origin" });
    }
    expect((await desk.call("GET", SESSION, withCookie(cookie))).status).toBe(200);
    const ended = await desk.call("DELETE", SESSION, withCookie(cookie, { headers: write }));
    expect(ended.status).toBe(204);
    expect(ended.text).toBe("");
    expect(ended.headers["set-cookie"]).toEqual(["__Host-relevo_session=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0"]);
    expect((await desk.call("GET", SESSION, withCookie(cookie))).status).toBe(401);
    expect((await desk.call("DELETE", SESSION, withCookie(cookie, { headers: write }))).status).toBe(401);
  });

  it("a bearer write is not held to the CSRF rule", async () => {
    desk = await withLogin();
    desk.store.seed(unitFixture(1));
    const next = await desk.next(desk.agent("bob"));
    expect(next.status).toBe(200);
  });
});

describe("the session's rate budget", () => {
  it("allows a burst of 30, then one a second, per handle", async () => {
    desk = await withLogin();
    const cookie = await login();
    const statuses: number[] = [];
    for (let i = 0; i < SESSION_BURST + 1; i++) statuses.push((await desk.call("GET", SESSION, withCookie(cookie, { burst: true }))).status);
    expect(statuses.slice(0, SESSION_BURST).every((s) => s === 200)).toBe(true);
    const spent = await desk.call("GET", SESSION, withCookie(cookie, { burst: true }));
    expect(spent.status).toBe(429);
    expect(spent.headers["retry-after"]).toBe("1");
    desk.ms += 1_000;
    expect((await desk.call("GET", SESSION, withCookie(cookie, { burst: true }))).status).toBe(200);
    expect((await desk.call("GET", SESSION, withCookie(cookie, { burst: true }))).status).toBe(429);
    // A second session of the same person shares the budget: spending it on one spends it on both.
    const second = await login({ jti: "second" });
    let served = 0;
    while (served < SESSION_BURST && (await desk.call("GET", SESSION, withCookie(second, { burst: true }))).status === 200) served += 1;
    expect(served).toBeLessThan(SESSION_BURST);
    expect((await desk.call("GET", SESSION, withCookie(cookie, { burst: true }))).status).toBe(429);
  });

  it("everyone else keeps one request every 2 s", async () => {
    desk = await withLogin();
    const reader = desk.tokens.mint("reader");
    expect((await desk.call("GET", "/desk/v1/join", { token: reader, agent: false })).status).toBe(200);
    expect((await desk.call("GET", "/desk/v1/join", { token: reader, agent: false, burst: true })).status).toBe(429);
  });
});

describe("a desk without person login", () => {
  it("answers 404 on the three session routes and ignores session cookies", async () => {
    desk = await DeskHttp.start();
    for (const method of ["POST", "GET", "DELETE"]) {
      const answer = await desk.call(method, SESSION, { token: desk.tokens.mint("human"), agent: false });
      expect({ method, status: answer.status, error: answer.body.error }).toEqual({ method, status: 404, error: "not_found" });
    }
    const cookieOnly = await desk.call("GET", "/desk/v1/join", { agent: false, headers: { cookie: `__Host-relevo_session=${"A".repeat(43)}` } });
    expect(cookieOnly.status).toBe(401);
  });
});
