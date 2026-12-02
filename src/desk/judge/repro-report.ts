/**
 * The re-execution report of J6, `relevo.repro-report/v1`: what the `relevo-repro` check run on a
 * `repro_commit` leaves (RELE-13). Every repro the adversary added runs 3 times on the head
 * (`repro_commit`) and 3 times on the base (`base_sha`, with the same files). It is written by a job
 * that runs the agent's code and the adversary's, so it is read as untrusted, with the limits of the
 * judge report (`report.ts`): anything that does not parse, does not carry 3 + 3 runs or names
 * another `repro_commit` is "no report".
 */

import { z } from "zod";

import { Sha1Hex } from "../primitives.js";
import { JUDGE_RUNS, MAX_REPORT_CHARS, parseJson, ReportRunSchema } from "./report.js";

export const REPRO_REPORT_SCHEMA = "relevo.repro-report/v1";

export const ReproReportSchema = z
  .object({
    schema: z.literal(REPRO_REPORT_SCHEMA),
    repro_commit: Sha1Hex,
    base_sha: Sha1Hex,
    head_runs: z.array(ReportRunSchema).length(JUDGE_RUNS),
    base_runs: z.array(ReportRunSchema).length(JUDGE_RUNS),
  })
  .strict();

export type ReproReport = z.infer<typeof ReproReportSchema>;

/** The report when `raw` is a valid report of `reproCommit`; null otherwise. */
export function parseReproReport(raw: string | null, reproCommit: string): ReproReport | null {
  if (raw === null || raw.length > MAX_REPORT_CHARS) return null;
  const report = ReproReportSchema.safeParse(parseJson(raw));
  if (!report.success || report.data.repro_commit !== reproCommit) return null;
  return report.data;
}
