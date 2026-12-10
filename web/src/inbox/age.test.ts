import { describe, expect, it } from "vitest";

import { ageOf, utcMinute } from "./age.js";

const AT = "2026-12-03T07:02:00Z";
const now = (iso: string) => Date.parse(iso);

describe("the age of a proposal", () => {
  it("in minutes, hours or days, rounded down", () => {
    expect(ageOf(AT, now("2026-12-03T07:02:30Z")).key).toBe("age.now");
    expect(ageOf(AT, now("2026-12-03T07:49:00Z"))).toEqual({
      key: "age.m", vars: { n: 47 },
    });
    expect(ageOf(AT, now("2026-12-03T10:05:00Z")).vars.n).toBe(3);
    expect(ageOf(AT, now("2026-12-05T08:00:00Z"))).toEqual({
      key: "age.d", vars: { n: 2 },
    });
  });

  it("a clock behind the desk reads as just now", () => {
    expect(ageOf(AT, now("2026-12-03T07:00:00Z")).key).toBe("age.now");
  });

  it("absolute to the minute, in UTC", () => {
    expect(utcMinute("2026-12-03T07:02:41.123Z")).toBe("2026-12-03 07:02 UTC");
    expect(utcMinute("2026-12-03T08:02:00+01:00")).toBe("2026-12-03 07:02 UTC");
  });
});
