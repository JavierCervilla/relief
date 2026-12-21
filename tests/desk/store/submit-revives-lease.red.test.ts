/**
 * Red test of a Relevo desk unit, from the adversarial round 4 finding H8: a submission on a lease
 * that lapsed but that a beat would still revive was refused `410 lease_lost`, which JOIN.md reads as
 * final, so the agent abandoned a lease it still had. Submit revives such a lease as a beat would.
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

function lapsedSubmission(): { lease: string; id: string | null } {
  store.seed(unitFixture(1));
  const lease = leaseId(next(store, "alice"));
  h.clock.advance(16);
  const sent = store.submit({ handle: "alice", idempotencyKey: "k", request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
  return { lease, id: "error" in sent ? null : sent.submission.id };
}

describe("H8 · a submission on a lease a beat would revive", () => {
  it("is taken and revives the lease, which nobody else can take while it is judged", () => {
    const { lease, id } = lapsedSubmission();
    const beat = store.beat("alice", lease);
    const live = !("withdrawn" in beat) && !("error" in beat);
    const bob = next(store, "bob");
    // Booleans, so the failure reads the same on every run whatever ids the store drew.
    expect({ taken: id !== null, live, bobGotIt: "lease" in bob && bob.lease !== null }).toEqual({ taken: true, live: true, bobGotIt: false });
  });

  it("is not charged lease_invalid when J1-J3 pass in the same request", () => {
    const { id } = lapsedSubmission();
    if (id !== null) store.recordJudgement(id, EARLY_GREEN);
    const s = id === null ? null : store.submission("alice", id);
    expect(s?.verdict === "REJECTED" && s.reason === "lease_invalid").toBe(false);
  });
});
