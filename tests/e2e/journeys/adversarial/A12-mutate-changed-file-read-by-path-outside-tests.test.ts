/**
 * Adversarial pass on RELE-62, Guardián round 3 (qa-adversario): `mutate.mjs --changed`.
 *
 * Promise (RELE-62 plan, «Decisión 2026-12-16»): a PR runs the mutations of the files it touches
 * and those of the files whose related tests change; what a shortcut misses may turn a caught
 * mutant into a survivor, never a survivor into a pass.
 *
 * Hardening, left for fix forward: the round 3 fix follows a changed file to the tests that
 * import or name it only when that file lives under tests/. A fixture a test reads by path from
 * anywhere else (relief's desk store helpers read the approved Unit contract example under
 * docs/contracts/examples/, and the desk contract test reads that whole folder) selects no
 * mutation when it changes, so the shard passes while the whole battery has a survivor the old
 * fixture caught. On relief's tree that example selects 0 mutations; the helper that reads it,
 * 903 (names left out here so this file is not a reader of them). The `it.fails` turns red once
 * the selection follows that file too.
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

/** main: a check, a contract example under docs/, and the test that reads the example by path. */
function repo(): string {
  dir = mkdtempSync(join(tmpdir(), "rele62-adv-docs-fixture-"));
  mkdirSync(join(dir, "scripts"));
  for (const file of [...BATTERY, "vitest.config.ts"]) cpSync(join(ROOT, file), join(dir, file));
  put(dir, "package.json", '{ "type": "module" }\n');
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  put(dir, "src/probe-check.ts", "export const valid = (r: { ok: boolean }) => r.ok === true;\n");
  put(dir, "docs/contracts/examples/Report.json", '{ "ok": false, "expected": false }\n');
  put(dir, "tests/report.test.ts", [
    'import { readFileSync } from "node:fs";',
    'import { expect, it } from "vitest";',
    'import { valid } from "../src/probe-check";',
    'const example = JSON.parse(readFileSync("docs/contracts/examples/Report.json", "utf8"));',
    'it("the example\'s verdict", () => { expect(valid(example)).toBe(example.expected); });',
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

describe("RELE-62 adversarial · a changed file outside tests/ that a test reads by path", () => {
  it.fails("a PR that only edits the contract example fails the shard on the survivor it caught", () => {
    const box = repo();
    const onMain = battery(box, "--only=P2");
    put(box, "docs/contracts/examples/Report.json", '{ "ok": true, "expected": true }\n');
    git(box, "commit", "-qam", "edit the contract example");
    const whole = battery(box, "--only=P2");
    const byDiff = battery(box, "--changed=main");
    const changed = execFileSync("git", ["diff", "--name-only", "main", "HEAD"], { cwd: box, encoding: "utf8" }).trim();
    expect({
      changed,
      mainCaught: onMain.status === 0,
      wholeSurvives: whole.stdout.includes("P2  SOBREVIVE"),
      diffStatus: byDiff.status,
      diffRanP2: byDiff.stdout.includes("P2  SOBREVIVE"),
    }).toEqual({ changed: "docs/contracts/examples/Report.json", mainCaught: true, wholeSurvives: true, diffStatus: 1, diffRanP2: true });
  }, 120_000);
});
