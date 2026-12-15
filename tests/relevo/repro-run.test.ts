/**
 * The `relevo-repro` job's script (RELE-29) against a throwaway git repo, with each vitest process
 * replaced by a canned JSON report chosen from its argv and from the side its box belongs to: the
 * report file it writes is read back the way the desk reads it (`parseReproReport`). The real vitest
 * runs, fed to J6 itself, live in tests/integration/repro-run.test.ts.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MATCH_NOTHING, MAX_CASES, MAX_FAILURE_CHARS, removeBox, testIdPattern, type Box } from "../../.github/relevo/judge-run.mjs";
import { makeBaseBox, MAX_FILES, reproRun } from "../../.github/relevo/repro-run.mjs";
import { MAX_CASE_FAILURE_CHARS, MAX_LOAD_ERRORS, parseReproReport } from "../../src/desk/judge/repro-report.js";
import { TempRepo } from "../desk/judge/scenarios.js";

const R1 = "tests/r1.test.ts";
const R2 = "tests/r2.test.ts";
const OLD = "tests/old.test.ts";
const UNIT_TEST = "tests/unit.test.ts";
/** A path the desk's schema refuses (it looks like a credential): never run, never named. */
const SECRET = `tests/ghp_${"a".repeat(24)}.test.ts`;

let repo: TempRepo;
let root: string;
/** The fork point of the unit: the merge base of the repro commit and `main`. */
let forkPoint: string;
let unitCommit: string;
let head: string;
let mainTip: string;
let repro: string;
let outDir: string;

