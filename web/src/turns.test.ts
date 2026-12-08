import { describe, expect, it } from "vitest";

import { turnGuard } from "./turns.js";

describe("turnGuard", () => {
  it("a late boot «no session» cannot undo a confirmed sign-in", () => {
    const seen: string[] = [];
    const claim = turnGuard((who: string) => seen.push(who));
    const boot = claim();
    const confirm = claim();
    confirm("in");
    boot("none");
    expect(seen).toEqual(["in"]);
  });

  it("the latest claim applies, also after an earlier one did", () => {
    const seen: string[] = [];
    const claim = turnGuard((who: string) => seen.push(who));
    claim()("in");
    claim()("none");
    expect(seen).toEqual(["in", "none"]);
  });
});
