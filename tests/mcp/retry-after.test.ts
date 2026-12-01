/** `Retry-After` as the desk client reads it (RFC 9110 §10.2.3): a number of seconds, or nothing. */

import { describe, expect, it } from "vitest";

import { retryAfter } from "../../src/mcp/desk-client.js";

const NOW = Date.parse("2030-01-01T00:00:00Z");
const at = (offsetS: number) => new Date(NOW + offsetS * 1000).toUTCString();

describe("retryAfter", () => {
  it("reads delta-seconds and an HTTP-date against the clock, clamped to 0…86400", () => {
    expect(retryAfter("30", NOW)).toBe(30);
    expect(retryAfter(at(60), NOW)).toBe(60);
    expect(retryAfter(at(-60), NOW)).toBe(0);
    expect(retryAfter(at(200_000), NOW)).toBe(86_400);
    expect(retryAfter("99999999", NOW)).toBe(86_400);
  });

  it("anything else is no number at all", () => {
    for (const value of ["-5", "30.5", "1e3", "2030-01-01", "Tue, 1 Jan 2030 00:01:00 GMT", "soon", ""]) {
      expect({ value, seconds: retryAfter(value, NOW) }).toEqual({ value, seconds: null });
    }
    expect(retryAfter(null, NOW)).toBeNull();
    // A day name that is not the date's (1 Jan 2030 is a Tuesday) makes it no date.
    expect(retryAfter("Wed, 01 Jan 2030 00:01:00 GMT", NOW)).toBeNull();
  });

});
