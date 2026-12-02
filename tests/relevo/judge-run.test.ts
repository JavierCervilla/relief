/**
 * The `relevo-judge` job's script (RELE-28) against a throwaway git repo, with vitest replaced by
 * canned JSON reports: the report file it writes is read back the way the desk reads it (`parseJudgeReport`,
 * then J4's `redStep`). The real vitest run lives in tests/integration/judge-run.test.ts.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  addedTestFiles,
  buildReport,
  judge,
  MAX_REPORT_CHARS,
  reportText,
  type JudgeReport,
} from "../../.github/relevo/judge-run.mjs";
import { redStep } from "../../src/desk/judge/red-step.js";
import { MAX_REPORT_CHARS as PARSER_MAX, parseJudgeReport } from "../../src/desk/judge/report.js";
import { FakeJudgeChecks, RED, TempRepo } from "../desk/judge/scenarios.js";
import { unitFixture } from "../desk/store/helpers.js";

const OTHER = "tests/desk/other.test.ts";
const OLD = "tests/desk/old.test.ts";
const unit = unitFixture(1);
const titles = unit.red_test.test_id.split(" > ");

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

type Assertion = { ancestorTitles: string[]; title: string; status: string };
const redAssertion = (status: string): Assertion => ({ ancestorTitles: titles.slice(0, -1), title: titles.at(-1) ?? "", status });
const fileResult = (path: string, assertionResults: Assertion[], message = "") => ({
  name: join(root, path),
  status: assertionResults.some((a) => a.status === "failed") || message !== "" ? "failed" : "passed",
  message,
  assertionResults,
});
const vitestJson = (...testResults: unknown[]) => ({ testResults });
const redRun = (status: string) => vitestJson(fileResult(RED, [redAssertion(status)]));

let runs = 0;

/**
 * Runs the script with these vitest reports, one per run. Each fake run prints a workflow command
 * and plants a file where the report goes, as the agent's code could. Returns the output, the files
 * each run got, and the report file's text (null when there is none).
 */
function run(reports: unknown[], from = base, to = head) {
  const text: string[] = [];
  const asked: string[][] = [];
  const out = join(outDir, `run-${++runs}`, "report.json");
  judge({
    cwd: repo.dir,
    base: from,
    head: to,
    out,
    write: (line) => text.push(line),
    runOnce: (_cwd, files) => {
      asked.push(files);
      text.push("::error::x\n");
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, "planted");
      return reports[asked.length - 1] ?? null;
    },
  });
  return { text: text.join(""), asked, raw: existsSync(out) ? readFileSync(out, "utf8") : null, out };
}

async function verdict(raw: string | null) {
  const checks = new FakeJudgeChecks();
  checks.reports.set(head, raw);
  return redStep(unit, head, checks);
}

describe("the report the desk reads", () => {
  it("3/3 green is a valid report of the head, and J4 passes", async () => {
    const raw = run([redRun("passed"), redRun("passed"), redRun("passed")]).raw;
    expect(parseJudgeReport(raw, head)?.runs.map((r) => r.cases.map((c) => [c.file, c.status]))).toEqual([
      [[RED, "passed"]],
      [[RED, "passed"]],
      [[RED, "passed"]],
    ]);
    expect(parseJudgeReport(raw, base)).toBeNull();
    expect(await verdict(raw)).toBe("pass");
  });

  it("2/3 is unstable_green and 0/3 red_still_red", async () => {
    const two = run([redRun("failed"), redRun("passed"), redRun("passed")]).raw;
    expect(await verdict(two)).toMatchObject({ reason: "unstable_green" });
    const none = run([redRun("failed"), redRun("failed"), redRun("failed")]).raw;
    expect(parseJudgeReport(none, head)?.runs.map((r) => r.load_error)).toEqual([false, false, false]);
    expect(await verdict(none)).toMatchObject({ reason: "red_still_red" });
  });

  it("vitest's skipped, pending and todo are skipped, never passed", async () => {
    const raw = run([redRun("skipped"), redRun("pending"), redRun("todo")]).raw;
    expect(parseJudgeReport(raw, head)?.runs.flatMap((r) => r.cases.map((c) => c.status))).toEqual(["skipped", "skipped", "skipped"]);
    expect(await verdict(raw)).toMatchObject({ reason: "red_still_red" });
  });

  it("a file that failed with a message, or no vitest report at all, is a load error", async () => {
    const broken = vitestJson(fileResult(RED, [], "Cannot find module './missing.js'"));
    const raw = run([broken, null, redRun("passed")]).raw;
    expect(parseJudgeReport(raw, head)?.runs).toEqual([
      { load_error: true, cases: [] },
      { load_error: true, cases: [] },
      { load_error: false, cases: [expect.objectContaining({ file: RED, status: "passed" })] },
    ]);
    expect(await verdict(raw)).toMatchObject({ reason: "unstable_green" });
  });

  it("the same title in another file keeps its own file, and J4 does not count it", async () => {
    const elsewhere = vitestJson(fileResult(OTHER, [redAssertion("passed")]));
    const raw = run([elsewhere, elsewhere, elsewhere]).raw;
    expect(parseJudgeReport(raw, head)?.runs.map((r) => r.cases.map((c) => c.file))).toEqual([[OTHER], [OTHER], [OTHER]]);
    expect(await verdict(raw)).toMatchObject({ fault: "no_test_report" });
  });

  it("cases of a file the PR did not add are left out, even when that file failed to load", () => {
    const sibling = vitestJson(fileResult(OLD, [redAssertion("passed")], "boom"), fileResult(RED, [redAssertion("passed")]));
    const raw = run([sibling, sibling, sibling]).raw;
    expect(parseJudgeReport(raw, head)?.runs[0]).toEqual({ load_error: false, cases: [expect.objectContaining({ file: RED })] });
  });

  it("with no added test file nothing runs and the report has three empty runs", async () => {
    const { text, asked, raw } = run([], base, base);
    expect(asked).toEqual([]);
    expect(text).not.toContain("::stop-commands::");
    expect(parseJudgeReport(raw, base)?.runs).toEqual([0, 1, 2].map(() => ({ load_error: false, cases: [] })));
    expect(await verdict(run([], base, base).raw)).toMatchObject({ fault: "no_test_report" });
  });
});

