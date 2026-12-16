/**
 * Adversarial pass, RELE-28 round 1, on the `relevo-judge` script with the real vitest. The promise
 * attacked: the report says what the unit's red test does at the PR head, the way the desk defined
 * it at intake (`vitest-one`: the file and `-t ^test_id$`, exactly one case), or there is no
 * report; never a report that makes J4 pass where the red test is still red. Forgery by the
 * agent's code (A2) is out of scope: every test file here is the unit author's.
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the script held.
 */

import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { JUDGE_CHECK, redStep } from "../../src/desk/judge/red-step.js";
import { parseJudgeReport } from "../../src/desk/judge/report.js";
import type { ChecksPort } from "../../src/desk/ports.js";
import { testIdPattern } from "../../src/desk/vitest-report.js";
import { TempRepo } from "../desk/judge/scenarios.js";
import { unitFixture } from "../desk/store/helpers.js";

const SCRIPT = resolve(".github/relevo/judge-run.mjs");
const RED = "tests/cache.test.ts";
const TEST_ID = "cache > looks a warm key up";
const ODD = "tests/año nuevo.test.ts";
const SIBLING = "tests/u.test.ts";
const LONG = "tests/v.test.ts";
const OK = 'import { it } from "vitest";\nit("ok", () => {});\n';

// The unit author's red test file: the red case is red on its own (as intake runs it), but a sibling
// case that runs first warms a module-level cache, so in a whole-file run it passes with no fix.
const ORDER_DEPENDENT = `import { describe, expect, it } from "vitest";
import { lookup, warm } from "../src/cache.js";
describe("cache", () => {
  it("warms", () => { warm("k", 1); expect(true).toBe(true); });
  it("looks a warm key up", () => { expect(lookup("k")).toBe(1); });
});
`;
// The code under test at base: no fix ever lands in this repo.
const CACHE = `const store = new Map();
export const warm = (k, v) => { store.set(k, v); };
export const lookup = (k) => store.get(k);
`;

let repo: TempRepo;
let base = "";
let head = "";
let oddHead = "";
let longHead = "";
const raw: Record<string, string | null> = {};

async function judgeAt(name: string, to: string): Promise<void> {
  repo.git("checkout", "-q", "--detach", to);
  const out = join(repo.dir, "..", `adv-${name}-${to}.json`);
  const env = { PATH: process.env.PATH ?? "", HOME: repo.dir, BASE_SHA: base, HEAD_SHA: to, REPORT_PATH: out };
  await new Promise<void>((done) => execFile(process.execPath, [SCRIPT], { cwd: repo.dir, env, timeout: 120_000 }, () => done()));
  raw[name] = existsSync(out) ? readFileSync(out, "utf8") : null;
  rmSync(out, { force: true });
}

/** The red test the way intake runs it (`vitest-one`): the file and `-t ^test_id$`. */
function isolatedStatuses(): string[] {
  const vitest = join(repo.dir, "node_modules/vitest/vitest.mjs");
  const out = join(repo.dir, "..", `adv-isolated-${head}.json`);
  const args = [vitest, "run", "--reporter=json", `--outputFile=${out}`, RED, "-t", testIdPattern(TEST_ID)];
  spawnSync(process.execPath, args, { cwd: repo.dir, env: { PATH: process.env.PATH ?? "", HOME: repo.dir, CI: "true" } });
  const report = JSON.parse(readFileSync(out, "utf8")) as { testResults: Array<{ assertionResults: Array<{ status: string }> }> };
  rmSync(out, { force: true });
  return report.testResults.flatMap((r) => r.assertionResults.map((a) => a.status)).filter((s) => s !== "skipped" && s !== "pending");
}

