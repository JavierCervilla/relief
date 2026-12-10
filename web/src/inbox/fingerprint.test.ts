import { describe, expect, it } from "vitest";

import { fingerprintLabel, fingerprintLevels } from "./fingerprint.js";

// The levels of the approved canvas (RELE-37, lienzo-spec §0).
const SIGNED =
  "bc3dd89470600cd9c1cffd3a0dc892c5eabe155e5165ca26f3a22ff776e5d93b";
const CANVAS =
  "5 1 6 4 3 3 0 6 6 6 7 1 0 6 4 6 7 5 0 2 2 3 6 1 7 5 1 7 3 7 6 1";

describe("the fingerprint", () => {
  it("is 32 ticks, the 3 high bits of each byte", () => {
    expect(fingerprintLevels(SIGNED).join(" ")).toBe(CANVAS);
  });

  it("covers the extremes 0 and 7", () => {
    const levels = fingerprintLevels(`00ff1fe0${"0".repeat(56)}`);
    expect(levels.slice(0, 4)).toEqual([0, 7, 0, 7]);
    expect(levels).toHaveLength(32);
  });

  it("draws nothing for what is not a sha256", () => {
    expect(fingerprintLevels("bc3d")).toEqual([]);
    expect(fingerprintLevels(SIGNED.toUpperCase())).toEqual([]);
  });

  it("reads as the first 8 hex digits in two groups", () => {
    expect(fingerprintLabel(SIGNED)).toBe("bc3d d894");
  });
});
