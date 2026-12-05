/**
 * The people list is the authority of a session on every request (RELE-38 round 2): a session row
 * outlives nothing the operator took back, and the operator can cut a person's sessions.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { createAccessTokenVerifier, type AccessTokenVerifier } from "../../src/http/oauth/access-token.js";
import { runTokenCli } from "../../src/http/token-cli.js";
import { AUDIENCE, claims, ISSUER, jwks, jwksFetch, JWKS_URL, newIssuer, token } from "./oauth/fixture.js";
import { DeskHttp, JOIN } from "./helpers.js";

const KEY = newIssuer("k1");
const SESSION = "/desk/v1/session";
const ALICE = "user_01ALICE";
const BOB = "user_01BOB";

let dir = "";
let path = "";
const running: Array<() => Promise<void>> = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "relevo-grant-"));
  path = join(dir, "desk.db");
});
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
  rmSync(dir, { recursive: true, force: true });
});

/** One run of the desk on `path`, with login and `people`, or without login when `people` is null. */
async function run(people: Map<string, string> | null, wrap = (v: AccessTokenVerifier) => v): Promise<DeskHttp> {
  let sessions: SqliteSessionStore | undefined;
  const login =
    people === null
      ? undefined
      : (d: DeskHttp) => {
          sessions = new SqliteSessionStore({ path, clock: () => new Date(d.ms) });
          const fetch = jwksFetch(() => jwks(KEY));
          const verifier = createAccessTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, jwksUrl: JWKS_URL, fetch, now: () => d.ms });
          return { verifier: wrap(verifier), sessions, people, webOrigin: "https://relevo.example.test" };
        };
  const desk = await new DeskHttp(undefined, { ...JOIN }, undefined, login).listen();
  running.push(async () => {
    await desk.close();
    sessions?.close();
  });
  return desk;
}

async function stopAll(): Promise<void> {
  for (const stop of running.splice(0)) await stop();
}

async function login(desk: DeskHttp, sub: string): Promise<string> {
  const answer = await desk.call("POST", SESSION, { token: token(KEY, claims({ sub, exp: desk.ms / 1000 + 600 })), agent: false });
  expect(answer.status).toBe(201);
  return /__Host-relevo_session=([A-Za-z0-9_-]{43});/.exec(String(answer.headers["set-cookie"]))?.[1] ?? "";
}

const who = (desk: DeskHttp, cookie: string) =>
  desk.call("GET", SESSION, { agent: false, headers: { cookie: `__Host-relevo_session=${cookie}` } });

function revokedRows(): number {
  const raw = new DatabaseSync(path);
  const row = raw.prepare("SELECT count(*) AS n FROM sessions WHERE revoked_at IS NOT NULL").get() as { n: number };
  raw.close();
  return row.n;
}

/** A session opened on a first run with `people`, then the desk restarted with `next`. */
async function restartedWith(next: Map<string, string> | null, people = new Map([[ALICE, "alice"]])) {
  const cookie = await login(await run(people), ALICE);
  await stopAll();
  return { cookie, desk: await run(next) };
}

describe("a session is checked against the current people list", () => {
  it("a sub taken off the list: 401, the row is revoked, and putting the sub back does not revive it", async () => {
    const { cookie, desk } = await restartedWith(new Map([[BOB, "bob"]]));
    expect((await who(desk, cookie)).status).toBe(401);
    expect(revokedRows()).toBe(1);
    await stopAll();
    expect((await who(await run(new Map([[ALICE, "alice"]])), cookie)).status).toBe(401);
  });

  it("the handle of a sub changed: the old session no longer authenticates; a new login signs with the new handle", async () => {
    const { cookie, desk } = await restartedWith(new Map([[ALICE, "alicia"]]));
    expect((await who(desk, cookie)).status).toBe(401);
    const fresh = await login(desk, ALICE);
    expect((await who(desk, fresh)).body).toMatchObject({ handle: "alicia" });
  });

  it("a handle moved to another sub: the old sub's session is not that handle any more", async () => {
    const { cookie, desk } = await restartedWith(new Map([[BOB, "alice"], [ALICE, "mallory"]]));
    expect((await who(desk, cookie)).status).toBe(401);
    expect(revokedRows()).toBe(1);
  });

  it("checked within one run too: the list a desk runs with decides, whatever the row says", async () => {
    const people = new Map([[ALICE, "alice"]]);
    const desk = await run(people);
    const cookie = await login(desk, ALICE);
    expect((await who(desk, cookie)).status).toBe(200);
    people.delete(ALICE);
    expect((await who(desk, cookie)).status).toBe(401);
  });

  it("login off, then on again: off reads no cookie; on, a row counts only if the list still grants it", async () => {
    const { cookie, desk: off } = await restartedWith(null);
    expect((await who(off, cookie)).status).toBe(404);
    const join = await off.call("GET", "/desk/v1/join", { agent: false, headers: { cookie: `__Host-relevo_session=${cookie}` } });
    expect(join.status).toBe(401);
    await stopAll();
    expect((await who(await run(new Map([[ALICE, "alice"]])), cookie)).status).toBe(200);
    await stopAll();
    expect((await who(await run(new Map([[BOB, "bob"]])), cookie)).status).toBe(401);
  });
});

