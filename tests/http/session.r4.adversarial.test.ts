/**
 * Adversarial pass, round 4, on person login and desk sessions (RELE-38). It attacks the README's
 * promise after the round 2 fix: the people list decides on every request, and
 * `desk-token --revoke-sessions <handle>` is how the operator cuts a person disabled at the issuer.
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the desk held.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { createAccessTokenVerifier } from "../../src/http/oauth/access-token.js";
import { parsePeople } from "../../src/http/oauth/login-config.js";
import { runTokenCli } from "../../src/http/token-cli.js";
import { AUDIENCE, claims, ISSUER, jwks, jwksFetch, JWKS_URL, newIssuer, token, type Issuer } from "./oauth/fixture.js";
import { DeskHttp, JOIN } from "./helpers.js";

const K1 = newIssuer("k1");
const K2 = newIssuer("k2");
const SESSION = "/desk/v1/session";
const ALICE = "user_01ALICE";
const BOB = "user_01BOB";
const COOKIE_RE = /__Host-relevo_session=([A-Za-z0-9_-]{43});/;
const HOUR_S = 3600;

let dir = "";
let path = "";
const running: Array<() => Promise<void>> = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "relevo-r4-adv-"));
  path = join(dir, "desk.db");
});
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
  rmSync(dir, { recursive: true, force: true });
});

/** One run of the desk on `path`, on the wall clock (the CLI uses it), serving `published()` as the JWKS. */
async function run(people: Map<string, string>, published: () => Issuer[] = () => [K1]) {
  let sessions: SqliteSessionStore | undefined;
  const fetch = jwksFetch(() => jwks(...published()));
  const desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    d.ms = Date.now();
    sessions = new SqliteSessionStore({ path, clock: () => new Date(d.ms) });
    const verifier = createAccessTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, jwksUrl: JWKS_URL, fetch, now: () => d.ms });
    return { verifier, sessions, people, webOrigin: "https://relevo.example.test" };
  }).listen();
  running.push(async () => {
    await desk.close();
    sessions?.close();
  });
  return { desk, fetch };
}

function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runTokenCli(argv, { out: (t) => out.push(t), err: (t) => err.push(t), env: {} });
  return { code, out: out.join(""), err: err.join("") };
}

/** An access token as an issuer hands it out: valid for an hour from `nowMs`. */
const accessToken = (key: Issuer, sub: string, nowMs: number) =>
  token(key, claims({ sub, iat: nowMs / 1000, exp: nowMs / 1000 + HOUR_S }));

const cookieOf = (answer: { headers: Record<string, unknown> }) => COOKIE_RE.exec(String(answer.headers["set-cookie"]))?.[1] ?? "";
const who = (desk: DeskHttp, cookie: string) =>
  desk.call("GET", SESSION, { agent: false, headers: { cookie: `__Host-relevo_session=${cookie}` } });

