/**
 * The `relevo-judge` job's script (RELE-28) against a throwaway git repo, with each vitest process
 * replaced by a canned JSON report chosen from its argv: the report file it writes is read back the
 * way the desk reads it (`parseJudgeReport`, then J4's `redStep`). The real vitest runs live in
 * tests/integration/judge-run*.test.ts.
 */

import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as script from "../../.github/relevo/judge-run.mjs";
import { resolveCommand as deskResolveCommand } from "../../src/desk/config.js";
import { redStep } from "../../src/desk/judge/red-step.js";
import { MAX_REPORT_CHARS, MAX_TITLE_CHARS, parseJudgeReport } from "../../src/desk/judge/report.js";
import { looksLikeCredential, RepoPathSchema } from "../../src/desk/primitives.js";
import { testIdPattern as deskTestIdPattern } from "../../src/desk/vitest-report.js";
import { FakeJudgeChecks, RED, TempRepo } from "../desk/judge/scenarios.js";
import { unitFixture, redOf } from "../desk/store/helpers.js";

const { addedTestFiles, buildReport, judge, reportText, MATCH_NOTHING, MAX_CASES } = script;
const OTHER = "tests/desk/other.test.ts";
const OLD = "tests/desk/old.test.ts";
const TEMPLATE = ["npx", "vitest", "run", "<path>", "--bail=1", "-t", "<test_id>"];
const unit = unitFixture(1);
const titles = redOf(unit).test_id.split(" > ");
const RED_TITLES = { ancestorTitles: titles.slice(0, -1), title: titles.at(-1) ?? "" };

let repo: TempRepo;
/** Where vitest runs: the checkout, then each fake process's worktree (vitest names files under it). */
let root: string;
let base: string;
let head: string;
let outDir: string;

beforeAll(() => {
  outDir = mkdtempSync(join(tmpdir(), "relevo-judge-out-"));
  repo = new TempRepo();
  root = realpathSync(repo.dir);
  repo.write(OLD, "old\n");
  repo.write("src/a.ts", "a\n");
  repo.write("desk.config.json", JSON.stringify({ commands: { "vitest-one": TEMPLATE } }));
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  base = repo.git("rev-parse", "HEAD");
  head = repo.commitOn(base, () => {
    repo.write(RED, "red\n");
    repo.write(OTHER, "other\n");
    repo.write(OLD, "old, changed\n");
    repo.write("src/b.ts", "b\n");
  });
});
afterAll(() => {
  rmSync(repo.dir, { recursive: true, force: true });
  rmSync(outDir, { recursive: true, force: true });
});

// A fixture process that vitestJson starts gets the worker's stdout and stderr, and lives in its
// own group, so it outlives a worker killed mid-test. Holding those pipes, it kept vitest from
// exiting after --bail cut a run (RELE-62); it lets go of them and ends within 30 s on its own.
const SELF_LIMIT = "setTimeout(() => process.exit(0), 30000); ";
// Each closed fd is reopened on /dev/null at once, which takes the lowest free number: node aborts
// when fd 1 or 2 is left closed and it spawns.
const QUIET = `for (const fd of [1, 2]) { require("node:fs").closeSync(fd); require("node:fs").openSync("/dev/null", "w"); } ${SELF_LIMIT}`;

type Titles = { ancestorTitles: string[]; title: string };
/** One case of the fake repo: its file, its titles, its vitest status in each run (null: no report). */
interface Planned extends Titles {
  file: string;
  statuses: Array<string | null>;
  /** The message of its file in an isolated run: a load error when not empty. */
  message?: string;
  /** How many results its isolated run returns with its path (default 1). */
  copies?: number;
}

const planned = (statuses: Array<string | null>, extra: Partial<Planned> = {}): Planned => ({ file: RED, ...RED_TITLES, statuses, ...extra });
const pathOf = (c: Titles) => [...c.ancestorTitles, c.title].join(" > ");
const assertion = (c: Titles, status: string) => ({ ancestorTitles: c.ancestorTitles, title: c.title, status });
const fileResult = (file: string, assertionResults: Array<{ status: string }>, message = "") => ({
  name: join(root, file),
  // As vitest does: a file with a failed case is `failed` too, with no message.
  status: message === "" && assertionResults.every((a) => a.status !== "failed") ? "passed" : "failed",
  message,
  assertionResults,
});

