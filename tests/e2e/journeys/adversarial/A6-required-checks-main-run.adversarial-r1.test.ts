/**
 * Adversarial pass on RELE-78 (PR #60, qa-adversario, round 1): two hardening findings, both on the
 * promise that every required check is a check run a commit of main gets, under that exact name.
 * Each case asserts the right behavior inside `it.fails`, so it turns red when it is fixed.
 * - H1: a job that calls a reusable workflow (`uses:`) is pinned under its own name, but GitHub names
 *   its check run `<caller> / <called job>`, so the pinned name never appears on main.
 * - H2: the English gate's push step diffs from `github.event.before`; after a force push to main that
 *   commit is not in the clone, the scanner exits 2, and main carries a red required check.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { ciChecks } from "../../../desk/ci-jobs.js";

const REUSABLE = `name: CI
on:
  push:
    branches: [main]
jobs:
  english:
    name: Guardián · English gate
    uses: ./.github/workflows/english-gate-call.yml
`;

it.fails("H1: a job that calls a reusable workflow is not pinned under the caller's bare name", () => {
  const [check] = ciChecks(REUSABLE);
  // GitHub names the run «caller / called job»: the bare name must be refused, not required.
  expect(check?.name !== "Guardián · English gate" || check.refused !== null).toBe(true);
});

it.fails("H2: the push step does not go red when the push's `before` commit is not in the clone", () => {
  const dir = mkdtempSync(join(tmpdir(), "english-gate-push-"));
  try {
    mkdirSync(join(dir, ".english-gate"));
    for (const file of ["check-english.mjs", "config.json"]) {
      copyFileSync(join(".english-gate", file), join(dir, ".english-gate", file));
    }
    const git = (...args: string[]): void => {
      const out = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
      if (out.status !== 0) throw new Error(`git ${args.join(" ")}: ${out.stderr}`);
    };
    git("init", "-q", "-b", "main");
    git("config", "user.email", "qa@example.invalid");
    git("config", "user.name", "qa");
    writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
    git("add", ".");
    git("commit", "-q", "-m", "Rewrite main after a force push");
    // The old tip GitHub reports as `before`, unreachable after the force push.
    const before = "1f41cb8d0c0ffee0c0ffee0c0ffee0c0ffee0c0f";
    const run = spawnSync(
      "node",
      [".english-gate/check-english.mjs", "--added", before, "--commits", before, "--identifiers", "--literals"],
      { cwd: dir, encoding: "utf8" },
    );
    expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
