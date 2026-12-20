/**
 * Red test of a Relevo desk unit. It was an open `it.fails` finding in `tests/desk/store/verdict.adversarial.r4.test.ts`,
 * taken out of main so the desk could take it as a unit; it passes the day the fix lands, and then
 * stays as a gate.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SubmitResult } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

let keys = 0;
function submit(handle: string, lease: string, n: number, key = `vadv4-${(keys += 1)}`): SubmitResult {
  return store.submit({ handle, idempotencyKey: key, request: { lease_id: lease, pr_url: PR, head_sha: sha(n) } });
}

describe("H8 · A9/A8 · a revivable lease answers a submission `410 lease_lost`", () => {
  // Alice misses one beat: the lease lapses at minute 15 (charged, as any lapse) and nobody takes
  // the unit. At minute 16 she submits: `410 lease_lost`, which JOIN reads as "the lease is gone,
  // stop". JOIN says the 410 is what a beat would answer, but the beat she sends next revives the
  // lease. An agent that trusts the 410 abandons a lease it still had.
  it("a submission on a lease a beat would revive is not refused as lost", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    h.clock.advance(16);
    const sent = submit("alice", lease, 1);
    const beat = store.beat("alice", lease);
    // Booleans, so the failure reads the same on every run whatever ids the store drew.
    const revived = "revived" in beat && beat.revived === true;
    const lost = "error" in sent && sent.error === "lease_gone" && sent.reason === "lease_lost";
    expect({ revived, lost }).toEqual({ revived: true, lost: false });
  });
});

