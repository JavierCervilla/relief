/**
 * The `relevo-judge` job's script (RELE-28) against a throwaway git repo, with each vitest process
 * replaced by a canned JSON report chosen from its argv: the report file it writes is read back the
 * way the desk reads it (`parseJudgeReport`, then J4's `redStep`). The real vitest runs live in
 * tests/integration/judge-run*.test.ts.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as script from "../../.github/relevo/judge-run.mjs";
import { resolveCommand as deskResolveCommand } from "../../src/desk/config.js";
import { redStep } from "../../src/desk/judge/red-step.js";
import { MAX_REPORT_CHARS, MAX_TITLE_CHARS, parseJudgeReport } from "../../src/desk/judge/report.js";
import { RepoPathSchema } from "../../src/desk/primitives.js";
import { testIdPattern as deskTestIdPattern } from "../../src/desk/vitest-report.js";
import { FakeJudgeChecks, RED, TempRepo } from "../desk/judge/scenarios.js";
import { unitFixture } from "../desk/store/helpers.js";

const { addedTestFiles, buildReport, judge, reportText, MATCH_NOTHING, MAX_CASES } = script;
const OTHER = "tests/desk/other.test.ts";
const OLD = "tests/desk/old.test.ts";
const TEMPLATE = ["npx", "vitest", "run", "<path>", "--bail=1", "-t", "<test_id>"];
const unit = unitFixture(1);
const titles = unit.red_test.test_id.split(" > ");
const RED_TITLES = { ancestorTitles: titles.slice(0, -1), title: titles.at(-1) ?? "" };

let repo: TempRepo;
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
async function run(plan: Planned[], options: { from?: string; to?: string; collectErrors?: Record<string, string | null>; deadlineMs?: number; limit?: number } = {}) {
  const text: string[] = [];
  const argvs: string[][] = [];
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
    exec: async (_cwd, argv) => {
      argvs.push(argv);
      text.push("::error::x\n");
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, "planted");
      const file = argv[3] ?? "";
      const pattern = argv[argv.indexOf("-t") + 1] ?? "";
      return pattern === MATCH_NOTHING ? collected(plan, file, options.collectErrors ?? {}) : isolatedJson(plan, file, pattern, calls);
    },
  });
  return { text: text.join(""), argvs, raw: existsSync(out) ? readFileSync(out, "utf8") : null, out };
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
    expect(statusesOf(raw)).toEqual([0, 1, 2].map(() => [[RED, unit.red_test.test_id, "passed"]]));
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

describe("cases the desk's schema would refuse (H2)", () => {
  it("the limits are the desk's", () => {
    expect([script.MAX_TITLE_CHARS, script.MAX_PATH_CHARS, script.MAX_ANCESTOR_TITLES]).toEqual([MAX_TITLE_CHARS, 300, 20]);
    expect(RepoPathSchema.safeParse(`${"a".repeat(297)}.ts`).success).toBe(true);
    expect(RepoPathSchema.safeParse(`${"a".repeat(298)}.ts`).success).toBe(false);
    for (const path of ["tests/a.test.ts", "tests/año.test.ts", "tests/a b.test.ts", "/abs.test.ts", "a//b.ts", "./a.ts", "a/../b.ts", "a/-b.ts", ".git/x.ts", "a/.GIT./x.ts", "a/.gitx/y.ts", "@s/+x.ts", `${"a".repeat(297)}.ts`, `${"a".repeat(298)}.ts`]) {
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
    expect(statusesOf(raw)).toEqual([0, 1, 2].map(() => [[RED, unit.red_test.test_id, "passed"]]));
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

  it("an oversized report leaves no file, not even one the agent's code planted there", async () => {
    const big = Array.from({ length: 150 }, (_, i) =>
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
    const { raw, text } = await run([planned(["passed", "passed", "passed"])], { deadlineMs: 0 });
    expect(raw).toBeNull();
    expect(text).toContain("no report written");
  });
});
