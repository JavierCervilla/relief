/**
 * The `relevo-judge` script end to end (RELE-28): the real installed vitest, three times, over the
 * test files a throwaway repo's head adds: the report file it writes, read by the desk's parser, and
 * the runner-facing stdout read the way the runner reads it. Slow (it spawns vitest three times), so it lives here and `npm run mutate` skips this folder.
 */

import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parseJudgeReport } from "../../src/desk/judge/report.js";
import { TempRepo } from "../desk/judge/scenarios.js";

const SCRIPT = resolve(".github/relevo/judge-run.mjs");
const ADDED = "tests/a.test.ts";
const BROKEN = "tests/broken.test.ts";

const FIXTURE = `import { describe, expect, it } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
describe("outer", () => {
  it("green", () => { expect(1).toBe(1); });
  it("red", () => { expect(1).toBe(2); });
  it.skip("skipped", () => {});
  // Red unless an earlier run left its marker file in the checkout: with a clean copy per run, never.
  it("flaky", () => {
    const first = !existsSync("flaky.mark");
    writeFileSync("flaky.mark", "x");
    expect(first).toBe(false);
  });
  it("prints commands", () => {
    process.stdout.write("::error::x\\n::set-output name=a::b\\n");
    console.log("::error::y");
  });
});
`;

let repo: TempRepo;
let base = "";
let head = "";
let broken = "";
const results: Record<string, { stdout: string; raw: string | null; failed: boolean }> = {};

/** Runs the script on `to` (checked out) with the real vitest; its stdout and its report file. */
async function judgeAt(name: string, to: string): Promise<void> {
  repo.git("checkout", "-q", "--detach", to);
  const out = join(repo.dir, "..", `${name}-${to}.json`);
  const env = { PATH: process.env.PATH ?? "", HOME: repo.dir, BASE_SHA: base, HEAD_SHA: to, REPORT_PATH: out };
  const [stdout, failed] = await new Promise<[string, boolean]>((done) => {
    execFile(process.execPath, [SCRIPT], { cwd: repo.dir, env, timeout: 120_000 }, (error, text) => done([text, error !== null]));
  });
  results[name] = { stdout, raw: existsSync(out) ? readFileSync(out, "utf8") : null, failed };
  rmSync(out, { force: true });
}

beforeAll(async () => {
  repo = new TempRepo();
  symlinkSync(resolve("node_modules"), join(repo.dir, "node_modules"));
  repo.write(".gitignore", "node_modules\nflaky.mark\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  base = repo.git("rev-parse", "HEAD");
  head = repo.commitOn(base, () => repo.write(ADDED, FIXTURE));
  broken = repo.commitOn(head, () => repo.write(BROKEN, 'import "./missing.js";\n'));
  await judgeAt("head", head);
  await judgeAt("broken", broken);
}, 240_000);
afterAll(() => rmSync(repo.dir, { recursive: true, force: true }));

describe("relevo-judge against real vitest", () => {
  it("writes a report the desk accepts, with every case of the added files", () => {
    const report = parseJudgeReport(results.head?.raw ?? null, head);
    const statuses = (title: string) => report?.runs.map((r) => r.cases.find((c) => c.title === title)?.status);
    expect(statuses("green")).toEqual(["passed", "passed", "passed"]);
    expect(statuses("red")).toEqual(["failed", "failed", "failed"]);
    expect(statuses("skipped")).toEqual(["skipped", "skipped", "skipped"]);
    // The marker one run leaves is never seen by the next: each runs in a clean worktree (H3).
    expect(statuses("flaky")).toEqual(["failed", "failed", "failed"]);
    expect(report?.runs[0]?.cases.find((c) => c.title === "green")).toEqual({
      file: ADDED,
      ancestorTitles: ["outer"],
      title: "green",
      status: "passed",
    });
  });

  it("red tests do not fail the script: it exits 0 and the upload step has a file", () => {
    expect([results.head?.failed, results.broken?.failed]).toEqual([false, false]);
  });

  it("a failing case next to a passing one in the same file is not a load error", () => {
    const report = parseJudgeReport(results.head?.raw ?? null, head);
    expect(report?.runs.map((r) => r.load_error)).toEqual([false, false, false]);
  });

  it("an added file that does not load is a load error in every run", () => {
    const report = parseJudgeReport(results.broken?.raw ?? null, broken);
    expect(report?.runs.map((r) => r.load_error)).toEqual([true, true, true]);
  });

  it("what the tests print reaches the runner only between stop-commands and its token", () => {
    const lines = (results.head?.stdout ?? "").split("\n");
    const token = /^::stop-commands::([0-9a-f]{32})$/.exec(lines[0] ?? "")?.[1] ?? "";
    expect(token).not.toBe("");
    const resume = lines.indexOf(`::${token}::`);
    const printed = lines.flatMap((line, i) => (/::(error|set-output)/.test(line) ? [i] : []));
    expect(printed.length).toBeGreaterThanOrEqual(3);
    expect(printed.every((i) => i > 0 && i < resume)).toBe(true);
    expect(lines.slice(resume + 1).filter((line) => line.startsWith("::"))).toEqual([]);
  });
});
