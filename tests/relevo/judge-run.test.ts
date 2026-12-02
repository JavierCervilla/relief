/**
 * The `relevo-judge` job's script (RELE-28) against a throwaway git repo, with vitest replaced by
 * canned JSON reports: what it emits is read back the way the desk reads it (`parseJudgeReport`,
 * then J4's `redStep`). The real vitest run lives in tests/integration/judge-run.test.ts.
 */

import { realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  addedTestFiles,
  annotation,
  buildReport,
  escapeData,
  judge,
  MAX_ANNOTATION_CHARS,
  type JudgeReport,
} from "../../.github/relevo/judge-run.mjs";
import { redStep } from "../../src/desk/judge/red-step.js";
import { parseJudgeReport } from "../../src/desk/judge/report.js";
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

beforeAll(() => {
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
afterAll(() => rmSync(repo.dir, { recursive: true, force: true }));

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

/** Runs the script with these vitest reports, one per run; its output and the files each run got. */
function run(reports: unknown[], from = base, to = head) {
  const out: string[] = [];
  const asked: string[][] = [];
  judge({
    cwd: repo.dir,
    base: from,
    head: to,
    write: (text) => out.push(text),
    runOnce: (_cwd, files) => {
      asked.push(files);
      out.push("::error::x\n");
      return reports[asked.length - 1] ?? null;
    },
  });
  return { text: out.join(""), asked };
}

/** The runner's UnescapeData: `%0D`, `%0A`, then `%25`. */
const unescape = (data: string) => data.replaceAll("%0D", "\r").replaceAll("%0A", "\n").replaceAll("%25", "%");

/** The data of the one `::notice` line, unescaped, or null when there is none. */
function noticeOf(text: string): string | null {
  const lines = text.split("\n").filter((line) => line.startsWith("::notice"));
  expect(lines.length).toBeLessThanOrEqual(1);
  const line = lines[0];
  return line === undefined ? null : unescape(line.slice(line.indexOf("::", 2) + 2));
}

async function verdict(raw: string | null) {
  const checks = new FakeJudgeChecks();
  checks.reports.set(head, raw);
  return redStep(unit, head, checks);
}

describe("the report the desk reads", () => {
  it("3/3 green is a valid report of the head, and J4 passes", async () => {
    const raw = noticeOf(run([redRun("passed"), redRun("passed"), redRun("passed")]).text);
    expect(parseJudgeReport(raw, head)?.runs.map((r) => r.cases.map((c) => [c.file, c.status]))).toEqual([
      [[RED, "passed"]],
      [[RED, "passed"]],
      [[RED, "passed"]],
    ]);
    expect(parseJudgeReport(raw, base)).toBeNull();
    expect(await verdict(raw)).toBe("pass");
  });

  it("2/3 is unstable_green and 0/3 red_still_red", async () => {
    const two = noticeOf(run([redRun("failed"), redRun("passed"), redRun("passed")]).text);
    expect(await verdict(two)).toMatchObject({ reason: "unstable_green" });
    const none = noticeOf(run([redRun("failed"), redRun("failed"), redRun("failed")]).text);
    expect(parseJudgeReport(none, head)?.runs.map((r) => r.load_error)).toEqual([false, false, false]);
    expect(await verdict(none)).toMatchObject({ reason: "red_still_red" });
  });

  it("vitest's skipped, pending and todo are skipped, never passed", async () => {
    const raw = noticeOf(run([redRun("skipped"), redRun("pending"), redRun("todo")]).text);
    expect(parseJudgeReport(raw, head)?.runs.flatMap((r) => r.cases.map((c) => c.status))).toEqual(["skipped", "skipped", "skipped"]);
    expect(await verdict(raw)).toMatchObject({ reason: "red_still_red" });
  });

  it("a file that failed with a message, or no vitest report at all, is a load error", async () => {
    const broken = vitestJson(fileResult(RED, [], "Cannot find module './missing.js'"));
    const raw = noticeOf(run([broken, null, redRun("passed")]).text);
    expect(parseJudgeReport(raw, head)?.runs).toEqual([
      { load_error: true, cases: [] },
      { load_error: true, cases: [] },
      { load_error: false, cases: [expect.objectContaining({ file: RED, status: "passed" })] },
    ]);
    expect(await verdict(raw)).toMatchObject({ reason: "unstable_green" });
  });

  it("the same title in another file keeps its own file, and J4 does not count it", async () => {
    const elsewhere = vitestJson(fileResult(OTHER, [redAssertion("passed")]));
    const raw = noticeOf(run([elsewhere, elsewhere, elsewhere]).text);
    expect(parseJudgeReport(raw, head)?.runs.map((r) => r.cases.map((c) => c.file))).toEqual([[OTHER], [OTHER], [OTHER]]);
    expect(await verdict(raw)).toMatchObject({ fault: "no_test_report" });
  });

  it("cases of a file the PR did not add are left out, even when that file failed to load", () => {
    const sibling = vitestJson(fileResult(OLD, [redAssertion("passed")], "boom"), fileResult(RED, [redAssertion("passed")]));
    const raw = noticeOf(run([sibling, sibling, sibling]).text);
    expect(parseJudgeReport(raw, head)?.runs[0]).toEqual({ load_error: false, cases: [expect.objectContaining({ file: RED })] });
  });

  it("with no added test file nothing runs and the report has three empty runs", async () => {
    const { text, asked } = run([], base, base);
    expect(asked).toEqual([]);
    expect(text).not.toContain("::stop-commands::");
    const raw = noticeOf(text);
    expect(parseJudgeReport(raw, base)?.runs).toEqual([0, 1, 2].map(() => ({ load_error: false, cases: [] })));
    expect(await verdict(noticeOf(run([], base, base).text))).toMatchObject({ fault: "no_test_report" });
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

describe("the annotation", () => {
  it("escapes %, \\r and \\n so the data round-trips through the runner", () => {
    const text = "100% a\r\nb %0A c %25 d\n";
    expect(escapeData(text)).not.toMatch(/[\r\n]/);
    expect(unescape(escapeData(text))).toBe(text);
    const titled = vitestJson(fileResult(RED, [{ ancestorTitles: ["50% %0A"], title: "a\nb", status: "passed" }]));
    const raw = noticeOf(run([titled, titled, titled]).text);
    expect(parseJudgeReport(raw, head)?.runs[0]?.cases[0]).toMatchObject({ ancestorTitles: ["50% %0A"], title: "a\nb" });
  });

  it("the runs are framed by stop-commands with one random token, and the notice comes after", () => {
    const { text } = run([redRun("passed"), redRun("passed"), redRun("passed")]);
    const lines = text.split("\n");
    const token = /^::stop-commands::([0-9a-f]{32})$/.exec(lines[0] ?? "")?.[1] ?? "";
    expect(token).not.toBe("");
    const resume = lines.indexOf(`::${token}::`);
    const errors = lines.flatMap((line, i) => (line === "::error::x" ? [i] : []));
    expect(errors).toHaveLength(3);
    expect(errors.every((i) => i > 0 && i < resume)).toBe(true);
    expect(lines.findIndex((line) => line.startsWith("::notice"))).toBeGreaterThan(resume);
    expect(/^::stop-commands::(\w+)$/.exec(run([]).text.split("\n")[0] ?? "")?.[1]).not.toBe(token);
  });

  it("a report past the runner's 4096 characters is not emitted; one at the limit is", () => {
    const sized = (chars: number): JudgeReport => {
      const report = buildReport(head, [0, 1, 2].map(() => ({ load_error: false, cases: [] })));
      const empty = JSON.stringify({ ...report, pad: "" }).length;
      return { ...report, pad: "x".repeat(chars - empty) } as JudgeReport;
    };
    expect(MAX_ANNOTATION_CHARS).toBe(4096);
    expect(annotation(sized(4096))).not.toBeNull();
    expect(annotation(sized(4097))).toBeNull();
    const many = vitestJson(fileResult(RED, Array.from({ length: 40 }, () => redAssertion("passed"))));
    const { text } = run([many, many, many]);
    expect(text).not.toContain("::notice");
    expect(text).toContain("no annotation emitted");
  });
});
