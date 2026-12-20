/**
 * Red test of a Relevo desk unit. It was an open `it.fails` finding in `tests/e2e/journeys/adversarial/A3-chore-lane-at-rest.adversarial-r2.test.ts`,
 * taken out of main so the desk could take it as a unit; it passes the day the fix lands, and then
 * stays as a gate.
 */


import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type Judgement } from "../../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../../src/desk/store/sqlite-store.js";
import { choreOf } from "../../../desk/chore-fixtures.js";
import { Harness, leaseId, next, unitFixture } from "../../../desk/store/helpers.js";

type Name = "J1" | "J2" | "J3" | "J4" | "J5" | "J6";
type Status = "pass" | "pending" | "not_applicable" | "skipped";
const step = (name: Name, status: Status) => ({ step: name, status });
const EARLY = [step("J1", "pass"), step("J2", "pass"), step("J3", "pass")];
const CHORE_JUDGING: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, step("J4", "not_applicable"), step("J5", "pending"), step("J6", "not_applicable")],
};
const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

function submitted(handle: string, key: string): string {
  const lease = leaseId(next(store, handle));
  const result = store.submit({ handle, idempotencyKey: key, request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
  if ("error" in result) throw new Error(result.error);
  return result.submission.id;
}

describe("A2: a chore's lease that lapses while the judge works (the store's own J1 refusal)", () => {
  it("hardening: the store's lease_invalid on a chore keeps J4 and J6 not_applicable", () => {
    store.seed(choreOf(unitFixture(1)));
    const id = submitted("alice", "chore-lapse");
    h.clock.advance(16);
    // The judge passed J1-J3 out of the store's sight; the store turns it into lease_invalid.
    store.recordJudgement(id, CHORE_JUDGING);
    const stored = store.submission("alice", id);
    expect(stored?.reason).toBe("lease_invalid");
    // judge.ts laneOf: «J4 and J6 `not_applicable`, whatever the pipeline wrote on them».
    expect(stored?.steps.filter((s) => s.status === "not_applicable").map((s) => s.step)).toEqual(["J4", "J6"]);
  });
});

