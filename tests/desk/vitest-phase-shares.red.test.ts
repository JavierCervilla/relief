/**
 * Red test of a Relevo desk unit: Vitest 5 ends its summary with how a run's time was split between its
 * phases («Duration  430ms (import 50%, transform 39%, tests 10%)»). The shares, their order and which ones
 * show up change from run to run, so the same failure hashes differently and the desk refuses a sound
 * proposal with `failure_unstable`.
 */

import { describe, expect, it } from "vitest";

import { failureExcerpt, normalizeFailureOutput } from "../../src/desk/failure-output.js";

const run = (duration: string, assertion = "expected 1 to be 2"): string =>
  [`AssertionError: ${assertion}`, "", " Test Files  1 failed (1)", `   Duration  ${duration}`, ""].join("\n");

describe("the shares of a run's time in Vitest's summary", () => {
  it("do not change the normalized output, whatever their values, order or number", () => {
    const outputs = [
      run("430ms (import 50%, transform 39%, tests 10%, worker 2%)"),
      run("397ms (transform 48%, import 40%, tests 12%)"),
      run("1.20s \u001b[2m(tests 100%)\u001b[22m"),
      run("1.20s"),
    ];
    expect(new Set(outputs.map((o) => normalizeFailureOutput(o))).size).toBe(1);
  });

  it("are the only percentages dropped: one the failure compares still counts", () => {
    const at = (share: string) => normalizeFailureOutput(run("430ms (tests 100%)", `expected '${share}' to be '10%'`));
    expect(at("50%")).not.toBe(at("51%"));
    expect(normalizeFailureOutput("took 3ms (import 50%)")).not.toBe(normalizeFailureOutput("took 3ms (import 51%)"));
    expect(normalizeFailureOutput("Duration 3ms (import 50%) of 2")).not.toBe(normalizeFailureOutput("Duration 3ms (import 51%) of 2"));
  });

  it("stay in the excerpt a person reads", () => {
    expect(failureExcerpt(run("430ms (import 50%, tests 50%)"))).toContain("(import 50%, tests 50%)");
  });
});
