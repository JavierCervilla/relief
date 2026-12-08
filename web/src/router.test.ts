import { describe, expect, it } from "vitest";

import { plainClick, safeNext } from "./router.js";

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
