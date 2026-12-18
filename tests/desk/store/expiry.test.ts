import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { expectBeat, expectGone, Harness, leaseId, next, unitFixture, whyNone } from "./helpers.js";

let h: Harness;
let a: SqliteDeskStore;
let b: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  a = h.open();
  b = h.open();
  a.seed(unitFixture(1));
});
afterEach(() => h.dispose());

describe("I5 — TTL: no beat for 15 minutes and the unit goes back to open", () => {
  it("the next mutation of any handle, on another connection, sees the lapse (no read needed)", () => {
    next(a, "alice");
    h.clock.advance(14);
    expect(whyNone(next(b, "bob"))).toBe("no_units");
    h.clock.advance(1);
    expect(next(b, "bob").lease?.unit_id).toBe("U-relief-0001");
  });

  it("a beat pushes expiry to now + ttl", () => {
    const id = leaseId(next(a, "alice"));
    h.clock.advance(10);
    const beat = a.beat("alice", id);
    expectBeat(beat);
    // RELE-66: the desk's time and the whole seconds left until max_until (10:00 + 3 h for solid).
    expect(beat).toEqual({ expires_at: "2026-12-01T10:25:00.000Z", state: "leased", now: "2026-12-01T10:10:00.000Z", remaining_s: 10_200 });
    h.clock.advance(14);
    expect(whyNone(next(b, "bob"))).toBe("no_units");
  });
});

describe("I5 — max_until: beats cannot keep a lease past the level ceiling", () => {
  it("a warmup lease beaten every 5 minutes still ends at 1 h", () => {
    a.seed(unitFixture(2, "warmup"));
    const id = leaseId(next(a, "alice", { level: "warmup" }));
    for (let minute = 5; minute <= 55; minute += 5) {
      h.clock.advance(5);
      const beat = a.beat("alice", id);
      expectBeat(beat);
      expect(Date.parse((beat as { expires_at: string }).expires_at)).toBeLessThanOrEqual(
        Date.parse("2026-12-01T11:00:00.000Z"),
      );
    }
    h.clock.advance(5);
    expect(next(b, "bob", { level: "warmup" }).lease?.unit_id).toBe("U-relief-0002");
    expectGone(a.beat("alice", id), "lease_lost");
  });

  it("a lease lapsed at its ceiling does not revive, even with nobody on the unit", () => {
    a.seed(unitFixture(2, "warmup"));
    const id = leaseId(next(a, "alice", { level: "warmup" }));
    for (let minute = 10; minute <= 50; minute += 10) {
      h.clock.advance(10);
      a.beat("alice", id);
    }
    h.clock.advance(10);
    expectGone(a.beat("alice", id), "lease_lost");
    expect(b.unit("U-relief-0002")?.state).toBe("open");
  });
});

describe("beat on a lapsed lease", () => {
  it("revives it when nobody took the unit since", () => {
    const id = leaseId(next(a, "alice"));
    h.clock.advance(20);
    expect(a.beat("alice", id)).toEqual({
      expires_at: "2026-12-01T10:35:00.000Z",
      state: "leased",
      revived: true,
      now: "2026-12-01T10:20:00.000Z",
      remaining_s: 9_600,
    });
    expect(whyNone(next(b, "bob"))).toBe("no_units");
    // The lapse stays on record (I14, per-unit cooldown): the revive keeps the work, not a clean slate.
    expect(b.status("alice").cooldowns).toEqual([
      { scope: "unit", unit_id: "U-relief-0001", until: "2026-12-01T11:15:00.000Z" },
    ]);
  });

  it("410 lease_lost when another handle holds the unit", () => {
    const id = leaseId(next(a, "alice"));
    h.clock.advance(20);
    next(b, "bob");
    expectGone(a.beat("alice", id), "lease_lost");
  });

  it("410 lease_lost when another handle took the unit and let it go again", () => {
    const id = leaseId(next(a, "alice"));
    h.clock.advance(20);
    const bobs = leaseId(next(b, "bob"));
    b.release("bob", { lease_id: bobs, reason: "too_big" });
    expect(b.unit("U-relief-0001")?.state).toBe("open");
    expectGone(a.beat("alice", id), "lease_lost");
  });

  it("410 unit_withdrawn when the unit was withdrawn, live or lapsed", () => {
    const id = leaseId(next(a, "alice"));
    expect(b.withdraw("U-relief-0001")).toBe(true);
    expectGone(a.beat("alice", id), "unit_withdrawn");
    expect(b.status("alice").leases).toEqual([]);
  });

  it("a revive respects I4: no third live lease", () => {
    a.seed(unitFixture(2));
    a.seed(unitFixture(3));
    const id = leaseId(next(a, "alice"));
    h.clock.advance(20);
    next(a, "alice");
    next(a, "alice", { another: true });
    expectGone(a.beat("alice", id), "lease_lost");
  });

  it("another handle's lease id is not found", () => {
    const id = leaseId(next(a, "alice"));
    expect(b.beat("bob", id)).toEqual({ error: "not_found" });
  });
});