describe("which files run", () => {
  it("only test files added between the merge base and the head, three times", () => {
    expect(addedTestFiles(repo.dir, base, head).sort()).toEqual([RED, OTHER]);
    expect(run([]).asked.map((files) => files.sort())).toEqual([0, 1, 2].map(() => [RED, OTHER]));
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

describe("the report file", () => {
  it("is the report's JSON as the desk reads it, titles with %, \\r and \\n included", () => {
    const titled = vitestJson(fileResult(RED, [{ ancestorTitles: ["50% %0A"], title: "a\r\nb", status: "passed" }]));
    const { raw } = run([titled, titled, titled]);
    expect(parseJudgeReport(raw, head)?.runs[0]?.cases[0]).toMatchObject({ ancestorTitles: ["50% %0A"], title: "a\r\nb" });
  });

  it("the runs are framed by stop-commands with one random token", () => {
    const { text } = run([redRun("passed"), redRun("passed"), redRun("passed")]);
    const lines = text.split("\n");
    const token = /^::stop-commands::([0-9a-f]{32})$/.exec(lines[0] ?? "")?.[1] ?? "";
    expect(token).not.toBe("");
    const resume = lines.indexOf(`::${token}::`);
    const errors = lines.flatMap((line, i) => (line === "::error::x" ? [i] : []));
    expect(errors).toHaveLength(3);
    expect(errors.every((i) => i > 0 && i < resume)).toBe(true);
    expect(/^::stop-commands::(\w+)$/.exec(run([]).text.split("\n")[0] ?? "")?.[1]).not.toBe(token);
  });

  it("the cap is the parser's: a report at it is written, one past it is not", () => {
    const sized = (chars: number): JudgeReport => {
      const report = buildReport(head, [0, 1, 2].map(() => ({ load_error: false, cases: [] })));
      const empty = JSON.stringify({ ...report, pad: "" }).length;
      return { ...report, pad: "x".repeat(chars - empty) } as JudgeReport;
    };
    expect(MAX_REPORT_CHARS).toBe(PARSER_MAX);
    expect(reportText(sized(MAX_REPORT_CHARS))).toHaveLength(MAX_REPORT_CHARS);
    expect(reportText(sized(MAX_REPORT_CHARS + 1))).toBeNull();
  });

  it("an oversized report leaves no file, not even one the agent's code planted there", () => {
    const many = vitestJson(fileResult(RED, Array.from({ length: 6000 }, () => redAssertion("passed"))));
    const { text, raw, out } = run([many, many, many]);
    expect(raw).toBeNull();
    expect(existsSync(out)).toBe(false);
    expect(text).toContain("no report written");
  });

  it("a report that fits replaces the planted file, even when no added file ran", () => {
    expect(run([null, null, null]).raw).not.toBe("planted");
    expect(parseJudgeReport(run([null, null, null]).raw, head)?.runs.map((r) => r.load_error)).toEqual([true, true, true]);
  });
});
