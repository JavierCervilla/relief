/**
 * Red test of a Relevo desk unit. On the desk a token's name is the agent's identity (RELE-54): J6 keeps
 * an adversary off a submission by that name. An adversary token minted with the name of an agent or a
 * proposer is the same identity on both sides, and J6 never offers it that agent's work, silently. The
 * desk refuses that mint, both ways, so the clash is seen when the token is made.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SqliteTokenStore } from "../../src/desk/store/token-store.js";

let store: SqliteTokenStore;
beforeEach(() => {
  store = new SqliteTokenStore({ path: ":memory:", clock: () => new Date() });
});
afterEach(() => store.close());

describe("an adversary never shares its name with an agent or a proposer", () => {
  it("minting an adversary token with a live agent's or proposer's name, or the other way round, is refused", () => {
    store.mint("agent", "claude-cloud");
    expect(() => store.mint("adversary", "Claude-Cloud")).toThrow();
    store.mint("adversary", "qa-adversary");
    expect(() => store.mint("agent", "qa-adversary")).toThrow();
    expect(() => store.mint("proposer", "qa-adversary")).toThrow();
    expect(store.list().map((t) => `${t.scope}:${t.handle}`).sort()).toEqual(["adversary:qa-adversary", "agent:claude-cloud"]);
  });
});
