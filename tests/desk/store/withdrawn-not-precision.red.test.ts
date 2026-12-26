/**
 * Red test of a Relevo desk unit, from the adversarial pass on RELE-19 (H1): a person withdraws the
 * unit while the judge works on a submission. The lease is no longer live, so the submission ends
 * `REJECTED lease_invalid`, and `status.precision` counts it against an agent that did nothing wrong.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "./helpers.js";

const U1 = "U-relief-0001";
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [
    ...(["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const })),
    ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const })),
  ],
};

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  store.seed(unitFixture(1));
});
afterEach(() => h.dispose());

describe("A5 · a withdrawal while the judge works", () => {
  it("does not count against the agent's precision", () => {
    const request = { lease_id: leaseId(next(store, "alice")), pr_url: "https://github.com/javiercervilla/relief/pull/7", head_sha: "a".repeat(40) };
    const sent = store.submit({ handle: "alice", idempotencyKey: "submit-1", request });
    if ("error" in sent) throw new Error(sent.error);
    h.clock.advance(1);
    expect(store.decide(U1, { kind: "withdraw", by: "maintainer", sub: "user_01A", reason: "obsolete" })).toMatchObject({ state: "withdrawn" });
    h.clock.advance(1);
    store.recordJudgement(sent.submission.id, PASSED);
    expect(store.status("alice").precision.rejected).toBe(0);
  });
});
