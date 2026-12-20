/**
 * J6 adversary repro for U-relief-0022: a submission on a lapsed lease that a beat would revive is
 * now stored instead of refused with `410 lease_lost`. The submit route judges J1-J3 in the same
 * request, before the agent can beat, and J1 needs a live lease (`bindOrRefuse`): the submission
 * ends REJECTED lease_invalid and counts against the lease. On the base the 410 costs nothing.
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

describe("U-relief-0022 adversary: a submission on a lease a beat would revive", () => {
  it("is never charged a REJECTED lease_invalid for the lapse the desk let it through", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    h.clock.advance(16);
    const sent = store.submit({ handle: "alice", idempotencyKey: "k", request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
    const id = "error" in sent ? null : sent.submission.id;
    // What the submit route does next, in the same request: J1-J3 green on the forge.
    if (id !== null) store.recordJudgement(id, EARLY_GREEN);
    const s = id === null ? null : store.submission("alice", id);
    expect(s?.verdict === "REJECTED" && s.reason === "lease_invalid").toBe(false);
  });
});
