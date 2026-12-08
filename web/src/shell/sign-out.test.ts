import { describe, expect, it } from "vitest";

import { signOutOutcome } from "./sign-out.js";

describe("signOutOutcome", () => {
  it("is out when the desk revoked the session, or it was already gone", () => {
    expect(signOutOutcome({ ok: true, status: 204, data: undefined })).toBe(
      "out",
    );
    const gone = { ok: false, status: 401, error: null } as const;
    expect(signOutOutcome(gone)).toBe("out");
  });

  it("stays in when the desk never heard it, or refused it", () => {
    for (const status of [0, 403, 429, 500, 503]) {
      const result = { ok: false, status, error: null } as const;
      expect({ status, outcome: signOutOutcome(result) }).toEqual({
        status,
        outcome: "failed",
      });
    }
  });
});
