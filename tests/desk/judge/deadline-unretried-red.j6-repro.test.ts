/**
 * J6 adversary repro for U-relief-0012: the deadline must not charge a red that was never rerun.
 * J5 charges ci_red only for the red of a run already retried (RELE-61, README «Solo cobra el rojo
 * de un run que ya va por su segundo intento»). Here main is green and the head's red run still has
 * jobs going, so its rerun never started; past the deadline the change answers `spent` for every
 * retry and charges that first attempt as ci_red.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const HEAD = "1".repeat(40);
const GATE = "Gate · typecheck + lint + tests";
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};

let h: Harness;
let store: SqliteDeskStore;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  const forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks, runs: checks };
});
afterEach(() => h.dispose());

describe("U-relief-0012 adversary: a first-attempt red at the judge's deadline", () => {
  it("is never charged as ci_red while its rerun has not run", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const sent = store.submit({ handle: "alice", idempotencyKey: "k", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
    if ("error" in sent) throw new Error(sent.error);
    store.recordJudgement(sent.submission.id, PASSED);
    checks.set(HEAD, GATE, "failure").set("main", GATE, "success");
    checks.retries.set(`${HEAD} ${GATE}`, "running");
    for (let m = 0; m < 70; m += 10) {
      h.clock.advance(10);
      store.beat("alice", lease);
      await judgeTick(store, deps, h.clock.now());
    }
    expect(store.submission("alice", sent.submission.id)?.reason ?? null).not.toBe("ci_red");
  });
});