/** The JSON of a collection pass (`-t` that matches nothing): every case of the file, skipped. */
function collected(plan: Planned[], file: string, collectErrors: Record<string, string | null>) {
  if (collectErrors[file] === null) return null;
  const cases = plan.filter((c) => c.file === file).map((c) => assertion(c, "skipped"));
  return { testResults: [fileResult(file, cases, collectErrors[file] ?? "")] };
}

/** The JSON of one isolated run: the selected case (its `copies`), and the rest of the file skipped. */
function isolatedJson(plan: Planned[], file: string, pattern: string, calls: Map<string, number>) {
  const target = plan.find((c) => c.file === file && script.testIdPattern(pathOf(c)) === pattern);
  if (target === undefined) return { testResults: [fileResult(file, [])] };
  const run = calls.get(pattern) ?? 0;
  calls.set(pattern, run + 1);
  const status = target.statuses[run];
  if (status === null || status === undefined) return null;
  const selected = Array.from({ length: target.copies ?? 1 }, () => assertion(target, status));
  const others = plan.filter((c) => c.file === file && c !== target).map((c) => assertion(c, "skipped"));
  // A file nobody added in the same report must not leak in.
  const stray = fileResult(OLD, [assertion(target, "passed")]);
  return { testResults: [fileResult(file, [...selected, ...others], target.message ?? ""), stray] };
}

/**
 * Runs the script with a fake vitest that answers from `plan`. Each process prints a workflow
 * command and plants a file where the report goes, as the agent's code could. Returns the output,
 * every argv, and the report file's text (null when there is none).
 */
interface RunOptions {
  from?: string;
  to?: string;
  collectErrors?: Record<string, string | null>;
  deadlineMs?: number;
  limit?: number;
  /** Runs inside the fake process, in its worktree, before it answers. */
  inside?: (cwd: string, env: script.BoxEnv, argv: string[]) => void;
  /**
   * Each process in a real clean worktree. Off by default: a worktree costs about 15 ms, and the
   * mutation battery runs this file once per mutation; the isolation tests turn it on.
   */
  boxed?: boolean;
}

/** A box that is the checkout itself: no git, no copy (the tests that are not about isolation). */
const sharedBox = { makeBox: (checkout: string) => ({ dir: checkout, cwd: checkout, env: { PATH: "", HOME: "", TMPDIR: "", CI: "true" } }), removeBox: () => undefined };

async function run(plan: Planned[], options: RunOptions = {}) {
  const text: string[] = [];
  const argvs: string[][] = [];
  const seen: Array<{ cwd: string; env: script.BoxEnv }> = [];
  const calls = new Map<string, number>();
  const out = join(outDir, `run-${argvs.length}-${Math.random()}`, "report.json");
  await judge({
    cwd: repo.dir,
    base: options.from ?? base,
    head: options.to ?? head,
    out,
    write: (line) => text.push(line),
    limit: options.limit ?? 4,
    ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }),
    ...(options.boxed === true ? {} : sharedBox),
    exec: async (cwd, argv, _timeout, env) => {
      argvs.push(argv);
      seen.push({ cwd, env });
      options.inside?.(cwd, env, argv);
      // No await below: the answer is built for this process's worktree before another one runs.
      root = realpathSync(cwd);
      text.push("::error::x\n");
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, "planted");
      const file = argv[3] ?? "";
      const pattern = argv[argv.indexOf("-t") + 1] ?? "";
      return pattern === MATCH_NOTHING ? collected(plan, file, options.collectErrors ?? {}) : isolatedJson(plan, file, pattern, calls);
    },
  });
  return { text: text.join(""), argvs, seen, raw: existsSync(out) ? readFileSync(out, "utf8") : null, out };
}

async function verdict(raw: string | null) {
  const checks = new FakeJudgeChecks();
  checks.reports.set(head, raw);
  return redStep(unit, head, checks);
}

