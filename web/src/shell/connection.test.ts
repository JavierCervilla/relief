import { describe, expect, it } from "vitest";

import { nextState } from "./connection.js";

describe("nextState", () => {
  it("an answer from the desk is online, even a refusal", () => {
    expect(nextState("offline", 200)).toBe("online");
    expect(nextState("retrying", 429)).toBe("online");
  });

  it("one miss is retrying, the next is offline", () => {
    expect(nextState("online", 0)).toBe("retrying");
    expect(nextState("retrying", 503)).toBe("offline");
    expect(nextState("offline", 0)).toBe("offline");
  });
});
