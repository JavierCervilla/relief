/**
 * Adversarial pass, RELE-12 round 3, on the fix of H3/H5: a lapse while a unit is judged is deferred
 * (`lapsed_judging`), a FAULT forgives it, a REJECTED charges it as a lapse at its expiry, and the
 * third REJECTED of a lease counts whether or not the lease is live. The promise attacked: a verdict
 * never moves a unit it does not hold, a deferred lapse is charged once, and a charged lapse keeps the
 * unit from its handle for 60 minutes. `it.fails` is an open finding (its body asserts the promise);
 * `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import type { Judgement, SubmitResult } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { DeskHttp } from "../../http/helpers.js";
import { checkedStatus, Harness, leaseId, next, unitFixture, whyNone } from "./helpers.js";

const U1 = "U-relief-0001";
const U2 = "U-relief-0002";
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
function submit(handle: string, lease: string, n: number): SubmitResult {
  keys += 1;
  return store.submit({ handle, idempotencyKey: `vadv3-${keys}`, request: { lease_id: lease, pr_url: PR, head_sha: sha(n) } });
}
function judging(lease: string, n: number): string {
  const result = submit("alice", lease, n);
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  return result.submission.id;
}

describe("H6 · A1/A9 · a third REJECTED on a dead lease opens a unit another lease holds", () => {
  // Alice's lease has two REJECTED; she releases it (out_of_time). Bob takes the unit. Later alice
  // sends a third submission on her old lease (a stale agent, or the "repeat the same request" a
  // 500 asks for): J1 says lease_invalid at once, and that third REJECTED now counts on a lease that
  // is not live. `thirdRejected` sets the unit `open` while bob's lease is live: the next `next` of
  // anyone picks it and breaks the one-live-lease-per-unit index (a 500), until bob beats again.
  // Fix round 3: a submission on a lease already dead is refused before it is stored (guard a, the
  // HTTP case below), so the only way left is a third submission still in J1-J3 when alice releases:
  // it is recorded lease_invalid on a released lease, and the verdict must not touch bob's unit (b).
  it("bob's leased unit stays leased, and carol's next answers", async () => {
    store.seed(unitFixture(1));
    const alice = leaseId(next(store, "alice"));
    for (const n of [1, 2]) store.recordVerdict(judging(alice, n), REJECTED);
    const stale = submit("alice", alice, 3);
    if ("error" in stale) throw new Error(stale.error);
    expect(store.release("alice", { lease_id: alice, reason: "out_of_time" })).toEqual({ released: true });
    const bob = leaseId(next(store, "bob"));
    store.recordJudgement(stale.submission.id, PASSED);
    expect(store.submission("alice", stale.submission.id)?.reason).toBe("lease_invalid");
    expect(checkedStatus(store, "bob").leases.map((l) => l.id)).toEqual([bob]);
    expect(store.unit(U1)?.state).toBe("leased");
    expect(() => next(store, "carol")).not.toThrow();
  });

  it("through the HTTP API: alice's stale submit is 410 (fix round 3), and carol's next is not a 500", async () => {
    const desk = await DeskHttp.start(undefined, NO_PORTS);
    try {
      desk.store.seed(unitFixture(1));
      const alice = leaseId(desk.store.next({ handle: "alice", idempotencyKey: "h6-a", request: {}, agent: { model: "m", harness: "h" } }));
      for (const n of [1, 2]) {
        const sent = desk.store.submit({ handle: "alice", idempotencyKey: `h6-s${n}`, request: { lease_id: alice, pr_url: PR, head_sha: sha(n) } });
        if ("error" in sent) throw new Error(sent.error);
        desk.store.recordJudgement(sent.submission.id, PASSED);
        desk.store.recordVerdict(sent.submission.id, REJECTED);
      }
      desk.store.release("alice", { lease_id: alice, reason: "out_of_time" });
      expect((await desk.next(desk.agent("bob"))).status).toBe(200);
      const body = { lease_id: alice, pr_url: PR, head_sha: sha(3) };
      const stale = await desk.call("POST", "/desk/v1/submit", { token: desk.agent("alice"), body, headers: { "idempotency-key": "h6-stale-1" } });
      expect(stale.status).toBe(410);
      expect((await desk.next(desk.agent("carol"))).status).not.toBe(500);
    } finally {
      await desk.close();
    }
  });
});

describe("H7 · A5/A8 · a deferred lapse charged when its 60 minutes are already over", () => {
  // Alice's last beat is at minute 0 and she submits at 14.9: J1-J3 pass, the lease expires at 15
  // while judged (deferred). CI answers at the deadline pass, 60.2 min after J1-J3: REJECTED. The
  // lapse is charged at its expiry (minute 15), so its 60-min cooldown ended at 75, before the
  // verdict at 75.1: the unit is open and alice takes it straight back, with the streak still +1.
  it("the charged lapse still keeps the unit from alice once the REJECTED opens it", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    h.clock.advance(14.9);
    const id = judging(lease, 1);
    h.clock.advance(60.2);
    store.recordVerdict(id, REJECTED);
    expect(store.unit(U1)?.failed_attempts).toContainEqual(expect.objectContaining({ handle: "alice", reason: "expired" }));
    expect(store.unit(U1)?.state).toBe("open");
    expect(whyNone(next(store, "alice"))).not.toBe(`leased ${U1}`);
  });
});

describe("the deferred lapse (held)", () => {
  it("deferred lapse and third REJECTED: one attempt (rejected), one cooldown entry, the streak +1 only", () => {
    store.seed(unitFixture(1));
    store.seed(unitFixture(2));
    store.seed(unitFixture(3));
    const lease = leaseId(next(store, "alice"));
    for (const n of [1, 2]) store.recordVerdict(judging(lease, n), REJECTED);
    const third = judging(lease, 3);
    h.clock.advance(16);
    store.recordVerdict(third, REJECTED);
    const mine = store.unit(U1)?.failed_attempts.filter((a) => a.handle === "alice") ?? [];
    expect(mine.map((a) => a.reason)).toEqual(["rejected"]);
    expect(checkedStatus(store, "alice").cooldowns.filter((c) => c.scope === "unit")).toHaveLength(1);
    // One more lapse: a streak counted twice would reach 3 and cool the handle down.
    leaseId(next(store, "alice"));
    h.clock.advance(16);
    expect(checkedStatus(store, "alice").cooldowns.filter((c) => c.scope === "handle")).toEqual([]);
  });

  it("the verdict's own transaction runs the lazy expiry first: the lapse is deferred then charged once", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const id = judging(lease, 1);
    h.clock.advance(20);
    store.recordVerdict(id, REJECTED);
    expect(store.unit(U1)?.failed_attempts.filter((a) => a.handle === "alice").map((a) => a.reason)).toEqual(["expired"]);
    expect(checkedStatus(store, "alice").cooldowns).toHaveLength(1);
    store.recordVerdict(id, REJECTED);
    expect(checkedStatus(store, "alice").cooldowns).toHaveLength(1);
  });

  it("a REJECTED before the lease expires gives the unit back; the later lapse is a plain one, charged once", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    store.recordVerdict(judging(lease, 1), REJECTED);
    expect(store.unit(U1)?.state).toBe("leased");
    h.clock.advance(16);
    expect(store.unit(U1)?.failed_attempts.filter((a) => a.handle === "alice").map((a) => a.reason)).toEqual(["expired"]);
    expect(checkedStatus(store, "alice").cooldowns).toHaveLength(1);
  });

  it("deferred lapse forgiven by a FAULT: alice revives her lease with a beat and nothing was charged", () => {
    store.seed(unitFixture(1));
    store.seed(unitFixture(2));
    const lease = leaseId(next(store, "alice"));
    const id = judging(lease, 1);
    h.clock.advance(16);
    store.recordVerdict(id, { ...REJECTED, verdict: "FAULT", reason: "job_cancelled" });
    expect(store.unit(U1)?.state).toBe("open");
    expect(store.beat("alice", lease)).toMatchObject({ revived: true });
    expect(store.unit(U1)?.failed_attempts.filter((a) => a.handle === "alice")).toEqual([]);
    expect(checkedStatus(store, "alice").cooldowns).toEqual([]);
    expect(whyNone(next(store, "alice", { another: true }))).toBe(`leased ${U2}`);
  });
});
