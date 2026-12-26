/**
 * Red test of a Relevo desk unit (RELE-12 follow-up): two FAULTs of one lease send its unit to a person,
 * but a unit the judge cannot judge went round for good when each lease ended after its first one. The
 * unit's third FAULT, whatever its lease, sends it to a person too.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { checkedStatus, Harness, leaseId, next, unitFixture } from "./helpers.js";

const UNIT = "U-relief-0001";
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null, reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};
const FAULT: Judgement = {
  verdict: "FAULT", reason: "runner_lost",
  steps: [...EARLY, { step: "J4", status: "fail", detail: "x" }, { step: "J5", status: "skipped" }, { step: "J6", status: "skipped" }],
};

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  store.seed(unitFixture(1));
});
afterEach(() => h.dispose());

const HEADS = { alice: "a", bob: "b", carol: "c" } as const;
type Handle = keyof typeof HEADS;

/** `handle` takes the unit, submits once and gets a FAULT; its lease id. */
function faulted(handle: Handle): string {
  const lease = leaseId(next(store, handle));
  const request = {
    lease_id: lease, pr_url: `https://github.com/javiercervilla/relief/pull/${HEADS[handle].charCodeAt(0)}`,
    head_sha: HEADS[handle].repeat(40),
  };
  const sent = store.submit({ handle, idempotencyKey: `faulted-${handle}`, request });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, PASSED);
  store.recordVerdict(sent.submission.id, FAULT);
  return lease;
}

/** The lease lapses, and the unit is up for the next agent. */
const lapse = (): void => h.clock.advance(16);

describe("a unit that gets one FAULT per lease", () => {
  it("goes to a person on its third, and that lease ends", () => {
    faulted("alice");
    lapse();
    faulted("bob");
    expect(store.unit(UNIT)?.state).toBe("leased");
    lapse();
    faulted("carol");
    expect(store.unit(UNIT)?.state).toBe("needs_review");
    expect(checkedStatus(store, "carol").leases).toEqual([]);
  });

  it("another unit's FAULTs are not this one's", () => {
    faulted("alice");
    lapse();
    faulted("bob");
    lapse();
    store.withdraw(UNIT);
    store.seed(unitFixture(2));
    faulted("carol");
    expect(store.unit("U-relief-0002")?.state).toBe("leased");
  });
});
