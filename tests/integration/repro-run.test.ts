/**
 * The `relevo-repro` script end to end (RELE-29): the real installed vitest, in real worktrees, three
 * times on a throwaway repo's `repro_commit` and three times on its merge base with `main`; the
 * report file it writes, read by the desk's parser and then judged by J6 itself (`adversarialStep`
 * with the desk's real `ExecGitPort` on the same repo). Slow (it spawns vitest about twenty times),
 * so it lives here and `npm run mutate` skips this folder.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ExecGitPort } from "../../src/desk/git-port.js";
import { adversarialStep } from "../../src/desk/judge/adversarial-step.js";
import type { JudgeDeps } from "../../src/desk/judge/judge.js";
import { parseReproReport } from "../../src/desk/judge/repro-report.js";
import { kept, stored, waitingFor } from "../desk/judge/repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL, TempRepo } from "../desk/judge/scenarios.js";

const SCRIPT = resolve(".github/relevo/repro-run.mjs");
/** Green on the base (value 1), red on the head (value 2): a break. */
const BREAK = "tests/break.test.ts";
/** Imports a module only the head has: red on the head, does not load on the base. */
const NEW_ONLY = "tests/new-only.test.ts";
/** Does not load on either side. */
const BROKEN = "tests/broken.test.ts";
/** The unit's ratchet, green on the head. */
const RATCHET = "tests/ratchet.test.ts";

const test = (imports: string, body: string) =>
  `import { describe, expect, it } from "vitest";\n${imports}\ndescribe("repro", () => {\n  ${body}\n});\n`;

let repo: TempRepo;
let outDir: string;
let forkPoint = "";
let unitCommit = "";
let head = "";
let repro = "";
let raw: string | null = null;
let failed = true;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "relevo-repro-it-"));
  repo = new TempRepo();
  symlinkSync(resolve("node_modules"), join(repo.dir, "node_modules"));
  repo.write(".gitignore", "node_modules\n");
  repo.write("src/lib.ts", "export const value = 1;\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  forkPoint = repo.git("rev-parse", "HEAD");
  unitCommit = repo.commitOn(forkPoint, () => repo.write("tests/unit.test.ts", test("", 'it("red", () => { expect(1).toBe(2); });')));
  head = repo.commitOn(unitCommit, () => {
    repo.write("src/lib.ts", "export const value = 2;\n");
    repo.write("src/new.ts", "export const fresh = 2;\n");
  });
  repo.git("branch", "-f", "main", repo.commitOn(forkPoint, () => repo.write("src/later.ts", "export {};\n")));
  repro = repo.commitOn(head, () => {
    repo.write(BREAK, test('import { value } from "../src/lib.js";', 'it("value is one", () => { expect(value).toBe(1); });'));
    repo.write(NEW_ONLY, test('import { fresh } from "../src/new.js";', 'it("fresh is three", () => { expect(fresh).toBe(3); });'));
    repo.write(BROKEN, test('import "./missing.js";', 'it("never runs", () => {});'));
    repo.write(RATCHET, test('import { value } from "../src/lib.js";', 'it("holds", () => { expect(value).toBe(2); });'));
  });
  repo.git("checkout", "-q", "--detach", repro);
  const out = join(outDir, "report.json");
  const env = { PATH: process.env.PATH ?? "", HOME: repo.dir, REPRO_COMMIT: repro, MAIN_REF: "main", REPORT_PATH: out };
  failed = await new Promise<boolean>((done) => {
    execFile(process.execPath, [SCRIPT], { cwd: repo.dir, env, timeout: 240_000 }, (error) => done(error !== null));
  });
  raw = existsSync(out) ? readFileSync(out, "utf8") : null;
}, 300_000);
afterAll(() => {
  rmSync(repo.dir, { recursive: true, force: true });
  rmSync(outDir, { recursive: true, force: true });
});

const titled = (runs: Array<{ cases: Array<{ file: string; status: string }> }> | undefined, file: string) =>
  runs?.map((r) => r.cases.filter((c) => c.file === file).map((c) => c.status));

describe("relevo-repro against real vitest", () => {
  it("exits 0 and writes a report the desk accepts, with base_sha the merge base with main", () => {
    expect(failed).toBe(false);
    const report = parseReproReport(raw, repro);
    expect(report?.base_sha).toBe(forkPoint);
    expect(titled(report?.head_runs, BREAK)).toEqual([["failed"], ["failed"], ["failed"]]);
    expect(titled(report?.base_runs, BREAK)).toEqual([["passed"], ["passed"], ["passed"]]);
    expect(titled(report?.head_runs, RATCHET)).toEqual([["passed"], ["passed"], ["passed"]]);
    expect(titled(report?.head_runs, NEW_ONLY)).toEqual([["failed"], ["failed"], ["failed"]]);
  });

  it("names the files that do not load, per side and per run", () => {
    const report = parseReproReport(raw, repro);
    expect(report?.head_runs.map((r) => r.load_errors)).toEqual([[BROKEN], [BROKEN], [BROKEN]]);
    expect(report?.base_runs.map((r) => r.load_errors)).toEqual([0, 1, 2].map(() => [BROKEN, NEW_ONLY]));
  });

  it("J6 reads it: the break rejects, the repros that do not load go to a person, the ratchet holds", async () => {
    const forge = new FakeForge();
    forge.open(PR_URL, "alice", head);
    const checks = new FakeJudgeChecks();
    if (raw !== null) checks.reproReports.set(repro, raw);
    const deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: new ExecGitPort(repo.dir), forge, checks, runs: checks };
    // The desk's synced clone holds the default branch as origin's: J6 takes the merge base with it.
    repo.git("update-ref", "refs/remotes/origin/main", "main");
    const ids: Array<[string, string]> = [[BREAK, "value is one"], [NEW_ONLY, "fresh is three"], [BROKEN, "never runs"]];
    const named = ids.map(([path, title], i) => stored(i + 1, { path, test_id: `repro > ${title}` }));
    const pending = waitingFor(named, [kept(RATCHET, { test_id: "repro > holds" })]);
    const unit = { ...pending.unit, base_sha: forkPoint, unit_commit: unitCommit };
    const decision = await adversarialStep(
      { ...pending, head_sha: head, unit, delivery: { adversary: "eve", repro_commit: repro, repros: named } },
      deps,
    );
    expect([decision?.judgement.verdict, decision?.judgement.reason]).toEqual(["REJECTED", "adversarial_break"]);
    expect(decision?.repros.map((r) => r.status)).toEqual(["kept", "disputed", "disputed"]);
  });
});
