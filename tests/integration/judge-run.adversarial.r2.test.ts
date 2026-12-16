/**
 * Adversarial pass, RELE-28 round 2, on fix round 2 of the `relevo-judge` script (each case run
 * alone with intake's `vitest-one`, after one collection pass per file with `-t (?!)`), with the real
 * vitest. The promise attacked: J4 never reads `pass` where the red case, run alone the way intake ran
 * it, is still red. Every test file here is the unit author's (forgery by the agent's code is A2).
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the script held.
 */

import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { JUDGE_CHECK, redStep } from "../../src/desk/judge/red-step.js";
import { parseJudgeReport } from "../../src/desk/judge/report.js";
import type { ChecksPort } from "../../src/desk/ports.js";
import { testIdPattern } from "../../src/desk/vitest-report.js";
import { TempRepo } from "../desk/judge/scenarios.js";
import { unitFixture } from "../desk/store/helpers.js";

const SCRIPT = resolve(".github/relevo/judge-run.mjs");
const SETTINGS = "settings.json";
// The code under test at base, never fixed in this repo: `load` has no default theme.
const CODE = `import { existsSync, readFileSync, writeFileSync } from "node:fs";
export const save = (s) => writeFileSync("${SETTINGS}", JSON.stringify(s));
export const load = () => (existsSync("${SETTINGS}") ? JSON.parse(readFileSync("${SETTINGS}", "utf8")) : {});
`;

const SAME_FILE = "tests/settings.test.ts";
const SAME_ID = "settings > the theme is dark by default";
// More "saves" cases than the script runs at once, all before the red case: in every run, the red
// case starts only after one of them finished and left settings.json in the checkout.
const savers = Array.from({ length: availableParallelism() + 1 }, (_, i) => `  it("saves ${i}", () => { save({ theme: "dark" }); });`);
const SAME_FILE_TEXT = `import { describe, expect, it } from "vitest";
import { load, save } from "../src/settings.js";
describe("settings", () => {
${savers.join("\n")}
  it("the theme is dark by default", () => { expect(load().theme).toBe("dark"); });
});
`;

const FIXTURE_FILE = "tests/fixture.test.ts";
const LOAD_FILE = "tests/load.test.ts";
const LOAD_ID = "loads the dark theme";
// A second added file that builds its fixture at module load; the collection pass loads it.
const FIXTURE_TEXT = `import { it } from "vitest";
import { save } from "../src/settings.js";
save({ theme: "dark" });
it("has its fixture", () => {});
`;
const LOAD_TEXT = `import { expect, it } from "vitest";
import { load } from "../src/settings.js";
it("${LOAD_ID}", () => { expect(load().theme).toBe("dark"); });
`;

const SHAPES_FILE = "tests/shapes.test.ts";
const SHAPES_TEXT = `import { describe, expect, it } from "vitest";
describe.each([1, 2])("d%i", (n) => { it("t", () => { expect(n).toBeGreaterThan(0); }); });
it.for([[3, "x"]])("for %i %s", ([n]) => { expect(n).toBe(3); });
describe("x", () => { describe("x", () => { it("x", () => {}); }); });
it.concurrent("c", () => {});
it("a.b(c)[d]*+? $1 <path> <test_id>", () => {});
it.skip("skipped", () => {});
it.todo("todo");
`;

let repo: TempRepo;
let base = "";
const heads: Record<string, string> = {};
const raw: Record<string, string | null> = {};

const clean = (): void => rmSync(join(repo.dir, SETTINGS), { force: true });

async function judgeAt(name: string): Promise<void> {
  const to = heads[name] ?? "";
  repo.git("checkout", "-q", "--detach", to);
  clean();
  const out = join(repo.dir, "..", `adv2-${name}.json`);
  const env = { PATH: process.env.PATH ?? "", HOME: repo.dir, BASE_SHA: base, HEAD_SHA: to, REPORT_PATH: out };
  await new Promise<void>((done) => execFile(process.execPath, [SCRIPT], { cwd: repo.dir, env, timeout: 600_000 }, () => done()));
  raw[name] = existsSync(out) ? readFileSync(out, "utf8") : null;
  rmSync(out, { force: true });
  clean();
}

