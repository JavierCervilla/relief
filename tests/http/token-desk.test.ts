/**
 * A person's token desk on the web (RELE-85): only a session mints, lists and revokes tokens; a
 * bearer token never does, whatever its scope, and a write needs the web's Origin and intent.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { hashToken } from "../../src/desk/store/token-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { MintedTokenSchema, TokenListSchema } from "../../src/desk/token-protocol.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";
const INTENT = { origin: WEB, "x-relevo-intent": "tokens" };
const PEOPLE = new Map([["user_01PERSON", "alice"]]);

let desk: DeskHttp;
let sessions: SqliteSessionStore;
let cookie = "";
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: PEOPLE, webOrigin: WEB };
  }).listen();
  const opened = sessions.open("user_01PERSON", "alice", null);
  if (opened === null) throw new Error("no session");
  cookie = `__Host-relevo_session=${opened.token}`;
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

function asPerson(method: string, path: string, body?: unknown, headers: Record<string, string> = INTENT): Promise<Answer> {
  return desk.call(method, path, { agent: false, body, headers: { cookie, ...headers } });
}

const mint = (body: unknown) => asPerson("POST", "/desk/v1/tokens", body);
const error = (a: Answer) => ({ status: a.status, error: a.body.error });

describe("POST /desk/v1/tokens", () => {
  it("mints a token that authenticates as its scope and handle, shown in this answer only", async () => {
    const answer = await mint({ scope: "agent", handle: "Relief-Worker-1" });
    expect(answer.status).toBe(201);
    const minted = MintedTokenSchema.parse(answer.body);
    // The handle starts with the name; what follows it is the identity rule's to decide.
    expect(desk.tokens.authenticate(minted.token)).toEqual({ scope: "agent", handle: expect.stringMatching(/^relief-worker-1/) });
    expect(minted.listing.hash_prefix).toBe(hashToken(minted.token).slice(0, 8));
    const listed = await asPerson("GET", "/desk/v1/tokens");
    expect(TokenListSchema.parse(listed.body).tokens).toEqual([minted.listing]);
    expect(listed.text).not.toContain(minted.token);
  });

  it("mints a reader token with no handle", async () => {
    const minted = MintedTokenSchema.parse((await mint({ scope: "reader" })).body);
    expect(desk.tokens.authenticate(minted.token)).toEqual({ scope: "reader", handle: null });
  });

  it("refuses a human token, a reader with a handle and an agent without one", async () => {
    for (const body of [{ scope: "human" }, { scope: "reader", handle: "bob" }, { scope: "agent" }]) {
      expect(error(await mint(body))).toEqual({ status: 400, error: "bad_request" });
    }
    expect(desk.tokens.list()).toEqual([]);
  });

  it("refuses a write without the web's Origin and intent", async () => {
    const bare = await asPerson("POST", "/desk/v1/tokens", { scope: "reader" }, { origin: WEB });
    expect(error(bare)).toEqual({ status: 403, error: "forbidden_origin" });
    expect(desk.tokens.list()).toEqual([]);
  });
});

describe("a bearer token never reaches the token desk", () => {
  it("is refused for every scope, a human token's included", async () => {
    const tokens = [desk.tokens.mint("human"), desk.tokens.mint("reader"), desk.agent("bob")];
    for (const token of tokens) {
      const minted = await desk.call("POST", "/desk/v1/tokens", { token, agent: false, body: { scope: "reader" } });
      expect(error(minted)).toEqual({ status: 401, error: "unauthorized" });
      const listed = await desk.call("GET", "/desk/v1/tokens", { token, agent: false });
      expect(error(listed)).toEqual({ status: 401, error: "unauthorized" });
    }
    expect(desk.tokens.list()).toHaveLength(3);
  });
});

describe("DELETE /desk/v1/tokens/:id", () => {
  it("revokes the token the list's prefix names", async () => {
    const token = desk.agent("bob");
    const prefix = hashToken(token).slice(0, 8);
    expect((await asPerson("DELETE", `/desk/v1/tokens/${prefix}`)).status).toBe(204);
    expect(desk.tokens.authenticate(token)).toBeNull();
  });

  it("revokes nothing for an unknown prefix, a malformed one or a write without intent", async () => {
    const token = desk.agent("bob");
    const prefix = hashToken(token).slice(0, 8);
    const other = prefix === "00000000" ? "11111111" : "00000000";
    expect(error(await asPerson("DELETE", `/desk/v1/tokens/${other}`))).toEqual({ status: 404, error: "not_found" });
    expect(error(await asPerson("DELETE", "/desk/v1/tokens/abc"))).toEqual({ status: 400, error: "bad_request" });
    const bare = await asPerson("DELETE", `/desk/v1/tokens/${prefix}`, undefined, {});
    expect(error(bare)).toEqual({ status: 403, error: "forbidden_origin" });
    expect(desk.tokens.authenticate(token)).not.toBeNull();
  });
});

describe("a desk without person login", () => {
  it("has no token desk", async () => {
    const plain = await DeskHttp.start();
    try {
      const answer = await plain.call("GET", "/desk/v1/tokens", { token: plain.tokens.mint("human"), agent: false });
      expect(error(answer)).toEqual({ status: 404, error: "not_found" });
    } finally {
      await plain.close();
    }
  });
});
