import { describe, expect, it } from "vitest";

import { en } from "../i18n/en.js";
import { es } from "../i18n/es.js";
import { REJECT_REASONS, reasonKey } from "./reasons.js";

describe("the reasons to reject", () => {
  it("are the desk's seven codes, each with a gloss in both languages", () => {
    expect(REJECT_REASONS).toHaveLength(7);
    for (const reason of REJECT_REASONS) {
      expect(en[reasonKey(reason)]).toBeTruthy();
      expect(es[reasonKey(reason)]).toBeTruthy();
    }
    expect(en[reasonKey("wrong_failure")]).toBe(
      "The test does not fail for the right reason",
    );
  });
});