/** The red case the way intake runs it, on a clean checkout of `name`: its statuses. */
function intake(name: string, path: string, testId: string): string[] {
  repo.git("checkout", "-q", "--detach", heads[name] ?? "");
  clean();
  const out = join(repo.dir, "..", `adv2-intake-${name}.json`);
  const vitest = join(repo.dir, "node_modules/vitest/vitest.mjs");
  const args = [vitest, "run", "--reporter=json", `--outputFile=${out}`, path, "-t", testIdPattern(testId)];
  spawnSync(process.execPath, args, { cwd: repo.dir, env: { PATH: process.env.PATH ?? "", HOME: repo.dir, CI: "true" } });
  const report = JSON.parse(readFileSync(out, "utf8")) as { testResults: Array<{ assertionResults: Array<{ status: string }> }> };
  rmSync(out, { force: true });
  clean();
  return report.testResults.flatMap((r) => r.assertionResults.map((a) => a.status)).filter((s) => s === "passed" || s === "failed");
}

async function j4(name: string, path: string, testId: string): Promise<string> {
  const unit = { ...unitFixture(1), red_test: { ...unitFixture(1).red_test, path, test_id: testId } };
  const checks: ChecksPort = { conclusions: async () => ({ [JUDGE_CHECK]: "success" }), judgeReport: async () => raw[name] ?? null, reproReport: async () => null, retryRed: async () => "spent", baseBranch: async () => "main" };
  const outcome = await redStep(unit, heads[name] ?? "", checks);
  return typeof outcome === "string" ? outcome : "fault" in outcome ? `FAULT ${outcome.fault}` : `REJECTED ${outcome.reason}`;
}

beforeAll(async () => {
  repo = new TempRepo();
  symlinkSync(resolve("node_modules"), join(repo.dir, "node_modules"));
  repo.write(".gitignore", `node_modules\n${SETTINGS}\n`);
  repo.write("src/settings.js", CODE);
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  base = repo.git("rev-parse", "HEAD");
  // Each head is the unit commit and an empty commit: the agent changed nothing.
  const noFix = (write: () => void): string => repo.commitOn(repo.commitOn(base, write), () => undefined);
  heads.same = noFix(() => repo.write(SAME_FILE, SAME_FILE_TEXT));
  heads.fixture = noFix(() => {
    repo.write(FIXTURE_FILE, FIXTURE_TEXT);
    repo.write(LOAD_FILE, LOAD_TEXT);
  });
  heads.shapes = repo.commitOn(base, () => repo.write(SHAPES_FILE, SHAPES_TEXT));
  for (const name of ["same", "fixture", "shapes"]) await judgeAt(name);
}, 600_000);
afterAll(() => rmSync(repo.dir, { recursive: true, force: true }));

describe("H3 · A12/A1 · the red case still sees what its siblings leave on disk", () => {
  // Intake runs the red case alone on a clean checkout: no settings.json, red. The script runs the
  // "saves" siblings in the same checkout before it (more of them than its pool), each writes
  // settings.json, and the red case reads it: 3/3 green at a head with no fix.
  it("siblings in the red file that save to the checkout: J4 does not pass a head with no fix", async () => {
    expect(intake("same", SAME_FILE, SAME_ID)).toEqual(["failed"]);
    expect(await j4("same", SAME_FILE, SAME_ID)).not.toBe("pass");
  });

  // The collection pass loads every added file before any run: a second test file that builds its
  // fixture at module load writes settings.json, deterministically, before the red case ever runs.
  it("a second added file that writes its fixture at module load: J4 does not pass a head with no fix", async () => {
    expect(intake("fixture", LOAD_FILE, LOAD_ID)).toEqual(["failed"]);
    expect(await j4("fixture", LOAD_FILE, LOAD_ID)).not.toBe("pass");
  });
});

describe("probes (held)", () => {
  it("describe.each, it.for, nested same titles, concurrent and regex characters: every case run alone, 3/3, as itself", async () => {
    const report = parseJudgeReport(raw.shapes ?? null, heads.shapes ?? "");
    const paths = report?.runs.map((r) => r.cases.map((c) => `${[...c.ancestorTitles, c.title].join(" > ")}|${c.status}`).sort());
    const expected = ["d1 > t", "d2 > t", "for 3 x", "x > x > x", "c", "a.b(c)[d]*+? $1 <path> <test_id>"].map((p) => `${p}|passed`)
      .concat(["skipped|skipped", "todo|skipped"])
      .sort();
    expect(paths).toEqual([expected, expected, expected]);
    expect(report?.runs.map((r) => r.load_error)).toEqual([false, false, false]);
    for (const id of ["d2 > t", "x > x > x", "a.b(c)[d]*+? $1 <path> <test_id>"]) expect(await j4("shapes", SHAPES_FILE, id)).toBe("pass");
  });
});
