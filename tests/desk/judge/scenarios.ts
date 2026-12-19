/**
 * One throwaway git repo with a commit per judge scenario, all built on the same `unit_commit`
 * (base + the red test), the way the example unit (docs/contracts/examples) describes it:
 * `allowed_paths` = `src/desk/store/**`, red test `tests/desk/lease-expiry.test.ts`, budget 120.
 */

import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JUDGE_REPORT_SCHEMA, parseJudgeReport, type JudgeReport } from "../../../src/desk/judge/report.js";
import { parseReproReport, type ReproReport } from "../../../src/desk/judge/repro-report.js";
import type { Evidence, JudgeRunsPort, ReproRunsRequest } from "../../../src/desk/judge/runs.js";
import { MAX_BLOB_BYTES, type ChecksPort, type ForgePort, type PullRequestFacts, type RetryRed } from "../../../src/desk/ports.js";
import type { Unit } from "../../../src/desk/unit.js";
import { unitFixture, redOf } from "../store/helpers.js";

export const RED = "tests/desk/lease-expiry.test.ts";
export const SOURCE = "src/desk/store/lease.ts";
/** Text past git's 8000-byte sniff, then a NUL: binary for the desk, text for `--numstat`. */
export const LATE_NUL = Buffer.concat([Buffer.from(`// ${"x".repeat(9000)}\n`), Buffer.from([0])]);

export class TempRepo {
  readonly dir = mkdtempSync(join(tmpdir(), "desk-judge-"));
  readonly #env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

  constructor() {
    this.git("init", "-q", "-b", "main");
  }

