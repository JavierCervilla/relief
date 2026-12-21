/**
 * J6 adversary repro for U-relief-0025: the own-account filter runs after the store's page of 50
 * (`MAX_ADVERSARIAL_PENDING`). When the 50 oldest submissions waiting for J6 belong to the
 * adversary's own account, `GET /desk/v1/adversarial/pending` answers an empty list although
 * another person's submission waits behind them, and its delivery window closes unseen.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MAX_ADVERSARIAL_PENDING } from "../../src/desk/protocol.js";
import type { Judgement } from "../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../src/desk/store/sqlite-store.js";
import { leaseId, next, unitFixture } from "../desk/store/helpers.js";
import { DeskHttp } from "./helpers.js";

const HEAD = "1".repeat(40);
const FIVE = (["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...FIVE.slice(0, 3), ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };

let desk: DeskHttp;
beforeEach(async () => {
  desk = await DeskHttp.start();
});
afterEach(() => desk.close());

let pulls = 0;

/** A submission of `handle` waiting for J6, one minute after the last. */
function waiting(handle: string): void {
  const lease = leaseId(next(desk.store as SqliteDeskStore, handle));
  const sent = desk.store.submit({ handle, idempotencyKey: `k-${lease}`, request: { lease_id: lease, pr_url: `https://github.com/javiercervilla/relief/pull/${(pulls += 1)}`, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  desk.store.recordJudgement(sent.submission.id, PASSED);
  desk.store.recordVerdict(sent.submission.id, GREEN);
}

describe("U-relief-0025 adversary: the adversary's own account fills the J6 page", () => {
  it("is never an empty pending list while another person's submission waits", async () => {
    for (let n = 1; n <= MAX_ADVERSARIAL_PENDING + 1; n++) desk.store.seed(unitFixture(n));
    const adversary = desk.tokens.mintNamed("adversary", "Claude", "user_01ALICE");
    for (let n = 0; n < MAX_ADVERSARIAL_PENDING; n++) waiting(desk.tokens.mintNamed("agent", "Claude", "user_01ALICE").listing.handle ?? "");
    waiting(desk.tokens.mintNamed("agent", "Claude", "user_02BOB").listing.handle ?? "");
    const answer = await desk.call("GET", "/desk/v1/adversarial/pending", { agent: false, token: adversary.token });
    const pending = (answer.body.pending ?? []) as unknown[];
    expect({ status: answer.status, empty: pending.length === 0 }).toEqual({ status: 200, empty: false });
  });
});
