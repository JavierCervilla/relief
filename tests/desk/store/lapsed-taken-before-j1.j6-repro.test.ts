/**
 * J6 adversary repro for U-relief-0022, second submission: the desk stores a submission on a lapsed
 * lease a beat would revive, and J1 revives it only if it still can. When another agent takes the
 * unit between the submission and J1 (the HTTP judge awaits the forge in between), J1 cannot revive
 * the lease and the submission ends REJECTED lease_invalid, charged to a lease whose unit went to
 * someone else. On the base the submission is refused with 410 lease_lost and nothing is charged.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);
const EARLY_GREEN: Judgement = {
  verdict: null,
  reason: null,
  steps: [
    ...(["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const })),
    ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const })),
  ],
};

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

describe("U-relief-0022 adversary: a revivable lease whose unit someone takes before J1", () => {
  it("is never charged a REJECTED lease_invalid for a submission the desk let through", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    h.clock.advance(16);
    const sent = store.submit({ handle: "alice", idempotencyKey: "k", request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
    const id = "error" in sent ? null : sent.submission.id;
    // While the judge awaits the forge, bob takes the unit alice's lapsed lease left.
    const taken = next(store, "bob");
    if (id !== null) store.recordJudgement(id, EARLY_GREEN);
    const s = id === null ? null : store.submission("alice", id);
    expect({ bobGotIt: "lease" in taken || "lease_id" in taken, charged: s?.verdict === "REJECTED" && s.reason === "lease_invalid" })
      .toEqual({ bobGotIt: true, charged: false });
  });
});
