/**
 * RELE-65, fix forward of #45: two ways the mutation battery could lie, each run in a copy of the
 * repo whose only tests are A12 and one that checks nothing, so no behavioral test can catch M10.
 *
 * 1. A12 (every `from` occurs once) ran under every mutant. Applying a mutation removes its own
 *    `from`, A12 went red, and the battery counted the mutant as caught (CodeRabbit on #45).
 * 2. An interrupted run left the live mutant in the tree (verificador on #45, round 4): the loop
 *    used spawnSync, which blocks the signal handlers, and `finally` never ran.
 */

import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { mutantTargets, testTreeTexts } from "../../scripts/mutant-targets.mjs";

const ROOT = resolve(".");
const A12 = "tests/e2e/journeys/adversarial/A12-battery-anchors-on-head.test.ts";
const M10 = (JSON.parse(readFileSync("scripts/mutations.json", "utf8")) as { id: string }[]).filter((m) => m.id === "M10");

let dir = "";

afterEach(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});

/** A copy of the repo with A12 and one empty test as its whole suite, and M10 as its battery. */
function copyWithNoBehavioralTests(): string {
  dir = mkdtempSync(join(tmpdir(), "rele65-"));
  cpSync(ROOT, dir, { recursive: true, filter: (src) => !/[/\\](\.git|node_modules|dist|tests)$/.test(src) });
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  mkdirSync(join(dir, "tests/e2e/journeys/adversarial"), { recursive: true });
  cpSync(A12, join(dir, A12));
  writeFileSync(join(dir, "tests/empty.test.ts"), 'import { it } from "vitest";\nit("checks nothing", () => {});\n');
  writeFileSync(join(dir, "scripts/mutations.json"), JSON.stringify(M10));
  return dir;
}

