/** The limiters forget what holds nothing back (RELE-38 round 1): memory follows recent callers. */

import { describe, expect, it } from "vitest";

import { BurstLimiter, RATE_INTERVAL_MS, RateLimiter, SWEEP_AT } from "../../src/http/rate-limit.js";

const T0 = 1_000_000;

describe("RateLimiter eviction", () => {
  it("drops expired slots once the map reaches the sweep size", () => {
    const limiter = new RateLimiter();
    for (let i = 0; i < SWEEP_AT; i++) expect(limiter.take(`k${i}`, T0)).toBeNull();
    expect(limiter.size).toBe(SWEEP_AT);
    expect(limiter.take("fresh", T0 + RATE_INTERVAL_MS)).toBeNull();
    expect(limiter.size).toBe(1);
    // A swept key had an expired slot: it may go, as it could before.
    expect(limiter.take("k0", T0 + RATE_INTERVAL_MS)).toBeNull();
  });

  it("keeps live slots: a caller still waiting keeps waiting", () => {
    const limiter = new RateLimiter();
    for (let i = 0; i < SWEEP_AT; i++) limiter.take(`k${i}`, T0);
    expect(limiter.take("fresh", T0 + 1_000)).toBeNull();
    expect(limiter.size).toBe(SWEEP_AT + 1);
    expect(limiter.take("k0", T0 + 1_000)).toBe(1);
  });

  it("does not grow past the sweep size with a stream of one-off callers", () => {
    const limiter = new RateLimiter();
    for (let i = 0; i < 20 * SWEEP_AT; i++) limiter.take(`one-off-${i}`, T0 + i * RATE_INTERVAL_MS);
    expect(limiter.size).toBeLessThanOrEqual(SWEEP_AT);
  });
});

describe("BurstLimiter eviction", () => {
  it("drops buckets that refilled to the brim, and keeps the drained ones", () => {
    const limiter = new BurstLimiter(2, 1_000);
    limiter.take("drained", T0);
    limiter.take("drained", T0);
    for (let i = 1; i < SWEEP_AT; i++) limiter.take(`k${i}`, T0);
    expect(limiter.size).toBe(SWEEP_AT);
    // At T0 + 1 s the one-token buckets are full again; "drained" has one token of two.
    expect(limiter.take("fresh", T0 + 1_000)).toBeNull();
    expect(limiter.size).toBe(2);
    expect(limiter.take("drained", T0 + 1_000)).toBeNull();
    expect(limiter.take("drained", T0 + 1_000)).toBe(1);
  });

  it("does not grow past the sweep size with a stream of one-off callers", () => {
    const limiter = new BurstLimiter();
    for (let i = 0; i < 20 * SWEEP_AT; i++) limiter.take(`one-off-${i}`, T0 + i * 1_000);
    expect(limiter.size).toBeLessThanOrEqual(SWEEP_AT);
  });
});
