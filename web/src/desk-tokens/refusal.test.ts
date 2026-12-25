import { describe, expect, it, vi } from "vitest";

import { mayHaveLanded, refusal, waitOf } from "./refusal.js";

const refused = (status: number, retry_after_s?: number) => ({
  ok: false as const,
  status,
  error: { error: "rate_limited" as const, message: "m", retry_after_s },
});

describe("refusal", () => {
  it("ends the session on a 401 and says so", () => {
    const expired = vi.fn();
    expect(refusal(refused(401), expired).key).toBe("inbox.expired");
    expect(expired).toHaveBeenCalledOnce();
  });

  it("says any other refusal and keeps the session", () => {
    const expired = vi.fn();
    expect(refusal(refused(503), expired).key).toBe("inbox.down");
    expect(expired).not.toHaveBeenCalled();
  });
});

describe("mayHaveLanded", () => {
  it("is false only when the desk said it did nothing", () => {
    expect([401, 429].map((s) => mayHaveLanded(refused(s)))).toEqual([false, false]);
    expect([0, 404, 500, 503].every((s) => mayHaveLanded(refused(s)))).toBe(true);
  });
});

describe("waitOf", () => {
  it("waits one second more than the desk asks", () => {
    expect(waitOf(refused(429, 3), 1)).toBe(4000);
    expect(waitOf(refused(429, 5), 1)).toBe(6000);
    expect(waitOf(refused(429, 0), 1)).toBe(2000);
    expect(waitOf(refused(429), 1)).toBe(2000);
  });

  it("says a long wait, a spent patience and any other refusal", () => {
    expect(waitOf(refused(429, 6), 1)).toBeNull();
    expect(waitOf(refused(429, 1), 0)).toBeNull();
    expect(waitOf(refused(503), 1)).toBeNull();
  });
});
