/**
 * Adversarial pass, RELE-12 round 2, on the fix of H2: a lease that lapses while its unit is held by
 * a judging submission is no longer charged (no `expired` attempt, no cooldown, no I14 streak). The
 * promise attacked: the third REJECTED of a lease ends it and the unit "is not offered to you again
 * for 60 minutes" (JOIN), and a FAULT still costs nothing. `it.fails` is an open finding (its body
 * asserts the promise); `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement, SubmitResult } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { PR_URL } from "../judge/scenarios.js";
import { checkedStatus, Harness, leaseId, next, unitFixture, whyNone } from "./helpers.js";

const U1 = "U-relief-0001";
const U2 = "U-relief-0002";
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
const FAULT = later("FAULT", "runner_lost");
const REJECTED = later("REJECTED", "red_still_red");

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

let keys = 0;
function submit(lease: string, n: number): SubmitResult {
  keys += 1;
  return store.submit({ handle: "alice", idempotencyKey: `vadv2-${keys}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: sha(n) } });
}
function judging(lease: string, n: number): string {
  const result = submit(lease, n);
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  return result.submission.id;
}
function beatFor(lease: string, minutes: number): void {
  for (let m = 0; m < minutes; m += 5) {
    h.clock.advance(Math.min(5, minutes - m));
    store.beat("alice", lease);
  }
}

describe("H3 · A8/A4 · the third REJECTED after an uncharged lapse at max_until", () => {
  // A warmup lease (1 h). Alice beats every 5 min; her first two submissions are REJECTED; she sends
  // the third at minute 50 and keeps beating. The lease reaches max_until while it is judged (no
  // longer charged, the H2 fix) and the third REJECTED lands at minute 70 on a lease that is not
  // live: nothing ends it, no `rejected` attempt, no cooldown. Alice takes the unit back at once.
  it("the third REJECTED of the lease still keeps the unit from alice for 60 min", () => {
    store.seed(unitFixture(1, "warmup"));
    const lease = leaseId(next(store, "alice"));
    beatFor(lease, 5);
    store.recordVerdict(judging(lease, 1), REJECTED);
    beatFor(lease, 5);
    store.recordVerdict(judging(lease, 2), REJECTED);
    beatFor(lease, 40);
    const third = judging(lease, 3);
    beatFor(lease, 20);
    store.recordVerdict(third, REJECTED);
    expect(store.status("alice").precision.rejected).toBe(3);
    expect(store.unit(U1)?.state).toBe("open");
    expect(store.unit(U1)?.failed_attempts).toContainEqual(expect.objectContaining({ handle: "alice", reason: "rejected" }));
    expect(checkedStatus(store, "alice").cooldowns).toContainEqual(expect.objectContaining({ scope: "unit", unit_id: U1 }));
    expect(whyNone(next(store, "alice"))).not.toBe(`leased ${U1}`);
  });

  it("probe: the same three REJECTED on a live lease: lease ended, rejected attempt, 60 min cooldown", () => {
    store.seed(unitFixture(1, "warmup"));
    const lease = leaseId(next(store, "alice"));
    for (const n of [1, 2, 3]) {
      beatFor(lease, 5);
      store.recordVerdict(judging(lease, n), REJECTED);
    }
    expect(whyNone(next(store, "alice"))).not.toBe(`leased ${U1}`);
  });
});

describe("H5 · A4 · lease churn: submit, stop beating, REJECTED, lease the unit again", () => {
  // Alice submits and stops beating (JOIN asks her to keep beating; she does not). The lease lapses
  // while judged: not charged. The REJECTED lands on a lease that is not live: no `rejected`
  // attempt, no cooldown, and the unit is open. She leases it again with a new pull request (one per
  // lease, as JOIN asks) and repeats: six REJECTED on one unit in 96 minutes, and the unit's
  // `failed_attempts` keeps no trace of any of her six leases.
  it("six REJECTED on one unit by one handle leave a trace and a cooldown", () => {
    store.seed(unitFixture(1));
    const leased: string[] = [];
    for (let n = 1; n <= 6; n++) {
      const r = next(store, "alice");
      leased.push(whyNone(r));
      if (r.lease === null) break;
      const pr = `https://github.com/javiercervilla/relief/pull/${100 + n}`;
      const sent = store.submit({ handle: "alice", idempotencyKey: `churn-${n}`, request: { lease_id: r.lease.id, pr_url: pr, head_sha: sha(n) } });
      if ("error" in sent) throw new Error(sent.error);
      store.recordJudgement(sent.submission.id, PASSED);
      h.clock.advance(16);
      store.recordVerdict(sent.submission.id, REJECTED);
    }
    expect(store.unit(U1)?.failed_attempts.filter((a) => a.handle === "alice").length).toBeGreaterThan(0);
    expect(leased.filter((w) => w === `leased ${U1}`).length).toBeLessThanOrEqual(3);
  });
});

describe("the H2 fix (held)", () => {
  it("lapse at max_until, then FAULT: the unit is open and alice takes it again at once", () => {
    store.seed(unitFixture(1, "warmup"));
    const lease = leaseId(next(store, "alice"));
    beatFor(lease, 50);
    const id = judging(lease, 1);
    beatFor(lease, 20);
    store.recordVerdict(id, FAULT);
    expect(checkedStatus(store, "alice").cooldowns).toEqual([]);
    expect(whyNone(next(store, "alice"))).toBe(`leased ${U1}`);
  });

  // Fix round 2 changed this probe: the lapse is deferred, not forgiven, so a REJECTED settles it as
  // a normal lapse (a FAULT would forgive it, see the probe above).
  it("lapse while judged, then alice takes another unit; a REJECTED on the first settles the lapse", () => {
    store.seed(unitFixture(1, "warmup"));
    store.seed(unitFixture(2));
    const lease = leaseId(next(store, "alice"));
    beatFor(lease, 50);
    const id = judging(lease, 1);
    beatFor(lease, 15);
    expect(whyNone(next(store, "alice"))).toBe(`leased ${U2}`);
    expect(store.unit(U1)?.state).toBe("submitted");
    store.recordVerdict(id, REJECTED);
    expect(store.unit(U1)?.state).toBe("open");
    expect(store.unit(U1)?.failed_attempts).toContainEqual(expect.objectContaining({ handle: "alice", reason: "expired" }));
    expect(checkedStatus(store, "alice").cooldowns).toContainEqual(expect.objectContaining({ scope: "unit", unit_id: U1 }));
  });

  it("a lapse with no submission judging is still charged (attempt and cooldown)", () => {
    store.seed(unitFixture(1));
    leaseId(next(store, "alice"));
    h.clock.advance(16);
    expect(store.unit(U1)?.failed_attempts).toContainEqual(expect.objectContaining({ handle: "alice", reason: "expired" }));
    expect(whyNone(next(store, "alice"))).not.toBe(`leased ${U1}`);
  });

  it("a lapse while a REJECTED already settled (no judging left) is charged", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    store.recordVerdict(judging(lease, 1), REJECTED);
    h.clock.advance(16);
    expect(store.unit(U1)?.failed_attempts).toContainEqual(expect.objectContaining({ handle: "alice", reason: "expired" }));
  });
});
