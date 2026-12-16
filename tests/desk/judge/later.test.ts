/**
 * J4-J5 and I8 (RELE-12) on fakes: `judgeLater` on a submission whose J1-J3 passed, with a forge and
 * check runs answered per commit. The first red or FAULT decides, a pending stops the pass, and every
 * read is on the submission's head_sha.
 */

import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { HEAD_MOVED, judgeLater, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { JUDGE_CHECK } from "../../../src/desk/judge/red-step.js";
import { JUDGE_REPORT_SCHEMA, parseJudgeReport } from "../../../src/desk/judge/report.js";
import { SubmissionResponseSchema } from "../../../src/desk/protocol.js";
import type { Judgement, PendingVerdict } from "../../../src/desk/store/desk-store.js";
import { unitFixture } from "../store/helpers.js";
import { FakeForge, FakeJudgeChecks, PR_URL, redCase, reportOf, RED } from "./scenarios.js";

const HEAD = "a".repeat(40);
const NEW_HEAD = "b".repeat(40);
const GATE = "Gate · typecheck + lint + tests";
const FIXTURE = readFileSync("tests/desk/judge/fixtures/judge-report.v1.json", "utf8");
const FIXTURE_HEAD = "0123456789abcdef0123456789abcdef01234567";

let forge: FakeForge;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks };
});

const pending: PendingVerdict = { id: "S-0123456789", handle: "alice", pr_url: PR_URL, head_sha: HEAD, unit: unitFixture(1), judgedAt: 0 };

async function judged(): Promise<Judgement> {
  const result = await judgeLater(pending, deps);
  expect(SubmissionResponseSchema.safeParse({ ...result, head_sha: HEAD }).error?.issues ?? []).toEqual([]);
  return result;
}

const verdictOf = (j: Judgement): string => `${j.verdict ?? "judging"} ${j.reason ?? ""}`.trim();
const statuses = (j: Judgement): string => j.steps.map((s) => `${s.step}:${s.status}`).join(" ");
const runsWith = (...runs: Array<{ load_error: boolean; cases: unknown[] }>): string =>
  JSON.stringify({ schema: JUDGE_REPORT_SCHEMA, head_sha: HEAD, runs });

describe("the judge report relevo.judge-report/v1", () => {
  it("the fixture the relevo-judge workflow must produce parses, and only for its own head_sha", () => {
    expect(parseJudgeReport(FIXTURE, FIXTURE_HEAD)?.runs).toHaveLength(3);
    expect(parseJudgeReport(FIXTURE, HEAD)).toBeNull();
  });

  it("an unknown key in a case: no report", () => {
    const report = JSON.parse(FIXTURE) as { runs: Array<{ cases: Array<Record<string, unknown>> }> };
    for (const run of report.runs) for (const c of run.cases) c.duration = 1;
    expect(parseJudgeReport(JSON.stringify(report), FIXTURE_HEAD)).toBeNull();
  });

  it("not JSON, an unknown key, a path that is not a repo path: no report", () => {
    expect(parseJudgeReport("{", FIXTURE_HEAD)).toBeNull();
    expect(parseJudgeReport(JSON.stringify({ ...JSON.parse(FIXTURE), extra: 1 }), FIXTURE_HEAD)).toBeNull();
    const absolute = JSON.parse(FIXTURE) as { runs: Array<{ cases: Array<{ file: string }> }> };
    for (const run of absolute.runs) for (const c of run.cases) c.file = `/tmp/x/${c.file}`;
    expect(parseJudgeReport(JSON.stringify(absolute), FIXTURE_HEAD)).toBeNull();
  });
});

