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
import { MAX_CASE_FAILURE_CHARS, type ReproCase, type ReproReport, type ReproRun } from "./repro-report.js";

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

/** Characters a token is made of: what a cut may leave the head of. */
const isTokenChar = (code: number): boolean =>
  (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 45;

/** What RFC 3986 lets no URL carry raw, not even in a password: whitespace, quotes, brackets and the like. */
const URL_END = /[\s"<>\\^`{|}]/;

/**
 * `text` without the run of token characters it ends with: what a cut may have split. A URL the cut
 * reached goes from its `://`: a password in it may have most punctuation marks, and without its `@`
 * nothing shows it is one. A character no URL has (`URL_END`) says it ended before the cut, so it stays.
 */
function dropTrailingToken(text: string): string {
  let end = text.length;
  while (end > 0 && isTokenChar(text.charCodeAt(end - 1))) end--;
  const url = text.lastIndexOf("://");
  if (url !== -1 && !URL_END.test(text.slice(url))) end = Math.min(end, url);
  return end === 0 ? "(cut)" : text.slice(0, end);
}

/**
 * The head of a failure output as a person may read it: cleaned, cut, and no credential. The whole
 * cleaned output is checked before the cut, and a cut never ends on part of a word: a token split by the
 * 1 KiB cut (or by the report's own, at MAX_CASE_FAILURE_CHARS) would no longer look like one.
 */
function excerpt(output: string): string {
  // Cleaned (ANSI gone, hidden codepoints replaced) but whole: what a cut would show part of.
  const whole = failureExcerpt(output, undefined, Number.POSITIVE_INFINITY);
  if (looksLikeCredential(whole)) return WITHHELD;
  const text = failureExcerpt(output, undefined, MAX_RUN_FAILURE_BYTES);
  return text !== whole || output.length >= MAX_CASE_FAILURE_CHARS ? dropTrailingToken(text) : text;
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