describe("A7 · desk-token --revoke-sessions cuts the person, not only the rows", () => {
  // The README: «una persona desactivada en el emisor conserva su sesión del desk hasta que caduca
  // (12 h) o hasta que el operador la corta con desk-token --revoke-sessions <handle>». A person
  // disabled at the issuer still holds the access token they logged in with (an hour, as issuers
  // hand them out). Presenting it again, as any client does on a 401, opens a fresh 12 h session.
  // Fixed in RELE-38 round 4: the revocation is recorded and bars tokens issued before it.
  it("after --revoke-sessions, the access token the person already holds opens no new session", async () => {
    const { desk } = await run(new Map([[ALICE, "alice"]]));
    const held = accessToken(K1, ALICE, desk.ms);
    const first = await desk.call("POST", SESSION, { token: held, agent: false });
    expect(first.status).toBe(201);

    // Disabled at the issuer; the operator cuts their sessions, as the README tells them to.
    expect(cli(["--revoke-sessions", "alice", "--db", path])).toEqual({ code: 0, out: "revoked 1\n", err: "" });
    expect((await who(desk, cookieOf(first))).status).toBe(401);

    // The same token, a few seconds later: the person must stay out.
    const again = await desk.call("POST", SESSION, { token: held, agent: false });
    expect(again.status).toBe(401);
    expect((await who(desk, cookieOf(again))).status).toBe(401);
  });

  it("probe: --revoke-sessions counts only live sessions, refuses a bad login or a second action, and leaves others", async () => {
    const { desk } = await run(new Map([[ALICE, "alice"], [BOB, "bob"]]));
    const a = await desk.call("POST", SESSION, { token: accessToken(K1, ALICE, desk.ms), agent: false });
    const b = await desk.call("POST", SESSION, { token: accessToken(K1, BOB, desk.ms), agent: false });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(cli(["--revoke-sessions", "Alice", "--db", path])).toEqual({ code: 0, out: "revoked 1\n", err: "" });
    // Round 4 changed the contract: a recorded revocation exits 0 even with nothing live to cut.
    expect(cli(["--revoke-sessions", "alice", "--db", path])).toEqual({ code: 0, out: "revoked 0\n", err: "" });
    expect(cli(["--revoke-sessions", "alice", "--revoke-handle", "alice", "--db", path]).code).toBe(2);
    expect(cli(["--revoke-sessions", "-alice", "--db", path]).code).toBe(2);
    expect((await who(desk, cookieOf(a))).status).toBe(401);
    expect((await who(desk, cookieOf(b))).status).toBe(200);
  });

  it("probe: a cookie spelled __host- or with a second empty value authenticates nobody", async () => {
    const { desk } = await run(new Map([[ALICE, "alice"]]));
    const cookie = cookieOf(await desk.call("POST", SESSION, { token: accessToken(K1, ALICE, desk.ms), agent: false }));
    const tries = [`__host-relevo_session=${cookie}`, `__Host-relevo_session=${cookie}; __Host-relevo_session=`];
    for (const value of tries) {
      const answer = await desk.call("GET", SESSION, { agent: false, headers: { cookie: value } });
      expect(answer.status).toBe(401);
    }
    expect((await who(desk, cookie)).status).toBe(200);
  });
});

describe("A6 · a key the issuer stopped publishing", () => {
  // The README: the token is «verificado contra el JWKS del emisor». The cache only refetches on an
  // unknown kid. A rotation with overlap (publish k2 next to k1, then drop k1) leaves both known,
  // so no kid is ever unknown again and the dropped k1 keeps opening sessions while the desk runs.
  it.fails("a day after the issuer drops k1 from its JWKS, a token signed with k1 opens no session", async () => {
    let published = [K1];
    const { desk } = await run(new Map([[ALICE, "alice"]]), () => published);
    expect((await desk.call("POST", SESSION, { token: accessToken(K1, ALICE, desk.ms), agent: false })).status).toBe(201);
    published = [K1, K2];
    desk.ms += HOUR_S * 1000;
    expect((await desk.call("POST", SESSION, { token: accessToken(K2, ALICE, desk.ms), agent: false })).status).toBe(201);
    published = [K2];
    desk.ms += 24 * HOUR_S * 1000;
    const retired = await desk.call("POST", SESSION, { token: accessToken(K1, ALICE, desk.ms), agent: false });
    expect(retired.status).toBe(401);
  });

  it("probe: a rotation without overlap drops the old key at the first token of the new one", async () => {
    let published = [K1];
    const { desk } = await run(new Map([[ALICE, "alice"]]), () => published);
    expect((await desk.call("POST", SESSION, { token: accessToken(K1, ALICE, desk.ms), agent: false })).status).toBe(201);
    published = [K2];
    desk.ms += HOUR_S * 1000;
    expect((await desk.call("POST", SESSION, { token: accessToken(K2, ALICE, desk.ms), agent: false })).status).toBe(201);
    expect((await desk.call("POST", SESSION, { token: accessToken(K1, ALICE, desk.ms), agent: false })).status).toBe(401);
  });
});

describe("A11 · a sub the desk shows the person, and the operator cannot list", () => {
  // `403 not_on_desk` returns the sub «para que se lo pase al operador», and SUB_RE accepts any
  // printable ASCII. RELEVO_PEOPLE splits on «,» and on the first «=», so a sub with either never
  // fits: the desk refuses to start.
  it.fails("a sub ending in base64 padding can be put on RELEVO_PEOPLE", async () => {
    const sub = "dXNlcl8wMUFMSUNF==";
    const { desk } = await run(new Map([[ALICE, "alice"]]));
    const refused = await desk.call("POST", SESSION, { token: accessToken(K1, sub, desk.ms), agent: false });
    expect(refused.status).toBe(403);
    expect(refused.body.sub).toBe(sub);
    const people = parsePeople(`${sub}=alice`);
    expect(typeof people).not.toBe("string");
    expect((people as ReadonlyMap<string, string>).get(sub)).toBe("alice");
  });
});