beforeAll(() => {
  outDir = mkdtempSync(join(tmpdir(), "relevo-repro-out-"));
  repo = new TempRepo();
  root = realpathSync(repo.dir);
  repo.write("src/a.ts", "base\n");
  repo.write(OLD, "old\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  forkPoint = repo.git("rev-parse", "HEAD");
  unitCommit = repo.commitOn(forkPoint, () => repo.write(UNIT_TEST, "red\n"));
  head = repo.commitOn(unitCommit, () => repo.write("src/a.ts", "head\n"));
  mainTip = repo.commitOn(forkPoint, () => repo.write("src/m.ts", "later on main\n"));
  repo.git("branch", "-f", "main", mainTip);
  repro = repo.commitOn(head, () => {
    repo.write(R1, "r1 at repro\n");
    repo.write(R2, "r2\n");
    repo.write(SECRET, "x\n");
    repo.write(OLD, "old, changed\n");
  });
});
afterAll(() => {
  rmSync(repo.dir, { recursive: true, force: true });
  rmSync(outDir, { recursive: true, force: true });
});

type Side = "head" | "base";
/** One case of the fake repo: its file, its titles, its status in each run of each side (null: no report). */
interface Planned {
  file: string;
  ancestorTitles: string[];
  title: string;
  head: Array<string | null>;
  base: Array<string | null>;
}
const RED3 = ["failed", "failed", "failed"];
const GREEN3 = ["passed", "passed", "passed"];
const planned = (file: string, title: string, headRuns: Array<string | null>, baseRuns: Array<string | null>): Planned => ({
  file,
  ancestorTitles: ["outer"],
  title,
  head: headRuns,
  base: baseRuns,
});
const pathOf = (c: Pick<Planned, "ancestorTitles" | "title">) => [...c.ancestorTitles, c.title].join(" > ");
const fileResult = (file: string, assertionResults: Array<{ status: string }>, message = "") => ({
  name: join(root, file),
  status: message === "" && assertionResults.every((a) => a.status !== "failed") ? "passed" : "failed",
  message,
  assertionResults,
});
const assertion = (c: Planned, status: string) => ({ ancestorTitles: c.ancestorTitles, title: c.title, status });

interface RunOptions {
  to?: string;
  mainRef?: string;
  /** The files whose collection pass fails, per side. */
  unloaded?: Partial<Record<Side, string[]>>;
  deadlineMs?: number;
  /** The real base box (`makeBaseBox`) instead of a fake one. */
  realBase?: boolean;
  /** A report an earlier run left where this one writes. */
  stale?: boolean;
  /** What vitest adds to each case it ran alone: its duration and its failure messages. */
  detail?: { duration: unknown; failureMessages: unknown };
}

/** Boxes that are the checkout itself, marked by side in HOME; every sha a box was asked for. */
function fakeBoxes(made: Record<Side, string[]>, baseCalls: Array<[string, readonly string[]]>) {
  const box = (side: Side) => (checkout: string, sha: string): Box => {
    made[side].push(sha);
    return { dir: checkout, cwd: checkout, env: { PATH: "", HOME: side, TMPDIR: "", CI: "true" } };
  };
  return {
    makeBox: box("head"),
    removeBox: () => undefined,
    makeBaseBox: (commit: string, files: readonly string[]) => {
      baseCalls.push([commit, files]);
      return box("base");
    },
  };
}

/** The answer of one fake vitest process on `side`, from `plan`. */
function answer(plan: Planned[], side: Side, argv: string[], options: RunOptions, calls: Map<string, number>) {
  const file = argv[3] ?? "";
  const pattern = argv[argv.indexOf("-t") + 1] ?? "";
  const mine = plan.filter((c) => c.file === file);
  if (pattern === MATCH_NOTHING) {
    const message = options.unloaded?.[side]?.includes(file) === true ? "Failed to load" : "";
    return { testResults: [fileResult(file, mine.map((c) => assertion(c, "skipped")), message)] };
  }
  const target = mine.find((c) => testIdPattern(pathOf(c)) === pattern);
  if (target === undefined) return { testResults: [fileResult(file, [])] };
  const key = `${side}\0${pattern}`;
  const run = calls.get(key) ?? 0;
  calls.set(key, run + 1);
  const status = target[side][run];
  if (status === null || status === undefined) return null;
  return { testResults: [fileResult(file, [{ ...assertion(target, status), ...options.detail }])] };
}

async function run(plan: Planned[], options: RunOptions = {}) {
  const text: string[] = [];
  const files: string[] = [];
  const made: Record<Side, string[]> = { head: [], base: [] };
  const baseCalls: Array<[string, readonly string[]]> = [];
  const calls = new Map<string, number>();
  const out = join(outDir, `run-${Math.random()}`, "report.json");
  const commit = options.to ?? repro;
  const { makeBaseBox: fakeBase, ...boxes } = fakeBoxes(made, baseCalls);
  if (options.stale === true) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, "stale");
  }
  let error: unknown = null;
  try {
    await reproRun({
      cwd: repo.dir,
      repro: commit,
      mainRef: options.mainRef ?? "main",
      out,
      write: (line) => text.push(line),
      limit: 4,
      ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }),
      ...boxes,
      ...(options.realBase === true ? {} : { makeBaseBox: fakeBase }),
      exec: async (_cwd, argv, _timeout, env) => {
        files.push(argv[3] ?? "");
        text.push("::error::x\n");
        // What the agent's code could do: plant a file where the report goes.
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, "planted");
        return answer(plan, env.HOME as Side, argv, options, calls);
      },
    });
  } catch (thrown) {
    error = thrown;
  }
  const raw = existsSync(out) ? readFileSync(out, "utf8") : null;
  return { text: text.join(""), files: [...new Set(files)], made, baseCalls, raw, error, report: parseReproReport(raw, commit) };
}

const BOTH = [planned(R1, "breaks", RED3, GREEN3), planned(R2, "stays", GREEN3, GREEN3)];
const statuses = (runs: Array<{ cases: Array<{ file: string; title: string; status: string }> }> | undefined) =>
  runs?.map((r) => r.cases.map((c) => `${c.file}:${c.title}:${c.status}`));

