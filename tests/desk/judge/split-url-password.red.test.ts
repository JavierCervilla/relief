/**
 * Red test of a Relevo desk unit, from the adversarial round 3 on the disputes (A8): a repro's failure
 * output is cut at 1000 characters by the CI script. When the cut falls inside the password of a URL,
 * the `user:password@host` shape is gone, so nothing calls it a credential, and only the part after
 * the last punctuation mark was dropped: the head of the password was kept and shown.
 */

import { describe, expect, it } from "vitest";

import { runsOf } from "../../../src/desk/judge/repro-reading.js";
import { MAX_CASE_FAILURE_CHARS, type ReproReport } from "../../../src/desk/judge/repro-report.js";
import { REPRO, REPRO_ID, reproReportOf } from "./repro-fakes.js";

/** What the desk keeps of a repro whose failed cases printed `failure`. */
function kept(failure: string): string {
  const report = JSON.parse(reproReportOf([{ head: ["failed", "failed", "failed"], base: ["failed", "failed", "failed"] }])) as ReproReport;
  for (const run of report.head_runs) for (const c of run.cases) c.failure = failure;
  return runsOf(report, { path: REPRO, test_id: REPRO_ID })[0]?.failure ?? "";
}

/** `line` after enough text for the cut to fall `inside` characters into `part`, as the CI script cuts it. */
function cutInside(line: string, part: string, inside: number): string {
  const text = `${"the run said ".repeat(MAX_CASE_FAILURE_CHARS)}`.slice(0, MAX_CASE_FAILURE_CHARS - line.indexOf(part) - inside);
  return `${text}${line}`.slice(0, MAX_CASE_FAILURE_CHARS);
}

describe("A8 · a cut inside the password of a URL", () => {
  it("keeps no part of a password with punctuation marks", () => {
    const shown = kept(cutInside(" connect ECONNREFUSED postgres://app:S3cr3t!Passw0rd@db.internal:5432/app", "Passw0rd", 2));
    // Not the text itself: it is long, and a failure that prints it cut is not the same twice.
    expect({ password: shown.includes("S3cr3t"), error: shown.includes("ECONNREFUSED") }).toEqual({ password: false, error: true });
  });

  it("still keeps a URL that ends before the cut", () => {
    const shown = kept(cutInside(" GET http://localhost:3000/a.b?c=1 answered 500 and then stopped", "stopped", 3));
    expect(shown.includes("http://localhost:3000/a.b?c=1 answered 500")).toBe(true);
  });
});
