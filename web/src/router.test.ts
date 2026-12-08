import { describe, expect, it } from "vitest";

import { plainClick, safeNext, signInPath } from "./router.js";

const click = { button: 0, metaKey: false, ctrlKey: false };
const plain = { ...click, shiftKey: false, altKey: false };

describe("plainClick", () => {
  it("handles a plain left click", () => {
    expect(plainClick(plain)).toBe(true);
  });

  it("leaves a modified or non-left click to the browser", () => {
    for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) {
      expect({ key, ours: plainClick({ ...plain, [key]: true }) }).toEqual({
        key,
        ours: false,
      });
    }
    expect(plainClick({ ...plain, button: 1 })).toBe(false);
  });
});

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

describe("signInPath", () => {
  it("keeps the section to come back to", () => {
    expect(signInPath("/disputes")).toBe("/sign-in?next=%2Fdisputes");
    expect(signInPath("/ledger", true)).toBe(
      "/sign-in?expired=1&next=%2Fledger",
    );
  });

  it("adds nothing for the default section or the sign-in itself", () => {
    expect(signInPath("/")).toBe("/sign-in");
    expect(signInPath("/sign-in")).toBe("/sign-in");
  });
});
