import { describe, expect, it } from "vitest";

import { bodyOf, withMinted, withoutToken } from "./draft.js";

const ROW = {
  hash_prefix: "3f8a91d4",
  scope: "agent" as const,
  handle: "relief-worker-1",
  created_at: "2026-12-19T13:30:00.000Z",
};

describe("the mint form's body", () => {
  it("sends an agent's handle, trimmed, and a reader with none", () => {
    expect(bodyOf({ scope: "agent", handle: " relief-worker-1 " }))
      .toEqual({ scope: "agent", handle: "relief-worker-1" });
    expect(bodyOf({ scope: "reader", handle: "ignored" }))
      .toEqual({ scope: "reader" });
  });

  it("sends nothing while the handle is not a Relevo name", () => {
    for (const handle of ["", "two words", "-lead", "a".repeat(40)]) {
      expect(bodyOf({ scope: "adversary", handle })).toBeNull();
    }
  });
});

describe("the list", () => {
  it("gains the minted row and loses the revoked one", () => {
    const other = { ...ROW, hash_prefix: "00aa00aa" };
    expect(withMinted([other], ROW)).toEqual([other, ROW]);
    expect(withoutToken([other, ROW], "3f8a91d4")).toEqual([other]);
  });

  it("lists once a minted token that a read already brought", () => {
    const other = { ...ROW, hash_prefix: "00aa00aa" };
    expect(withMinted([other, ROW], ROW)).toEqual([other, ROW]);
  });
});