  git(...args: string[]): string {
    const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
    return execFileSync("git", [...flags, ...args], { cwd: this.dir, env: this.#env, encoding: "utf8" }).trim();
  }

  write(path: string, content: string | Buffer): void {
    mkdirSync(join(this.dir, path, ".."), { recursive: true });
    writeFileSync(join(this.dir, path), content);
  }

  /**
   * Commits the work tree on top of `from` (checked out first), and goes back to it. `addAll: false`
   * commits the index as `change` left it (a gitlink has no work tree to add).
   */
  commitOn(from: string, change: () => void, addAll = true): string {
    this.git("checkout", "-q", "--detach", from);
    change();
    if (addAll) this.git("add", "-A");
    this.git("commit", "-q", "--allow-empty", "-m", "scenario");
    const sha = this.git("rev-parse", "HEAD");
    this.git("checkout", "-q", "--detach", from);
    return sha;
  }

  /**
   * A commit on `parent` whose tree adds `.git/hooks/post-checkout`. `git add` refuses such a path,
   * a crafted tree does not: built with mktree and committed with commit-tree.
   */
  gitDirCommit(parent: string): string {
    const blob = this.#plumbing(["hash-object", "-w", "--stdin"], "#!/bin/sh\n");
    const hooks = this.#plumbing(["mktree"], `100644 blob ${blob}\tpost-checkout\n`);
    const dotGit = this.#plumbing(["mktree"], `040000 tree ${hooks}\thooks\n`);
    const root = this.#plumbing(["mktree"], `${this.git("ls-tree", parent)}\n040000 tree ${dotGit}\t.git\n`);
    return this.git("commit-tree", root, "-p", parent, "-m", "git dir");
  }

  #plumbing(args: string[], input: string): string {
    return execFileSync("git", args, { cwd: this.dir, env: this.#env, encoding: "utf8", input }).trim();
  }

  dispose(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

export type Scenario =
  | "good"
  | "github"
  | "redTest"
  | "lockfile"
  | "outside"
  | "outsideAndProtected"
  | "renamedTest"
  | "rebased"
  | "lateNulAdded"
  | "lateNulModified"
  | "symlink"
  | "submodule"
  | "modeChange"
  | "overBudget"
  | "atBudget"
  | "dotFile"
  | "huge"
  | "gitDir";

export interface Built {
  repo: TempRepo;
  base: string;
  unitCommit: string;
  heads: Record<Scenario, string>;
}

function scenarios(repo: TempRepo, base: string, unit: string): Record<Scenario, string> {
  const on = (change: () => void) => repo.commitOn(unit, change);
  return {
    good: on(() => repo.write(SOURCE, "export const lease = 2;\n")),
    github: on(() => repo.write(".github/workflows/ci.yml", "on: push\n")),
    redTest: on(() => repo.write(RED, "it('red', () => {});\n")),
    lockfile: on(() => repo.write("package-lock.json", "{}\n")),
    outside: on(() => repo.write("src/http/server.ts", "export {};\n")),
    outsideAndProtected: on(() => {
      repo.write("src/http/server.ts", "export {};\n");
      repo.write(".github/workflows/ci.yml", "on: push\n");
    }),
    renamedTest: on(() => repo.git("mv", "tests/old.test.ts", "src/desk/store/old.ts")),
    rebased: repo.commitOn(base, () => repo.write(SOURCE, "export const lease = 2;\n")),
    lateNulAdded: on(() => repo.write("src/desk/store/data.ts", LATE_NUL)),
    lateNulModified: on(() => repo.write(SOURCE, LATE_NUL)),
    symlink: on(() => symlinkSync("lease.ts", join(repo.dir, "src/desk/store/link.ts"))),
    submodule: repo.commitOn(unit, () => repo.git("update-index", "--add", "--cacheinfo", `160000,${base},src/desk/store/sub`), false),
    modeChange: on(() => chmodSync(join(repo.dir, SOURCE), 0o755)),
    overBudget: on(() => repo.write("src/desk/store/big.ts", "export const x = 1;\n".repeat(121))),
    atBudget: on(() => repo.write("src/desk/store/big.ts", "export const x = 1;\n".repeat(120))),
    dotFile: on(() => repo.write("src/desk/store/.env", "A=1\n")),
    huge: on(() => repo.write("src/desk/store/huge.ts", `// ${"x".repeat(MAX_BLOB_BYTES)}`)),
    gitDir: repo.gitDirCommit(unit),
  };
}

export function buildRepo(): Built {
  const repo = new TempRepo();
  repo.write(SOURCE, "export const lease = 1;\n");
  repo.write("src/http/server.ts", "export const server = 1;\n");
  repo.write("tests/old.test.ts", "it('old', () => {});\n".repeat(3));
  repo.write(".github/workflows/ci.yml", "on: pull_request\n");
  repo.write("package.json", "{}\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  const base = repo.git("rev-parse", "HEAD");
  const unitCommit = repo.commitOn(base, () => repo.write(RED, "it('red', () => { throw new Error(); });\n"));
  return { repo, base, unitCommit, heads: scenarios(repo, base, unitCommit) };
}

/** The example unit, with this repo's commits. */
export function unitOf(built: Built, n = 1): Unit {
  return { ...unitFixture(n), base_sha: built.base, unit_commit: built.unitCommit };
}

export const PR_URL = "https://github.com/javiercervilla/relief/pull/7";

/** A forge that answers what the test put in it, or throws while `down`. */
export class FakeForge implements ForgePort {
  readonly prs = new Map<string, PullRequestFacts>();
  down = false;

  async pullRequest(url: string): Promise<PullRequestFacts | null> {
    if (this.down) throw new Error("forge unreachable");
    return this.prs.get(url) ?? null;
  }

  /**
   * `headRef` is the pull request's head branch: J1 wants `leaseBranch(lease_id)` (RELE-54).
   * `headRepo` is the repo that branch lives in: J1 wants the unit's, never a fork's (RELE-22).
   */
  open(url: string, headRef: string, headSha: string, repo = "javiercervilla/relief", headRepo = repo): void {
    this.prs.set(url, { headRef, headRepo, repo, headSha });
  }
}

type ReportCase = { file: string; ancestorTitles: string[]; title: string; status: "passed" | "failed" | "skipped" };

/** One case of the example unit's red test (`RED`, its test_id), with `status`. */
export function redCase(status: ReportCase["status"] = "passed", file = RED): ReportCase {
  const titles = redOf(unitFixture(1)).test_id.split(" > ");
  return { file, ancestorTitles: titles.slice(0, -1), title: titles.at(-1) ?? "", status };
}

/** A `relevo.judge-report/v1` of `head` whose 3 runs hold the red test with these statuses. */
export function reportOf(head: string, statuses: Array<ReportCase["status"]> = ["passed", "passed", "passed"]): string {
  const runs = statuses.map((status) => ({ load_error: false, cases: [redCase(status)] }));
  return JSON.stringify({ schema: JUDGE_REPORT_SCHEMA, head_sha: head, runs });
}

/** What the runs of a commit are doing, when they have not left a report yet. */
export type Unfinished = "running" | { lost: string };

/**
 * Check runs per commit (or branch), and the runs J4 and J6 read (RELE-53), as the test sets them. A
 * commit with nothing set has every check green and a 3/3 report of the red test; `down` makes every
 * call throw.
 */
export class FakeJudgeChecks implements ChecksPort, JudgeRunsPort {
  /** `<sha or branch> <check name>` → conclusion; a missing key reads `success`. */
  readonly conclusionsBy = new Map<string, string | null>();
  readonly reports = new Map<string, string | null>();
  down = false;
  calls: string[] = [];

  set(ref: string, name: string, conclusion: string | null): this {
    this.conclusionsBy.set(`${ref} ${name}`, conclusion);
    return this;
  }

  /** What `baseBranch` answers: the repo's default branch. */
  base = "main";

  async baseBranch(): Promise<string> {
    if (this.down) throw new Error("checks unreachable");
    return this.base;
  }

  async conclusions(_repo: string, sha: string, names: readonly string[]): Promise<Record<string, string | null>> {
    if (this.down) throw new Error("checks unreachable");
    this.calls.push(sha);
    const key = (n: string) => `${sha} ${n}`;
    return Object.fromEntries(names.map((n) => [n, this.conclusionsBy.has(key(n)) ? (this.conclusionsBy.get(key(n)) ?? null) : "success"]));
  }

  async judgeReport(_repo: string, sha: string): Promise<string | null> {
    if (this.down) throw new Error("checks unreachable");
    return this.reports.has(sha) ? (this.reports.get(sha) ?? null) : reportOf(sha);
  }

  /** `<sha> <check name>` → what `retryRed` answers; a missing key reads `spent` (no retry left). */
  readonly retries = new Map<string, RetryRed>();
  /** Every `<sha> <check name>` J5 asked to run again, in order. */
  readonly retried: string[] = [];

  async retryRed(_repo: string, sha: string, name: string): Promise<RetryRed> {
    if (this.down) throw new Error("checks unreachable");
    this.retried.push(`${sha} ${name}`);
    return this.retries.get(`${sha} ${name}`) ?? "spent";
  }

  /** `relevo.repro-report/v1` per `repro_commit`; none unless the test sets it. */
  readonly reproReports = new Map<string, string>();

  async reproReport(_repo: string, sha: string): Promise<string | null> {
    if (this.down) throw new Error("checks unreachable");
    return this.reproReports.get(sha) ?? null;
  }

  /** `head_sha` → the red test's runs still running, or lost; none set, they left `reports`. */
  readonly redRuns = new Map<string, Unfinished>();

  async red(_unit: Unit, sha: string): Promise<Evidence<JudgeReport>> {
    if (this.down) throw new Error("runs unreachable");
    this.calls.push(sha);
    const unfinished = this.redRuns.get(sha);
    if (unfinished !== undefined) return unfinished;
    const raw = this.reports.has(sha) ? (this.reports.get(sha) ?? null) : reportOf(sha);
    return { report: parseJudgeReport(raw, sha) };
  }

  /** `repro_commit` → the repros' runs still running, or lost; none set, they left `reproReports`. */
  readonly reproRuns = new Map<string, Unfinished>();
  /** Every repros request J6 made, in order. */
  readonly reproRequests: ReproRunsRequest[] = [];

  async repros(request: ReproRunsRequest): Promise<Evidence<ReproReport>> {
    if (this.down) throw new Error("runs unreachable");
    this.reproRequests.push(request);
    const unfinished = this.reproRuns.get(request.repro_commit);
    if (unfinished !== undefined) return unfinished;
    return { report: parseReproReport(this.reproReports.get(request.repro_commit) ?? null, request.repro_commit) };
  }
}

/** The judge's check-run and runs ports, both answered by one fake. */
export const judgePorts = (fake = new FakeJudgeChecks()): { checks: FakeJudgeChecks; runs: FakeJudgeChecks } => ({ checks: fake, runs: fake });

/**
 * J4's runs answered by a `relevo-judge` workflow report (the workflow the desk no longer reads,
 * kept as a backup until it is removed): what J4 makes of that report.
 */
export const fromJudgeReport = (raw: string | null): JudgeRunsPort => ({
  red: async (_unit, sha) => ({ report: parseJudgeReport(raw, sha) }),
  repros: async () => ({ lost: "this fake runs only the red test" }),
});
