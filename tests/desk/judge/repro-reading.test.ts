/**
 * The failure excerpt J6 keeps for a disputed repro (RELE-30): no credential, checked before the
 * cut, and a cut never ends on part of a token.
 */

import { describe, expect, it } from "vitest";

import { runsOf, WITHHELD } from "../../../src/desk/judge/repro-reading.js";
import { MAX_CASE_FAILURE_CHARS, type ReproReport } from "../../../src/desk/judge/repro-report.js";
import { RED3, REPRO, REPRO_ID, reproReportOf } from "./repro-fakes.js";

function failureOf(failure: string): string | null {
  const report = JSON.parse(reproReportOf([{ head: RED3, base: RED3 }])) as ReproReport;
  for (const run of report.head_runs) for (const c of run.cases) c.failure = failure;
  return runsOf(report, { path: REPRO, test_id: REPRO_ID })[0]?.failure ?? null;
}

describe("the failure excerpt of a disputed repro", () => {
  it("a credential past the 1 KiB the excerpt keeps is still withheld", () => {
    expect(failureOf(`${"x ".repeat(600)}ghp_${"A".repeat(36)}`)).toBe(WITHHELD);
  });

  it("a cut by the 1 KiB drops the word it splits", () => {
    const failure = failureOf(`${"\u00e9".repeat(508)} rlv_abc0123456789`) ?? "";
    expect(failure.endsWith(" ")).toBe(true);
    expect(failure).not.toContain("rlv_");
  });

  it("a failure the report already cut at its cap drops its last, maybe split, token", () => {
    const head = "y".repeat(MAX_CASE_FAILURE_CHARS - 20);
    expect(failureOf(`${head} ghp_ABCDEFGHIJKLMNOP`.slice(0, MAX_CASE_FAILURE_CHARS))).toBe(`${head} `);
  });

  it("a token an ANSI escape splits in the output is withheld: the check reads the output as shown", () => {
    expect(failureOf(`expected ghp_\u001b[31m${"A".repeat(36)}\u001b[0m`)).toBe(WITHHELD);
  });

  it("an output short enough to be whole is kept whole", () => {
    expect(failureOf("expected 1 to be 2")).toBe("expected 1 to be 2");
  });
});
