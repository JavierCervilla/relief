/**
 * Red test of a Relevo desk unit: Node's own warnings (`(node:7366) ExperimentalWarning: …`) carry the
 * pid of the run. Three runs of the same failure hashed differently, and a good proposal was refused
 * with `failure_unstable`.
 */

import { describe, expect, it } from "vitest";

import { failureExcerpt, normalizeFailureOutput } from "../../src/desk/failure-output.js";

const WARNINGS = [
  "ExperimentalWarning: SQLite is an experimental feature and might change at any time",
  "[DEP0040] DeprecationWarning: The `punycode` module is deprecated.",
  "Warning: something else",
];

describe("the pid in Node's own warnings", () => {
  it.each(WARNINGS)("is the same text on every run: %s", (warning) => {
    const run = (pid: number): string => `RUN\n(node:${pid}) ${warning}\nAssertionError: 1 !== 2`;
    expect(normalizeFailureOutput(run(7366))).toBe(normalizeFailureOutput(run(41)));
    expect(normalizeFailureOutput(run(7366))).toContain(warning);
    expect(normalizeFailureOutput(run(7366))).not.toContain("7366");
  });

  it("only there: any other `(node:N)` is a value the failure compares, and the excerpt is as printed", () => {
    for (const text of ["expected (node:12) Warning: x", "(node:12) is down", "(node:12, 3) Warning: x"]) {
      expect(normalizeFailureOutput(text)).toBe(text);
    }
    const printed = `(node:7366) ${String(WARNINGS[0])}`;
    expect(failureExcerpt(printed)).toBe(printed);
  });
});
