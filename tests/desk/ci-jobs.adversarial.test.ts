/**
 * Adversarial pass on RELE-25 round 2 (qa-adversario): YAML shapes `ciChecks` reads to a false green.
 *
 * Each `it.fails` is a reproduced break: its body asserts the correct behaviour (the name is refused,
 * or absent, because GitHub would not report it as `success` on a push to main), so it fails today
 * and CI stays green while it is open. When fixed, flip it to `it` so it stays as a gate.
 * The plain `it` blocks pin shapes that held (refused, or a loud throw).
 */

import { describe, expect, it } from "vitest";

import { ciChecks } from "./ci-jobs.js";

const HEAD = 'name: CI\n\non:\n  push:\n    branches: ["main"]\n  pull_request:\n\njobs:\n';
const JOB = (key: string, name: string, extra = "") =>
  `  ${key}:\n    name: ${name}\n${extra}    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n`;

/** True when ciChecks would let `name` be a required check. */
const accepted = (yaml: string, name: string): boolean =>
  ciChecks(yaml).some((c) => c.name === name && c.refused === null);

const safely = (yaml: string, name: string): boolean => {
  try {
    return accepted(yaml, name);
  } catch {
    return false; // a loud throw is a safe outcome
  }
};

describe("ciChecks false greens", () => {
  it("matrix `exclude:` drops a shard GitHub never runs, but its name is accepted", () => {
    const yaml =
      HEAD +
      "  shards:\n    name: Shard (${{ matrix.shard }}/2)\n    strategy:\n      matrix:\n" +
      "        shard: [1, 2]\n        exclude:\n          - shard: 2\n    steps:\n      - run: x\n";
    expect(accepted(yaml, "Shard (2/2)")).toBe(false);
  });

  it("a job that `needs:` a pull_request-only job is skipped on main, but it is accepted", () => {
    const yaml =
      HEAD +
      JOB("pr", "PR only", "    if: github.event_name == 'pull_request'\n") +
      JOB("gate", "Gate", "    needs: [pr]\n");
    expect(accepted(yaml, "Gate")).toBe(false);
  });

  it('a job-level condition under a quoted key, `"if":`, is not seen', () => {
    const yaml = HEAD + JOB("gate", "Gate", "    \"if\": github.event_name == 'pull_request'\n");
    expect(accepted(yaml, "Gate")).toBe(false);
  });

  it("a branch filter that negates main after including it, `[main, '!main']`, is read as main", () => {
    const yaml = HEAD.replace('["main"]', "[main, '!main']") + JOB("gate", "Gate");
    expect(accepted(yaml, "Gate")).toBe(false);
  });
});

describe("ciChecks shapes that held (refused or loud)", () => {
  // RELE-26 moved ciChecks to a real YAML parser. These four shapes were refused by the hand-written
  // reader only because it could not read them; each one runs on every push to main, so the parser
  // now accepts it, which is what GitHub does.
  it.each([
    ["`on:` as a string", HEAD.replace(/on:\n {2}push:\n.*\n {2}pull_request:\n/, "on: push\n")],
    ["`on:` as a list", HEAD.replace(/on:\n {2}push:\n.*\n {2}pull_request:\n/, "on: [push, pull_request]\n")],
    ['quoted `"on":`', HEAD.replace("on:", '"on":')],
    ["`push:` in flow style", HEAD.replace('  push:\n    branches: ["main"]\n', "  push: {branches: [main]}\n")],
  ])("%s runs on every push to main: accepted", (_what, head) => {
    expect(accepted(head + JOB("gate", "Gate"), "Gate")).toBe(true);
  });

  it.each([
    ["block-list branches", HEAD.replace('    branches: ["main"]\n', "    branches:\n      - feature\n")],
    ["a branches line with a comment", HEAD.replace('["main"]', '["dev"] # main')],
  ])("%s: the job is not accepted", (_what, head) => {
    expect(safely(head + JOB("gate", "Gate"), "Gate")).toBe(false);
  });

  it("`push:` with a null value runs on every push, main included: accepted", () => {
    const head = HEAD.replace('  push:\n    branches: ["main"]\n', "  push:\n");
    expect(accepted(head + JOB("gate", "Gate"), "Gate")).toBe(true);
  });

  it.each([
    ["multi-line `if: >`", "    if: >\n      github.event_name == 'pull_request'\n"],
    ["an aliased `if: *pr`", "    if: *pr\n"],
  ])("%s is refused", (_what, extra) => {
    expect(safely(HEAD + JOB("gate", "Gate", extra), "Gate")).toBe(false);
  });

  it("a name with quotes and a colon comes out unquoted", () => {
    expect(accepted(HEAD + JOB("gate", '"Gate: tests"'), "Gate: tests")).toBe(true);
  });

  it("a matrix axis written as a block list is read as a list (RELE-26: real parser), not guessed", () => {
    const yaml =
      HEAD +
      "  shards:\n    name: S (${{ matrix.shard }})\n    strategy:\n      matrix:\n        shard:\n" +
      "          - 1\n    steps:\n      - run: x\n";
    expect(ciChecks(yaml)).toEqual([{ name: "S (1)", refused: null }]);
  });

  it("a job under an anchored key does not turn a refused job into an accepted one", () => {
    const yaml = HEAD + JOB("pr", "PR only", "    if: github.event_name == 'pull_request'\n") + JOB("gate: &g", "Gate");
    expect(safely(yaml, "Gate")).toBe(false);
  });
});
