import { describe, expect, it } from "vitest";

import { MAX_FEATURE_REASON } from "../../../src/desk/feature-request-protocol.js";
import { reasonProblem } from "./reason.js";

describe("the reason of a mark", () => {
  it("is required: an empty or blank reason is not sent", () => {
    expect(reasonProblem("")).toBe("empty");
    expect(reasonProblem("  \n ")).toBe("empty");
  });

  it("takes what the desk takes", () => {
    expect(reasonProblem("On the roadmap.\nNext release.")).toBeNull();
    expect(reasonProblem("x".repeat(MAX_FEATURE_REASON))).toBeNull();
  });

  it("says what the desk would refuse before sending", () => {
    expect(reasonProblem("x".repeat(MAX_FEATURE_REASON + 1))).toBe("invalid");
    expect(reasonProblem("hidden\u202Etext")).toBe("invalid");
  });
});
