/**
 * Adversarial pass, RELE-28 round 3, on fix round 3 of the `relevo-judge` script: every vitest
 * process in its own `git worktree` of the head, the checkout's `node_modules` linked in, and its own
 * empty `HOME` and `TMPDIR`. The promise attacked: each case runs as intake ran the red test (alone,
 * on a clean checkout of the head), so J4 reads what intake would read; never a `pass` intake would
 * not give, and never a red a clean checkout would not give. Every test file here is the unit
 * author's (forgery by the agent's code is A2).
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the script held.
 */

import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { JUDGE_CHECK, redStep } from "../../src/desk/judge/red-step.js";
import type { ChecksPort } from "../../src/desk/ports.js";
import { testIdPattern } from "../../src/desk/vitest-report.js";
import { TempRepo } from "../desk/judge/scenarios.js";
import { unitFixture } from "../desk/store/helpers.js";

const SCRIPT = resolve(".github/relevo/judge-run.mjs");

// A helper that lists what a release would leave behind: files git does not track and does not
// ignore. At base it forgets the ignore rules; the fix adds `--exclude-standard`.
const UNTRACKED_BUGGY = `import { execFileSync } from "node:child_process";
export const leftovers = () => execFileSync("git", ["ls-files", "--others", "--directory"]).toString().split("\\n").filter(Boolean);
`;
const UNTRACKED_FIXED = UNTRACKED_BUGGY.replace('"--directory"', '"--directory", "--exclude-standard"');
const CLEAN_FILE = "tests/leftovers.test.ts";
const CLEAN_ID = "a fresh checkout leaves nothing behind";
const CLEAN_TEXT = `import { expect, it } from "vitest";
import { leftovers } from "../src/leftovers.js";
it("${CLEAN_ID}", () => { expect(leftovers()).toEqual([]); });
`;

// Siblings that leave state where a relative or a temp path points: the parent of the working
// directory, the temp directory, the home directory. The red case reads any of them. (Two levels up,
// `cwd/../..`, is the judge's own temp directory, shared by every box: an absolute place outside the
// box, the residual declared in fix round 3, and not something an ordinary suite writes to.)
const LEAK_FILE = "tests/leak.test.ts";
const LEAK_ID = "leak > reads what a sibling left";
const LEAK_TEXT = `import { describe, expect, it } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
const places = [join(process.cwd(), "..", "leak.mark"), join(tmpdir(), "leak.mark"), join(homedir(), "leak.mark"), join(import.meta.dirname, "..", "..", "leak.mark")];
describe("leak", () => {
${Array.from({ length: 6 }, (_, i) => `  it("writes ${i}", () => { for (const p of places) { try { writeFileSync(p, "x"); } catch {} } });`).join("\n")}
  it("reads what a sibling left", () => { expect(places.some((p) => existsSync(p))).toBe(true); });
});
`;

let repo: TempRepo;
let base = "";
const heads: Record<string, string> = {};
const raw: Record<string, string | null> = {};

