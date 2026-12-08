import { describe, expect, it } from "vitest";

import { safeNext } from "./router.js";

describe("safeNext", () => {
  it("keeps a path of this web", () => {
    expect(safeNext("/disputes")).toBe("/disputes");
  });

  it("never returns to another origin", () => {
    for (const raw of ["//evil.test", "https://evil.test", "/\\evil.test"]) {
      expect(safeNext(raw)).toBe("/inbox");
    }
    expect(safeNext(null)).toBe("/inbox");
  });
});
