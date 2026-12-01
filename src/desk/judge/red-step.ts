/**
 * J4, the red test green 3 out of 3 (design doc RELE-4 §4): the `relevo-judge` check run on the
 * submission's `head_sha` runs the unit's red test three times and leaves a report
 * (`report.ts`). A run counts as green only when it did not fail to load and every case of the red
 * test's file with the red test's case path passed: `skipped` is not `passed`.
 */

import { casePath, type ChecksPort } from "../ports.js";
import type { Unit } from "../unit.js";
import { fault, type LaterOutcome } from "./red.js";
import { JUDGE_RUNS, parseJudgeReport, type ReportRun } from "./report.js";

/** The check run J4 reads. A constant, not `desk.config.json`: the desk's own job, not the repo's. */
export const JUDGE_CHECK = "relevo-judge";

/** Conclusions that mean CI has not finished (or waits for a person): J4 and J5 wait. */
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

export async function redStep(unit: Unit, headSha: string, checks: ChecksPort): Promise<LaterOutcome> {
  const conclusion = (await checks.conclusions(unit.repo, headSha, [JUDGE_CHECK]))[JUDGE_CHECK] ?? null;
  if (WAITING.has(conclusion)) return "pending";
  if (CANCELLED.has(conclusion)) return fault("job_cancelled", `the ${JUDGE_CHECK} run was cancelled`);
  const report = parseJudgeReport(await checks.judgeReport(unit.repo, headSha), headSha);
  if (report === null) return fault("no_test_report", `no valid ${JUDGE_CHECK} report for head_sha`);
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
