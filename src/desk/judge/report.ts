/**
 * The judge's report, `relevo.judge-report/v1`: what the `relevo-judge` check run of a pull request
 * leaves for J4 (design doc RELE-4 §4). It is written by a job that runs the agent's code, so the
 * desk reads it as untrusted: a strict schema with limits, and anything that does not parse, does not
 * carry exactly 3 runs or names another `head_sha` than the submission's is "no report".
 */

import { z } from "zod";

import { RepoPathSchema, Sha1Hex } from "../primitives.js";

export const JUDGE_REPORT_SCHEMA = "relevo.judge-report/v1";
/** The red test runs this many times; J4 wants it green in every one. */
export const JUDGE_RUNS = 3;
export const MAX_REPORT_CASES = 500;
export const MAX_TITLE_CHARS = 300;
/**
 * The text is never parsed past this. The schema alone would allow more (3 runs x 500 cases x 20
 * titles of 300 chars), so a report that is valid but this large is "no report": FAULT
 * no_test_report, which costs the agent nothing. A real report of one red test is a few KiB.
 */
export const MAX_REPORT_CHARS = 2_000_000;

const Title = z.string().max(MAX_TITLE_CHARS);

export const ReportCaseSchema = z
  .object({
    file: RepoPathSchema,
    ancestorTitles: z.array(Title).max(20),
    title: Title,
    status: z.enum(["passed", "failed", "skipped"]),
  })
  .strict();

export const ReportRunSchema = z
  .object({ load_error: z.boolean(), cases: z.array(ReportCaseSchema).max(MAX_REPORT_CASES) })
  .strict();

export const JudgeReportSchema = z
  .object({
    schema: z.literal(JUDGE_REPORT_SCHEMA),
    head_sha: Sha1Hex,
    runs: z.array(ReportRunSchema).length(JUDGE_RUNS),
  })
  .strict();

export type JudgeReport = z.infer<typeof JudgeReportSchema>;
export type ReportRun = JudgeReport["runs"][number];

export function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** The report when `value` is a valid report of `headSha`; null otherwise. */
export function checkJudgeReport(value: unknown, headSha: string): JudgeReport | null {
  const report = JudgeReportSchema.safeParse(value);
  if (!report.success || report.data.head_sha !== headSha) return null;
  return report.data;
}

/** The report when `raw` is a valid report of `headSha`; null otherwise. */
export function parseJudgeReport(raw: string | null, headSha: string): JudgeReport | null {
  if (raw === null || raw.length > MAX_REPORT_CHARS) return null;
  return checkJudgeReport(parseJson(raw), headSha);
}
