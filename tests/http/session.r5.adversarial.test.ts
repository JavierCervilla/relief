/**
 * Adversarial pass, round 5, on person login and desk sessions (RELE-38). It attacks only the round 4
 * fix: `desk-token --revoke-sessions <handle>` records the revocation in `session_revocations`, and
 * `POST /desk/v1/session` refuses an access token of that person whose `iat` is not at least 30 s past
 * it. `it.fails` is an open hardening (its body asserts the promise); `it` is a probe the desk held.
 */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { REVOCATION_LEEWAY_MS, SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { createAccessTokenVerifier } from "../../src/http/oauth/access-token.js";
import { runTokenCli } from "../../src/http/token-cli.js";
import { AUDIENCE, claims, ISSUER, jwks, jwksFetch, JWKS_URL, newIssuer, token } from "./oauth/fixture.js";
import { DeskHttp, JOIN } from "./helpers.js";

const KEY = newIssuer("k1");
const SESSION = "/desk/v1/session";
const ALICE = "user_01ALICE";
const ALICE_2 = "user_01ALICE_SECOND_ACCOUNT";
const BOB = "user_01BOB";
const HOUR_MS = 3_600_000;

let dir = "";
let path = "";
const running: Array<() => Promise<void>> = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "relevo-r5-adv-"));
  path = join(dir, "desk.db");
});
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
  rmSync(dir, { recursive: true, force: true });
});

/** One run of the desk on `path`, on the wall clock (the CLI dates its revocation by it). */
async function run(people: Map<string, string>) {
  let sessions: SqliteSessionStore | undefined;
  const fetch = jwksFetch(() => jwks(KEY));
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
  return desk;
}

function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runTokenCli(argv, { out: (t) => out.push(t), err: (t) => err.push(t), env: {} });
  return { code, out: out.join(""), err: err.join("") };
}

/** An access token for `sub` issued at `iatMs` (null: no iat), valid for an hour from now. */
const issued = (sub: string, iatMs: number | null) =>
  token(KEY, claims({ sub, iat: iatMs === null ? undefined : iatMs / 1000, exp: Date.now() / 1000 + 3600 }));
const post = (desk: DeskHttp, t: string) => desk.call("POST", SESSION, { token: t, agent: false });

describe("A7 · the revocation is per handle, whatever the case or the sub behind it", () => {
  it("probe: --revoke-sessions ALICE bars every sub the people list maps to alice, and nobody else", async () => {
    const desk = await run(new Map([[ALICE, "alice"], [ALICE_2, "alice"], [BOB, "bob"]]));
    const before = Date.now() - 60_000;
    expect(cli(["--revoke-sessions", "ALICE", "--db", path]).code).toBe(0);
    expect((await post(desk, issued(ALICE, before))).status).toBe(401);
    expect((await post(desk, issued(ALICE_2, before))).status).toBe(401);
    expect((await post(desk, issued(BOB, before))).status).toBe(201);
  });

  it("probe: a token issued exactly at the end of the leeway is refused; one a second later opens", async () => {
    const desk = await run(new Map([[ALICE, "alice"]]));
    const store = new SqliteSessionStore({ path, clock: () => new Date(Math.floor(Date.now() / 1000) * 1000) });
    store.revokeHandle("alice");
    store.close();
    const raw = new DatabaseSync(path);
    const { revoked_at: at } = raw.prepare("SELECT revoked_at FROM session_revocations").get() as { revoked_at: number };
    raw.close();
    expect((await post(desk, issued(ALICE, at + REVOCATION_LEEWAY_MS))).status).toBe(401);
    expect((await post(desk, issued(ALICE, at + REVOCATION_LEEWAY_MS + 1000))).status).toBe(201);
  });

  it("probe: an iat of 0, negative or fractional just before the revocation is refused", async () => {
    const desk = await run(new Map([[ALICE, "alice"]]));
    expect(cli(["--revoke-sessions", "alice", "--db", path]).code).toBe(0);
    for (const iat of [0, -1, (Date.now() - 1) / 1000]) {
      const t = token(KEY, claims({ sub: ALICE, iat, exp: Date.now() / 1000 + 3600 }));
      expect((await post(desk, t)).status).toBe(401);
    }
  });
});

describe("A3 · the revocation across a store upgrade", () => {
  it("probe: a version-5 file written before session_revocations existed gets the table and keeps refusing", async () => {
    const first = new SqliteSessionStore({ path, clock: () => new Date() });
    first.close();
    const raw = new DatabaseSync(path);
    raw.exec("DROP TABLE session_revocations");
    raw.close();
    expect(cli(["--revoke-sessions", "alice", "--db", path]).code).toBe(0);
    const desk = await run(new Map([[ALICE, "alice"]]));
    expect((await post(desk, issued(ALICE, Date.now() - 60_000))).status).toBe(401);
  });
});

describe("A9 · the operator's clock", () => {
  // The revocation is an upsert that overwrites revoked_at. A second revocation dated earlier than
  // the first (the host clock stepped back, or the CLI ran where the clock is behind) moves the bar
  // back, and a token the first revocation refused opens a session again.
  it.fails("a second revocation dated earlier never lifts what the first one barred", () => {
    let now = Date.now();
    const store = new SqliteSessionStore({ path, clock: () => new Date(now) });
    const held = now - 10_000;
    store.revokeHandle("alice");
    expect(store.open(ALICE, "alice", held)).toBeNull();
    now -= 2 * 60_000;
    store.revokeHandle("alice");
    expect(store.open(ALICE, "alice", held)).toBeNull();
    store.close();
  });
});

describe("A10 · a revocation sent to the wrong place", () => {
  // Round 4 made `--revoke-sessions` exit 0 with nothing live to cut. A --db (or RELEVO_DB, a
  // relative path in the README) that is not the desk's store is then created on the spot, the
  // revocation recorded in it, and the run reports the same success as a person with no live
  // session: the desk never reads it and the person keeps their session and their token.
  it.fails("--revoke-sessions against a store file that does not exist fails instead of creating one", () => {
    const elsewhere = join(dir, "typo.db");
    const answer = cli(["--revoke-sessions", "alice", "--db", elsewhere]);
    expect(answer.code).not.toBe(0);
    expect(existsSync(elsewhere)).toBe(false);
  });
});

describe("A2 · an issuer whose access tokens carry no iat", () => {
  // The verifier accepts a token with no iat; once the handle has a revocation it is refused, which
  // the README says. But nothing lifts a revocation, so with such an issuer a person revoked by
  // mistake never logs in again, against «Un token emitido después ... sí abre sesión» and the
  // source's «A person revoked by mistake logs in again a minute later».
  it.fails("a person revoked by mistake logs in again, a day later, with a fresh token of an iat-less issuer", async () => {
    const desk = await run(new Map([[ALICE, "alice"]]));
    expect(cli(["--revoke-sessions", "alice", "--db", path]).code).toBe(0);
    desk.ms += 24 * HOUR_MS;
    const fresh = token(KEY, claims({ sub: ALICE, iat: undefined, exp: desk.ms / 1000 + 3600 }));
    expect((await post(desk, fresh)).status).toBe(201);
  });
});
