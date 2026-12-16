/**
 * Adversarial pass on RELE-65 (qa-adversario): the battery that cleans up after itself.
 *
 * Promise (RELE-65, scripts/mutate.mjs): an interrupted or failed run never leaves the tree
 * changed; the mutated file is written back. Each case runs `mutate.mjs` in a throwaway dir with a
 * one-line `src/probe.ts` and a battery of one mutation on it, so it reads nothing of the live
 * tree but the script, and no mutant of the battery can turn it red by accident (the A12 trap).
 * Both cases were reproduced red in round 1 and fixed in round 2 (RELE-65); they stay as a gate.
 *
 * 1. The new `spawn` has no 'error' listener: when the child cannot start (`npx` not on PATH,
 *    EAGAIN, EMFILE), the 'error' event is thrown, the process dies with exit 1 before `finally`,
 *    and the live mutant stays in the file. Before RELE-65, spawnSync gave status null and the
 *    file was written back.
 * 2. Ctrl-C during `--self-test` (the first half of `npm run mutate`, a whole baseline long)
 *    leaves `tests/__self-test-roto.test.ts`, a test broken on purpose, in the tree: the signal
 *    handlers are installed after the self-test, which cleans up only on its own exits.
 */

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const ROOT = resolve(".");
const PROBE = "export const answer = 1;\n";
// Named M10 because `--self-test` runs the battery with `--only=M10`.
const BATTERY = [{ id: "M10", file: "src/probe.ts", from: "= 1;", to: "= 2;", what: "probe" }];

let dir = "";

afterEach(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});

function sandbox(): string {
  dir = mkdtempSync(join(tmpdir(), "rele65-adv-"));
  for (const sub of ["scripts", "src", "tests"]) mkdirSync(join(dir, sub));
  copyFileSync(join(ROOT, "scripts/mutate.mjs"), join(dir, "scripts/mutate.mjs"));
  copyFileSync(join(ROOT, "scripts/mutant-targets.mjs"), join(dir, "scripts/mutant-targets.mjs"));
  copyFileSync(join(ROOT, "scripts/mutant-select.mjs"), join(dir, "scripts/mutant-select.mjs"));
  copyFileSync(join(ROOT, "vitest.config.ts"), join(dir, "vitest.config.ts"));
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  writeFileSync(join(dir, "scripts/mutations.json"), JSON.stringify(BATTERY));
  writeFileSync(join(dir, "src/probe.ts"), PROBE);
  writeFileSync(join(dir, "tests/empty.test.ts"), 'import { it } from "vitest";\nit("checks nothing", () => {});\n');
  return dir;
}

describe("A3 · an interrupted or failed battery leaves the tree as it found it", () => {
  it("a child that cannot start does not leave the live mutant in the tree", () => {
    const box = sandbox();
    // A PATH with node and without npx: the child of the mutant run cannot start.
    const bin = join(box, "bin");
    mkdirSync(bin);
    symlinkSync(process.execPath, join(bin, "node"));
    const run = spawnSync(process.execPath, ["scripts/mutate.mjs", "--no-baseline"], {
      cwd: box, encoding: "utf8", env: { ...process.env, PATH: bin },
    });
    const probe = readFileSync(join(box, "src/probe.ts"), "utf8");
    // Exit 2 proves the run got as far as the mutant: a script that cannot load also leaves the probe.
    expect({ probe, crashed: run.stderr.includes("Unhandled 'error' event"), status: run.status }).toEqual({ probe: PROBE, crashed: false, status: 2 });
  }, 30_000);

  it("Ctrl-C during --self-test does not leave its broken fixture in tests/", async () => {
    const box = sandbox();
    const fixture = join(box, "tests/__self-test-roto.test.ts");
    // Its own process group, signalled as a whole: what Ctrl-C does in a terminal.
    const battery = spawn(process.execPath, ["scripts/mutate.mjs", "--self-test"], { cwd: box, stdio: "ignore", detached: true });
    const exited = new Promise<number | null>((done) => battery.on("close", (code, signal) => done(code ?? (signal === null ? null : 130))));
    const deadline = Date.now() + 20_000;
    while (!existsSync(fixture) && Date.now() < deadline) await new Promise((tick) => setTimeout(tick, 5));
    if (battery.pid === undefined) throw new Error("the battery did not start");
    process.kill(-battery.pid, "SIGINT");
    const code = await exited;
    expect({ code, fixtureLeft: existsSync(fixture) }).toEqual({ code: 130, fixtureLeft: false });
  }, 30_000);
});
