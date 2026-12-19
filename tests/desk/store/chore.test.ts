/**
 * The store's side of the chore lane (RELE-82): J5 green is a chore's ACCEPTED, written by the J4-J5
 * poller since J6 never runs on it. It accepts the unit and ends the lease like any ACCEPTED, never
 * queues a merge (a person reads the criteria first), and names `behavior` and `criteria` as
 * unreviewed. Only a chore's unit may be accepted that way.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SubmissionResponseSchema } from "../../../src/desk/protocol.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { choreOf } from "../chore-fixtures.js";
import { Harness, leaseId, next, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);

const step = (name: "J1" | "J2" | "J3" | "J4" | "J5" | "J6", status: "pass" | "pending" | "not_applicable") => ({ step: name, status });
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [step("J1", "pass"), step("J2", "pass"), step("J3", "pass"), step("J4", "not_applicable"), step("J5", "pending"), step("J6", "not_applicable")],
};
const ACCEPTED: Judgement = {
  verdict: "ACCEPTED",
  reason: null,
  steps: PASSED.steps.map((s) => (s.step === "J5" ? { ...s, status: "pass" as const } : s)),
};

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

function submitted(): string {
  const lease = leaseId(next(store, "alice"));
  const result = store.submit({ handle: "alice", idempotencyKey: "chore", request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  return result.submission.id;
}

describe("a chore's ACCEPTED", () => {
  it("J5 green accepts the unit, names behavior and criteria, and queues no merge", () => {
    store.seed(choreOf(unitFixture(1)));
    const id = submitted();
    expect(store.pendingVerdicts().map((p) => p.id)).toEqual([id]);
    store.recordVerdict(id, ACCEPTED);
    const submission = store.submission("alice", id);
    expect(submission?.verdict).toBe("ACCEPTED");
    expect(submission?.unreviewed).toEqual(["plan_drift", "scope_judgement", "ui_shape", "behavior", "criteria"]);
    expect(SubmissionResponseSchema.safeParse(submission).error?.issues ?? []).toEqual([]);
    expect(store.unit(unitFixture(1).id)?.state).toBe("accepted");
    expect(store.pendingAdversarial()).toEqual([]);
    expect(store.pendingMerges()).toEqual([]);
  });

  it("a fix's submission cannot be accepted by the poller, even shaped as a chore's", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const result = store.submit({ handle: "alice", idempotencyKey: "fix", request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
    if ("error" in result) throw new Error(result.error);
    const pending = (["J4", "J5", "J6"] as const).map((name) => step(name, "pending"));
    store.recordJudgement(result.submission.id, { verdict: null, reason: null, steps: [...PASSED.steps.slice(0, 3), ...pending] });
    expect(() => store.recordVerdict(result.submission.id, ACCEPTED)).toThrow();
    expect(store.submission("alice", result.submission.id)?.verdict).toBeNull();
  });

  it("the poller cannot write not_applicable on a fix's submission, whatever the verdict", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const result = store.submit({ handle: "alice", idempotencyKey: "fix", request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
    if ("error" in result) throw new Error(result.error);
    const pending = (["J4", "J5", "J6"] as const).map((name) => step(name, "pending"));
    store.recordJudgement(result.submission.id, { verdict: null, reason: null, steps: [...PASSED.steps.slice(0, 3), ...pending] });
    const failed = PASSED.steps.map((s) => (s.step === "J5" ? { ...s, status: "fail" as const } : s));
    expect(() => store.recordVerdict(result.submission.id, { verdict: "REJECTED", reason: "ci_red", steps: failed })).toThrow();
    expect(store.submission("alice", result.submission.id)?.verdict).toBeNull();
  });
});
