/**
 * The re-execution report of J6, `relevo.repro-report/v1`: what the `relevo-repro` check run on a
 * `repro_commit` leaves (RELE-13). Every repro the adversary added runs 3 times on the head
 * (`repro_commit`) and 3 times on the base (`base_sha`, with the same files). It is written by a job
 * that runs the agent's code and the adversary's, so it is read as untrusted, with the limits of the
 * judge report (`report.ts`): anything that does not parse, does not carry 3 + 3 runs or names
 * another `repro_commit` is "no report".
 *
 * A run names the files that failed to load (`load_errors`), not one flag for the whole run: one
 * repro file that does not load must not hide what another repro of the same run showed (H1).
 *
 * A case may also carry its duration and the head of its failure output (RELE-30), which the desk
 * keeps for a disputed repro so a person reads the evidence without going back to GitHub. Both are
 * optional: a report of an older `repro-run.mjs` has neither and still parses. Neither decides
 * anything, and the failure is untrusted text the desk cleans before it keeps it.
 */

import { z } from "zod";

import { RepoPathSchema, Sha1Hex } from "../primitives.js";
import { JUDGE_RUNS, MAX_REPORT_CASES, MAX_REPORT_CHARS, parseJson, ReportCaseSchema } from "./report.js";

export const REPRO_REPORT_SCHEMA = "relevo.repro-report/v1";
/** A delivery adds at most 50 files (the git port's read limit): no more can fail to load. */
export const MAX_LOAD_ERRORS = 50;

/** The failure output a case carries is cut here by `repro-run.mjs` (`MAX_FAILURE_CHARS`, bound by a test). */
export const MAX_CASE_FAILURE_CHARS = 1000;
/** A case's duration in ms; more than a day is not a case of this report. */
const MAX_CASE_DURATION_MS = 86_400_000;

const ReproCaseSchema = ReportCaseSchema.extend({
  duration_ms: z.number().min(0).max(MAX_CASE_DURATION_MS).optional(),
  failure: z.string().max(MAX_CASE_FAILURE_CHARS).optional(),
}).strict();

/** One run on one side: the files that failed to load, and every case of the files that loaded. */
const ReproRunSchema = z
  .object({
    load_errors: z.array(RepoPathSchema).max(MAX_LOAD_ERRORS),
    cases: z.array(ReproCaseSchema).max(MAX_REPORT_CASES),
  })
  .strict();

export const ReproReportSchema = z
  .object({
    schema: z.literal(REPRO_REPORT_SCHEMA),
    repro_commit: Sha1Hex,
    base_sha: Sha1Hex,
    head_runs: z.array(ReproRunSchema).length(JUDGE_RUNS),
    base_runs: z.array(ReproRunSchema).length(JUDGE_RUNS),
  })
  .strict();

export type ReproReport = z.infer<typeof ReproReportSchema>;
export type ReproRun = ReproReport["head_runs"][number];
export type ReproCase = ReproRun["cases"][number];

/** The report when `value` is a valid report of `reproCommit`; null otherwise. */
export function checkReproReport(value: unknown, reproCommit: string): ReproReport | null {
  const report = ReproReportSchema.safeParse(value);
  if (!report.success || report.data.repro_commit !== reproCommit) return null;
  return report.data;
}

/** The report when `raw` is a valid report of `reproCommit`; null otherwise. */
export function parseReproReport(raw: string | null, reproCommit: string): ReproReport | null {
  if (raw === null || raw.length > MAX_REPORT_CHARS) return null;
  return checkReproReport(parseJson(raw), reproCommit);
}
