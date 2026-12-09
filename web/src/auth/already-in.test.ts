import { describe, expect, it } from "vitest";

import { alreadyIn } from "./already-in.js";

const q = (s: string) => new URLSearchParams(s);

describe("alreadyIn", () => {
  it("sends a signed-in person on to the section they asked for", () => {
    expect(alreadyIn(q(""), false)).toBe("/inbox");
    expect(alreadyIn(q("next=/ledger&lang=es"), false)).toBe("/ledger");
    expect(alreadyIn(q("expired=1&next=/review"), false)).toBe("/review");
  });

  it("never to another origin", () => {
    expect(alreadyIn(q("next=//evil.example"), false)).toBe("/inbox");
  });

  it("leaves a login in flight alone", () => {
    expect(alreadyIn(q("code=c&state=s"), false)).toBeNull();
    expect(alreadyIn(q("error=access_denied"), false)).toBeNull();
    expect(alreadyIn(q(""), true)).toBeNull();
  });
});
