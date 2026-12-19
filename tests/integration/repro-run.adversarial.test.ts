/**
 * Adversarial pass on RELE-29, the `relevo-repro` script: the repros of a `repro_commit` run three
 * times on the head and three times on the base, the merge base with `main` with the repro files
 * copied in. The promise attacked: the report J6 reads says what a clean checkout of each side says;
 * never a false break against the agent, never a break hidden in its favour.
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the script held.
 * Real vitest, real worktrees, a throwaway repo; J6 is the desk's own `adversarialStep`.
 */

import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ExecGitPort } from "../../src/desk/git-port.js";
import { adversarialStep } from "../../src/desk/judge/adversarial-step.js";
import type { JudgeDeps } from "../../src/desk/judge/judge.js";
import { parseReproReport, type ReproReport } from "../../src/desk/judge/repro-report.js";
import { testIdPattern } from "../../src/desk/vitest-report.js";
import { stored, waitingFor } from "../desk/judge/repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL, TempRepo } from "../desk/judge/scenarios.js";

const SCRIPT = resolve(".github/relevo/repro-run.mjs");

// A generator whose output is committed, and the usual guard: regenerating leaves the tracked tree
// as it was. The base writes what is committed; the head's change writes something else and does
// not commit it, so the guard is green on the base and red on the head: a break.
const GEN = (value: string) => `import { writeFileSync } from "node:fs";
export const generate = () => writeFileSync("src/generated.txt", "${value}\\n");
`;
const CLEAN_FILE = "tests/adv/generated.test.ts";
const CLEAN_ID = "generated > regenerating leaves the tracked tree as committed";
const CLEAN_TEXT = `import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { generate } from "../../src/gen.js";
describe("generated", () => {
  it("regenerating leaves the tracked tree as committed", () => {
    generate();
    expect(execFileSync("git", ["status", "--porcelain", "--untracked-files=no"]).toString()).toBe("");
  });
});
`;

// A test file the base has and the head deleted; the repro commit adds it back with other content.
const READDED = "tests/readded.test.ts";
const READDED_ID = "readded > is the repro's version";

let repo: TempRepo;
let forkPoint = "";
let mergedMain = "";
let unitCommit = "";
let head = "";
let repro = "";
let raw: string | null = null;

const home = () => `${repo.dir}-home`;

/** What a clean checkout says: `sha` checked out, nothing staged, the case run alone as intake runs it. */
function cleanRun(sha: string, path: string, testId: string): string[] {
  repo.git("checkout", "-q", "--detach", sha);
  const out = join(repo.dir, "..", `adv-clean-${sha}.json`);
  const vitest = join(repo.dir, "node_modules/vitest/vitest.mjs");
  const args = [vitest, "run", "--reporter=json", `--outputFile=${out}`, path, "-t", testIdPattern(testId)];
  spawnSync(process.execPath, args, { cwd: repo.dir, env: { PATH: process.env.PATH ?? "", HOME: home(), CI: "true" } });
  const report = JSON.parse(readFileSync(out, "utf8")) as { testResults: Array<{ assertionResults: Array<{ status: string }> }> };
  rmSync(out, { force: true });
  repo.git("checkout", "-q", "--detach", repro);
  return report.testResults.flatMap((r) => r.assertionResults.map((a) => a.status));
}

const statuses = (runs: ReproReport["head_runs"] | undefined, file: string) =>
  runs?.map((r) => (r.load_errors.includes(file) ? ["load"] : r.cases.filter((c) => c.file === file).map((c) => c.status)));

beforeAll(async () => {
  repo = new TempRepo();
  symlinkSync(resolve("node_modules"), join(repo.dir, "node_modules"));
  repo.write(".gitignore", "node_modules\n");
  repo.write("src/gen.ts", GEN("v1"));
  repo.write("src/generated.txt", "v1\n");
  repo.write(READDED, 'import { describe, expect, it } from "vitest";\ndescribe("readded", () => { it("is the base version", () => { expect(1).toBe(1); }); });\n');
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  forkPoint = repo.git("rev-parse", "HEAD");
  unitCommit = repo.commitOn(forkPoint, () => repo.write("tests/unit.test.ts", 'import { it } from "vitest";\nit("red", () => {});\n'));
  const work = repo.commitOn(unitCommit, () => {
    repo.write("src/gen.ts", GEN("v2"));
    repo.git("rm", "-q", READDED);
  });
  // main moves on; the agent merges it into its branch, then main moves on again.
  mergedMain = repo.commitOn(forkPoint, () => repo.write("src/later.ts", "export {};\n"));
  repo.git("checkout", "-q", "--detach", work);
  repo.git("merge", "-q", "--no-ff", "--no-edit", mergedMain);
  head = repo.git("rev-parse", "HEAD");
  repo.git("branch", "-f", "main", repo.commitOn(mergedMain, () => repo.write("src/latest.ts", "export {};\n")));
  repro = repo.commitOn(head, () => {
    repo.write(CLEAN_FILE, CLEAN_TEXT);
    repo.write(READDED, 'import { describe, expect, it } from "vitest";\ndescribe("readded", () => { it("is the repro\'s version", () => { expect(1).toBe(1); }); });\n');
  });
  repo.git("checkout", "-q", "--detach", repro);
  const out = join(repo.dir, "..", "adv-repro-report.json");
  const env = { PATH: process.env.PATH ?? "", HOME: home(), REPRO_COMMIT: repro, MAIN_REF: "main", REPORT_PATH: out };
  await new Promise<void>((done) => execFile(process.execPath, [SCRIPT], { cwd: repo.dir, env, timeout: 300_000 }, () => done()));
  raw = existsSync(out) ? readFileSync(out, "utf8") : null;
  rmSync(out, { force: true });
}, 400_000);
afterAll(() => {
  rmSync(repo.dir, { recursive: true, force: true });
  rmSync(home(), { recursive: true, force: true });
});

