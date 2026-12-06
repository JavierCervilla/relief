/**
 * Adversarial pass on RELE-40 in the store: a person withdraws a unit while an agent's submission
 * on it is still being judged. `it.fails` is an open finding left for fix forward (its body asserts
 * the behaviour wanted); it turns red once fixed, to be flipped to `it`.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const U1 = "U-relief-0001";
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PENDING = (["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...PENDING] };
const FIVE = (["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const }));
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  store.seed(unitFixture(1));
});
afterEach(() => h.dispose());

function submitted(): string {
  const lease = leaseId(next(store, "alice"));
  const request = { lease_id: lease, pr_url: PR, head_sha: "a".repeat(40) };
  const result = store.submit({ handle: "alice", idempotencyKey: "submit-1", request });
  if ("error" in result) throw new Error(result.error);
  return result.submission.id;
}

const withdraw = () => store.decide(U1, { kind: "withdraw", by: "maintainer", sub: "user_01A", reason: "obsolete" });

describe("A5 · withdraw while the judge works on the agent's submission", () => {
  it.fails("fix-forward H1: J1-J3 passing after the withdraw does not count against the agent's precision", () => {
    const id = submitted();
    expect(withdraw()).toMatchObject({ decided: true, state: "withdrawn" });
    store.recordJudgement(id, PASSED);
    const submission = store.submission("alice", id);
    const precision = store.status("alice").precision;
    expect({ verdict: submission?.verdict, rejected: precision.rejected }).toEqual({ verdict: null, rejected: 0 });
  });

  it.fails("fix-forward H2: a submission waiting for J6 on a withdrawn unit is not handed to the adversary", () => {
    const id = submitted();
    store.recordJudgement(id, PASSED);
    store.recordVerdict(id, GREEN);
    expect(store.adversarialPending("eve").pending.map((p) => p.submission_id)).toEqual([id]);
    expect(withdraw()).toMatchObject({ decided: true, state: "withdrawn" });
    expect(store.adversarialPending("eve").pending).toEqual([]);
  });
});
