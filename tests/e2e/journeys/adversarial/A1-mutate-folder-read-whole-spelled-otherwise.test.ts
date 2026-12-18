/**
 * Adversarial pass on RELE-67, Guardián round 1 (qa-adversario): `mutate.mjs --changed`.
 *
 * Promise (RELE-67 plan, «Decisión 2026-12-18»): a changed data file outside tests/ is followed to
 * the tests that read it, and so is a folder a test reads whole (`readdirSync`), so the PR that
 * changes the data runs the mutations those tests catch.
 *
 * Hardening (fix-forward, not a blocker): the folder rule matches only the folder's exact path
 * between quotes (`"docs/contracts/examples"`). The same read spelled `"./docs/contracts/examples"`,
 * built with `join("docs", "contracts", "examples")`, or done as a recursive walk of an ancestor
 * (`readdirSync("docs/contracts", { recursive: true })`) selects nothing: the PR that changes the
 * data passes its shard on the survivor the old data caught. No test in relief spells it so today
 * (the one folder reader, tests/desk/contract.test.ts, quotes it exactly); the nightly battery
 * still runs and bisects it. Each case keeps its controls in a plain `it` and only the selection
 * under `it.fails`, which goes red the day the rule follows the read.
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

const boxes: string[] = [];
afterEach(() => {
  for (const box of boxes.splice(0)) rmSync(box, { recursive: true, force: true });
});

function put(box: string, file: string, text: string): void {
  mkdirSync(dirname(join(box, file)), { recursive: true });
  writeFileSync(join(box, file), text);
}

const git = (box: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: box, stdio: "ignore" });

/** How the test lists the examples' folder. Each reads the same files. */
const SPELLINGS: Array<[string, string]> = [
  ["a ./ prefix", 'readdirSync("./docs/contracts/examples").map((f) => join("./docs/contracts/examples", f))'],
  ["a join of its segments", 'readdirSync(join("docs", "contracts", "examples")).map((f) => join("docs", "contracts", "examples", f))'],
  [
    "a recursive walk of its parent",
    '(readdirSync("docs/contracts", { recursive: true }) as string[]).filter((f) => f.endsWith(".json")).map((f) => join("docs/contracts", f))',
  ],
];

/** main: a check, one contract example, and a test that reads every example of the folder. */
function repo(listing: string): string {
  const box = mkdtempSync(join(tmpdir(), "rele67-adv-folder-"));
  boxes.push(box);
  mkdirSync(join(box, "scripts"));
  for (const file of [...BATTERY, "vitest.config.ts"]) cpSync(join(ROOT, file), join(box, file));
  put(box, "package.json", '{ "type": "module" }\n');
  symlinkSync(join(ROOT, "node_modules"), join(box, "node_modules"), "dir");
  put(box, "src/probe-check.ts", "export const valid = (r: { ok: boolean }) => r.ok === true;\n");
  put(box, "docs/contracts/examples/Report.json", '{ "ok": false, "expected": false }\n');
  put(box, "tests/examples.test.ts", [
    'import { readdirSync, readFileSync } from "node:fs";',
    'import { join } from "node:path";',
    'import { expect, it } from "vitest";',
    'import { valid } from "../src/probe-check";',
    `const files = ${listing};`,
    'it.each(files)("%s keeps its verdict", (file) => {',
    '  const example = JSON.parse(readFileSync(file, "utf8"));',
    "  expect(valid(example)).toBe(example.expected);",
    "});",
    "",
  ].join("\n"));
  put(box, LIST, JSON.stringify([{ id: "P2", what: "any report valid", file: "src/probe-check.ts", from: "r.ok === true", to: "true" }]));
  git(box, "init", "-q", "-b", "main");
  git(box, "add", "-A");
  git(box, "commit", "-qm", "base");
  git(box, "checkout", "-qb", "pr");
  return box;
}

const battery = (box: string, ...args: string[]) =>
  spawnSync("node", ["scripts/mutate.mjs", "--no-baseline", ...args], { cwd: box, encoding: "utf8" });

/** The PR: the example now says ok, so P2 (any report valid) is no longer told apart. */
function refresh(box: string): void {
  put(box, "docs/contracts/examples/Report.json", '{ "ok": true, "expected": true }\n');
  git(box, "commit", "-qam", "refresh the example");
}

describe("RELE-67 adversarial · A1 · a folder read whole, spelled otherwise than its exact path", () => {
  it.each(SPELLINGS)("control, %s: main catches P2 and the PR's data lets it survive", (_, listing) => {
    const box = repo(listing);
    const onMain = battery(box, "--only=P2");
    refresh(box);
    const whole = battery(box, "--only=P2");
    const changed = execFileSync("git", ["diff", "--name-only", "main", "HEAD"], { cwd: box, encoding: "utf8" }).trim();
    expect({ changed, mainCaught: onMain.status === 0, wholeSurvives: whole.stdout.includes("P2  SOBREVIVE") }).toEqual({
      changed: "docs/contracts/examples/Report.json",
      mainCaught: true,
      wholeSurvives: true,
    });
  }, 120_000);

  // fix-forward: the PR shard passes on the survivor; this goes red when the folder rule follows the read.
  it.fails.each(SPELLINGS)("%s: the PR that changes the example runs P2 and fails its shard", (_, listing) => {
    const box = repo(listing);
    refresh(box);
    const byDiff = battery(box, "--changed=main");
    expect({ diffStatus: byDiff.status, diffRanP2: byDiff.stdout.includes("P2  SOBREVIVE") }).toEqual({ diffStatus: 1, diffRanP2: true });
  }, 120_000);
});
