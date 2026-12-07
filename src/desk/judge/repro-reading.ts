/**
 * How J6 reads one repro in one run of the `relevo-repro` report (RELE-13), and the runs it keeps
 * for a disputed repro (RELE-30, store v8). What is kept is shown to a person, never read again to
 * decide: J6 decides on `says`, and only on the statuses and load errors of the report.
 */

import type { z } from "zod";

import { MAX_RUN_DURATION_MS, MAX_RUN_FAILURE_BYTES, type ReproRunRecordSchema } from "../dispute-protocol.js";
import { failureExcerpt } from "../failure-output.js";
import { casePath } from "../ports.js";
import { looksLikeCredential } from "../primitives.js";
import type { ReproCase, ReproReport, ReproRun } from "./repro-report.js";

export type ReproRunRecord = z.infer<typeof ReproRunRecordSchema>;

export interface Repro {
  path: string;
  test_id: string;
}

/** What one run says of one repro: its file did not load, its cases are missing, or how they ended. */
export type RunSays = "load" | "absent" | "failed" | "passed" | "skipped" | "mixed";

/** Kept in place of a failure output that looks like a credential (I10): it is never stored. */
export const WITHHELD = "(withheld: the output looks like a credential)";

const casesOf = (run: ReproRun, r: Repro): ReproCase[] =>
  run.cases.filter((c) => c.file === r.path && casePath(c) === r.test_id);

export function says(run: ReproRun, r: Repro): RunSays {
  if (run.load_errors.includes(r.path)) return "load";
  const cases = casesOf(run, r);
  if (cases.length === 0) return "absent";
  for (const status of ["failed", "passed", "skipped"] as const) {
    if (cases.every((c) => c.status === status)) return status;
  }
  return "mixed";
}

const RESULT: Record<RunSays, ReproRunRecord["result"]> = {
  load: "load_error",
  absent: "not_run",
  failed: "failed",
  passed: "passed",
  skipped: "skipped",
  mixed: "mixed",
};

/** The head of a failure output as a person may read it: cleaned, cut, and no credential. */
function excerpt(output: string): string {
  const text = failureExcerpt(output, undefined, MAX_RUN_FAILURE_BYTES);
  return looksLikeCredential(text) ? WITHHELD : text;
}

function runRecord(side: ReproRunRecord["side"], run: ReproRun, r: Repro): ReproRunRecord {
  const result = RESULT[says(run, r)];
  const cases = result === "load_error" ? [] : casesOf(run, r);
  const durations = cases.flatMap((c) => (c.duration_ms === undefined ? [] : [c.duration_ms]));
  const total = durations.reduce((a, b) => a + b, 0);
  const duration_ms = durations.length === 0 ? null : Math.min(Math.round(total), MAX_RUN_DURATION_MS);
  const failed = cases.find((c) => c.status === "failed" && c.failure !== undefined);
  return { side, result, duration_ms, failure: failed?.failure === undefined ? null : excerpt(failed.failure) };
}

/** The repro's 3 head runs, then its 3 base runs. */
export const runsOf = (report: ReproReport, r: Repro): ReproRunRecord[] => [
  ...report.head_runs.map((run) => runRecord("head", run, r)),
  ...report.base_runs.map((run) => runRecord("base", run, r)),
];
