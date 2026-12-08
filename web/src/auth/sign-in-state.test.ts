import { describe, expect, it } from "vitest";

import { initialSignIn } from "./sign-in-state.js";

const q = (s: string) => new URLSearchParams(s);

describe("initialSignIn", () => {
  it("starts with no query and no login in flight", () => {
    expect(initialSignIn(q(""), false)).toEqual({
      kind: "start",
      next: "/inbox",
      expired: false,
    });
  });

  it("asks to check the email while a login is in flight", () => {
    expect(initialSignIn(q("next=/ledger"), true)).toEqual({
      kind: "check-email",
      next: "/ledger",
    });
  });

  it("finishes when the issuer sent a code back", () => {
    expect(initialSignIn(q("code=c&state=s"), true)).toEqual({
      kind: "finishing",
    });
  });

  it("says the session expired, and where it goes back to", () => {
    expect(initialSignIn(q("expired=1&next=/disputes"), false)).toEqual({
      kind: "start",
      next: "/disputes",
      expired: true,
    });
  });

  it("fails on an issuer error, never trusting its next", () => {
    expect(initialSignIn(q("error=access_denied&next=//x"), true)).toEqual({
      kind: "failed",
      next: "/inbox",
    });
  });
});
