/**
 * The English gate's push step on main (RELE-78, adversarial round 1, H2). It diffs from the commit main had before the
 * push, and after a force push that commit is not in the clone: the scanner exits 2 and main carries a red required
 * check, so intake and J5 stop. The step then reads the last commit only, and says so.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  name?: string;
  run?: string;
}
const workflow = parse(readFileSync(".github/workflows/english-gate.yml", "utf8")) as { jobs: { english: { steps: Step[] } } };
const PUSH = workflow.jobs.english.steps.find((step) => step.name === "Added lines and commits of this push to main")?.run ?? "";
/** The old tip GitHub reports as `before`, unreachable after the force push. */
const GONE = "1f41cb8d0c0ffee0c0ffee0c0ffee0c0ffee0c0f";
const SPANISH = "// el texto queda oculto para los dem\u00e1s\n";

let dir: string;
const git = (...args: string[]): string => {
  const out = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(`git ${args.join(" ")}: ${out.stderr}`);
  return out.stdout.trim();
};
function commit(file: string, text: string): string {
  writeFileSync(join(dir, file), text);
  git("add", ".");
  git("commit", "-q", "-m", `Write ${file}`);
  return git("rev-parse", "HEAD");
}
/** The step as the runner runs it: bash with `-e`, `BEFORE` in the environment. */
function push(before: string): { status: number | null; out: string } {
  const run = spawnSync("bash", ["-e", "-c", PUSH], { cwd: dir, encoding: "utf8", env: { ...process.env, BEFORE: before } });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "english-gate-push-"));
  mkdirSync(join(dir, ".english-gate"));
  for (const file of ["check-english.mjs", "config.json"]) copyFileSync(join(".english-gate", file), join(dir, ".english-gate", file));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "qa@example.invalid");
  git("config", "user.name", "qa");
  commit("a.ts", "export const a = 1;\n");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("a clean push after a force push is green, and says what it read", () => {
  commit("b.ts", "export const b = 1;\n");
  const { status, out } = push(GONE);
  expect(status, out).toBe(0);
  expect(out).toContain("::warning::");
});

it("the only commit of a rewritten main is green", () => {
  const { status, out } = push(GONE);
  expect(status, out).toBe(0);
});

it("a Spanish line in the last commit of a force push is still caught", () => {
  commit("b.ts", SPANISH);
  const { status, out } = push(GONE);
  expect(status, out).toBe(1);
  expect(out).toContain("b.ts:1:");
});

it("an ordinary push is read from the commit main had before it, every commit of it", () => {
  const before = git("rev-parse", "HEAD");
  commit("b.ts", SPANISH);
  commit("c.ts", "export const c = 1;\n");
  const { status, out } = push(before);
  expect(status, out).toBe(1);
  expect(out).toContain("b.ts:1:");
  expect(out).not.toContain("::warning::");
});
