/**
 * Adversarial pass on RELE-40, round 3 (qa-adversario): the mutation battery split by hand into CI
 * shards (40 then, 50 since RELE-30, 60 since RELE-42, 15 since RELE-62). The shard count is written in ci.yml four times (the matrix, the
 * job name, the step name and `--shard=K/N`); desk.config.json named every shard until RELE-61 made the
 * battery one aggregate check. `it.fails` is a reproduced break left for fix
 * forward: its body asserts the wanted behaviour and turns red once fixed, to be flipped to `it`
 * (H5 was, in RELE-30).
 */

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(".");
const VITEST = join(ROOT, "node_modules/vitest/vitest.mjs");
// RELE-67 made the step a block (`run: |`): the anchor is the command line itself.
const ARG = "node scripts/mutate.mjs --shard=${{ matrix.shard }}/15";

/** Exit status of the repo's tests that read ci.yml, run in a copy where `--shard` says `/16`. */
function suiteOnDriftedShardArg(): number | null {
  const dir = mkdtempSync(join(tmpdir(), "rele40-adv-"));
  try {
    cpSync(ROOT, dir, { recursive: true, filter: (src) => !/[/\\](\.git|node_modules|dist)$/.test(src) });
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
    const ci = join(dir, ".github/workflows/ci.yml");
    const text = readFileSync(ci, "utf8");
    if (!text.includes(ARG)) throw new Error(`fixture drift: «${ARG}» not in ci.yml`);
    writeFileSync(ci, text.replace(ARG, ARG.replace("/15", "/16")));
    const files = ["tests/desk/required-checks.test.ts", "tests/desk/ci-jobs.test.ts", "tests/docs"];
    const run = spawnSync("node", [VITEST, "run", ...files], { cwd: dir, encoding: "utf8", env: { ...process.env, CI: "1" } });
    return run.status;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("A11 · the shard count copied by hand", () => {
  it("held: today the four copies in ci.yml agree, and desk.config.json names no shard", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const matrix = /shard: \[([\d, ]+)\]/.exec(ci)?.[1]?.split(",").length;
    const arg = /--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/.exec(ci)?.[1];
    const config = JSON.parse(readFileSync("desk.config.json", "utf8")) as { required_checks: string[] };
    const shards = config.required_checks.filter((c) => c.startsWith("Gate · la batería sabe ponerse roja ("));
    expect({ matrix, arg: Number(arg), shards: shards.length }).toEqual({ matrix: 15, arg: 15, shards: 0 });
  });

  it(
    "fix-forward H5: `--shard=K/16` under a 15-entry matrix (shard 16 never runs) turns the suite red",
    () => {
      // 1/16 of the battery would never run, and every shard job would be green. Fixed in RELE-30:
      // tests/desk/ci-jobs.test.ts ties `--shard`, the job name and the step name to the matrix.
      expect(suiteOnDriftedShardArg()).not.toBe(0);
    },
    120_000,
  );
});