const statusesOf = (raw: string | null) => parseJudgeReport(raw, head)?.runs.map((r) => r.cases.map((c) => [c.file, pathOf(c), c.status]));
const sibling = (statuses: Array<string | null>, extra: Partial<Planned> = {}) => planned(statuses, { ancestorTitles: [], title: "sibling", ...extra });

describe("the report the desk reads", () => {
  it("3/3 green is a valid report of the head, and J4 passes", async () => {
    const { raw } = await run([planned(["passed", "passed", "passed"])]);
    expect(statusesOf(raw)).toEqual([0, 1, 2].map(() => [[RED, redOf(unit).test_id, "passed"]]));
    expect(parseJudgeReport(raw, base)).toBeNull();
    expect(await verdict(raw)).toBe("pass");
  });

  it("2/3 is unstable_green and 0/3 red_still_red, with no load error", async () => {
    expect(await verdict((await run([planned(["failed", "passed", "passed"])])).raw)).toMatchObject({ reason: "unstable_green" });
    const { raw } = await run([planned(["failed", "failed", "failed"])]);
    expect(parseJudgeReport(raw, head)?.runs.map((r) => r.load_error)).toEqual([false, false, false]);
    expect(await verdict(raw)).toMatchObject({ reason: "red_still_red" });
  });

  it("vitest's skipped, pending and todo are skipped, never passed", async () => {
    const { raw } = await run([planned(["skipped", "pending", "todo"])]);
    expect(parseJudgeReport(raw, head)?.runs.flatMap((r) => r.cases.map((c) => c.status))).toEqual(["skipped", "skipped", "skipped"]);
    expect(await verdict(raw)).toMatchObject({ reason: "red_still_red" });
  });

  it("a case run that failed with a message, or left no report, is a load error of that run", async () => {
    const { raw } = await run([planned(["passed", null, "passed"]), sibling(["passed", "passed", "passed"], { file: OTHER, message: "afterAll threw" })]);
    expect(parseJudgeReport(raw, head)?.runs.map((r) => r.load_error)).toEqual([true, true, true]);
    const once = await run([planned(["passed", null, "passed"])]);
    expect(parseJudgeReport(once.raw, head)?.runs.map((r) => r.load_error)).toEqual([false, true, false]);
    expect(await verdict(once.raw)).toMatchObject({ reason: "unstable_green" });
  });

  it("a case run that selects no case is a load error; two cases with its path both count", async () => {
    const { raw } = await run([planned(["passed", "passed", "passed"], { copies: 0 })]);
    expect(parseJudgeReport(raw, head)?.runs).toEqual([0, 1, 2].map(() => ({ load_error: true, cases: [] })));
    const twice = await run([planned(["passed", "failed", "passed"], { copies: 2 })]);
    expect(statusesOf(twice.raw)?.map((cases) => cases.length)).toEqual([2, 2, 2]);
    expect(await verdict(twice.raw)).toMatchObject({ reason: "unstable_green" });
  });

  it("a file of the PR that does not load at collection makes every run a load error", async () => {
    const { raw } = await run([planned(["passed", "passed", "passed"])], { collectErrors: { [OTHER]: "Cannot find module" } });
    expect(parseJudgeReport(raw, head)?.runs.map((r) => r.load_error)).toEqual([true, true, true]);
    expect(await verdict(raw)).toMatchObject({ reason: "red_still_red" });
  });

  it("a collection pass that leaves no vitest report makes every run a load error", async () => {
    const { raw } = await run([planned(["passed", "passed", "passed"])], { collectErrors: { [OTHER]: null } });
    expect(parseJudgeReport(raw, head)?.runs.map((r) => r.load_error)).toEqual([true, true, true]);
  });

  it("the same title in another file keeps its own file, and J4 does not count it", async () => {
    const { raw } = await run([planned(["passed", "passed", "passed"], { file: OTHER })]);
    expect(statusesOf(raw)?.map((cases) => cases.map((c) => c[0]))).toEqual([[OTHER], [OTHER], [OTHER]]);
    expect(await verdict(raw)).toMatchObject({ fault: "no_test_report" });
  });

  it("with no added test file nothing runs and the report has three empty runs", async () => {
    const { text, argvs, raw } = await run([], { from: base, to: base });
    expect(argvs).toEqual([]);
    expect(text).not.toContain("::stop-commands::");
    expect(parseJudgeReport(raw, base)?.runs).toEqual([0, 1, 2].map(() => ({ load_error: false, cases: [] })));
  });
});

