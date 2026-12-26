/**
 * Red test of a Relevo desk unit, from the follow-up of RELE-30: a ratchet repro that comes back
 * `skipped` on the head proved nothing, and J6 reads it as holding and accepts the submission.
 */

import { beforeEach, describe, expect, it } from "vitest";

import { adversarialStep } from "../../../src/desk/judge/adversarial-step.js";
import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { ancestryGit, GREEN3, HEAD, kept, REPRO_COMMIT, reproReportOf, stored, waitingFor, type ReproRuns } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const RATCHET = "tests/desk/ratchet.test.ts";

let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  const forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: ancestryGit(), forge, checks, runs: checks };
});

/** The verdict when the ratchet repro's head runs are `head` and the new repro does not reproduce. */
async function verdictWith(head: ReproRuns["head"]): Promise<string> {
  const report = reproReportOf([
    { head: GREEN3, base: GREEN3 },
    { path: RATCHET, head, base: GREEN3 },
  ]);
  checks.reproReports.set(REPRO_COMMIT, report);
  const decision = await adversarialStep(waitingFor([stored(1)], [kept(RATCHET)]), deps);
  return `${decision?.judgement.verdict ?? "waiting"} ${decision?.judgement.reason ?? ""}`.trim();
}

describe("J6 · a ratchet repro skipped on the head", () => {
  it("is not read as holding, in one run or in all three", async () => {
    expect({
      passed: await verdictWith(GREEN3),
      once: await verdictWith(["passed", "skipped", "passed"]),
      always: await verdictWith(["skipped", "skipped", "skipped"]),
    }).toEqual({
      passed: "ACCEPTED",
      once: "FAULT no_test_report",
      always: "FAULT no_test_report",
    });
  });
});
