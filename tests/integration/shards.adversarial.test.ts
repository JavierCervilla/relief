/**
 * Adversarial pass on RELE-40, round 3 (qa-adversario): the mutation battery split by hand into 40
 * CI shards. The shard count is written in ci.yml four times (the matrix, the job name, the step name
 * and `--shard=K/N`) and in desk.config.json forty times. `it.fails` is a reproduced break left for fix
 * forward: its body asserts the wanted behaviour and turns red once fixed, to be flipped to `it`.
 */

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(".");
const VITEST = join(ROOT, "node_modules/vitest/vitest.mjs");
const ARG = "run: node scripts/mutate.mjs --shard=${{ matrix.shard }}/40";

/** Exit status of the repo's tests that read ci.yml, run in a copy where `--shard` says `/41`. */
function suiteOnDriftedShardArg(): number | null {
  const dir = mkdtempSync(join(tmpdir(), "rele40-adv-"));
  try {
    cpSync(ROOT, dir, { recursive: true, filter: (src) => !/[/\\](\.git|node_modules|dist)$/.test(src) });
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
    const ci = join(dir, ".github/workflows/ci.yml");
    const text = readFileSync(ci, "utf8");
    if (!text.includes(ARG)) throw new Error(`fixture drift: «${ARG}» not in ci.yml`);
    writeFileSync(ci, text.replace(ARG, ARG.replace("/40", "/41")));
    const files = ["tests/desk/required-checks.test.ts", "tests/desk/ci-jobs.test.ts", "tests/docs"];
    const run = spawnSync("node", [VITEST, "run", ...files], { cwd: dir, encoding: "utf8", env: { ...process.env, CI: "1" } });
    return run.status;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("A11 · the shard count copied by hand", () => {
  it("held: today the four copies in ci.yml and the forty names in desk.config.json agree", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const matrix = /shard: \[([\d, ]+)\]/.exec(ci)?.[1]?.split(",").length;
    const arg = /--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/.exec(ci)?.[1];
    const config = JSON.parse(readFileSync("desk.config.json", "utf8")) as { required_checks: string[] };
    const shards = config.required_checks.filter((c) => c.startsWith("Gate · la batería sabe ponerse roja ("));
    expect({ matrix, arg: Number(arg), shards: shards.length }).toEqual({ matrix: 40, arg: 40, shards: 40 });
  });

  it.fails(
    "fix-forward H5: `--shard=K/41` under a 40-entry matrix (shard 41 never runs) turns the suite red",
    () => {
      // 1/41 of the battery (19 or 20 mutations) would never run, and every shard job would be green.
      expect(suiteOnDriftedShardArg()).not.toBe(0);
    },
    120_000,
  );
});
