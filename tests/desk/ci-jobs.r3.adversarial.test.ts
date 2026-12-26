/**
 * Adversarial pass on RELE-26, round 3 (qa-adversario): workflows the parsed-tree `ciChecks` accepts
 * although GitHub never reports the name as `success` on a push to main.
 *
 * The first three were reproduced breaks (`it.fails`) and are fixed now: they assert the correct behaviour
 * (not accepted). The others are attacks that held (refused, or a loud throw).
 */

import { describe, expect, it } from "vitest";

import { ciChecks } from "./ci-jobs.js";

const HEAD = 'name: CI\non:\n  push:\n    branches: ["main"]\njobs:\n';

const accepted = (yaml: string, name: string): boolean => {
  try {
    return ciChecks(yaml).some((c) => c.name === name && c.refused === null);
  } catch {
    return false; // a loud throw is a safe outcome
  }
};

describe("ciChecks false greens (round 3)", () => {
  it("a YAML merge key `<<:` carrying a job-level if is not seen", () => {
    // Whether GitHub applies the merge (job skipped on main) or rejects the key (no run at all),
    // no check named «Gate» ends in success on main.
    const yaml = `${HEAD}  gate:\n    <<: {if: "github.event_name == 'pull_request'"}\n    name: Gate\n    runs-on: x\n`;
    expect(accepted(yaml, "Gate")).toBe(false);
  });

  it("a `needs` cycle makes the workflow invalid, but both jobs are accepted", () => {
    const yaml = `${HEAD}  a:\n    name: A\n    needs: b\n    runs-on: x\n  b:\n    name: B\n    needs: a\n    runs-on: x\n`;
    expect(accepted(yaml, "A")).toBe(false);
  });

  it("a reusable-workflow job (`uses:`) reports «Gate / <job>», never «Gate»", () => {
    const yaml = `${HEAD}  gate:\n    name: Gate\n    uses: ./.github/workflows/reuse.yml\n`;
    expect(accepted(yaml, "Gate")).toBe(false);
  });
});

describe("ciChecks shapes that held (round 3)", () => {
  it.each([
    ["multiple documents", `${HEAD}  gate:\n    name: Gate\n    runs-on: x\n---\nfoo: 1\n`],
    ["duplicate keys", `${HEAD}  gate:\n    name: Gate\n    runs-on: x\n    if: false\n    if: true\n`],
    ["an unknown tag", `${HEAD}  gate:\n    name: !foo Gate\n    runs-on: x\n`],
    ["an `!!str`-tagged if key", `${HEAD}  gate:\n    !!str if: false\n    name: Gate\n    runs-on: x\n`],
    ["a `%YAML 1.1` directive (bare on becomes true)", `%YAML 1.1\n---\n${HEAD}  gate:\n    name: Gate\n    runs-on: x\n`],
    ["push with branches and tags", `name: CI\non:\n  push:\n    branches: [main]\n    tags: ["v*"]\njobs:\n  gate:\n    name: Gate\n    runs-on: x\n`],
  ])("%s: not accepted", (_what, yaml) => {
    expect(accepted(yaml, "Gate")).toBe(false);
  });

  it.each([
    ["matrix values that are objects", "o: [{a: 1}]", "S (${{ matrix.o }})"],
    ["a name using an axis the matrix lacks", "o: [1]", "S (${{ matrix.x }})"],
    ["an empty axis", "o: []", "S ()"],
  ])("%s: nothing accepted", (_what, axis, name) => {
    const yaml = `${HEAD}  s:\n    name: ${name}\n    strategy:\n      matrix:\n        ${axis}\n    runs-on: x\n`;
    expect(ciChecks(yaml).some((c) => c.refused === null)).toBe(false);
  });
});
