/**
 * Verdicts of J4-J5 in the store (RELE-12): recorded once, what a FAULT and a REJECTED do to the
 * lease and the unit, the third REJECTED, and the end of the hold of RELE-11.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement, SubmitResult } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { checkedStatus, expectGone, Harness, leaseId, next, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const U1 = "U-relief-0001";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);

let h: Harness;
let store: SqliteDeskStore;
let lease = "";
beforeEach(() => {
  h = new Harness();
  store = h.open();
  store.seed(unitFixture(1));
  lease = leaseId(next(store, "alice"));
});
afterEach(() => h.dispose());

const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
const later = (verdict: "REJECTED" | "FAULT", reason: Judgement["reason"]): Judgement => ({
  verdict,
  reason,
  steps: [...EARLY, { step: "J4", status: "fail", detail: "x" }, { step: "J5", status: "skipped" }, { step: "J6", status: "skipped" }],
});
const FAULT = later("FAULT", "job_cancelled");
const REJECTED = later("REJECTED", "red_still_red");
const GREEN: Judgement = { verdict: null, reason: null, steps: [...EARLY, { step: "J4", status: "pass" }, { step: "J5", status: "pass" }, { step: "J6", status: "pending" }] };

let keys = 0;
function submit(n: number): SubmitResult {
  keys += 1;
  return store.submit({ handle: "alice", idempotencyKey: `verdict-${keys}`, request: { lease_id: lease, pr_url: PR, head_sha: sha(n) } });
}

/** A submission of head `n`, J1-J3 passed: judging. */
function judging(n: number): string {
  const result = submit(n);
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  return result.submission.id;
}

const state = () => store.unit(U1)?.state;

describe("recordVerdict", () => {
  it("records once: a second verdict changes nothing", () => {
    const id = judging(1);
    store.recordVerdict(id, REJECTED);
    store.recordVerdict(id, FAULT);
    expect(store.submission("alice", id)).toMatchObject({ verdict: "REJECTED", reason: "red_still_red" });
  });

  it("never records ACCEPTED", () => {
    const id = judging(1);
    expect(() => store.recordVerdict(id, { ...GREEN, verdict: "ACCEPTED" as never })).toThrow();
    expect(store.submission("alice", id)?.verdict).toBeNull();
  });

  it("J4-J5 green: J6 pending, the unit stays submitted, and the poller has nothing left on it", () => {
    const id = judging(1);
    expect(store.pendingVerdicts().map((p) => p.id)).toEqual([id]);
    store.recordVerdict(id, GREEN);
    expect(store.submission("alice", id)).toMatchObject({ verdict: null, steps: GREEN.steps });
    expect(state()).toBe("submitted");
    expect(store.pendingVerdicts()).toEqual([]);
  });

  it("a REJECTED after the lease was released (out_of_time) while judging: the unit goes back to open", () => {
    const id = judging(1);
    store.release("alice", { lease_id: lease, reason: "out_of_time" });
    expect(state()).toBe("submitted");
    store.recordVerdict(id, REJECTED);
    expect(state()).toBe("open");
  });

  it("a FAULT after the lease lapsed while judging: the unit goes back to open", () => {
    const id = judging(1);
    h.clock.advance(16);
    store.recordVerdict(id, FAULT);
    expect(state()).toBe("open");
  });

  it("a verdict never moves a unit the person withdrew while it was judged", () => {
    const id = judging(1);
    store.withdraw(U1);
    store.recordVerdict(id, REJECTED);
    expect(state()).toBe("withdrawn");
  });
});

describe("FAULT is never the agent's", () => {
  it("the first FAULT gives the unit back to the lease", () => {
    store.recordVerdict(judging(1), FAULT);
    expect(state()).toBe("leased");
  });

  it("a FAULT spends no submission: after a FAULT and two REJECTED, a fourth submission is taken", () => {
    store.recordVerdict(judging(1), FAULT);
    store.recordVerdict(judging(2), REJECTED);
    store.recordVerdict(judging(3), REJECTED);
    expect("error" in submit(4)).toBe(false);
  });

  it("precision does not count it", () => {
    store.recordVerdict(judging(1), FAULT);
    expect(checkedStatus(store, "alice").precision).toEqual({ accepted: 0, rejected: 0, window_days: 30 });
  });

  it("the second FAULT of the lease: needs_review, the lease ends, a beat is 410, no cooldown", () => {
    store.recordVerdict(judging(1), FAULT);
    store.recordVerdict(judging(2), FAULT);
    expect(state()).toBe("needs_review");
    expectGone(store.beat("alice", lease), "lease_lost");
    expect(state()).toBe("needs_review");
    const status = checkedStatus(store, "alice");
    expect(status.leases).toEqual([]);
    expect(status.cooldowns).toEqual([]);
  });

  it.each([
    ["released out_of_time", () => store.release("alice", { lease_id: lease, reason: "out_of_time" })],
    ["lapsed", () => h.clock.advance(16)],
  ] as const)("the second FAULT with the lease already %s: needs_review all the same", (_, end) => {
    store.recordVerdict(judging(1), FAULT);
    const id = judging(2);
    end();
    store.recordVerdict(id, FAULT);
    expect(state()).toBe("needs_review");
  });

  it("the second FAULT does not move a unit the person withdrew while it was judged", () => {
    store.recordVerdict(judging(1), FAULT);
    const id = judging(2);
    store.withdraw(U1);
    store.recordVerdict(id, FAULT);
    expect(state()).toBe("withdrawn");
  });

  it("needs_review adds nothing to the I14 streak: two lapses after it leave no handle cooldown", () => {
    store.seed(unitFixture(2));
    store.seed(unitFixture(3));
    store.recordVerdict(judging(1), FAULT);
    store.recordVerdict(judging(2), FAULT);
    for (let i = 0; i < 2; i++) {
      leaseId(next(store, "alice"));
      h.clock.advance(16);
    }
    expect(checkedStatus(store, "alice").cooldowns.filter((c) => c.scope === "handle")).toEqual([]);
  });
});

