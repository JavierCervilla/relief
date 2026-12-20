/**
 * Adversarial pass on RELE-84 (PR #63), Guardián round 2, a full pass. The promise attacked: the
 * chore lane holds on every path that writes a submission's steps (`not_applicable` is a chore's
 * alone; a chore's green J5 is its ACCEPTED, so it never waits for J6), and «una `chore` nunca entra
 * en la cola del adversario». `it.fails` is an open hardening finding: its body asserts the promise
 * and goes red the day the desk keeps it, so the fix-forward is noticed. `it` is a probe the desk
 * held, and stays as a gate.
 */


import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readingOf, type Judgement } from "../../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../../src/desk/store/sqlite-store.js";
import { choreOf } from "../../../desk/chore-fixtures.js";
import { Harness, leaseId, next, unitFixture } from "../../../desk/store/helpers.js";

type Name = "J1" | "J2" | "J3" | "J4" | "J5" | "J6";
type Status = "pass" | "pending" | "not_applicable" | "skipped";
const step = (name: Name, status: Status) => ({ step: name, status });
const EARLY = [step("J1", "pass"), step("J2", "pass"), step("J3", "pass")];
const CHORE_JUDGING: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, step("J4", "not_applicable"), step("J5", "pending"), step("J6", "not_applicable")],
};
const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

function submitted(handle: string, key: string): string {
  const lease = leaseId(next(store, handle));
  const result = store.submit({ handle, idempotencyKey: key, request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
  if ("error" in result) throw new Error(result.error);
  return result.submission.id;
}

describe("probes held on the write paths (RELE-84)", () => {
  it("a chore's green J5 listed after a pending J5 is refused on the first record", () => {
    store.seed(choreOf(unitFixture(1)));
    const id = submitted("alice", "chore-dup-j5");
    const steps = [...EARLY, step("J4", "not_applicable"), step("J5", "pending"), step("J5", "pass"), step("J6", "not_applicable")];
    expect(() => store.recordJudgement(id, { verdict: null, reason: null, steps })).toThrow();
    expect(store.adversarialPending("bob").pending.map((p) => p.submission_id)).not.toContain(id);
  });

  it("a chore's green J5 with J4 and J6 pending (no lane marks) is refused on the poller's record", () => {
    store.seed(choreOf(unitFixture(1)));
    const id = submitted("alice", "chore-no-marks");
    store.recordJudgement(id, CHORE_JUDGING);
    const steps = [...EARLY, step("J4", "pass"), step("J5", "pass"), step("J6", "pending")];
    expect(() => store.recordVerdict(id, { verdict: null, reason: null, steps })).toThrow();
    expect(store.pendingAdversarial().map((p) => p.id)).not.toContain(id);
  });

  it("a fix's green J5 with no verdict still waits for J6 (the rule is the chore's alone)", () => {
    store.seed(unitFixture(1));
    const id = submitted("alice", "fix-j6");
    const pending = [step("J4", "pending"), step("J5", "pending"), step("J6", "pending")];
    store.recordJudgement(id, { verdict: null, reason: null, steps: [...EARLY, ...pending] });
    const green = [step("J4", "pass"), step("J5", "pass"), step("J6", "pending")];
    store.recordVerdict(id, { verdict: null, reason: null, steps: [...EARLY, ...green] });
    expect(store.adversarialPending("bob").pending.map((p) => p.submission_id)).toContain(id);
  });

  it("a fix's J6 FAULT with not_applicable only on J6 is refused", () => {
    store.seed(unitFixture(1));
    const id = submitted("alice", "fix-j6-na");
    const pending = [step("J4", "pending"), step("J5", "pending"), step("J6", "pending")];
    store.recordJudgement(id, { verdict: null, reason: null, steps: [...EARLY, ...pending] });
    store.recordVerdict(id, { verdict: null, reason: null, steps: [...EARLY, step("J4", "pass"), step("J5", "pass"), step("J6", "pending")] });
    const waiting = store.pendingAdversarial().find((p) => p.id === id);
    if (waiting === undefined) throw new Error("the fix does not wait for J6");
    const forged: Judgement = {
      verdict: "FAULT",
      reason: "runner_lost",
      steps: [...EARLY, step("J4", "pass"), step("J5", "pass"), step("J6", "not_applicable")],
    };
    expect(() => store.recordAdversarial(id, forged, [], readingOf(waiting))).toThrow();
    expect(store.submission("alice", id)?.verdict).toBeNull();
  });
});