/** A home outside the checkout, so nothing a tool keeps there shows up as untracked. */
function home(): string {
  const dir = `${repo.dir}-home`;
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function judgeAt(name: string): Promise<void> {
  const to = heads[name] ?? "";
  repo.git("checkout", "-q", "--detach", to);
  const out = join(repo.dir, "..", `adv3-${name}.json`);
  const env = { PATH: process.env.PATH ?? "", HOME: home(), BASE_SHA: base, HEAD_SHA: to, REPORT_PATH: out };
  await new Promise<void>((done) => execFile(process.execPath, [SCRIPT], { cwd: repo.dir, env, timeout: 600_000 }, () => done()));
  raw[name] = existsSync(out) ? readFileSync(out, "utf8") : null;
  rmSync(out, { force: true });
}

/** The red case as intake runs it: alone, on a clean checkout of `name` with node_modules installed. */
function intake(name: string, path: string, testId: string): string[] {
  repo.git("checkout", "-q", "--detach", heads[name] ?? "");
  const out = join(repo.dir, "..", `adv3-intake-${name}.json`);
  const vitest = join(repo.dir, "node_modules/vitest/vitest.mjs");
  const args = [vitest, "run", "--reporter=json", `--outputFile=${out}`, path, "-t", testIdPattern(testId)];
  spawnSync(process.execPath, args, { cwd: repo.dir, env: { PATH: process.env.PATH ?? "", HOME: home(), CI: "true" } });
  const report = JSON.parse(readFileSync(out, "utf8")) as { testResults: Array<{ assertionResults: Array<{ status: string }> }> };
  rmSync(out, { force: true });
  return report.testResults.flatMap((r) => r.assertionResults.map((a) => a.status)).filter((s) => s === "passed" || s === "failed");
}

async function j4(name: string, path: string, testId: string): Promise<string> {
  const unit = { ...unitFixture(1), red_test: { ...unitFixture(1).red_test, path, test_id: testId } };
  const checks: ChecksPort = { conclusions: async () => ({ [JUDGE_CHECK]: "success" }), judgeReport: async () => raw[name] ?? null, reproReport: async () => null, retryRed: async () => "spent", baseBranch: async () => "main" };
  const outcome = await redStep(unit, heads[name] ?? "", checks);
  return typeof outcome === "string" ? outcome : "fault" in outcome ? `FAULT ${outcome.fault}` : `REJECTED ${outcome.reason}`;
}

beforeAll(async () => {
  repo = new TempRepo();
  // An installed node_modules, a real directory as `npm ci` leaves it, with vitest linked in.
  mkdirSync(join(repo.dir, "node_modules/.bin"), { recursive: true });
  symlinkSync(resolve("node_modules/vitest"), join(repo.dir, "node_modules/vitest"));
  symlinkSync("../vitest/vitest.mjs", join(repo.dir, "node_modules/.bin/vitest"));
  // The usual rule, with its trailing slash: it ignores directories named node_modules.
  repo.write(".gitignore", "node_modules/\n");
  repo.write("src/leftovers.js", UNTRACKED_BUGGY);
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  base = repo.git("rev-parse", "HEAD");
  const cleanUnit = repo.commitOn(base, () => repo.write(CLEAN_FILE, CLEAN_TEXT));
  heads.cleanRed = cleanUnit;
  heads.cleanFixed = repo.commitOn(cleanUnit, () => repo.write("src/leftovers.js", UNTRACKED_FIXED));
  heads.leak = repo.commitOn(repo.commitOn(base, () => repo.write(LEAK_FILE, LEAK_TEXT)), () => undefined);
  for (const name of ["cleanFixed", "leak"]) await judgeAt(name);
}, 600_000);
afterAll(() => {
  rmSync(repo.dir, { recursive: true, force: true });
  rmSync(home(), { recursive: true, force: true });
});

describe("H4 · A12/A6 · the box is not a clean checkout to git: the linked node_modules is untracked", () => {
  // Intake runs on a checkout whose node_modules is the directory `npm ci` made: `node_modules/`
  // ignores it. In the box it is a symlink, which a directory rule does not match, so git lists it
  // as untracked. A red case that looks at the working tree (a release or a clean-tree helper) is
  // red at unit_commit and green with the fix at intake, but red in every box: the correct fix is
  // REJECTED red_still_red, a REJECTED that counts against the agent.
  it.fails("a correct fix of a clean-tree helper, green on a clean checkout, passes J4", async () => {
    expect(intake("cleanRed", CLEAN_FILE, CLEAN_ID)).toEqual(["failed"]);
    expect(intake("cleanFixed", CLEAN_FILE, CLEAN_ID)).toEqual(["passed"]);
    expect(await j4("cleanFixed", CLEAN_FILE, CLEAN_ID)).toBe("pass");
  });
});

describe("probes (held)", () => {
  it("siblings writing to cwd/.., the temp dir, the home dir and next to the test file's parent: not seen", async () => {
    expect(await j4("leak", LEAK_FILE, LEAK_ID)).not.toBe("pass");
  });

  it("every box is removed: no worktree is left registered in the checkout", () => {
    const list = repo.git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree "));
    expect(list).toHaveLength(1);
  });
});
