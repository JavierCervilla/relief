/**
 * `propose` with the caller's deadline (RELE-22): intake's budget reaches the store's transaction.
 * Past the deadline before the commit, nothing is stored and the caller gets IntakeTimeout; the wait
 * for another writer's lock is cut to what is left of the budget, and the store's own wait comes back
 * for every operation after.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { IntakeTimeout } from "../../../src/desk/budget.js";
import type { UnitDraft } from "../../../src/desk/store/desk-store.js";
import { Harness, unitFixture } from "./helpers.js";

const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"] as const;

function draft(): UnitDraft {
  const d: Record<string, unknown> = { ...unitFixture(1), deps: [] };
  for (const key of OWNED_BY_STORE) delete d[key];
  return d as UnitDraft;
}

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.dispose());

describe("propose with a deadline", () => {
  it("within the deadline the unit is stored", () => {
    const store = h.open();
    const result = store.propose(draft(), 50, Date.now() + 5_000);
    expect("unit" in result).toBe(true);
    expect(store.units({}).units).toHaveLength(1);
  });

  it("past the deadline before the commit: rolled back, IntakeTimeout, nothing stored", () => {
    const store = h.open();
    expect(() => store.propose(draft(), 50, Date.now() - 1)).toThrow(IntakeTimeout);
    expect(store.units({}).units).toHaveLength(0);
    // The connection is left usable: the rollback ended the transaction.
    expect("unit" in store.propose(draft(), 50)).toBe(true);
  });

  it("the wait for another writer's lock is cut to the budget left, then the store's own wait comes back", () => {
    const store = h.open(400);
    const other = new DatabaseSync(h.path);
    other.exec("BEGIN IMMEDIATE");
    try {
      const started = Date.now();
      expect(() => store.propose(draft(), 50, Date.now() + 30)).toThrow(IntakeTimeout);
      expect(Date.now() - started).toBeLessThan(300);
      const again = Date.now();
      expect(() => store.pendingProposals("javiercervilla/relief", "someone")).toThrow(/locked|busy/i);
      expect(Date.now() - again).toBeGreaterThanOrEqual(300);
    } finally {
      other.exec("ROLLBACK");
      other.close();
    }
    expect(store.units({}).units).toHaveLength(0);
  });

  it("a lock held past the store's own wait, inside the deadline, is the store's error, not a timeout", () => {
    const store = h.open(30);
    const other = new DatabaseSync(h.path);
    other.exec("BEGIN IMMEDIATE");
    try {
      let thrown: unknown;
      try {
        store.propose(draft(), 50, Date.now() + 5_000);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).not.toBeInstanceOf(IntakeTimeout);
      expect(String(thrown)).toMatch(/locked|busy/i);
    } finally {
      other.exec("ROLLBACK");
      other.close();
    }
  });
});
