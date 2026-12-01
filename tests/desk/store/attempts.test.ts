/**
 * `failed_attempts` (RELE-9, adversary H2): every attempt that ends without a submission is appended
 * to the unit, in the same transaction, so the next agent reads it.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MAX_ATTEMPTS } from "../../../src/desk/store/attempts.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { UnitSchema } from "../../../src/desk/unit.js";
import { AGENT, Harness, leaseId, next, unitFixture } from "./helpers.js";

const UNIT = "U-relief-0001";

let h: Harness;
let a: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  a = h.open();
  a.seed({ ...unitFixture(1), failed_attempts: [] });
});
afterEach(() => h.dispose());

const attempts = () => UnitSchema.parse(a.unit(UNIT)).failed_attempts;

describe("failed_attempts", () => {
  it("a release appends the giveup, with the model and harness of the releasing request", () => {
    const id = leaseId(next(a, "Alice"));
    h.clock.advance(5);
    const request = {
      lease_id: id,
      reason: "out_of_time" as const,
      tried: "bisected to the parser",
      suspected_cause: "timezone",
      best_attempt_ref: "alice/attempt-1",
    };
    a.release("alice", request, { model: "model-at-release", harness: "harness-at-release" });
    expect(attempts()).toEqual([
      {
        lease_id: id,
        handle: "alice",
        model: "model-at-release",
        harness: "harness-at-release",
        reason: "out_of_time",
        tried: "bisected to the parser",
        suspected_cause: "timezone",
        best_attempt_ref: "alice/attempt-1",
        at: "2026-12-01T10:05:00.000Z",
      },
    ]);
  });

  it("without a context the release records the one the lease was taken with, and nulls what was not said", () => {
    const id = leaseId(next(a, "alice"));
    a.release("alice", { lease_id: id, reason: "too_big" });
    expect(attempts()).toEqual([
      expect.objectContaining({ ...AGENT, reason: "too_big", tried: null, suspected_cause: null, best_attempt_ref: null }),
    ]);
  });

  it("a lapse is recorded as expired, at its expiry, with the lease's context", () => {
    const id = leaseId(next(a, "alice"));
    h.clock.advance(15);
    expect(a.unit(UNIT)?.state).toBe("open");
    expect(attempts()).toEqual([
      {
        lease_id: id,
        handle: "alice",
        ...AGENT,
        reason: "expired",
        tried: null,
        suspected_cause: null,
        best_attempt_ref: null,
        at: "2026-12-01T10:15:00.000Z",
      },
    ]);
  });

  it(`keeps the ${MAX_ATTEMPTS} most recent: the oldest goes first`, () => {
    // Seeded full, so one release is enough to push the oldest out (fast, under the mutation battery).
    const [example] = unitFixture(2).failed_attempts;
    if (example === undefined) throw new Error("the fixture carries one attempt");
    const old = Array.from({ length: MAX_ATTEMPTS }, (_, n) => ({ ...example, lease_id: `L-old${String(n).padStart(5, "0")}` }));
    a.seed({ ...unitFixture(2), failed_attempts: old });
    a.withdraw(UNIT);
    const id = leaseId(next(a, "alice"));
    a.release("alice", { lease_id: id, reason: "too_big" });
    const kept = UnitSchema.parse(a.unit("U-relief-0002")).failed_attempts.map((t) => t.lease_id);
    expect(MAX_ATTEMPTS).toBe(50);
    expect(kept).toEqual([...old.slice(1).map((t) => t.lease_id), id]);
  });

  it("one handle cannot evict the others: it keeps one entry, its latest", () => {
    // seguridad: 60 cycles of next → release too_big used to push everyone else out of the 50.
    const [example] = unitFixture(3).failed_attempts;
    if (example === undefined) throw new Error("the fixture carries one attempt");
    const others = Array.from({ length: MAX_ATTEMPTS - 1 }, (_, n) => ({
      ...example,
      handle: `agent-${n}`,
      lease_id: `L-other${String(n).padStart(5, "0")}`,
    }));
    a.seed({ ...unitFixture(3), failed_attempts: others });
    a.withdraw(UNIT);
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      const id = leaseId(next(a, "mallory"));
      a.release("mallory", { lease_id: id, reason: "too_big", tried: `attempt ${n}` });
      ids.push(id);
    }
    const kept = UnitSchema.parse(a.unit("U-relief-0003")).failed_attempts;
    expect(kept.filter((t) => t.handle !== "mallory")).toEqual(others);
    expect(kept.filter((t) => t.handle === "mallory").map((t) => t.lease_id)).toEqual([ids[2]]);
  });

  it("a lapse revived by a beat and then released leaves one entry, the release", () => {
    const id = leaseId(next(a, "alice"));
    h.clock.advance(16);
    expect(attempts().map((t) => t.reason)).toEqual(["expired"]);
    expect(a.beat("alice", id)).toMatchObject({ revived: true });
    a.release("alice", { lease_id: id, reason: "out_of_time", tried: "ran out" });
    expect(attempts()).toEqual([expect.objectContaining({ lease_id: id, reason: "out_of_time", tried: "ran out" })]);
  });
});
