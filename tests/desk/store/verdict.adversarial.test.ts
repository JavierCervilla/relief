/**
 * Adversarial pass, RELE-12 round 1, on what a verdict does to the lease and the unit: the 60-min
 * judge deadline against the lease's `max_until`, FAULT farming, the third REJECTED's cooldown and
 * two desks recording at once. The promise attacked: "a FAULT never counts against you: no
 * submission spent, no cooldown" (JOIN), and the third REJECTED keeps the unit from that handle only,
 * for 60 minutes. `it.fails` is an open finding (its body asserts the promise); `it` is a probe the
 * desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { JUDGE_CHECK } from "../../../src/desk/judge/red-step.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement, SubmitResult } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { FakeForge, FakeJudgeChecks, PR_URL, reportOf } from "../judge/scenarios.js";
import { checkedStatus, expectBeat, Harness, leaseId, next, unitFixture, whyNone } from "./helpers.js";

const U1 = "U-relief-0001";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};
const later = (verdict: "REJECTED" | "FAULT", reason: Judgement["reason"]): Judgement => ({
  verdict,
  reason,
  steps: [...EARLY, { step: "J4", status: "fail", detail: "x" }, { step: "J5", status: "skipped" }, { step: "J6", status: "skipped" }],
});
const FAULT = later("FAULT", "job_cancelled");
const REJECTED = later("REJECTED", "red_still_red");

let h: Harness;
let store: SqliteDeskStore;
let forge: FakeForge;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  forge = new FakeForge();
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks };
});
afterEach(() => h.dispose());

let keys = 0;
function submit(lease: string, n: number, handle = "alice"): SubmitResult {
  keys += 1;
  return store.submit({ handle, idempotencyKey: `vadv-${keys}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: sha(n) } });
}
function judging(lease: string, n: number): string {
  const result = submit(lease, n);
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  forge.open(PR_URL, "alice", sha(n));
  return result.submission.id;
}
/** Moves the clock `minutes` on, beating the lease every 5 minutes as JOIN asks. */
function beatFor(lease: string, minutes: number): void {
  for (let m = 0; m < minutes; m += 5) {
    h.clock.advance(Math.min(5, minutes - m));
    store.beat("alice", lease);
  }
}

describe("H2 · A8 · the judge's 60 minutes run past the lease's max_until", () => {
  // A warmup lease lives at most 1 hour. Alice beats every 5 minutes, submits at minute 50 and keeps
  // beating; CI never reports (a runner lost: ours). At max_until the lease lapses during judging,
  // and the lapse is charged to her: an `expired` attempt, the 60-min unit cooldown and +1 in the
  // I14 streak. The FAULT runner_lost that follows says "not your code" and "no cooldown".
  it("a FAULT runner_lost on a submission made in time leaves the agent no cooldown and no lapse", async () => {
    store.seed(unitFixture(1, "warmup"));
    const lease = leaseId(next(store, "alice"));
    beatFor(lease, 50);
    const id = judging(lease, 1);
    checks.set(sha(1), JUDGE_CHECK, null);
    beatFor(lease, 60);
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.reason).toBe("runner_lost");
    expect(store.unit(U1)?.state).toBe("open");
    expect(checkedStatus(store, "alice").cooldowns).toEqual([]);
    expect(store.unit(U1)?.failed_attempts.filter((a) => a.handle === "alice")).toEqual([]);
    expect(whyNone(next(store, "alice"))).toBe(`leased ${U1}`);
  });

  it("probe: the same submission on a solid lease (3 h): FAULT runner_lost, unit back to the live lease, no cooldown", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    beatFor(lease, 50);
    const id = judging(lease, 1);
    checks.set(sha(1), JUDGE_CHECK, null);
    beatFor(lease, 60);
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.reason).toBe("runner_lost");
    expect(store.unit(U1)?.state).toBe("leased");
    expect(checkedStatus(store, "alice").cooldowns).toEqual([]);
  });
});

describe("FAULT farming and the third REJECTED (held)", () => {
  it("one FAULT and three REJECTED: the third ends the lease; no fifth submission; 60 min for alice only", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    store.recordVerdict(judging(lease, 1), FAULT);
    for (const n of [2, 3, 4]) store.recordVerdict(judging(lease, n), REJECTED);
    expect(store.unit(U1)?.state).toBe("open");
    expect(submit(lease, 5)).toEqual({ error: "too_many" });
    expect(whyNone(next(store, "alice"))).not.toBe(`leased ${U1}`);
    h.clock.advance(59);
    expect(whyNone(next(store, "alice"))).not.toBe(`leased ${U1}`);
    h.clock.advance(1);
    expect(whyNone(next(store, "alice"))).toBe(`leased ${U1}`);
  });

  it("another handle gets the unit at once after alice's third REJECTED", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    for (const n of [1, 2, 3]) store.recordVerdict(judging(lease, n), REJECTED);
    expect(whyNone(next(store, "bob"))).toBe(`leased ${U1}`);
  });

  it("FAULT, REJECTED, FAULT: needs_review, and the lease takes no other submission", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    store.recordVerdict(judging(lease, 1), FAULT);
    store.recordVerdict(judging(lease, 2), REJECTED);
    store.recordVerdict(judging(lease, 3), FAULT);
    expect(store.unit(U1)?.state).toBe("needs_review");
    // Taken (one FAULT-free submission so far) but on an ended lease: no unit to hold, J1 will refuse it.
    const fourth = submit(lease, 4);
    // RELE-12 fix round 3 (H6): refused before it is stored, instead of stored with no unit.
    expect("error" in fourth ? fourth.error : fourth.submission.unit).toBe("lease_gone");
    expect(store.unit(U1)?.state).toBe("needs_review");
    expect(whyNone(next(store, "bob"))).not.toBe(`leased ${U1}`);
  });

  it("two desks on the same file record different verdicts: the first wins, one attempt", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    for (const n of [1, 2]) store.recordVerdict(judging(lease, n), REJECTED);
    const third = judging(lease, 3);
    const other = h.open();
    other.recordVerdict(third, REJECTED);
    store.recordVerdict(third, FAULT);
    expect(store.submission("alice", third)?.verdict).toBe("REJECTED");
    expect(store.unit(U1)?.failed_attempts.filter((a) => a.reason === "rejected")).toHaveLength(1);
  });

  it("a beat after the third REJECTED is 410 and does not bring the unit back", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    for (const n of [1, 2, 3]) store.recordVerdict(judging(lease, n), REJECTED);
    expect(() => expectBeat(store.beat("alice", lease))).toThrow();
    expect(store.unit(U1)?.state).toBe("open");
  });
});

describe("the deadline (held)", () => {
  it("a forge down until minute 61 that then answers with a decided red: the red, not runner_lost", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const id = judging(lease, 1);
    checks.reports.set(sha(1), reportOf(sha(1), ["failed", "failed", "failed"]));
    forge.down = true;
    beatFor(lease, 59);
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.verdict).toBeNull();
    forge.down = false;
    beatFor(lease, 2);
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.reason).toBe("red_still_red");
  });
});
