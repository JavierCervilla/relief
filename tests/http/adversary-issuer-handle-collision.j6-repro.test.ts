/**
 * J6 adversary repro for U-relief-0026: an account's handles include the bare handle of its issuer
 * (and maintainer) token, which is not generated. An agent token minted with `desk-token` under that
 * same handle belongs to nobody («A handle with no person shares an account with nobody»), yet its
 * submissions are now hidden from the person's adversary, and their delivery window closes unseen.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

describe("U-relief-0026 adversary: a desk-token agent whose handle an issuer token also has", () => {
  it("is still offered to the issuer's person's adversary", async () => {
    desk.store.seed(unitFixture(1));
    desk.tokens.mintIssuer("claude", "user_01ALICE");
    const adversary = desk.tokens.mintNamed("adversary", "Adv", "user_01ALICE");
    desk.tokens.mint("agent", "claude");
    waiting("claude");
    const answer = await desk.call("GET", "/desk/v1/adversarial/pending", { agent: false, token: adversary.token });
    const pending = (answer.body.pending ?? []) as unknown[];
    expect({ status: answer.status, offered: pending.length === 1 }).toEqual({ status: 200, offered: true });
  });
});
