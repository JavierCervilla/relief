import { describe, expect, it } from "vitest";

import { ciChecks } from "./ci-jobs.js";

const HEAD = 'name: CI\n\non:\n  push:\n    branches: ["main"]\n  pull_request:\n\njobs:\n';
const JOB = "  gate:\n    name: Gate\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n";
const MATRIX_JOB = (name: string) =>
  `  shards:\n    name: ${name}\n    strategy:\n      matrix:\n        shard: [1, 2]\n    steps:\n      - if: matrix.shard == 1\n        run: x\n`;

const refusedOf = (yaml: string, name: string) => ciChecks(yaml).find((c) => c.name === name)?.refused;

describe("ciChecks — the check-run names ci.yml produces on a push to main", () => {
  it("a plain job and an expanded matrix job are accepted; a step-level if is not a job condition", () => {
    expect(ciChecks(HEAD + JOB + MATRIX_JOB("Shard (${{ matrix.shard }}/2)"))).toEqual([
      { name: "Gate", refused: null },
      { name: "Shard (1/2)", refused: null },
      { name: "Shard (2/2)", refused: null },
    ]);
  });

  it("refuses a matrix job named without ${{ matrix.* }}: GitHub appends the values to the name", () => {
    expect(refusedOf(HEAD + MATRIX_JOB("Shard"), "Shard")).toMatch(/matrix job named without/);
  });

  it("refuses a job with a job-level if, such as one limited to pull_request", () => {
    const yaml = HEAD + JOB.replace("    runs-on", "    if: github.event_name == 'pull_request'\n    runs-on");
    expect(refusedOf(yaml, "Gate")).toMatch(/job-level if/);
  });

  it.each([
    ["no push trigger", HEAD.replace('  push:\n    branches: ["main"]\n', "")],
    ["push to other branches", HEAD.replace('["main"]', '["release"]')],
    ["a paths filter", HEAD.replace('    branches: ["main"]\n', '    branches: ["main"]\n    paths: ["src/**"]\n')],
  ])("refuses every job when the workflow does not run on every push to main: %s", (_what, head) => {
    expect(refusedOf(head + JOB, "Gate")).not.toBeNull();
  });
});
