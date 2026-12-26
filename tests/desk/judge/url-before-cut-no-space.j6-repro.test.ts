/**
 * J6 repro on U-relief-0041: a cut failure output now drops everything from the last `://` when no
 * whitespace follows it, so a whole URL that ends well before the cut is lost whenever the text after
 * it has no space, as in a JSON body. The unit promises it still keeps a URL that ends before the cut.
 */

import { describe, expect, it } from "vitest";

import { runsOf } from "../../../src/desk/judge/repro-reading.js";
import { MAX_CASE_FAILURE_CHARS, type ReproReport } from "../../../src/desk/judge/repro-report.js";
import { REPRO, REPRO_ID, reproReportOf } from "./repro-fakes.js";

/** What the desk keeps of a repro whose failed cases printed `failure`. */
function kept(failure: string): string {
  const runs = [{ head: ["failed", "failed", "failed"], base: ["failed", "failed", "failed"] }];
  const report = JSON.parse(reproReportOf(runs)) as ReproReport;
  for (const run of report.head_runs) for (const c of run.cases) c.failure = failure;
  return runsOf(report, { path: REPRO, test_id: REPRO_ID })[0]?.failure ?? "";
}

describe("J6 · a URL that ends before the cut, in a JSON body", () => {
  it("is still kept when the text after it has no space", () => {
    const body = ' answered 500: {"url":"http://localhost:3000/a","error":"' + "x".repeat(MAX_CASE_FAILURE_CHARS);
    const shown = kept(`GET failed${body}`.slice(0, MAX_CASE_FAILURE_CHARS));
    expect(shown.includes("http://localhost:3000/a")).toBe(true);
  });
});
