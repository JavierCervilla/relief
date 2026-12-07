import { readFileSync } from "node:fs";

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

  it("refuses a matrix with include or exclude: the combinations GitHub runs are not computed here", () => {
    const yaml = HEAD + MATRIX_JOB("Shard (${{ matrix.shard }}/2)").replace("shard: [1, 2]\n", "shard: [1, 2]\n        include:\n          - shard: 3\n");
    expect(refusedOf(yaml, "Shard (${{ matrix.shard }}/2)")).toMatch(/include\/exclude/);
  });

  it("refuses a job whose needs reach, two hops away, a job with a job-level if", () => {
    const pr = "  pr:\n    if: github.event_name == 'pull_request'\n    runs-on: x\n";
    const mid = "  mid:\n    needs: pr\n    runs-on: x\n";
    const yaml = HEAD + pr + mid + JOB.replace("    runs-on", "    needs: [mid]\n    runs-on");
    expect(refusedOf(yaml, "Gate")).toMatch(/needs «pr»/);
  });

  it.each([
    ["a negated branch pattern", HEAD.replace('["main"]', '["main", "!main"]')],
    ["a glob branch pattern", HEAD.replace('["main"]', '["ma*"]')],
  ])("refuses every job on %s, which is not evaluated here", (_what, head) => {
    expect(refusedOf(head + JOB, "Gate")).not.toBeNull();
  });

  it.each([
    ["no push trigger", HEAD.replace('  push:\n    branches: ["main"]\n', "")],
    ["push to other branches", HEAD.replace('["main"]', '["release"]')],
    ["a paths filter", HEAD.replace('    branches: ["main"]\n', '    branches: ["main"]\n    paths: ["src/**"]\n')],
  ])("refuses every job when the workflow does not run on every push to main: %s", (_what, head) => {
    expect(refusedOf(head + JOB, "Gate")).not.toBeNull();
  });
});

describe("the mutation shards of ci.yml", () => {
  it("--shard=K/N, the job name and the step name all say the matrix's N (fix-forward H5 of RELE-40)", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const n = /^\s+shard: \[([\d, ]+)\]$/m.exec(ci)?.[1]?.split(",").map((k) => Number(k.trim()));
    const total = n?.length ?? 0;
    expect(n).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    expect([...ci.matchAll(/--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/g)].map((m) => Number(m[1]))).toEqual([total]);
    expect([...ci.matchAll(/la batería sabe ponerse roja \(\$\{\{ matrix\.shard \}\}\/(\d+)\)/g)].map((m) => Number(m[1]))).toEqual([total]);
    expect([...ci.matchAll(/reparto \$\{\{ matrix\.shard \}\} de (\d+)/g)].map((m) => Number(m[1]))).toEqual([total]);
  });
});