describe("J4 the red test green 3 out of 3", () => {
  it("3/3 passes J4, and J5 green leaves J6 pending: still judging, never ACCEPTED", async () => {
    const result = await judged();
    expect(verdictOf(result)).toBe("judging");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:pass J5:pass J6:pending");
  });

  it.each([
    [["passed", "passed", "failed"], "REJECTED unstable_green"],
    [["failed", "passed", "failed"], "REJECTED unstable_green"],
    [["failed", "failed", "failed"], "REJECTED red_still_red"],
  ] as const)("%j is %s", async (runs, verdict) => {
    checks.reports.set(HEAD, reportOf(HEAD, [...runs]));
    const result = await judged();
    expect(verdictOf(result)).toBe(verdict);
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:fail J5:skipped J6:skipped");
  });

  it("skipped is not passed", async () => {
    checks.reports.set(HEAD, reportOf(HEAD, ["skipped", "skipped", "skipped"]));
    expect(verdictOf(await judged())).toBe("REJECTED red_still_red");
  });

  it("the same title in another file does not count", async () => {
    const run = { load_error: false, cases: [redCase("passed", "tests/desk/other.test.ts")] };
    checks.reports.set(HEAD, runsWith(run, run, run));
    expect(verdictOf(await judged())).toBe("FAULT no_test_report");
  });

  it("a run that failed to load does not count, even with the case passed", async () => {
    const broken = { load_error: true, cases: [redCase("passed")] };
    checks.reports.set(HEAD, runsWith(broken, broken, broken));
    expect(verdictOf(await judged())).toBe("REJECTED red_still_red");
  });

  it("every case with the red test's path must pass", async () => {
    const run = { load_error: false, cases: [redCase("passed"), redCase("failed")] };
    checks.reports.set(HEAD, runsWith(run, run, run));
    expect(verdictOf(await judged())).toBe("REJECTED red_still_red");
  });

  it("no check run yet (null) or action_required: pending, the pass stops", async () => {
    checks.set(HEAD, JUDGE_CHECK, null);
    expect(statuses(await judged())).toBe("J1:pass J2:pass J3:pass J4:pending J5:pending J6:pending");
    checks.set(HEAD, JUDGE_CHECK, "action_required");
    expect(verdictOf(await judged())).toBe("judging");
  });

  it("cancelled or stale: FAULT job_cancelled, the detail says it is not the agent's code", async () => {
    checks.set(HEAD, JUDGE_CHECK, "cancelled");
    const result = await judged();
    expect(verdictOf(result)).toBe("FAULT job_cancelled");
    expect(result.steps[3]).toMatchObject({ step: "J4", status: "fail", detail: expect.stringMatching(/^not your code: /) });
    checks.set(HEAD, JUDGE_CHECK, "stale");
    expect(verdictOf(await judged())).toBe("FAULT job_cancelled");
  });

  it("no report, a report of another head_sha, or with 2 runs: FAULT no_test_report", async () => {
    checks.reports.set(HEAD, null);
    expect(verdictOf(await judged())).toBe("FAULT no_test_report");
    checks.reports.set(HEAD, reportOf(NEW_HEAD));
    expect(verdictOf(await judged())).toBe("FAULT no_test_report");
    const run = { load_error: false, cases: [redCase("passed")] };
    checks.reports.set(HEAD, runsWith(run, run));
    expect(verdictOf(await judged())).toBe("FAULT no_test_report");
  });

  it("a report where no run has the red test and none failed to load: FAULT no_test_report", async () => {
    const run = { load_error: false, cases: [{ ...redCase("passed"), title: "something else" }] };
    checks.reports.set(HEAD, runsWith(run, run, run));
    expect(verdictOf(await judged())).toBe("FAULT no_test_report");
  });

  it("limits: 501 cases in a run, a 301-char title, or a text past the size cap is no report", async () => {
    const many = { load_error: false, cases: [redCase("passed"), ...Array.from({ length: 500 }, () => redCase("passed", "tests/x.test.ts"))] };
    checks.reports.set(HEAD, runsWith(many, many, many));
    expect(verdictOf(await judged())).toBe("FAULT no_test_report");
    const long = { load_error: false, cases: [redCase("passed"), { ...redCase("passed", RED), title: "t".repeat(301) }] };
    checks.reports.set(HEAD, runsWith(long, long, long));
    expect(verdictOf(await judged())).toBe("FAULT no_test_report");
    checks.reports.set(HEAD, reportOf(HEAD) + " ".repeat(2_000_000));
    expect(verdictOf(await judged())).toBe("FAULT no_test_report");
  });
});

