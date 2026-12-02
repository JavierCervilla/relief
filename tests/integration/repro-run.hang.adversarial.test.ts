/**
 * Adversarial pass on RELE-29, the `relevo-repro` script: a repro that hangs. The promise: a case
 * process that hangs past the case timeout is a load error of that run, and every vitest process
 * runs in its own box, removed when the process ends, also on a timeout; the head and base boxes
 * share nothing but the installed `node_modules`. `it.fails` is an open finding.
 *
 * The hang is the agent's: its head makes a parser loop on one input (the classic A9 repro, a
 * catastrophic input). The case timeout is 60 s in the script; the test hands the real
 * `vitestJson` a 5 s timeout for the hanging case only, so the same kill happens sooner.
 */

import { readdirSync, readlinkSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Box, BoxEnv } from "../../.github/relevo/judge-run.mjs";
import { vitestJson } from "../../.github/relevo/judge-run.mjs";
import { makeBaseBox, reproRun } from "../../.github/relevo/repro-run.mjs";
import { TempRepo } from "../desk/judge/scenarios.js";

const HANG = "tests/adv/hang.adversarial.test.ts";
const HANG_TEXT = `import { describe, expect, it } from "vitest";
import { parse } from "../../src/parse.js";
describe("parse", () => { it("a long run of a returns", () => { expect(parse("aaaa!")).toBe(5); }); });
`;
// Bounded, so a survivor ends on its own: 45 s, longer than the whole run here.
const PARSE_HANGS = 'export function parse(s: string): number { const t = Date.now(); if (s.startsWith("aaaa")) { while (Date.now() - t < 45_000) {} } return s.length; }\n';

let repo: TempRepo;
let tmp = "";
/** Processes running in a box (the box itself is gone: their cwd reads `(deleted)`). */
const inBoxes = () =>
  readdirSync("/proc")
    .filter((p) => /^\d+$/.test(p))
    .filter((p) => {
      try {
        return readlinkSync(`/proc/${p}/cwd`).startsWith(tmp);
      } catch {
        return false;
      }
    });
let atBaseStart: string[] | null = null;
let afterReturn: string[] = [];

beforeAll(async () => {
  repo = new TempRepo();
  tmp = `${repo.dir}-tmp`;
  mkdirSync(tmp);
  symlinkSync(resolve("node_modules"), join(repo.dir, "node_modules"));
  repo.write(".gitignore", "node_modules\n");
  repo.write("src/parse.ts", "export function parse(s: string): number { return s.length; }\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  const fork = repo.git("rev-parse", "HEAD");
  const unit = repo.commitOn(fork, () => repo.write("tests/unit.test.ts", 'import { it } from "vitest";\nit("u", () => {});\n'));
  const head = repo.commitOn(unit, () => repo.write("src/parse.ts", PARSE_HANGS));
  const repro = repo.commitOn(head, () => repo.write(HANG, HANG_TEXT));
  repo.git("checkout", "-q", "--detach", repro);
  const exec = (cwd: string, argv: string[], ms: number, env: BoxEnv) =>
    vitestJson(cwd, argv, argv.includes(HANG) && !argv.includes("(?!)") ? Math.min(ms, 5_000) : ms, env);
  // The base side starts with its first box: what of the head side is still running then.
  const baseBox = (r: string, files: readonly string[]) => {
    const make = makeBaseBox(r, files);
    return (checkout: string, sha: string): Box => {
      atBaseStart ??= inBoxes();
      return make(checkout, sha);
    };
  };
  const old = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try {
    await reproRun({ cwd: repo.dir, repro, mainRef: "main", out: join(tmp, "out/report.json"), write: () => undefined, limit: 2, exec, makeBaseBox: baseBox });
  } finally {
    process.env.TMPDIR = old;
  }
  afterReturn = inBoxes();
}, 300_000);
afterAll(() => {
  // The survivors are this test's own: the hung parser of the head boxes.
  for (const pid of inBoxes()) {
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // gone already
    }
  }
  rmSync(repo.dir, { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
});

describe("F2 · A9/A6 · a case killed at the case timeout leaves its vitest running: the head's hung code runs on through the base side", () => {
  // `vitestJson` spawns `npx vitest ...` with `timeout`: at the timeout node sends SIGTERM to npx
  // only. npx exits, `exit` fires, the box is removed, the run reads a load error; vitest's main
  // process and its fork worker (in the agent's loop) are reparented to init and keep running, cwd
  // a deleted worktree. Measured: 3 head runs leave 9 live processes (main, worker, watchdog each);
  // with 12 hanging inputs on a 4-CPU box, 113 processes at 100 % CPU while the base side runs.
  // The head side's code is still executing while the base side's cases run, sharing the CPUs
  // with them, and after the script has exited. Not shown here (dropped, see the report): that the
  // starved CPUs turn a verdict, and whether the survivors holding stdout keep the job's step open.
  // Where: .github/relevo/judge-run.mjs:241-251 (spawn timeout kills one pid, not the group),
  // reused by repro-run.mjs:78 via `isolated`.
  // Failure bundle: input = one repro whose case loops for 45 s on the head (its base returns);
  // expected = no process of the head side alive when the base side starts, none when reproRun
  // returns; actual = 9 and 9 (pids with cwd under the removed boxes).
  it.fails("no process of the head side is still running when the base side starts", () => {
    expect(atBaseStart).toEqual([]);
  });

  it.fails("no process the script started is still running when reproRun returns", () => {
    expect(afterReturn).toEqual([]);
  });
});