async function j6(repros: Array<[string, string]>): Promise<string[]> {
  const forge = new FakeForge();
  forge.open(PR_URL, "alice", head);
  const checks = new FakeJudgeChecks();
  if (raw !== null) checks.reproReports.set(repro, raw);
  const deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: new ExecGitPort(repo.dir), forge, checks, runs: checks };
  // The desk's synced clone holds the default branch as origin's: J6 takes the merge base with it.
  repo.git("update-ref", "refs/remotes/origin/main", "main");
  const named = repros.map(([path, testId], i) => stored(i + 1, { path, test_id: testId }));
  const pending = waitingFor(named);
  const unit = { ...pending.unit, base_sha: forkPoint, unit_commit: unitCommit };
  const decision = await adversarialStep({ ...pending, head_sha: head, unit, delivery: { adversary: "eve", repro_commit: repro, repros: named } }, deps);
  return [String(decision?.judgement.verdict), String(decision?.judgement.reason), ...(decision?.repros.map((r) => r.status) ?? [])];
}

describe("F1 · A12/A6 · the base box is not a clean checkout of the base: the repro files are staged, not committed", () => {
  // `makeBaseBox` puts the repro files on the base with `git checkout <repro> -- <files>`, which
  // also stages them: in every base box `git status` lists each repro as `A`. The head box is a
  // clean checkout of `repro_commit`, where they are committed. A repro that looks at the tracked
  // tree (the "regenerate and check nothing changed" guard) is green on a clean base and red on the
  // head, a break; in the base box it is red too, so J6 reads "not green on the base" and the break
  // becomes a dispute that waits for a person with no deadline, instead of REJECTED.
  // Where: .github/relevo/repro-run.mjs:67 (`git checkout repro -- ...files` in makeBaseBox).
  // Failure bundle: input = CLEAN_TEXT on a head whose generator writes v2 (base writes v1, committed);
  // expected = clean base checkout `passed`, head `failed`, base_runs passed x3, J6 REJECTED with the
  // repro kept; actual = clean base `passed`, head `failed`, base_runs failed x3, J6 verdict null with
  // the repro disputed (`git status` in the base box prints `A  tests/adv/generated.test.ts`).
  it("a repro green on a clean base and red on the head is green in every base run", () => {
    // The ground truth, as intake would run it on a clean checkout of each side with the repro in.
    const cleanBase = repo.commitOn(mergedMain, () => repo.write(CLEAN_FILE, CLEAN_TEXT));
    expect(cleanRun(cleanBase, CLEAN_FILE, CLEAN_ID)).toEqual(["passed"]);
    expect(cleanRun(repro, CLEAN_FILE, CLEAN_ID)).toEqual(["failed"]);
    const report = parseReproReport(raw, repro);
    expect(statuses(report?.head_runs, CLEAN_FILE)).toEqual([["failed"], ["failed"], ["failed"]]);
    expect(statuses(report?.base_runs, CLEAN_FILE)).toEqual([["passed"], ["passed"], ["passed"]]);
  });

  it("J6 rejects that break instead of leaving it to a person", async () => {
    expect(await j6([[CLEAN_FILE, CLEAN_ID]])).toEqual(["REJECTED", "adversarial_break", "kept"]);
  });
});

describe("probes (held)", () => {
  it("the head merged main: base_sha is the merged main commit, and J6 accepts it as the main side", async () => {
    const report = parseReproReport(raw, repro);
    expect(report?.base_sha).toBe(mergedMain);
    // A repro that passes on both sides is dropped: the report was read (no FAULT).
    expect(await j6([[READDED, READDED_ID]])).toEqual(["ACCEPTED", "null", "dropped"]);
  });

  it("a test file the base has and the head deleted runs on the base as the repro commit has it", () => {
    const report = parseReproReport(raw, repro);
    const titles = report?.base_runs.map((r) => r.cases.filter((c) => c.file === READDED).map((c) => c.title));
    expect(titles).toEqual([["is the repro's version"], ["is the repro's version"], ["is the repro's version"]]);
  });

  it("every box is removed: no worktree is left registered in the checkout", () => {
    const list = repo.git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree "));
    expect(list).toHaveLength(1);
  });
});