/** J4 as the desk runs it on this report, with the check run finished. */
async function j4(sha: string, text: string | null, path = RED, testId = TEST_ID): Promise<string> {
  const unit = { ...unitFixture(1), red_test: { ...unitFixture(1).red_test, path, test_id: testId } };
  const checks: ChecksPort = {
    conclusions: async () => ({ [JUDGE_CHECK]: "success" }),
    judgeReport: async () => text,
    reproReport: async () => null,
    retryRed: async () => "spent",
    baseBranch: async () => "main",
  };
  const outcome = await redStep(unit, sha, checks);
  return typeof outcome === "string" ? outcome : "fault" in outcome ? `FAULT ${outcome.fault}` : `REJECTED ${outcome.reason}`;
}

beforeAll(async () => {
  repo = new TempRepo();
  symlinkSync(resolve("node_modules"), join(repo.dir, "node_modules"));
  repo.write(".gitignore", "node_modules\n");
  repo.write("src/cache.js", CACHE);
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  base = repo.git("rev-parse", "HEAD");
  const unitCommit = repo.commitOn(base, () => repo.write(RED, ORDER_DEPENDENT));
  // The agent's head: the unit commit and an empty commit, no fix at all.
  head = repo.commitOn(unitCommit, () => undefined);
  // A unit commit that adds its red file and a second test file whose name has a space and a "ñ".
  oddHead = repo.commitOn(base, () => {
    repo.write(SIBLING, OK);
    repo.write(ODD, OK);
  });
  // A unit commit whose red file has a sibling case with a 301-character title (an it.each of data).
  longHead = repo.commitOn(base, () => repo.write(LONG, `${OK}it("${"d".repeat(301)}", () => {});\n`));
  await judgeAt("head", head);
  await judgeAt("odd", oddHead);
  await judgeAt("long", longHead);
}, 240_000);
afterAll(() => rmSync(repo.dir, { recursive: true, force: true }));

describe("H1 · A12/A6 · the report runs the whole red file, intake ran the red case alone", () => {
  // Intake proved the red case red with `-t ^test_id$` (exactly one case runs). The script runs the
  // whole file, a sibling case runs first and changes the module's state, and the red case passes
  // 3/3 at a head that carries no fix: J4 passes an empty submission.
  it("at a head with no fix, J4 does not pass while the red case is still red the way intake runs it", async () => {
    repo.git("checkout", "-q", "--detach", head);
    expect(isolatedStatuses()).toEqual(["failed"]);
    expect(await j4(head, raw.head ?? null)).not.toBe("pass");
  });
});

describe("H2 · A5/A6 · one sibling the desk's schema refuses voids the whole report", () => {
  // The report carries every case of every added test file, and the desk parses it whole: one file
  // name outside its path characters (a space, a "ñ") or one sibling title over 300 characters,
  // neither of which intake checks (it runs the red case alone), makes it "no report". A red test
  // fixed at the head is then FAULT no_test_report on every submission, and needs_review at the second.
  it("a second added test file named with a space and a non-ASCII letter: the fixed red test still passes J4", async () => {
    expect(await j4(oddHead, raw.odd ?? null, SIBLING, "ok")).toBe("pass");
  });

  it("a sibling case with a 301-character title in the red file: the fixed red test still passes J4", async () => {
    expect(await j4(longHead, raw.long ?? null, LONG, "ok")).toBe("pass");
  });
});

describe("probes (held)", () => {
  it("the report of that head parses, names its head and carries three runs of the red file", () => {
    const report = parseJudgeReport(raw.head ?? null, head);
    expect(report?.runs.map((r) => r.cases.map((c) => `${c.file}|${[...c.ancestorTitles, c.title].join(" > ")}|${c.status}`))).toEqual(
      // Fix 2 (H1): each case now runs alone, so the red case no longer sees the cache its sibling
      // warmed and is `failed`, as at intake. The probe pinned the whole-file status, `passed`.
      Array.from({ length: 3 }, () => [`${RED}|cache > warms|passed`, `${RED}|${TEST_ID}|failed`]),
    );
  });

});
