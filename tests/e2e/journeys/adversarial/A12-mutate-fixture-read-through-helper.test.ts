/**
 * Adversarial pass on RELE-62, Guardián round 3 (qa-adversario): `mutate.mjs --changed`.
 *
 * Promise (RELE-62 plan, «Decisión 2026-12-16»): a PR runs the mutations of the files it touches
 * and those of the files whose related tests change; what a shortcut misses may turn a caught
 * mutant into a survivor, never a survivor into a pass.
 *
 * Hardening, left for fix forward: the round 3 fix brings in the test-tree files that import or
 * name a changed tests/ file, one step deep for the naming. A fixture read by path inside a helper
 * (a `loadFixture()` in tests/support/) brings in the helper, but not the test that imports the
 * helper and the code under test: the import relation is followed transitively, the naming one is
 * not. The PR that refreshes the fixture selects nothing of what that test reaches, and the shard
 * passes on the survivor the old fixture caught. No helper in relief reads a tests/ fixture today.
 * The `it.fails` turns red once the selection follows that chain.
 *
 * Runs on a throwaway git repo holding the battery and one probe. The battery's files are named
 * in parts so this file is not a reader for the MUTANT_RUN_EXCLUDES guard nor a mutant target.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const ROOT = resolve(".");
const LIST = ["scripts/mutations", "json"].join(".");
const BATTERY = ["mutate", "mutant-targets", "mutant-select"].map((name) => `scripts/${name}.mjs`);

let dir = "";
afterEach(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});

function put(box: string, file: string, text: string): void {
  mkdirSync(dirname(join(box, file)), { recursive: true });
  writeFileSync(join(box, file), text);
}

const git = (box: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: box, stdio: "ignore" });

/** main: a check, a fixture, a helper that loads it by path, and the test that uses the helper. */
function repo(): string {
  dir = mkdtempSync(join(tmpdir(), "rele62-adv-helper-fixture-"));
  mkdirSync(join(dir, "scripts"));
  for (const file of [...BATTERY, "vitest.config.ts"]) cpSync(join(ROOT, file), join(dir, file));
  put(dir, "package.json", '{ "type": "module" }\n');
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  put(dir, "src/probe-check.ts", "export const valid = (r: { ok: boolean }) => r.ok === true;\n");
  put(dir, "tests/fixtures/report.json", '{ "ok": false, "expected": false }\n');
  put(dir, "tests/support/load.ts", [
    'import { readFileSync } from "node:fs";',
    'export const loadFixture = () => JSON.parse(readFileSync("tests/fixtures/report.json", "utf8"));',
    "",
  ].join("\n"));
  put(dir, "tests/report.test.ts", [
    'import { expect, it } from "vitest";',
    'import { valid } from "../src/probe-check";',
    'import { loadFixture } from "./support/load";',
    'const fixture = loadFixture();',
    'it("the fixture\'s verdict", () => { expect(valid(fixture)).toBe(fixture.expected); });',
    "",
  ].join("\n"));
  put(dir, LIST, JSON.stringify([{ id: "P2", what: "any report valid", file: "src/probe-check.ts", from: "r.ok === true", to: "true" }]));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  git(dir, "checkout", "-qb", "pr");
  return dir;
}

const battery = (box: string, ...args: string[]) =>
  spawnSync("node", ["scripts/mutate.mjs", "--no-baseline", ...args], { cwd: box, encoding: "utf8" });

describe("RELE-62 adversarial · a changed fixture a helper reads by path", () => {
  it.fails("a PR that only refreshes the fixture fails the shard on the survivor the old fixture caught", () => {
    const box = repo();
    const onMain = battery(box, "--only=P2");
    put(box, "tests/fixtures/report.json", '{ "ok": true, "expected": true }\n');
    git(box, "commit", "-qam", "refresh the fixture");
    const whole = battery(box, "--only=P2");
    const byDiff = battery(box, "--changed=main");
    const changed = execFileSync("git", ["diff", "--name-only", "main", "HEAD"], { cwd: box, encoding: "utf8" }).trim();
    expect({
      changed,
      mainCaught: onMain.status === 0,
      wholeSurvives: whole.stdout.includes("P2  SOBREVIVE"),
      diffStatus: byDiff.status,
      diffRanP2: byDiff.stdout.includes("P2  SOBREVIVE"),
    }).toEqual({ changed: "tests/fixtures/report.json", mainCaught: true, wholeSurvives: true, diffStatus: 1, diffRanP2: true });
  }, 120_000);
});