describe("RELE-65 · the mutation battery tells the truth", () => {
  it("a mutant no behavioral test catches survives, though A12 is in the suite", () => {
    const copy = copyWithNoBehavioralTests();
    const run = spawnSync("node", ["scripts/mutate.mjs"], { cwd: copy, encoding: "utf8", env: { ...process.env, CI: "1" } });
    expect({ status: run.status, survived: run.stdout.includes("M10  SOBREVIVE") }).toEqual({ status: 1, survived: true });
  }, 120_000);

  it("SIGTERM in the middle of a mutant writes the original file back", async () => {
    const copy = copyWithNoBehavioralTests();
    const target = join(copy, "src/desk/fence.ts");
    const original = readFileSync(target, "utf8");
    const battery = spawn("node", ["scripts/mutate.mjs", "--no-baseline"], { cwd: copy, stdio: "ignore" });
    const exited = new Promise<number | null>((done) => battery.on("close", (code) => done(code)));
    const deadline = Date.now() + 60_000;
    while (readFileSync(target, "utf8") === original && Date.now() < deadline) {
      await new Promise((tick) => setTimeout(tick, 20));
    }
    expect(readFileSync(target, "utf8")).not.toBe(original);
    battery.kill("SIGTERM");
    expect({ code: await exited, restored: readFileSync(target, "utf8") === original }).toEqual({ code: 143, restored: true });
  }, 120_000);

  it("SIGTERM to --self-test returns only once the nested battery has stopped (RELE-62)", async () => {
    // CodeRabbit on #47: the parent exited at once while the nested battery, blocked in a
    // synchronous baseline, could still write a mutant into a checkout that looked restored.
    const copy = copyWithNoBehavioralTests();
    const fixture = join(copy, "tests/__self-test-roto.test.ts");
    const battery = spawn("node", ["scripts/mutate.mjs", "--self-test"], { cwd: copy, stdio: "ignore" });
    const exited = new Promise<number | null>((done) => battery.on("close", (code) => done(code)));
    const deadline = Date.now() + 60_000;
    while (!existsSync(fixture) && Date.now() < deadline) await new Promise((tick) => setTimeout(tick, 20));
    await new Promise((tick) => setTimeout(tick, 500));
    battery.kill("SIGTERM");
    const code = await exited;
    const nested = spawnSync("pgrep", ["-f", `${copy}/scripts/mutate.mjs --only=M10`], { encoding: "utf8" }).stdout.trim();
    expect({ code, nested, fixture: existsSync(fixture) }).toEqual({ code: 143, nested: "", fixture: false });
  }, 120_000);

  it("a mutant run that never ends is killed and fails the battery, never counted as caught (RELE-62)", () => {
    // CI shards hung for their whole 15 minutes on one mutant. A hang is not a red test: it proves
    // nothing about the mutant, so it is retried without --bail and then reported, not caught.
    dir = mkdtempSync(join(tmpdir(), "rele62-hang-"));
    for (const sub of ["scripts", "src", "tests"]) mkdirSync(join(dir, sub));
    for (const file of ["scripts/mutate.mjs", "scripts/mutant-targets.mjs", "scripts/mutant-select.mjs", "vitest.config.ts"]) cpSync(file, join(dir, file));
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
    writeFileSync(join(dir, "src/probe.ts"), "export const spin = false;\n");
    writeFileSync(join(dir, "scripts/mutations.json"), JSON.stringify([{ id: "HANG", what: "spins", file: "src/probe.ts", from: "false", to: "true" }]));
    writeFileSync(join(dir, "tests/probe.test.ts"),
      'import { it } from "vitest";\nimport { spin } from "../src/probe";\nit("spins", () => { while (spin) {} });\n');
    const started = Date.now();
    const run = spawnSync("node", ["scripts/mutate.mjs", "--no-baseline"], {
      cwd: dir, encoding: "utf8", env: { ...process.env, MUTANT_TIMEOUT_MS: "4000" },
    });
    const left = spawnSync("pgrep", ["-f", `${dir}/node_modules`], { encoding: "utf8" }).stdout.trim();
    expect({
      status: run.status,
      timedOut: run.stdout.includes("HANG  TIMEOUT"),
      probe: readFileSync(join(dir, "src/probe.ts"), "utf8"),
      left,
      quick: Date.now() - started < 60_000,
    }).toEqual({ status: 1, timedOut: true, probe: "export const spin = false;\n", left: "", quick: true });
  }, 120_000);

  it("every test outside tests/integration that reads mutations.json is out of the mutant runs", () => {
    // Such a test goes red under every mutant (applying one changes what it reads), and the battery
    // then counts every mutant as caught: A12 did that from #45 to RELE-65.
    const source = readFileSync("scripts/mutate.mjs", "utf8");
    const listed = /const MUTANT_RUN_EXCLUDES = \[([^\]]*)\]/.exec(source)?.[1] ?? "";
    const excluded = new Set([...listed.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
    const readers = (readdirSync("tests", { recursive: true }) as string[])
      .map((file) => join("tests", file))
      .filter((file) => file.endsWith(".ts") && !file.startsWith(join("tests", "integration") + sep))
      .filter((file) => readFileSync(file, "utf8").includes("mutations.json"));
    // A helper that reads it cannot be listed: vitest excludes test files, so the tests importing
    // the helper would stay in. The read goes in the test itself (RELE-62, A12 round 2).
    expect(readers.filter((file) => !excluded.has(file) || !file.endsWith(".test.ts"))).toEqual([]);
    expect(readers).toContain("tests/e2e/journeys/adversarial/A12-battery-anchors-on-head.test.ts");
  });

  it("mutant runs stop at the first red test; the baseline runs the whole suite (RELE-62)", () => {
    // --bail=1 only shortens a run that is already red, so it cannot turn a survivor into a caught
    // mutant. The baseline must not bail: it has to name every test that is already red.
    const source = readFileSync("scripts/mutate.mjs", "utf8");
    const baseline = /const VITEST_ARGS = \[([^\]]*)\]/.exec(source)?.[1] ?? "";
    const mutant = /const MUTANT_VITEST_ARGS = \[([^\]]*)\]/.exec(source)?.[1] ?? "";
    expect({ baseline: baseline.includes("--bail"), mutant: mutant.includes('"--bail=1"') }).toEqual({ baseline: false, mutant: true });
  });

  it("a mutant starts from its file and the test-tree files that name it (RELE-62)", () => {
    const texts = new Map([
      ["tests/a.test.ts", 'readFileSync("desk.config.json")'],
      ["tests/b.test.ts", "nothing here"],
      ["tests/support/spawn.ts", 'spawn("node", [".github/relevo/judge-run.mjs"])'],
    ]);
    expect(mutantTargets("desk.config.json", texts)).toEqual(["desk.config.json", "tests/a.test.ts"]);
    expect(mutantTargets(".github/relevo/judge-run.mjs", texts)).toEqual([".github/relevo/judge-run.mjs", "tests/support/spawn.ts"]);
  });

  it("every mutated file that no test imports is named by a test (RELE-62)", () => {
    // vitest related finds a module through its importers; anything else needs a test that names it.
    const files = new Set((JSON.parse(readFileSync("scripts/mutations.json", "utf8")) as { file: string }[]).map((m) => m.file));
    const texts = testTreeTexts(ROOT);
    const orphans = [...files].filter((file) => !/\.(ts|mjs|js)$/.test(file) && mutantTargets(file, texts).length < 2);
    expect(orphans).toEqual([]);
  });

  it("mutant runs use vitest related with --passWithNoTests (RELE-62)", () => {
    // Without it, a mutant with no related test exits 1 («no test files») and counts as caught.
    const source = readFileSync("scripts/mutate.mjs", "utf8");
    const mutant = /const MUTANT_VITEST_ARGS = \[([^\]]*)\]/.exec(source)?.[1] ?? "";
    expect({ related: source.includes('"related"'), pass: mutant.includes('"--passWithNoTests"') }).toEqual({ related: true, pass: true });
  });
});
