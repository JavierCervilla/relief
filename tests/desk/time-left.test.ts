/**
 * RELE-66: `beat` and `next` tell the agent the desk's time (`now`) and the whole seconds left until
 * the lease's ceiling (`remaining_s`), so it plans against the desk's clock, not its own.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { NextResponseSchema, remainingS } from "../../src/desk/protocol.js";

const T = Date.parse("2026-12-01T10:00:00Z");

describe("remaining_s", () => {
  it("is the whole seconds until max_until, rounded down: never a second the lease does not have", () => {
    expect(remainingS(T + 10_000, T)).toBe(10);
    expect(remainingS(T + 10_999, T)).toBe(10);
    expect(remainingS(T + 999, T)).toBe(0);
  });

  it("is 0 at max_until and after it, never negative", () => {
    expect(remainingS(T, T)).toBe(0);
    expect(remainingS(T, T + 60_000)).toBe(0);
  });
});

describe("the leased answer of next carries a remaining_s that matches now and max_until", () => {
  const example = JSON.parse(readFileSync("docs/contracts/examples/NextResponse.leased.json", "utf8")) as Record<string, unknown>;

  it("the example holds: 10:00 to 13:00 is 10 800 s", () => {
    expect(NextResponseSchema.safeParse(example).success).toBe(true);
  });

  it.each([10_799, 10_801, 0])("refuses remaining_s %d for the same now and max_until", (remaining_s) => {
    expect(NextResponseSchema.safeParse({ ...example, remaining_s }).success).toBe(false);
  });

  it("refuses an answer without now or remaining_s", () => {
    for (const field of ["now", "remaining_s"]) {
      const without = Object.fromEntries(Object.entries(example).filter(([key]) => key !== field));
      expect(NextResponseSchema.safeParse(without).success).toBe(false);
    }
  });
});
