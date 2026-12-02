/**
 * The `relevo-judge` script end to end (RELE-28): the real installed vitest, three times, over the
 * test files a throwaway repo's head adds, and the runner-facing stdout read the way the runner reads
 * it. Slow (it spawns vitest three times), so it lives here and `npm run mutate` skips this folder.
 */

import { execFile } from "node:child_process";
import { rmSync, symlinkSync } from "node:fs";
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
  // Red on the first run only: the marker file survives between runs.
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
let stdout = "";
let head = "";

beforeAll(async () => {
  repo = new TempRepo();
  symlinkSync(resolve("node_modules"), join(repo.dir, "node_modules"));
  repo.write(".gitignore", "node_modules\nflaky.mark\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  const base = repo.git("rev-parse", "HEAD");
  head = repo.commitOn(base, () => {
    repo.write(ADDED, FIXTURE);
    repo.write(BROKEN, 'import "./missing.js";\n');
  });
  repo.git("checkout", "-q", "--detach", head);
  const env = { PATH: process.env.PATH ?? "", HOME: repo.dir, BASE_SHA: base, HEAD_SHA: head };
  stdout = await new Promise((done) => {
    execFile(process.execPath, [SCRIPT], { cwd: repo.dir, env, timeout: 120_000 }, (_error, out) => done(out));
  });
}, 150_000);
afterAll(() => rmSync(repo.dir, { recursive: true, force: true }));

const unescape = (data: string) => data.replaceAll("%0D", "\r").replaceAll("%0A", "\n").replaceAll("%25", "%");

describe("relevo-judge against real vitest", () => {
  it("leaves one notice whose report the desk accepts, with every case of the added files", () => {
    const notices = stdout.split("\n").filter((line) => line.startsWith("::notice"));
    expect(notices).toHaveLength(1);
    const raw = unescape((notices[0] ?? "").replace(/^::notice[^:]*::/, ""));
    const report = parseJudgeReport(raw, head);
    expect(report?.runs.map((r) => r.load_error)).toEqual([true, true, true]);
    const statuses = (title: string) => report?.runs.map((r) => r.cases.find((c) => c.title === title)?.status);
    expect(statuses("green")).toEqual(["passed", "passed", "passed"]);
    expect(statuses("red")).toEqual(["failed", "failed", "failed"]);
    expect(statuses("skipped")).toEqual(["skipped", "skipped", "skipped"]);
    expect(statuses("flaky")).toEqual(["failed", "passed", "passed"]);
    expect(report?.runs[0]?.cases.find((c) => c.title === "green")).toEqual({
      file: ADDED,
      ancestorTitles: ["outer"],
      title: "green",
      status: "passed",
    });
  });

  it("what the tests print reaches the runner only between stop-commands and its token", () => {
    const lines = stdout.split("\n");
    const token = /^::stop-commands::([0-9a-f]{32})$/.exec(lines[0] ?? "")?.[1] ?? "";
    expect(token).not.toBe("");
    const resume = lines.indexOf(`::${token}::`);
    const printed = lines.flatMap((line, i) => (/::(error|set-output)/.test(line) ? [i] : []));
    expect(printed.length).toBeGreaterThanOrEqual(3);
    expect(printed.every((i) => i > 0 && i < resume)).toBe(true);
    expect(lines.slice(resume + 1).filter((line) => line.startsWith("::"))).toHaveLength(1);
  });
});
