/**
 * Red test of a Relevo desk unit. It was an open `it.fails` finding in `tests/desk/judge/later.adversarial.r2.test.ts`,
 * taken out of main so the desk could take it as a unit; it passes the day the fix lands, and then
 * stays as a gate.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const HEAD = "a".repeat(40);
const GATE = "Gate · typecheck + lint + tests";
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};

let forge: FakeForge;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks, runs: checks };
});

describe("H4 · A12/A3 · main's run never finishes: a known red head ends as FAULT", () => {
  let h: Harness;
  let store: SqliteDeskStore;
  beforeEach(() => {
    h = new Harness();
    store = h.open();
  });
  afterEach(() => h.dispose());

  // Alice's fix breaks the gate (a finished `failure` on her head, minute 10). The latest commit of
  // main has no finished run of that check for the next hour (a `[skip ci]` merge, a queued runner).
  // The deadline turns the known red into FAULT runner_lost, "not your code"; twice on the lease and
  // the unit goes to a person with no REJECTED and nothing in precision.
  it("a red head with main unfinished until the deadline is never a FAULT, and never needs_review", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const ids: string[] = [];
    for (const [i, head] of ["1".repeat(40), "2".repeat(40)].entries()) {
      const sent = store.submit({ handle: "alice", idempotencyKey: `h4-${i}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: head } });
      if ("error" in sent) throw new Error(sent.error);
      store.recordJudgement(sent.submission.id, PASSED);
      forge.open(PR_URL, "alice", head);
      checks.set(head, GATE, "failure").set("main", GATE, null);
      for (let m = 0; m < 60; m += 10) {
        h.clock.advance(10);
        store.beat("alice", lease);
        await judgeTick(store, deps, h.clock.now());
      }
      ids.push(sent.submission.id);
    }
    expect(ids.map((id) => store.submission("alice", id)?.verdict)).not.toContain("FAULT");
    expect(store.unit("U-relief-0001")?.state).not.toBe("needs_review");
  });
});

