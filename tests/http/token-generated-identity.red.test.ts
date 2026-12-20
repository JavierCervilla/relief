/**
 * RELE-51 (Javier, 2026-12-20): a token's name is a label, not an identity. Every agent, adversary
 * or proposer token minted on the web gets its own handle, the name followed by the first 8 hex of
 * the token's sha256, so two tokens with the same name never act as the same agent on the desk.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { hashToken } from "../../src/desk/store/token-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { MintedTokenSchema } from "../../src/desk/token-protocol.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";
const INTENT = { origin: WEB, "x-relevo-intent": "tokens" };

let desk: DeskHttp;
let sessions: SqliteSessionStore;
let cookie = "";
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: new Map([["user_01PERSON", "alice"]]), webOrigin: WEB };
  }).listen();
  const opened = sessions.open("user_01PERSON", "alice", null);
  if (opened === null) throw new Error("no session");
  cookie = `__Host-relevo_session=${opened.token}`;
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

const mint = (body: unknown): Promise<Answer> =>
  desk.call("POST", "/desk/v1/tokens", { agent: false, body, headers: { cookie, ...INTENT } });

// Each check is a boolean, so the failure reads the same on every run whatever the random token.
describe("a web-minted token's identity is generated from its name and its hash", () => {
  it("is the lower-case name of up to 30 characters, a hyphen and the first 8 hex of the token's sha256", async () => {
    const checks: Record<string, boolean> = {};
    for (const scope of ["agent", "adversary", "proposer"] as const) {
      const minted = MintedTokenSchema.parse((await mint({ scope, handle: "Relief-Worker-1" })).body);
      const handle = `relief-worker-1-${hashToken(minted.token).slice(0, 8)}`;
      const who = desk.tokens.authenticate(minted.token);
      checks[`${scope} authenticates as name-hash`] = who?.scope === scope && who.handle === handle;
      checks[`${scope} is listed as name-hash`] = minted.listing.handle === handle;
    }
    const first = MintedTokenSchema.parse((await mint({ scope: "agent", handle: "claude-cloud" })).body);
    const second = MintedTokenSchema.parse((await mint({ scope: "adversary", handle: "claude-cloud" })).body);
    checks["same name, two identities"] = first.listing.handle !== second.listing.handle;
    const fits = MintedTokenSchema.parse((await mint({ scope: "agent", handle: "a".repeat(30) })).body);
    checks["a 30-character name fits a 39-character handle"] = fits.listing.handle?.length === 39;
    const long = await mint({ scope: "agent", handle: "a".repeat(31) });
    checks["a 31-character name is a bad request"] = long.status === 400 && long.body.error === "bad_request";
    expect(Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name)).toEqual([]);
  });
});
