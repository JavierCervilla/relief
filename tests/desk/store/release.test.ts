import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UnitSchema } from "../../../src/desk/unit.js";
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

/** Takes the oldest unit alice may have and lets it lapse. */
function lapse(): void {
  expect(next(a, "alice").lease).not.toBeNull();
  h.clock.advance(15);
}

describe("I12 — a release that says the unit is wrong takes it out of circulation", () => {
  it.each(["test_wrong", "spec_ambiguous", "missing_dependency", "env_broken"] as const)(
    "%s: back to proposed, unapproved, offered to nobody",
    (reason) => {
      for (const n of [2, 3, 4]) a.withdraw(`U-relief-000${n}`);
      const id = leaseId(next(a, "alice"));
      expect(a.release("alice", { lease_id: id, reason })).toEqual({ released: true });
      const unit = a.unit("U-relief-0001");
      expect(unit).toMatchObject({ state: "proposed", approval: null });
      expect(UnitSchema.safeParse(unit).success).toBe(true);
      expect(whyNone(next(a, "bob"))).toBe("no_units");
      expect(whyNone(next(a, "alice"))).toBe("no_units");
    },
  );

  it("too_big returns the unit to open for everybody, with no cooldown", () => {
    const id = leaseId(next(a, "alice"));
    a.release("alice", { lease_id: id, reason: "too_big" });
    expect(next(a, "alice").lease?.unit_id).toBe("U-relief-0001");
  });

  it("submitted is the judge's path, not a release, and a released lease cannot be released again", () => {
    const id = leaseId(next(a, "alice"));
    expect(a.release("alice", { lease_id: id, reason: "submitted" })).toEqual({ error: "not_supported" });
    a.release("alice", { lease_id: id, reason: "other" });
    expectGone(a.release("alice", { lease_id: id, reason: "other" }), "lease_lost");
  });
});

describe("per-unit cooldown — 60 min without that unit for that handle", () => {
  it.each(["out_of_time", "other"] as const)("%s keeps the unit from the handle, not from others", (reason) => {
    const id = leaseId(next(a, "alice"));
    a.release("alice", { lease_id: id, reason });
    expect(next(a, "alice").lease?.unit_id).toBe("U-relief-0002");
    expect(next(a, "bob").lease?.unit_id).toBe("U-relief-0001");
    expect(checkedStatus(a, "alice").cooldowns).toEqual([
      { scope: "unit", unit_id: "U-relief-0001", until: "2026-12-01T11:00:00.000Z" },
    ]);
  });

  it("an expiry does too, and the cooldown ends at 60 min", () => {
    for (const n of [2, 3, 4]) a.withdraw(`U-relief-000${n}`);
    lapse();
    h.clock.advance(59);
    expect(whyNone(next(a, "alice"))).toBe("no_units");
    h.clock.advance(1);
    expect(next(a, "alice").lease?.unit_id).toBe("U-relief-0001");
  });
});

describe("I14 — three expiries in a row put the handle in cooldown for 60 min", () => {
  it("the third expiry blocks every unit, dated from that expiry", () => {
    lapse();
    lapse();
    lapse();
    const blocked = next(a, "alice");
    expect(blocked).toEqual({ lease: null, retry_after_s: 3600, why: "cooldown" });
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

  it("a revived lease does not count as an expiry", () => {
    lapse();
    lapse();
    const id = leaseId(next(a, "alice"));
    h.clock.advance(15);
    expect(a.beat("alice", id)).toMatchObject({ revived: true });
    expect(next(a, "alice", { another: true }).lease).not.toBeNull();
  });
});
