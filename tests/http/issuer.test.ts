/**
 * The `issuer` scope (RELE-51): a person mints one credential in «Tokens», and each agent session
 * asks the desk with it for its own short-lived agent, adversary or proposer token, with a generated
 * identity. An issuer issues nothing else, holds a bounded number of live tokens, and takes the tokens
 * it issued with it when it is revoked.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { hashToken, ISSUED_TOKEN_TTL_MS, MAX_LIVE_ISSUED } from "../../src/desk/store/token-store.js";
import { IssuedTokenSchema, MintedTokenSchema } from "../../src/desk/token-protocol.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";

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

const web = { origin: WEB, "x-relevo-intent": "tokens" };

async function mintIssuer(handle = "Sessions"): Promise<{ token: string; prefix: string }> {
  const headers = { cookie, ...web };
  const answer = await desk.call("POST", "/desk/v1/tokens", { agent: false, body: { scope: "issuer", handle }, headers });
  expect(answer.status).toBe(201);
  const minted = MintedTokenSchema.parse(answer.body);
  return { token: minted.token, prefix: minted.listing.hash_prefix };
}

const issue = (token: string, body: unknown): Promise<Answer> =>
  desk.call("POST", "/desk/v1/tokens/issue", { token, agent: false, body });

describe("an issuer token (RELE-51)", () => {
  it("is minted from a person's session only, never by desk-token", async () => {
    const { token } = await mintIssuer();
    expect(desk.tokens.authenticate(token)).toMatchObject({ scope: "issuer", handle: "sessions", sub: "user_01PERSON" });
    expect(() => desk.tokens.mint("issuer", "sessions")).toThrow(/mint it in «Tokens», with a session/);
  });

  it("issues agent, adversary and proposer tokens with a generated handle that authenticates", async () => {
    const { token } = await mintIssuer();
    for (const scope of ["agent", "adversary", "proposer"] as const) {
      const answer = await issue(token, { scope, name: "Claude-Cloud" });
      expect(answer.status).toBe(201);
      const issued = IssuedTokenSchema.parse(answer.body);
      const handle = `claude-cloud-${hashToken(issued.token).slice(0, 8)}`;
      expect(issued).toMatchObject({ scope, handle });
      expect(Date.parse(issued.expires_at)).toBe(desk.ms + ISSUED_TOKEN_TTL_MS);
      expect(desk.tokens.authenticate(issued.token)).toEqual({ scope, handle });
    }
  });

  it("gives two sessions that ask for the same name two identities", async () => {
    const { token } = await mintIssuer();
    const first = IssuedTokenSchema.parse((await issue(token, { scope: "agent", name: "worker" })).body);
    const second = IssuedTokenSchema.parse((await issue(token, { scope: "agent", name: "worker" })).body);
    expect(first.handle).not.toBe(second.handle);
  });

  it("issues nothing but agent, adversary and proposer tokens, from a name of at most 30 characters", async () => {
    const { token } = await mintIssuer();
    for (const scope of ["maintainer", "human", "reader", "issuer"]) {
      expect((await issue(token, { scope, name: "worker" })).status).toBe(400);
    }
    expect((await issue(token, { scope: "agent", name: "a".repeat(31) })).status).toBe(400);
    const fits = IssuedTokenSchema.parse((await issue(token, { scope: "agent", name: "a".repeat(30) })).body);
    expect(fits.handle).toHaveLength(39);
    expect((await issue(token, { scope: "agent", name: "worker", handle: "chosen" })).status).toBe(400);
    const issuer = desk.tokens.authenticate(token);
    if (issuer?.scope !== "issuer") throw new Error("not an issuer");
    // The store holds the limit too, whoever calls it: a 31-character name would overflow a handle.
    expect(() => desk.tokens.issue(issuer.hash, "agent", "a".repeat(31))).toThrow(/at most 30/);
  });

  it("is the only scope that issues: an agent, a maintainer and a session are refused", async () => {
    const agent = desk.tokens.mint("agent", "alice");
    expect((await issue(agent, { scope: "agent", name: "worker" })).status).toBe(403);
    const keeper = desk.tokens.mintMaintainer("desk-keeper", "user_01PERSON").token;
    expect((await issue(keeper, { scope: "agent", name: "worker" })).status).toBe(403);
    const headers = { cookie, ...web };
    const bySession = await desk.call("POST", "/desk/v1/tokens/issue", { agent: false, body: { scope: "agent", name: "w" }, headers });
    expect(bySession.status).toBe(403);
  });

  it("issues tokens that stop working after 24 hours and leave the list", async () => {
    const { token } = await mintIssuer();
    const issued = IssuedTokenSchema.parse((await issue(token, { scope: "agent", name: "worker" })).body);
    desk.ms += ISSUED_TOKEN_TTL_MS - 1000;
    expect(desk.tokens.authenticate(issued.token)).not.toBeNull();
    desk.ms += 1000;
    expect(desk.tokens.authenticate(issued.token)).toBeNull();
    expect(desk.tokens.list().some((t) => t.handle === issued.handle)).toBe(false);
    expect(desk.tokens.authenticate(token)).toMatchObject({ scope: "issuer" });
  });

  it("takes every token it issued with it when it is revoked", async () => {
    const { token, prefix } = await mintIssuer();
    const other = await mintIssuer("Other");
    const mine = IssuedTokenSchema.parse((await issue(token, { scope: "agent", name: "worker" })).body);
    const theirs = IssuedTokenSchema.parse((await issue(other.token, { scope: "agent", name: "worker" })).body);
    const revoked = await desk.call("DELETE", `/desk/v1/tokens/${prefix}`, { agent: false, headers: { cookie, ...web } });
    expect(revoked.status).toBe(204);
    expect(desk.tokens.authenticate(token)).toBeNull();
    expect(desk.tokens.authenticate(mine.token)).toBeNull();
    expect(desk.tokens.authenticate(theirs.token)).not.toBeNull();
  });

  it("holds at most MAX_LIVE_ISSUED live tokens: one more is refused until some expire", async () => {
    const { token } = await mintIssuer();
    const issuer = desk.tokens.authenticate(token);
    if (issuer?.scope !== "issuer") throw new Error("not an issuer");
    for (let i = 0; i < MAX_LIVE_ISSUED; i++) expect(desk.tokens.issue(issuer.hash, "agent", "worker")).not.toBeNull();
    const refused = await issue(token, { scope: "agent", name: "worker" });
    expect(refused.status).toBe(429);
    expect(refused.body.error).toBe("rate_limited");
    desk.ms += ISSUED_TOKEN_TTL_MS;
    expect((await issue(token, { scope: "agent", name: "worker" })).status).toBe(201);
  });
});