describe("each case alone, as intake runs it", () => {
  it("one collection pass per added file, then every case three times with the vitest-one template", async () => {
    const plan = [planned(["passed", "passed", "passed"]), sibling(["passed", "passed", "passed"])];
    const { argvs } = await run(plan);
    const collections = argvs.filter((a) => a.includes(MATCH_NOTHING));
    expect(collections.map((a) => a[3]).sort()).toEqual([RED, OTHER]);
    expect(argvs.indexOf(collections.at(-1) ?? [])).toBeLessThan(2);
    const isolatedRuns = argvs.filter((a) => !a.includes(MATCH_NOTHING));
    expect(isolatedRuns).toHaveLength(6);
    for (const c of plan) {
      expect(isolatedRuns.filter((a) => JSON.stringify(a) === JSON.stringify(deskResolveCommand(TEMPLATE, c.file, pathOf(c))))).toHaveLength(3);
    }
  });

  it("the template comes from desk.config.json at the head; without a usable one, intake's default", () => {
    expect(script.commandTemplate(repo.dir)).toEqual(TEMPLATE);
    const dir = mkdtempSync(join(tmpdir(), "relevo-judge-config-"));
    try {
      expect(script.commandTemplate(dir)).toEqual(script.DEFAULT_TEMPLATE);
      writeFileSync(join(dir, "desk.config.json"), JSON.stringify({ commands: { "vitest-one": "npx vitest" } }));
      expect(script.commandTemplate(dir)).toEqual(script.DEFAULT_TEMPLATE);
      writeFileSync(join(dir, "desk.config.json"), "{");
      expect(script.commandTemplate(dir)).toEqual(script.DEFAULT_TEMPLATE);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const relief = JSON.parse(readFileSync("desk.config.json", "utf8")) as { commands: Record<string, string[]> };
    expect(script.DEFAULT_TEMPLATE).toEqual(relief.commands[script.COMMAND]);
  });

  it("testIdPattern and resolveCommand are the desk's", () => {
    const ids = ["a > b", "a.b (c)+? [d] $e ^f |g", "x\\y {1,2} *", "$& $' $`", "<path> <test_id>"];
    for (const id of ids) {
      expect(script.testIdPattern(id)).toBe(deskTestIdPattern(id));
      expect(script.resolveCommand(TEMPLATE, "tests/$&.test.ts", id)).toEqual(deskResolveCommand(TEMPLATE, "tests/$&.test.ts", id));
    }
    // A path that would complete a placeholder the template never wrote (RELE-58): one pass in both.
    expect(script.resolveCommand(["<<path>>", "<test_id>"], "test_id", "a")).toEqual(["<test_id>", "^a$"]);
    expect(script.resolveCommand(["<<path>>"], "test_id", "a")).toEqual(deskResolveCommand(["<<path>>"], "test_id", "a"));
    expect(() => new RegExp(MATCH_NOTHING)).not.toThrow();
    expect(ids.some((id) => new RegExp(MATCH_NOTHING).test(id))).toBe(false);
  });

  it("runs at most `limit` processes at a time and keeps the order of the results", async () => {
    let running = 0;
    let peak = 0;
    const results = await script.pool([5, 1, 3, 2, 4], 2, async (ms) => {
      peak = Math.max(peak, ++running);
      await new Promise((done) => setTimeout(done, ms));
      running--;
      return ms * 10;
    });
    expect(results).toEqual([50, 10, 30, 20, 40]);
    expect(peak).toBe(2);
  });
});

describe("a clean copy of the head for every process (H3)", () => {
  const worktrees = () => repo.git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;

  it("each process runs in its own worktree of the head, with node_modules linked and an empty HOME and TMPDIR", async () => {
    const modules = join(repo.dir, "node_modules");
    mkdirSync(join(modules, "dep"), { recursive: true });
    const wrong: string[] = [];
    const { seen, raw } = await run([planned(["passed", "passed", "passed"]), sibling(["passed", "passed", "passed"], { file: OTHER })], {
      boxed: true,
      inside: (cwd, env) => {
        if (realpathSync(cwd).startsWith(root)) wrong.push(`inside the checkout: ${cwd}`);
        if (repo.git("-C", cwd, "rev-parse", "HEAD") !== head) wrong.push(`not the head: ${cwd}`);
        // A real directory, as `npm ci` leaves it: a link in its place is untracked to git (round 3, H4).
        if (!lstatSync(join(cwd, "node_modules")).isDirectory()) wrong.push(`node_modules is a link: ${cwd}`);
        if (realpathSync(join(cwd, "node_modules/dep")) !== realpathSync(join(modules, "dep"))) wrong.push(`node_modules: ${cwd}`);
        for (const dir of [cwd, env.HOME, env.TMPDIR]) if (existsSync(join(dir, "leak"))) wrong.push(`sees a leak: ${dir}`);
        if (readdirSync(env.HOME).length + readdirSync(env.TMPDIR).length > 0) wrong.push("HOME or TMPDIR not empty");
        for (const dir of [cwd, env.HOME, env.TMPDIR]) writeFileSync(join(dir, "leak"), "x");
      },
    });
    rmSync(modules, { recursive: true, force: true });
    expect(wrong).toEqual([]);
    expect(seen).toHaveLength(2 + 2 * 3);
    expect(new Set(seen.flatMap((s) => [s.cwd, s.env.HOME, s.env.TMPDIR])).size).toBe(seen.length * 3);
    expect(seen.every((s) => s.env.HOME !== process.env.HOME && s.env.TMPDIR !== tmpdir())).toBe(true);
    expect(existsSync(join(repo.dir, "leak"))).toBe(false);
    expect(statusesOf(raw)?.map((cases) => cases.length)).toEqual([2, 2, 2]);
    expect(await verdict(raw)).toBe("pass");
  });

  it("every worktree is removed when its process ends, also when it throws or times out", async () => {
    const ok = await run([planned(["passed", "passed", "passed"])], { boxed: true });
    const thrown = await run([planned(["passed", "passed", "passed"])], {
      boxed: true,
      inside: () => {
        throw new Error("the process could not start");
      },
    });
    expect(parseJudgeReport(thrown.raw, head)?.runs.map((r) => r.load_error)).toEqual([true, true, true]);
    const hung: string[] = [];
    await judge({
      cwd: repo.dir,
      base,
      head,
      out: join(outDir, "hung", "report.json"),
      write: () => undefined,
      exec: (cwd, _argv, _timeout, env) => {
        hung.push(cwd);
        return script.vitestJson(cwd, [process.execPath, "-e", `${QUIET}setInterval(() => {}, 1000)`], 200, env);
      },
    });
    expect(parseJudgeReport(readFileSync(join(outDir, "hung", "report.json"), "utf8"), head)?.runs.map((r) => r.load_error)).toEqual([true, true, true]);
    const cwds = [...ok.seen, ...thrown.seen].map((s) => s.cwd).concat(hung);
    expect(cwds.length).toBeGreaterThan(0);
    expect(cwds.filter((cwd) => existsSync(dirname(cwd)))).toEqual([]);
    expect(worktrees()).toBe(1);
  });
});

describe("which files run", () => {
  it("only test files added between the merge base and the head", () => {
    expect(addedTestFiles(repo.dir, base, head).sort()).toEqual([RED, OTHER]);
  });

  it("the merge base, not the base tip: a test the base branch deleted after the fork is not added", () => {
    const later = repo.commitOn(base, () => rmSync(join(repo.dir, OLD)));
    expect(addedTestFiles(repo.dir, later, head).sort()).toEqual([RED, OTHER]);
  });

  it("a renamed test file counts as added at its new path; a path starting with '-' never runs", () => {
    const moved = repo.commitOn(base, () => {
      repo.git("mv", OLD, "tests/desk/moved.test.ts");
      repo.write("-x.test.ts", "x\n");
    });
    expect(addedTestFiles(repo.dir, base, moved)).toEqual(["tests/desk/moved.test.ts"]);
  });
});

// Built at run time so no scanner mistakes these fakes for real keys.
const fake = (prefix: string, n: number, char = "A") => `${prefix}${char.repeat(n)}`;
const CREDENTIAL_PATHS = [
  `tests/${fake("gh" + "p_", 36)}.test.ts`,
  `tests/${fake("sk-" + "ant-", 20)}.test.ts`,
  `tests/${fake("AK" + "IA", 16)}.test.ts`,
  `tests/x-${fake("sk-", 24)}.test.ts`,
  `tests/a-${fake("sk-", 24)}.test.ts`,
  `tests/${fake("rlv" + "_", 40, "a")}.test.ts`,
  `tests/${fake("np" + "m_", 36)}.test.ts`,
  `tests/${fake("AKIA", 15)}.test.ts`,
];

describe("cases the desk's schema would refuse (H2)", () => {
  it("looksLikeCredential is the desk's", () => {
    const corpus = [
      ...CREDENTIAL_PATHS,
      fake("sk-" + "ant-", 7),
      `TOKEN_${fake("sk-" + "ant-", 9)}`,
      "redacts-sk-prefixed-tokens-for-everyone-here",
      fake("gh" + "o_", 19),
      "github_" + "pat_x",
      "gl" + "pat-x",
      "xo" + "xb-1",
      fake("AI" + "za", 35),
      fake("h" + "f_", 30),
      fake("xa" + "i-", 20),
      fake("gs" + "k_", 20),
      fake("sk_" + "live_", 10),
      fake("rk_" + "test_", 9),
      fake("ya" + "29.", 20),
      `eyJ${"a".repeat(8)}.eyJ${"b".repeat(8)}.c`,
      "-----BEGIN RSA PRIVATE" + " KEY-----",
      "https://u:p" + "@host",
      "hooks.slack.com/services/x",
      'AWS_SECRET_ACCESS_KEY" = x',
      "tests/plain.test.ts",
    ];
    for (const text of corpus) expect([text, script.looksLikeCredential(text)]).toEqual([text, looksLikeCredential(text)]);
    expect(corpus.filter((t) => looksLikeCredential(t)).length).toBeGreaterThan(15);
  });

  it("the limits are the desk's", () => {
    expect([script.MAX_TITLE_CHARS, script.MAX_PATH_CHARS, script.MAX_ANCESTOR_TITLES]).toEqual([MAX_TITLE_CHARS, 300, 20]);
    expect(RepoPathSchema.safeParse(`${"a".repeat(297)}.ts`).success).toBe(true);
    expect(RepoPathSchema.safeParse(`${"a".repeat(298)}.ts`).success).toBe(false);
    for (const path of ["tests/a.test.ts", "tests/año.test.ts", "tests/a b.test.ts", "/abs.test.ts", "a//b.ts", "./a.ts", "a/../b.ts", "a/-b.ts", ".git/x.ts", "a/.GIT./x.ts", "a/.gitx/y.ts", "@s/+x.ts", `${"a".repeat(297)}.ts`, `${"a".repeat(298)}.ts`, ...CREDENTIAL_PATHS]) {
      expect([path, script.reportablePath(path)]).toEqual([path, RepoPathSchema.safeParse(path).success]);
    }
  });

  it("are left out, and the red case still passes J4", async () => {
    const plan = [
      planned(["passed", "passed", "passed"]),
      sibling(["passed", "passed", "passed"], { title: "d".repeat(301) }),
      sibling(["passed", "passed", "passed"], { ancestorTitles: Array.from({ length: 21 }, () => "s") }),
      sibling(["passed", "passed", "passed"], { ancestorTitles: ["e".repeat(301)] }),
    ];
    const { raw } = await run(plan);
    expect(statusesOf(raw)).toEqual([0, 1, 2].map(() => [[RED, redOf(unit).test_id, "passed"]]));
    expect(await verdict(raw)).toBe("pass");
    const at = await run([planned(["passed", "passed", "passed"]), sibling(["passed", "passed", "passed"], { title: "d".repeat(300), ancestorTitles: Array.from({ length: 20 }, () => "s") })]);
    expect(statusesOf(at.raw)?.[0]).toHaveLength(2);
  });
});

describe("the report file", () => {
  it("the runs are framed by stop-commands with one random token", async () => {
    const { text } = await run([planned(["passed", "passed", "passed"])]);
    const lines = text.split("\n");
    const token = /^::stop-commands::([0-9a-f]{32})$/.exec(lines[0] ?? "")?.[1] ?? "";
    expect(token).not.toBe("");
    const resume = lines.indexOf(`::${token}::`);
    const errors = lines.flatMap((line, i) => (line === "::error::x" ? [i] : []));
    expect(errors).toHaveLength(5);
    expect(errors.every((i) => i > 0 && i < resume)).toBe(true);
    expect(/^::stop-commands::(\w+)$/.exec((await run([])).text.split("\n")[0] ?? "")?.[1]).not.toBe(token);
  });

  it("the cap is the parser's: a report at it is written, one past it is not", () => {
    const sized = (chars: number): script.JudgeReport => {
      const report = buildReport(head, [0, 1, 2].map(() => ({ load_error: false, cases: [] })));
      const empty = JSON.stringify({ ...report, pad: "" }).length;
      return { ...report, pad: "x".repeat(chars - empty) } as script.JudgeReport;
    };
    expect(script.MAX_REPORT_CHARS).toBe(MAX_REPORT_CHARS);
    expect(reportText(sized(MAX_REPORT_CHARS))).toHaveLength(MAX_REPORT_CHARS);
    expect(reportText(sized(MAX_REPORT_CHARS + 1))).toBeNull();
  });

  // 115 cases at the title limits are about 5 % past MAX_REPORT_CHARS (105 are under it): the fewest
  // that still overflow, since each run reads the whole plan. It takes about 1 s here and went past
  // vitest's 5 s on a loaded CI shard (RELE-56), so its timeout is sized to its cost, not the default.
  it("an oversized report leaves no file, not even one the agent's code planted there", { timeout: 20_000 }, async () => {
    const big = Array.from({ length: 115 }, (_, i) =>
      sibling(["passed", "passed", "passed"], { title: `${i}`, ancestorTitles: Array.from({ length: 20 }, () => "a".repeat(300)) }),
    );
    const { text, raw, out } = await run(big);
    expect(raw).toBeNull();
    expect(existsSync(out)).toBe(false);
    expect(text).toContain("no report written");
  });

  it("a directory planted where the report goes is replaced by the report", async () => {
    const out = join(outDir, "planted-dir", "report.json");
    mkdirSync(join(out, "inner"), { recursive: true });
    await judge({ cwd: repo.dir, base, head: base, out, write: () => undefined });
    expect(parseJudgeReport(readFileSync(out, "utf8"), base)?.runs).toHaveLength(3);
  });

  it(`more than ${MAX_CASES} cases leave no report; exactly ${MAX_CASES} do`, async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => sibling(["passed", "passed", "passed"], { title: `c${i}` }));
    const over = await run(many(MAX_CASES + 1));
    expect(over.raw).toBeNull();
    expect(over.argvs.every((a) => a.includes(MATCH_NOTHING))).toBe(true);
    expect(parseJudgeReport((await run(many(MAX_CASES))).raw, head)?.runs[0]?.cases).toHaveLength(MAX_CASES);
  });

  it("past the deadline there is no report", async () => {
    const { raw, text, argvs } = await run([planned(["passed", "passed", "passed"])], { deadlineMs: 0 });
    expect(argvs).toEqual([]);
    expect(raw).toBeNull();
    expect(text).toContain("no report written");
  });
});

