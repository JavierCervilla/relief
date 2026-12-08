import { describe, expect, it } from "vitest";

import { matching, type Command } from "./commands.js";

const list: Command[] = ["Go to Inbox", "Go to Ledger", "Sign out"].map(
  (label) => ({ id: label, label, run: () => undefined }),
);

describe("matching", () => {
  it("keeps every command for an empty query", () => {
    expect(matching(list, "  ")).toHaveLength(3);
  });

  it("needs every word, in any case and order", () => {
    const ids = (q: string) => matching(list, q).map((c) => c.id);
    expect(ids("ledger go")).toEqual(["Go to Ledger"]);
    expect(ids("OUT")).toEqual(["Sign out"]);
    expect(ids("nothing")).toEqual([]);
  });
});