describe("J5 the acceptance checks", () => {
  it.each(["skipped", "neutral", "failure", "timed_out"])("%s on head_sha, success on main: REJECTED ci_red", async (c) => {
    checks.set(HEAD, GATE, c);
    const result = await judged();
    expect(verdictOf(result)).toBe("REJECTED ci_red");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:pass J5:fail J6:skipped");
  });

  // RELE-61: a flake charged as REJECTED costs the agent a submission and precision. The first red
  // that is the fix's (green on main) asks GitHub to run the failed jobs again; only the red of a
  // run already retried, or one that cannot be (`spent`), is charged.
  it("red on head_sha, green on main, first attempt: J5 asks for a rerun and stays pending", async () => {
    checks.set(HEAD, GATE, "failure");
    checks.retries.set(`${HEAD} ${GATE}`, "retried");
    expect(statuses(await judged())).toBe("J1:pass J2:pass J3:pass J4:pass J5:pending J6:pending");
    expect(checks.retried).toEqual([`${HEAD} ${GATE}`]);
  });

  it("red on head_sha while its workflow run is still running: pending, no verdict before it ends", async () => {
    checks.set(HEAD, GATE, "failure");
    checks.retries.set(`${HEAD} ${GATE}`, "running");
    expect(statuses(await judged())).toBe("J1:pass J2:pass J3:pass J4:pass J5:pending J6:pending");
  });

  it("red on head_sha and on main: no rerun is asked, the base is broken", async () => {
    checks.set(HEAD, GATE, "failure").set("main", GATE, "failure");
    checks.retries.set(`${HEAD} ${GATE}`, "retried");
    expect(verdictOf(await judged())).toBe("FAULT base_red");
    expect(checks.retried).toEqual([]);
  });

  it("red on head_sha and red on main: FAULT base_red", async () => {
    checks.set(HEAD, GATE, "failure").set("main", GATE, "failure");
    const result = await judged();
    expect(verdictOf(result)).toBe("FAULT base_red");
    expect(result.steps[4]?.detail).toMatch(/^not your code: /);
  });

  it("a repo whose default branch is not main: base_red compares with that branch (RELE-62)", async () => {
    checks.base = "trunk";
    checks.set(HEAD, GATE, "failure").set("trunk", GATE, "failure");
    const result = await judged();
    expect(verdictOf(result)).toBe("FAULT base_red");
    expect(result.steps[4]?.detail).toContain("on trunk too");
  });

  it("several red checks, one green on main and one red on main: REJECTED ci_red", async () => {
    checks.set(HEAD, GATE, "failure").set(HEAD, JUDGE_CHECK, "failure");
    checks.set("main", GATE, "failure").set("main", JUDGE_CHECK, "success");
    expect(verdictOf(await judged())).toBe("REJECTED ci_red");
  });

  it("red on head_sha, and on main one finished red and one still running: pending, not base_red", async () => {
    checks.set(HEAD, GATE, "failure").set(HEAD, JUDGE_CHECK, "failure");
    checks.set("main", GATE, "failure").set("main", JUDGE_CHECK, null);
    expect(statuses(await judged())).toBe("J1:pass J2:pass J3:pass J4:pass J5:pending J6:pending");
  });

  it("a check with no run yet: pending", async () => {
    checks.set(HEAD, GATE, null);
    expect(statuses(await judged())).toBe("J1:pass J2:pass J3:pass J4:pass J5:pending J6:pending");
  });

  it("a cancelled check: FAULT job_cancelled", async () => {
    checks.set(HEAD, GATE, "cancelled");
    expect(verdictOf(await judged())).toBe("FAULT job_cancelled");
  });

  it("J4 red decides even when J5 is red too", async () => {
    checks.reports.set(HEAD, reportOf(HEAD, ["failed", "failed", "failed"]));
    checks.set(HEAD, GATE, "failure");
    const result = await judged();
    expect(verdictOf(result)).toBe("REJECTED red_still_red");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:fail J5:skipped J6:skipped");
  });
});

describe("I8 the verdict is bound to the submitted head", () => {
  it("a push during judging: REJECTED lease_invalid at J1, saying so", async () => {
    forge.open(PR_URL, "alice", NEW_HEAD);
    const result = await judged();
    expect(verdictOf(result)).toBe("REJECTED lease_invalid");
    expect(result.steps[0]).toEqual({ step: "J1", status: "fail", detail: HEAD_MOVED });
  });

  it("a pull request the forge no longer knows: REJECTED lease_invalid at J1", async () => {
    forge.prs.clear();
    const result = await judged();
    expect(result.steps[0]).toEqual({ step: "J1", status: "fail", detail: "no such pull request" });
  });

  it("green for the new head and red for the submitted one: the submitted one counts", async () => {
    forge.open(PR_URL, "alice", NEW_HEAD);
    checks.reports.set(HEAD, reportOf(HEAD, ["failed", "failed", "failed"]));
    expect(verdictOf(await judged())).not.toBe("judging");
    forge.open(PR_URL, "alice", HEAD);
    expect(verdictOf(await judged())).toBe("REJECTED red_still_red");
    expect(checks.calls.every((sha) => sha === HEAD || sha === "main")).toBe(true);
  });
});
