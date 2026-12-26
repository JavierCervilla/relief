/**
 * Red test of a Relevo desk unit, from the adversarial round 2 on RELE-30 (A9): a dispute waits with
 * no deadline, but once a person sustains it J6 asks for the repro's runs again. When they leave no
 * report, the submission ends `FAULT no_test_report`, though the person already said it is a break.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { ancestryGit, HEAD, MAIN_SIDE, RED3, REPRO, REPRO_COMMIT, REPRO_ID, reproReportOf } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [
    ...(["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const })),
    ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const })),
  ],
};

let h: Harness;
let store: SqliteDeskStore;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  checks = new FakeJudgeChecks();
  const forge = new FakeForge();
  forge.open(PR_URL, "bob", HEAD);
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: ancestryGit([...MAIN_SIDE]), forge, checks, runs: checks };
});
afterEach(() => h.dispose());

const tick = () => judgeTick(store, deps, h.clock.now());

/** bob's submission, waiting for a person on a repro that is red on the head and on the base. */
async function disputed(): Promise<string> {
  store.seed(unitFixture(1));
  const request = { lease_id: leaseId(next(store, "bob")), pr_url: PR_URL, head_sha: HEAD };
  const sent = store.submit({ handle: "bob", idempotencyKey: "sustain-1", request });
  if ("error" in sent) throw new Error(sent.error);
  const id = sent.submission.id;
  store.recordJudgement(id, PASSED);
  await tick();
  const repros = [{ path: REPRO, test_id: REPRO_ID, class: "spec" as const, claim: "the spec says otherwise" }];
  const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: id, head_sha: HEAD, repro_commit: REPRO_COMMIT, repros };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
  checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
  await tick();
  expect(store.disputes({}).disputes).toHaveLength(1);
  return id;
}

describe("A9 · a person's sustain is the verdict", () => {
  it("rejects as adversarial_break when the repro's runs leave no report", async () => {
    const id = await disputed();
    checks.reproReports.delete(REPRO_COMMIT);
    const repro = store.disputes({}).disputes[0]?.repro_id ?? "";
    store.decideRepro(repro, { kind: "sustain", by: "alice", sub: "user_01PERSON" });
    await tick();
    const { verdict, reason } = store.submission("bob", id) ?? {};
    expect(`${verdict} ${reason}`).toBe("REJECTED adversarial_break");
  });
});
