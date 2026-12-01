import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { checkedStatus, expectGone, Harness, leaseId, next, unitFixture, whyNone } from "./helpers.js";

let h: Harness;
let a: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  a = h.open();
  for (const n of [1, 2, 3, 4]) a.seed(unitFixture(n));
});
afterEach(() => h.dispose());

/** Takes the oldest unit alice may have and lets it lapse; returns the lease id. */
function lapse(): string {
  const id = leaseId(next(a, "alice"));
  h.clock.advance(15);
  return id;
}

describe("I14 — three lapses in a row put the handle in cooldown for 60 min", () => {
  it("the third lapse blocks every unit, dated from that lapse", () => {
    lapse();
    lapse();
    lapse();
    expect(next(a, "alice")).toEqual({ lease: null, retry_after_s: 3600, why: "cooldown" });
    expect(checkedStatus(a, "alice").cooldowns[0]).toEqual({ scope: "handle", until: "2026-12-01T11:45:00.000Z" });
    expect(next(a, "bob").lease).not.toBeNull();
    h.clock.advance(59);
    expect(whyNone(next(a, "alice"))).toBe("cooldown");
    h.clock.advance(1);
    expect(next(a, "alice").lease).not.toBeNull();
  });

  it("a release in between resets the count", () => {
    lapse();
    lapse();
    const id = leaseId(next(a, "alice"));
    a.release("alice", { lease_id: id, reason: "too_big" });
    lapse();
    expect(next(a, "alice").lease).not.toBeNull();
  });

  it("three lapses found in one sweep are counted in time order: the cooldown is dated at the latest", () => {
    lapse();
    const beaten = leaseId(next(a, "alice"));
    next(a, "alice", { another: true });
    next(a, "bob");
    h.clock.advance(5);
    a.beat("alice", beaten);
    // 10:30 alice and bob lapse, 10:35 alice's beaten lease; nobody sweeps until 10:40.
    h.clock.advance(20);
    expect(checkedStatus(a, "alice").cooldowns[0]).toEqual({ scope: "handle", until: "2026-12-01T11:35:00.000Z" });
    expect(checkedStatus(a, "bob").cooldowns).toEqual([
      { scope: "unit", unit_id: "U-relief-0001", until: "2026-12-01T11:30:00.000Z" },
    ]);
  });

  it("a cooldown restarts the count: after it one more lapse does not re-trigger, three do", () => {
    lapse();
    lapse();
    lapse();
    h.clock.advance(60);
    lapse();
    lapse();
    lapse();
    expect(whyNone(next(a, "alice"))).toBe("cooldown");
  });

  it("a lapse counts even if a beat revives the lease afterwards", () => {
    lapse();
    const id = lapse();
    expect(a.beat("alice", id)).toMatchObject({ revived: true });
    h.clock.advance(15);
    expect(whyNone(next(a, "alice"))).toBe("cooldown");
  });

  it("the third lapse cannot be revived: the cooldown wins over the revive", () => {
    lapse();
    lapse();
    const id = lapse();
    expectGone(a.beat("alice", id), "lease_lost");
    expect(checkedStatus(a, "alice").leases).toEqual([]);
  });
});

describe("a lapse cannot be laundered by a late release", () => {
  it("release on a lapsed lease is 410 lease_lost and writes nothing", () => {
    for (let i = 0; i < 3; i++) {
      const id = leaseId(next(a, "alice"));
      h.clock.advance(16);
      expectGone(a.release("alice", { lease_id: id, reason: "too_big" }), "lease_lost");
    }
    expect(whyNone(next(a, "alice"))).toBe("cooldown");
    expect(a.unit("U-relief-0003")?.state).toBe("open");
  });

  it("the per-unit cooldown of a lapse holds after a revive and a release", () => {
    for (const n of [2, 3, 4]) a.withdraw(`U-relief-000${n}`);
    const id = lapse();
    expect(a.beat("alice", id)).toMatchObject({ revived: true });
    expect(a.release("alice", { lease_id: id, reason: "too_big" })).toEqual({ released: true });
    expect(whyNone(next(a, "alice"))).toBe("no_units");
    expect(checkedStatus(a, "alice").cooldowns).toEqual([
      { scope: "unit", unit_id: "U-relief-0001", until: "2026-12-01T11:15:00.000Z" },
    ]);
    h.clock.advance(60);
    expect(next(a, "alice").lease?.unit_id).toBe("U-relief-0001");
  });
});

describe("handles are case-insensitive, like GitHub logins", () => {
  it("ALICE is alice: same cap, same leases", () => {
    const id = leaseId(next(a, "alice"));
    expect(whyNone(next(a, "ALICE"))).toBe("concurrency_cap");
    expect(a.beat("Alice", id)).toMatchObject({ state: "leased" });
    expect(checkedStatus(a, "ALICE")).toMatchObject({ handle: "alice", leases: [{ id }] });
  });
});