describe("the report the desk reads", () => {
  it("is a report of repro_commit only, with three runs a side and base_sha the merge base with main", async () => {
    const { report, raw } = await run(BOTH);
    expect(report?.base_sha).toBe(forkPoint);
    expect([unitCommit, head, mainTip]).not.toContain(report?.base_sha);
    expect(statuses(report?.head_runs)).toEqual([0, 1, 2].map(() => [`${R1}:breaks:failed`, `${R2}:stays:passed`]));
    expect(statuses(report?.base_runs)).toEqual([0, 1, 2].map(() => [`${R1}:breaks:passed`, `${R2}:stays:passed`]));
    expect(report?.head_runs.map((r) => r.load_errors)).toEqual([[], [], []]);
    expect(parseReproReport(raw, head)).toBeNull();
  });

  it("runs only the test files repro_commit adds over its parent, never the unit's or a changed one", async () => {
    const { files } = await run(BOTH);
    expect(files.sort()).toEqual([R1, R2]);
  });

  it("a path the desk's schema refuses is not run, and the report stays valid", async () => {
    const { files, report } = await run([...BOTH, planned(SECRET, "hidden", RED3, GREEN3)], { unloaded: { head: [SECRET] } });
    expect(files).not.toContain(SECRET);
    expect(report).not.toBeNull();
  });

  it("head processes run in boxes of repro_commit; base ones in boxes of the merge base with the repro files", async () => {
    const { made, baseCalls } = await run(BOTH);
    expect(new Set(made.head)).toEqual(new Set([repro]));
    expect(new Set(made.base)).toEqual(new Set([forkPoint]));
    expect(made.base.length).toBe(made.head.length);
    expect(baseCalls).toEqual([[repro, [R1, R2]]]);
  });

  it("with no added test file nothing runs and both sides have three empty runs", async () => {
    const { report, files } = await run([], { to: head });
    expect(files).toEqual([]);
    expect([...(report?.head_runs ?? []), ...(report?.base_runs ?? [])]).toEqual(Array.from({ length: 6 }, () => ({ load_errors: [], cases: [] })));
  });

  it("an unknown main ref is a git error: the job fails and leaves no report, not even an earlier one", async () => {
    const { error, raw } = await run(BOTH, { mainRef: "no-such-ref", stale: true });
    expect(String(error)).toMatch(/merge-base/);
    expect(raw).toBeNull();
  });

  it("a base the repros cannot be committed on is a git error: no report, never load errors on the base", async () => {
    // A clone that lacks the repro's blob (a partial clone, a lost object): the base's tree cannot
    // be written. The head side here needs no blob (its boxes are fakes, and the diff reads trees).
    const file = "tests/lost.test.ts";
    const lost = repo.commitOn(head, () => repo.write(file, "a blob nobody else has\n"));
    const blob = repo.git("rev-parse", `${lost}:${file}`);
    rmSync(join(repo.dir, ".git/objects", blob.slice(0, 2), blob.slice(2)));
    const { error, raw, files } = await run([planned(file, "breaks", RED3, GREEN3)], { to: lost, realBase: true, stale: true });
    expect(String(error)).toMatch(/write-tree/);
    expect(raw).toBeNull();
    // It fails before any process runs: none of the agent's code ran for a report that is not written.
    expect(files).toEqual([]);
  });
});

describe("the detail of each case (RELE-30)", () => {
  it("a case run alone carries its duration and the head of its failure, which the desk parses", async () => {
    const long = `AssertionError: expected 1 to be 2\n${"x".repeat(2000)}`;
    const { report } = await run(BOTH, { detail: { duration: 7.5, failureMessages: [long, "second"] } });
    const [failed, passed] = report?.head_runs[0]?.cases ?? [];
    expect(failed).toMatchObject({ status: "failed", duration_ms: 7.5, failure: long.slice(0, MAX_FAILURE_CHARS) });
    expect(passed).toMatchObject({ status: "passed", duration_ms: 7.5 });
    expect(passed).not.toHaveProperty("failure");
  });

  it("a duration that is not a number and messages that are not strings are left out", async () => {
    const { report } = await run(BOTH, { detail: { duration: "7", failureMessages: [42] } });
    expect(report?.head_runs[0]?.cases[0]).toEqual({ file: R1, ancestorTitles: ["outer"], title: "breaks", status: "failed" });
  });

  it("the workflow cuts the failure where the desk's schema stops", () => {
    expect(MAX_FAILURE_CHARS).toBe(MAX_CASE_FAILURE_CHARS);
  });
});