describe("no process outlives its case (RELE-29, F2)", () => {
  /** Alive: in /proc and not a zombie waiting for a reaper. */
  const alive = (pid: number) => {
    try {
      return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
    } catch {
      return false;
    }
  };
  /**
   * A leader that starts a looping child in its group, writes its own pid and the child's, then
   * loops or exits. It closes the stdout and stderr vitestJson hands it, and both end within 30 s,
   * so a run cut mid-test leaves nothing that holds vitest open (RELE-62).
   */
  const leader = (then: string) =>
    `${QUIET}const c = require("node:child_process").spawn(process.execPath, ["-e", "${SELF_LIMIT}setInterval(() => {}, 1000)"], { stdio: "ignore" });
require("node:fs").writeFileSync("pids", process.pid + " " + c.pid); ${then}`;
  const kill = (pid: number) => {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone
    }
  };

  /**
   * Whether the child is alive once vitestJson is done (or after 3 s, when it never is). Both are
   * killed after, so a broken guard fails the test instead of hanging the suite.
   */
  async function childAlive(then: string, timeoutMs: number): Promise<boolean> {
    const cwd = mkdtempSync(join(tmpdir(), "relevo-judge-group-"));
    const env = { PATH: process.env.PATH ?? "", HOME: cwd, TMPDIR: cwd, CI: "true" };
    // `--`: the reporter flags vitestJson appends reach the script, not node.
    const done = script.vitestJson(cwd, [process.execPath, "-e", leader(then), "--"], timeoutMs, env);
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3_000))]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const pids = readFileSync(join(cwd, "pids"), "utf8").split(" ").map(Number);
    const result = alive(pids[1] ?? 0);
    pids.forEach(kill);
    await done;
    rmSync(cwd, { recursive: true, force: true });
    return result;
  }

  it("the fixtures hold none of the worker's pipes: a cut run still exits (RELE-62)", async () => {
    // vitestJson gives a case the worker's stdout. A leader that kept it outlived a worker that
    // --bail had killed mid-test and held vitest open: 43 hung mutant runs in one CI battery.
    const cwd = mkdtempSync(join(tmpdir(), "relevo-judge-pipe-"));
    const proc = spawn(process.execPath, ["-e", leader("setInterval(() => {}, 1000);")], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const released = new Promise<boolean>((done) => {
      proc.stdout.on("data", () => undefined);
      proc.stdout.on("end", () => done(true));
      setTimeout(() => done(false), 3_000);
    });
    const result = await released;
    for (let wait = 0; wait < 100 && !existsSync(join(cwd, "pids")); wait++) await new Promise((tick) => setTimeout(tick, 20));
    const pids = existsSync(join(cwd, "pids")) ? readFileSync(join(cwd, "pids"), "utf8").split(" ").map(Number) : [];
    const leaderAlive = alive(pids[0] ?? 0);
    pids.forEach(kill);
    proc.kill("SIGKILL");
    rmSync(cwd, { recursive: true, force: true });
    expect({ released: result, leaderAlive }).toEqual({ released: true, leaderAlive: true });
  });

  it("a case killed at its timeout takes every process of its group with it", async () => {
    expect(await childAlive("setInterval(() => {}, 1000);", 500)).toBe(false);
  });

  it("a process the case left behind when it exited is killed too", async () => {
    expect(await childAlive("process.exit(0);", 10_000)).toBe(false);
  });

  it("a box whose directory cannot be removed does not throw: the run keeps its report", () => {
    // Under a file, the directory cannot be removed (ENOTDIR), whoever runs the test.
    const file = join(outDir, "a-file");
    writeFileSync(file, "");
    const box = { dir: join(file, "box"), cwd: join(file, "box", "wt"), env: { PATH: "", HOME: "", TMPDIR: "", CI: "true" } };
    expect(() => script.removeBox(repo.dir, box)).not.toThrow();
  });
});

describe("the judge report carries no case detail (RELE-30)", () => {
  it("reduceRun leaves out duration and failure unless asked, as the repro report does", () => {
    const json = {
      testResults: [
        {
          name: "/box/tests/a.test.ts",
          status: "failed",
          message: "",
          assertionResults: [{ ancestorTitles: [], title: "t", status: "failed", duration: 3, failureMessages: ["boom"] }],
        },
      ],
    };
    const plain = { file: "tests/a.test.ts", ancestorTitles: [], title: "t", status: "failed" };
    expect(script.reduceRun(json, "/box", ["tests/a.test.ts"]).cases).toEqual([plain]);
    expect(script.reduceRun(json, "/box", ["tests/a.test.ts"], true).cases).toEqual([{ ...plain, duration_ms: 3, failure: "boom" }]);
  });
});
