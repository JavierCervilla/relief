/**
 * J4, the red test green 3 out of 3 (design doc RELE-4 §4): the desk's runner runs the unit's red
 * test three times on the submission's `head_sha` (RELE-53, `runs.ts`) and J4 reads the report those
 * runs make (`report.ts`). A run counts as green only when it did not fail to load and every case of
 * the red test's file with the red test's case path passed: `skipped` is not `passed`. Runs the
 * runner lost are FAULT runner_lost, never the agent's.
 */

import { casePath } from "../ports.js";
import type { Unit } from "../unit.js";
import { fault, type LaterOutcome } from "./red.js";
import { JUDGE_RUNS, type ReportRun } from "./report.js";
import type { JudgeRunsPort } from "./runs.js";

/** Conclusions that mean CI has not finished (or waits for a person): J5 waits. */
export const WAITING: ReadonlySet<string | null> = new Set([null, "action_required"]);
/** Conclusions of a run that was stopped before it said anything: FAULT job_cancelled. */
export const CANCELLED: ReadonlySet<string | null> = new Set(["cancelled", "stale"]);

type Matches = (run: ReportRun) => ReportRun["cases"];

function greenRuns(runs: readonly ReportRun[], matches: Matches): number {
  return runs.filter((run) => {
    const cases = matches(run);
    return !run.load_error && cases.length > 0 && cases.every((c) => c.status === "passed");
  }).length;
}

export async function redStep(unit: Unit, headSha: string, runs: JudgeRunsPort): Promise<LaterOutcome> {
  const evidence = await runs.red(unit, headSha);
  if (evidence === "running") return "pending";
  if ("lost" in evidence) return fault("runner_lost", evidence.lost);
  const report = evidence.report;
  if (report === null) return fault("no_test_report", "the red test's runs on head_sha left no valid report");
  if (unit.red_test === null) throw new Error("a chore has no red test (J4 is not applicable)");
  const { path, test_id } = unit.red_test;
  const matches: Matches = (run) => run.cases.filter((c) => c.file === path && casePath(c) === test_id);
  // The red test's file is protected (J3): when no run saw the case and none failed to load, the
  // runner lost it, not the agent.
  if (report.runs.every((run) => !run.load_error && matches(run).length === 0)) {
    return fault("no_test_report", "the report does not contain the red test");
  }
  const green = greenRuns(report.runs, matches);
  if (green === JUDGE_RUNS) return "pass";
  if (green === 0) return { reason: "red_still_red", detail: `the red test passed 0 of ${JUDGE_RUNS} runs` };
  return { reason: "unstable_green", detail: `the red test passed ${green} of ${JUDGE_RUNS} runs` };
}
