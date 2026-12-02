/**
 * Adversarial pass, RELE-12 round 4, on fix round 3: a new submission on the sender's own dead lease
 * is refused before it is stored (`lease_gone`, `410` "as a beat on it would answer"), `heldBy`
 * guards the unit move of a third REJECTED and of a second FAULT, and a charged deferred lapse cools
 * down from the verdict. `it.fails` is an open finding (its body asserts the promise); `it` is a probe
 * the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { judge, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import type { Judgement, SubmitResult } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { checkedStatus, Harness, leaseId, next, unitFixture, whyNone } from "./helpers.js";

const U1 = "U-relief-0001";
const PR = "https://github.com/javiercervilla/relief/pull/7";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};
const REJECTED: Judgement = {
  verdict: "REJECTED",
  reason: "red_still_red",
  steps: [...EARLY, { step: "J4", status: "fail", detail: "x" }, { step: "J5", status: "skipped" }, { step: "J6", status: "skipped" }],
};
/** J1 needs no port for a lease that is not live: the judge answers lease_invalid by itself. */
const NO_PORTS = { config: { repo: "javiercervilla/relief" }, git: {}, forge: {}, checks: {} } as unknown as JudgeDeps;

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

let keys = 0;
function submit(handle: string, lease: string, n: number, key = `vadv4-${(keys += 1)}`): SubmitResult {
  return store.submit({ handle, idempotencyKey: key, request: { lease_id: lease, pr_url: PR, head_sha: sha(n) } });
}
function judging(lease: string, n: number): string {
  const result = submit("alice", lease, n);
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  return result.submission.id;
}

describe("H8 · A9/A8 · a revivable lease answers a submission `410 lease_lost`", () => {
  // Alice misses one beat: the lease lapses at minute 15 (charged, as any lapse) and nobody takes
  // the unit. At minute 16 she submits: `410 lease_lost`, which JOIN reads as "the lease is gone,
  // stop". JOIN says the 410 is what a beat would answer, but the beat she sends next revives the
  // lease. An agent that trusts the 410 abandons a lease it still had.
  it.fails("a submission on a lease a beat would revive is not refused as lost", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    h.clock.advance(16);
    const sent = submit("alice", lease, 1);
    const beat = store.beat("alice", lease);
    expect(beat).toMatchObject({ revived: true });
    expect(sent).not.toEqual({ error: "lease_gone", reason: "lease_lost" });
  });
});

describe("fix round 3 (held)", () => {
  it("a 500, a lapse, bob takes the unit, alice repeats her key: lease_invalid, bob's unit untouched", async () => {
    store.seed(unitFixture(1));
    const alice = leaseId(next(store, "alice"));
    for (const n of [1, 2]) store.recordVerdict(judging(alice, n), REJECTED);
    const first = submit("alice", alice, 3, "vadv4-repeat");
    if ("error" in first) throw new Error(first.error);
    // The judge threw: nothing recorded (a 500). The lease lapses and bob takes the unit.
    h.clock.advance(16);
    const bob = leaseId(next(store, "bob"));
    const again = submit("alice", alice, 3, "vadv4-repeat");
    if ("error" in again) throw new Error(again.error);
    expect(again.judged).toBe(false);
    store.recordJudgement(again.submission.id, await judge(again.submission, NO_PORTS));
    expect(store.submission("alice", again.submission.id)?.reason).toBe("lease_invalid");
    expect(checkedStatus(store, "bob").leases.map((l) => l.id)).toEqual([bob]);
    expect(store.unit(U1)?.state).toBe("leased");
    expect(() => next(store, "carol")).not.toThrow();
    expect(whyNone(next(store, "alice"))).not.toBe(`leased ${U1}`);
  });

  it("alice submits on bob's live lease: stored, lease_invalid, nothing of bob's moves", async () => {
    store.seed(unitFixture(1));
    const bob = leaseId(next(store, "bob"));
    for (const n of [1, 2, 3]) {
      const sent = submit("alice", bob, n);
      if ("error" in sent) throw new Error(sent.error);
      store.recordJudgement(sent.submission.id, await judge(sent.submission, NO_PORTS));
    }
    expect(submit("alice", bob, 4)).toEqual({ error: "too_many" });
    expect(checkedStatus(store, "bob").leases.map((l) => l.id)).toEqual([bob]);
    expect(store.unit(U1)?.state).toBe("leased");
    expect(store.unit(U1)?.failed_attempts.filter((a) => a.handle === "alice" || a.handle === "bob")).toEqual([]);
    expect(checkedStatus(store, "bob").cooldowns).toEqual([]);
  });

  it("on a dead lease of one's own: too_many and head_taken answer first, then lease_gone; nothing stored", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    store.recordVerdict(judging(lease, 1), REJECTED);
    expect(store.release("alice", { lease_id: lease, reason: "out_of_time" })).toEqual({ released: true });
    expect(submit("alice", lease, 1)).toMatchObject({ error: "head_taken" });
    expect(submit("alice", lease, 2)).toEqual({ error: "lease_gone", reason: "lease_lost" });
    expect(store.status("alice").precision.rejected).toBe(1);
  });

  it("after a FAULT, an in-flight submission recorded once alice released and bob took the unit: bob's unit stays leased", () => {
    store.seed(unitFixture(1));
    const alice = leaseId(next(store, "alice"));
    store.recordVerdict(judging(alice, 1), { ...REJECTED, verdict: "FAULT", reason: "job_cancelled" });
    const inFlight = submit("alice", alice, 2);
    if ("error" in inFlight) throw new Error(inFlight.error);
    expect(store.release("alice", { lease_id: alice, reason: "out_of_time" })).toEqual({ released: true });
    leaseId(next(store, "bob"));
    store.recordJudgement(inFlight.submission.id, PASSED);
    expect(store.unit(U1)?.state).toBe("leased");
  });

  it("a deferred lapse charged by a REJECTED cools the unit down for 60 min from the verdict", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    h.clock.advance(14.9);
    const id = judging(lease, 1);
    h.clock.advance(60.2);
    store.recordVerdict(id, REJECTED);
    const verdictAt = h.clock.now().getTime();
    const unit = checkedStatus(store, "alice").cooldowns.find((c) => c.scope === "unit");
    expect(Date.parse(unit?.until ?? "")).toBe(verdictAt + 60 * 60_000);
    h.clock.advance(59.9);
    expect(whyNone(next(store, "alice"))).not.toBe(`leased ${U1}`);
  });
});