describe("load errors, by file (H1)", () => {
  it("a file that does not collect on one side is a load error of every run of that side, and its cases do not run", async () => {
    const { report } = await run(BOTH, { unloaded: { base: [R1] } });
    expect(report?.base_runs.map((r) => r.load_errors)).toEqual([[R1], [R1], [R1]]);
    expect(statuses(report?.base_runs)).toEqual([0, 1, 2].map(() => [`${R2}:stays:passed`]));
    expect(report?.head_runs.map((r) => r.load_errors)).toEqual([[], [], []]);
    expect(statuses(report?.head_runs)?.[0]).toEqual([`${R1}:breaks:failed`, `${R2}:stays:passed`]);
  });

  it("a case process that leaves no report is a load error of its file in that run only", async () => {
    const { report } = await run([planned(R1, "breaks", ["failed", null, "failed"], GREEN3), BOTH[1] as Planned]);
    expect(report?.head_runs.map((r) => r.load_errors)).toEqual([[], [R1], []]);
    expect(statuses(report?.head_runs)?.[1]).toEqual([`${R2}:stays:passed`]);
    expect(report?.base_runs.map((r) => r.load_errors)).toEqual([[], [], []]);
  });
});

describe("no report", () => {
  it("the file cap is the parser's MAX_LOAD_ERRORS", () => {
    expect(MAX_FILES).toBe(MAX_LOAD_ERRORS);
  });

  // Two commits of over 50 files and two runs take under 0.5 s alone and passed the 5 s default in a
  // loaded mutation shard (RELE-61). The case is about the cap, not about speed.
  it(`more than ${MAX_FILES} added test files: nothing runs, no report`, async () => {
    const many = repo.commitOn(head, () => {
      for (let i = 0; i <= MAX_FILES; i++) repo.write(`tests/many-${i}.test.ts`, "x\n");
    });
    const { raw, files } = await run([], { to: many });
    expect([raw, files]).toEqual([null, []]);
    const enough = repo.commitOn(head, () => {
      for (let i = 0; i < MAX_FILES; i++) repo.write(`tests/many-${i}.test.ts`, "x\n");
    });
    expect((await run([], { to: enough })).report?.head_runs[0]?.load_errors).toEqual([]);
  }, 30_000);

  it(`more than ${MAX_CASES} cases on the base side: no report`, async () => {
    const extra = Array.from({ length: MAX_CASES }, (_, i) => planned(R2, `base only ${i}`, [], GREEN3));
    const { raw, text } = await run([...BOTH, ...extra]);
    expect(raw).toBeNull();
    expect(text).toContain("relevo-repro: no report written");
  });

  it("past the deadline there is no report", async () => {
    const { raw } = await run(BOTH, { deadlineMs: 1 });
    expect(raw).toBeNull();
  });

  it("the runs are framed by stop-commands with one random token", async () => {
    const { text } = await run(BOTH);
    const lines = text.split("\n");
    const token = /^::stop-commands::([0-9a-f]{32})$/.exec(lines[0] ?? "")?.[1] ?? "";
    expect(token).not.toBe("");
    expect(lines.indexOf(`::${token}::`)).toBeGreaterThan(lines.lastIndexOf("::error::x"));
  });
});

describe("the base box", () => {
  it("is a worktree of the base with the repro files as repro_commit has them, removed after", () => {
    const box = makeBaseBox(repro, [R1])(repo.dir, forkPoint);
    try {
      expect(readFileSync(join(box.cwd, R1), "utf8")).toBe("r1 at repro\n");
      expect(readFileSync(join(box.cwd, "src/a.ts"), "utf8")).toBe("base\n");
      expect(existsSync(join(box.cwd, R2))).toBe(false);
      // As on the head: the repro is committed on top of the side, and the tree is clean (F1).
      expect(repo.git("-C", box.cwd, "status", "--porcelain", "--untracked-files=no")).toBe("");
      expect(repo.git("-C", box.cwd, "rev-parse", "HEAD^")).toBe(forkPoint);
      expect(repo.git("-C", box.cwd, "ls-files", R1)).toBe(R1);
    } finally {
      removeBox(repo.dir, box);
    }
    expect(existsSync(box.dir)).toBe(false);
  });
});