describe("the third REJECTED of a lease", () => {
  function thrice(): void {
    for (const n of [1, 2, 3]) store.recordVerdict(judging(n), REJECTED);
  }

  it("ends the lease and the unit goes back to open", () => {
    thrice();
    expect(state()).toBe("open");
    expectGone(store.beat("alice", lease), "lease_lost");
  });

  it("records a rejected attempt in failed_attempts", () => {
    thrice();
    expect(store.unit(U1)?.failed_attempts).toContainEqual(expect.objectContaining({ handle: "alice", reason: "rejected", lease_id: lease }));
  });

  it("keeps the unit from that handle for 60 min, not from another", () => {
    thrice();
    expect(next(store, "alice").lease).toBeNull();
    expect(next(store, "bob").lease?.unit_id).toBe(U1);
  });

  it("counts REJECTED of J1-J3 too", () => {
    store.recordVerdict(judging(1), REJECTED);
    store.recordVerdict(judging(2), REJECTED);
    const third = submit(3);
    if ("error" in third) throw new Error(third.error);
    store.recordJudgement(third.submission.id, { ...REJECTED, reason: "scope_violation", steps: [...EARLY.slice(0, 2), { step: "J3", status: "fail" }] });
    expect(state()).toBe("open");
  });

  it("on a lease that lapsed long before (no lapse cooldown left): 60 min from the third REJECTED", () => {
    store.recordVerdict(judging(1), REJECTED);
    store.recordVerdict(judging(2), REJECTED);
    const third = judging(3);
    h.clock.advance(80);
    store.recordVerdict(third, REJECTED);
    expect(state()).toBe("open");
    expect(next(store, "alice").lease).toBeNull();
    h.clock.advance(61);
    expect(next(store, "alice").lease?.unit_id).toBe(U1);
  });

  it("a J1 REJECTED landing long after a plain lapse (charged at its expiry): 60 min from that verdict", () => {
    store.recordVerdict(judging(1), REJECTED);
    store.recordVerdict(judging(2), REJECTED);
    const third = submit(3);
    if ("error" in third) throw new Error(third.error);
    h.clock.advance(80);
    store.recordJudgement(third.submission.id, { verdict: null, reason: null, steps: EARLY });
    expect(store.submission("alice", third.submission.id)?.reason).toBe("lease_invalid");
    expect(next(store, "alice").lease).toBeNull();
  });

  it("on a lease released before it lands (out_of_time): the release keeps its own end and cooldown", () => {
    store.recordVerdict(judging(1), REJECTED);
    store.recordVerdict(judging(2), REJECTED);
    const third = submit(3);
    if ("error" in third) throw new Error(third.error);
    store.release("alice", { lease_id: lease, reason: "out_of_time" });
    const until = checkedStatus(store, "alice").cooldowns.find((c) => c.unit_id === U1)?.until;
    h.clock.advance(30);
    store.recordJudgement(third.submission.id, { verdict: null, reason: null, steps: EARLY });
    expect(store.submission("alice", third.submission.id)?.reason).toBe("lease_invalid");
    expect(checkedStatus(store, "alice").cooldowns.find((c) => c.unit_id === U1)?.until).toBe(until);
  });

  it("two REJECTED keep the lease", () => {
    store.recordVerdict(judging(1), REJECTED);
    store.recordVerdict(judging(2), REJECTED);
    expect(state()).toBe("leased");
    expect(checkedStatus(store, "alice").leases).toHaveLength(1);
  });
});

describe("a lapse while judging is deferred, then settled once (fix round 2)", () => {
  it("the third REJECTED on a lapsed lease still charges its lapse: two more lapses make a handle cooldown", () => {
    store.seed(unitFixture(2));
    store.seed(unitFixture(3));
    store.recordVerdict(judging(1), REJECTED);
    store.recordVerdict(judging(2), REJECTED);
    const third = judging(3);
    h.clock.advance(16);
    store.recordVerdict(third, REJECTED);
    for (let i = 0; i < 2; i++) {
      leaseId(next(store, "alice"));
      h.clock.advance(16);
    }
    expect(checkedStatus(store, "alice").cooldowns.filter((c) => c.scope === "handle")).toHaveLength(1);
  });

  it("two REJECTED on the lapsed lease charge its lapse once: one more lapse leaves no handle cooldown", () => {
    store.seed(unitFixture(2));
    const first = judging(1);
    const second = judging(2);
    h.clock.advance(16);
    store.recordVerdict(first, REJECTED);
    store.recordVerdict(second, REJECTED);
    leaseId(next(store, "alice"));
    h.clock.advance(16);
    expect(checkedStatus(store, "alice").cooldowns.filter((c) => c.scope === "handle")).toEqual([]);
  });
});
