/**
 * Red test of a Relevo desk unit, from the adversarial pass on RELE-40 (H2): a person withdraws a
 * unit whose submission waits for J6, and the desk still offers that submission to the adversary,
 * who spends its time on work nobody wants.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "./helpers.js";

const pr = (n: number): string => `https://github.com/javiercervilla/relief/pull/${String(n)}`;
const passed = (...steps: ReadonlyArray<"J1" | "J2" | "J3" | "J4" | "J5">) => steps.map((step) => ({ step, status: "pass" as const }));
const pending = (...steps: ReadonlyArray<"J4" | "J5" | "J6">) => steps.map((step) => ({ step, status: "pending" as const }));
const EARLY: Judgement = { verdict: null, reason: null, steps: [...passed("J1", "J2", "J3"), ...pending("J4", "J5", "J6")] };
const GREEN: Judgement = { verdict: null, reason: null, steps: [...passed("J1", "J2", "J3", "J4", "J5"), ...pending("J6")] };

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

/** `handle` leases unit `n`, submits it, and the submission waits for J6. */
function waitingForJ6(n: number, handle: string): void {
  store.seed(unitFixture(n));
  const request = { lease_id: leaseId(next(store, handle)), pr_url: pr(n), head_sha: String(n).repeat(40) };
  const sent = store.submit({ handle, idempotencyKey: `submit-${String(n)}`, request });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, EARLY);
  store.recordVerdict(sent.submission.id, GREEN);
}

const offered = (): string[] => store.adversarialPending("eve").pending.map((p) => p.unit_id);

describe("H2 · the adversary's queue after a person withdraws a unit", () => {
  it("does not offer the withdrawn unit's submission, and still offers the others", () => {
    waitingForJ6(1, "alice");
    waitingForJ6(2, "bob");
    const before = offered();
    store.decide("U-relief-0001", { kind: "withdraw", by: "maintainer", sub: "user_01A", reason: "obsolete" });
    expect({ before, after: offered() }).toEqual({
      before: ["U-relief-0001", "U-relief-0002"],
      after: ["U-relief-0002"],
    });
  });
});
