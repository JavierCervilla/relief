/**
 * Red test of a Relevo desk unit (RELE-11 follow-up, L2): the cap of 3 submissions is per lease, so an
 * agent that made up a lease id each time stored one row per request, for good. The ones on leases
 * that are not the sender's have a cap of their own: 10 in 24 h.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SubmitResult } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "./helpers.js";

const DAY_MIN = 24 * 60;

let h: Harness;
let store: SqliteDeskStore;
let alices = "";
beforeEach(() => {
  h = new Harness();
  store = h.open();
  store.seed(unitFixture(1));
  alices = leaseId(next(store, "alice"));
});
afterEach(() => h.dispose());

const madeUp = (n: number): string => `L-${String(n).padStart(32, "0")}`;
function submit(handle: string, lease: string, key: string): SubmitResult {
  const request = {
    lease_id: lease, pr_url: "https://github.com/javiercervilla/relief/pull/7", head_sha: "1".repeat(40),
  };
  return store.submit({ handle, idempotencyKey: key, request });
}
const outcome = (result: SubmitResult): string => ("error" in result ? result.error : "stored");

describe("submissions on leases that are not the sender's", () => {
  it("the 11th in 24 h is not stored, on a made-up lease or on someone else's", () => {
    const first = Array.from({ length: 10 }, (_, n) => outcome(submit("mallory", madeUp(n), `made-up-${n}`)));
    expect(first).toEqual(Array.from({ length: 10 }, () => "stored"));
    expect(outcome(submit("mallory", madeUp(10), "made-up-10"))).toBe("too_many_strays");
    expect(outcome(submit("mallory", alices, "someone-elses"))).toBe("too_many_strays");
    expect(outcome(submit("mallory", madeUp(0), "made-up-0"))).toBe("stored");
  });

  it("it frees after 24 h, and is one sender's: neither another's nor the sender's own lease is touched", () => {
    for (let n = 0; n < 11; n++) submit("alice", madeUp(n), `made-up-${n}`);
    expect(outcome(submit("bob", madeUp(1), "bobs-first"))).toBe("stored");
    expect(outcome(submit("alice", alices, "her-own-lease"))).toBe("stored");
    h.clock.advance(DAY_MIN + 1);
    expect(outcome(submit("alice", madeUp(20), "the-day-after"))).toBe("stored");
  });
});