describe("desk-token --revoke-sessions", () => {
  function cli(argv: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = runTokenCli(argv, { out: (t) => out.push(t), err: (t) => err.push(t), env: {} });
    return { code, out: out.join(""), err: err.join("") };
  }

  it("revokes every live session of a handle, prints only the count, and leaves the others", async () => {
    const desk = await run(new Map([[ALICE, "alice"], [BOB, "bob"]]));
    // The CLI runs on the wall clock: the sessions must be live by it.
    desk.ms = Date.now();
    const a1 = await login(desk, ALICE);
    const a2 = await login(desk, ALICE);
    const b = await login(desk, BOB);
    const run1 = cli(["--revoke-sessions", "ALICE", "--db", path]);
    expect(run1).toEqual({ code: 0, out: "revoked 2\n", err: "" });
    for (const cookie of [a1, a2]) expect(run1.out.includes(cookie)).toBe(false);
    expect((await who(desk, a1)).status).toBe(401);
    expect((await who(desk, a2)).status).toBe(401);
    expect((await who(desk, b)).status).toBe(200);
    // Nothing live to cut, but the revocation is recorded: exit 0 (RELE-38 round 4).
    expect(cli(["--revoke-sessions", "alice", "--db", path])).toEqual({ code: 0, out: "revoked 0\n", err: "" });
  });

  it("refuses something that is not a login, and a second action in the same run", () => {
    expect(cli(["--revoke-sessions", "not a login!", "--db", path])).toMatchObject({ code: 2, err: "desk-token: not a GitHub login\n" });
    expect(cli(["--revoke-sessions", "alice", "--list", "--db", path]).code).toBe(2);
    expect(cli(["--revoke-sessions", "alice"]).code).toBe(2);
  });
});

describe("a revocation bars the access tokens issued before it", () => {
  const revoke = (handle: string) => runTokenCli(["--revoke-sessions", handle, "--db", path], { out: () => undefined, err: () => undefined, env: {} });

  /** A desk on the wall clock, which the CLI's revocation is dated by. */
  async function live(people = new Map([[ALICE, "alice"], [BOB, "bob"]]), wrap?: (v: AccessTokenVerifier) => AccessTokenVerifier) {
    const desk = await run(people, wrap);
    desk.ms = Date.now();
    return desk;
  }

  /** An access token for `sub` issued at `iatMs` (null: no iat), valid for an hour. */
  const issued = (sub: string, iatMs: number | null) =>
    token(KEY, claims({ sub, iat: iatMs === null ? undefined : iatMs / 1000, exp: Date.now() / 1000 + 3600 }));
  const post = (desk: DeskHttp, t: string) => desk.call("POST", SESSION, { token: t, agent: false });

  it("the token held before the revocation opens nothing; one issued past the leeway does", async () => {
    const desk = await live();
    const held = issued(ALICE, Date.now() - 60_000);
    expect((await post(desk, held)).status).toBe(201);
    expect(revoke("alice")).toBe(0);
    const revokedAt = Date.now();
    expect((await post(desk, held)).status).toBe(401);
    // Within 30 s of the revocation the issuer's clock cannot be told from the desk's: refused.
    expect((await post(desk, issued(ALICE, revokedAt + 10_000))).status).toBe(401);
    expect((await post(desk, issued(ALICE, revokedAt + 31_000))).status).toBe(201);
    // Another person is not touched.
    expect((await post(desk, issued(BOB, Date.now() - 60_000))).status).toBe(201);
  });

  it("a token with no iat: refused once the handle has a revocation, accepted while it has none", async () => {
    const desk = await live();
    expect((await post(desk, issued(BOB, null))).status).toBe(201);
    expect(revoke("alice")).toBe(0);
    expect((await post(desk, issued(ALICE, null))).status).toBe(401);
  });

  it("a login verifying when the operator revokes does not land after the revocation", async () => {
    const desk = await live(undefined, (verifier) => ({
      async verify(t) {
        const verified = await verifier.verify(t);
        // The operator's revocation commits between the verification and the session's insert.
        revoke("alice");
        return verified;
      },
    }));
    const answer = await post(desk, issued(ALICE, Date.now() - 1_000));
    expect(answer.status).toBe(401);
    expect(answer.headers["set-cookie"]).toBeUndefined();
    const raw = new DatabaseSync(path);
    expect(raw.prepare("SELECT count(*) AS n FROM sessions").get()).toEqual({ n: 0 });
    raw.close();
  });

  it("the revocation outlives the login's cleanup of dead sessions and a restart", async () => {
    const before = issued(ALICE, Date.now() - 60_000);
    const desk = await live();
    expect((await post(desk, before)).status).toBe(201);
    revoke("alice");
    // Bob's login deletes the revoked rows; the revocation itself stays.
    expect((await post(desk, issued(BOB, Date.now() - 60_000))).status).toBe(201);
    const raw = new DatabaseSync(path);
    expect(raw.prepare("SELECT count(*) AS n FROM sessions WHERE handle = 'alice'").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT handle FROM session_revocations").all()).toEqual([{ handle: "alice" }]);
    raw.close();
    await stopAll();
    expect((await post(await live(), before)).status).toBe(401);
  });

  it("refuses an iat that is not a number", async () => {
    const desk = await live();
    const t = token(KEY, claims({ sub: BOB, iat: "now", exp: Date.now() / 1000 + 3600 }));
    expect((await post(desk, t)).status).toBe(401);
  });
});
