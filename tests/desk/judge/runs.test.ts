/**
 * RELE-53: J4's and J6's runs on the desk's runner (`RunnerJudgeRuns`), on a fake runner. The first
 * ask starts a job and answers `running`; a later ask reads what it left. Jobs run one at a time,
 * and every run is the unit's command alone in its own request.
 */

import { describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../src/desk/config.js";
import type { JudgeReport } from "../../../src/desk/judge/report.js";
import type { ReproReport } from "../../../src/desk/judge/repro-report.js";
import { MAX_KEPT, RunnerJudgeRuns, type Evidence, type ReproRunsRequest } from "../../../src/desk/judge/runs.js";
import type { CaseResult, RunRequest, RunResult } from "../../../src/desk/ports.js";
import { FakeRunner } from "../intake-fakes.js";
import { unitFixture, redOf } from "../store/helpers.js";

const HEAD = "a".repeat(40);
const OTHER_HEAD = "b".repeat(40);
const REPRO_COMMIT = "d".repeat(40);
const BASE = "e".repeat(40);
const config = loadDeskConfig("desk.config.json");
const unit = unitFixture(1);
const { path: RED, test_id: RED_ID } = redOf(unit);

const titled = (file: string, testId: string, status: CaseResult["status"]): CaseResult => {
  const titles = testId.split(" > ");
  return { file, ancestorTitles: titles.slice(0, -1), title: titles.at(-1) ?? "", status };
};
const result = (cases: CaseResult[], extra: Partial<RunResult> = {}): RunResult => ({
  exitCode: cases.some((c) => c.status === "failed") ? 1 : 0, output: "", root: "/work", loadError: false, cases, ...extra,
});

/** Asks until the job is done, at most for about 5 s. */
async function settled<T>(ask: () => Promise<Evidence<T>>): Promise<Exclude<Evidence<T>, "running">> {
  for (let i = 0; i < 5000; i++) {
    const evidence = await ask();
    if (evidence !== "running") return evidence;
    await new Promise((done) => setTimeout(done, i < 100 ? 0 : 1));
  }
  throw new Error("the job never finished");
}

const report = <T>(evidence: Evidence<T>): T | null => {
  if (evidence === "running" || "lost" in evidence) throw new Error(`no report: ${JSON.stringify(evidence)}`);
  return evidence.report;
};

describe("J4 on the runner", () => {
  it("the first ask starts the runs and answers running; the red test runs 3 times on head_sha, alone", async () => {
    const runner = new FakeRunner();
    runner.results = [result([titled(RED, RED_ID, "passed")])];
    const runs = new RunnerJudgeRuns(runner, config);
    expect(await runs.red(unit, HEAD)).toBe("running");
    const done = report(await settled(() => runs.red(unit, HEAD))) as JudgeReport;
    expect(done.head_sha).toBe(HEAD);
    expect(done.runs).toEqual([0, 1, 2].map(() => ({ load_error: false, cases: [titled(RED, RED_ID, "passed")] })));
    const argv = ["npx", "vitest", "run", RED, "-t", expect.stringMatching(/^\^.*\$$/)];
    expect(runner.requests).toEqual([0, 1, 2].map(() => ({ repo: unit.repo, commit: HEAD, command: redOf(unit).cmd, argv })));
  });

  it("asked again while it runs, the job is not started twice", async () => {
    const runner = new FakeRunner();
    runner.results = [result([titled(RED, RED_ID, "passed")])];
    const runs = new RunnerJudgeRuns(runner, config);
    await runs.red(unit, HEAD);
    await runs.red(unit, HEAD);
    await settled(() => runs.red(unit, HEAD));
    await runs.red(unit, HEAD);
    expect(runner.requests).toHaveLength(3);
  });

  it("a run that did not end on its own: lost, the runner's, and no run after it", async () => {
    const runner = new FakeRunner();
    runner.results = [result([], { exitCode: null, loadError: true })];
    const runs = new RunnerJudgeRuns(runner, config);
    expect(await settled(() => runs.red(unit, HEAD))).toEqual({ lost: "a run on the runner did not end on its own" });
    expect(runner.requests).toHaveLength(1);
  });

  it("a runner that throws: lost, and the next job still runs", async () => {
    const runner = new FakeRunner();
    const runs = new RunnerJudgeRuns({ run: async () => Promise.reject(new Error("socket hang up")) }, config);
    expect(await settled(() => runs.red(unit, HEAD))).toHaveProperty("lost");
    const fine = new RunnerJudgeRuns(runner, config);
    runner.results = [result([titled(RED, RED_ID, "passed")])];
    expect(report(await settled(() => fine.red(unit, OTHER_HEAD)))).not.toBeNull();
  });

  it("a run past the report's limits (a title over 300 characters): a report of null, no_test_report for J4", async () => {
    const runner = new FakeRunner();
    runner.results = [result([{ file: RED, ancestorTitles: [], title: "x".repeat(301), status: "passed" }])];
    const runs = new RunnerJudgeRuns(runner, config);
    expect(await settled(() => runs.red(unit, HEAD))).toEqual({ report: null });
  });

  it("jobs run one at a time, in the order they were asked for", async () => {
    const runner = new FakeRunner();
    runner.results = [result([titled(RED, RED_ID, "passed")])];
    let open = 0;
    let most = 0;
    runner.hold = async () => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((done) => setTimeout(done, 1));
      open -= 1;
    };
    const runs = new RunnerJudgeRuns(runner, config);
    await runs.red(unit, HEAD);
    await runs.red(unit, OTHER_HEAD);
    await settled(() => runs.red(unit, OTHER_HEAD));
    expect(most).toBe(1);
    expect(runner.requests.map((r) => r.commit)).toEqual([HEAD, HEAD, HEAD, OTHER_HEAD, OTHER_HEAD, OTHER_HEAD]);
  });

  it(`keeps the latest ${MAX_KEPT} finished jobs: an older one asked again runs again`, async () => {
    const runner = new FakeRunner();
    runner.results = [result([titled(RED, RED_ID, "passed")])];
    const runs = new RunnerJudgeRuns(runner, config);
    const heads = Array.from({ length: MAX_KEPT + 1 }, (_, i) => i.toString(16).padStart(40, "0"));
    for (const head of heads) await settled(() => runs.red(unit, head));
    expect(runner.requests).toHaveLength(3 * heads.length);
    await settled(() => runs.red(unit, heads.at(-1) ?? ""));
    expect(runner.requests).toHaveLength(3 * heads.length);
    expect(await runs.red(unit, heads[0] ?? "")).toBe("running");
  });
});

describe("J6 on the runner", () => {
  const BREAK = "tests/desk/break.adversarial.test.ts";
  const SIBLING = "repro > sibling";
  const request: ReproRunsRequest = {
    repo: unit.repo,
    command: redOf(unit).cmd,
    repro_commit: REPRO_COMMIT,
    base_sha: BASE,
    repros: [{ path: BREAK, test_id: "repro > breaks" }, { path: BREAK, test_id: SIBLING }],
    files: [BREAK, "tests/desk/ratchet.adversarial.test.ts"],
  };

  /** Each run selects one case: the asked one with its status, and the file's other case skipped. */
  function answer(statuses: (req: RunRequest) => CaseResult["status"]) {
    return async (req: RunRequest): Promise<RunResult> => {
      const testId = req.argv[5]?.slice(1, -1).replaceAll("\\", "") ?? "";
      const other = testId === SIBLING ? "repro > breaks" : SIBLING;
      return result([titled(BREAK, testId, statuses(req)), titled(BREAK, other, "skipped")], { output: `FAIL ${testId}\nAssertionError: boom` });
    };
  }

  it("each repro runs alone 3 times on repro_commit, then 3 times on the base with the repro files copied onto it", async () => {
    const seen: RunRequest[] = [];
    const run = answer((req) => (req.commit === REPRO_COMMIT ? "failed" : "passed"));
    const runs = new RunnerJudgeRuns({ run: async (req) => (seen.push(req), run(req)) }, config);
    const done = report(await settled(() => runs.repros(request))) as ReproReport;
    expect(seen).toHaveLength(12);
    expect(seen.slice(0, 6).every((r) => r.commit === REPRO_COMMIT && r.overlay === undefined)).toBe(true);
    expect(seen.slice(6).every((r) => r.commit === BASE)).toBe(true);
    expect(seen[6]?.overlay).toEqual({ commit: REPRO_COMMIT, paths: request.files });
    expect(done).toMatchObject({ repro_commit: REPRO_COMMIT, base_sha: BASE });
    expect(done.head_runs).toHaveLength(3);
    expect(done.base_runs).toHaveLength(3);
  });

  it("a run carries only the case it asked for: the file's other case, skipped there, is left out", async () => {
    const runs = new RunnerJudgeRuns({ run: answer((req) => (req.commit === REPRO_COMMIT ? "failed" : "passed")) }, config);
    const done = report(await settled(() => runs.repros(request))) as ReproReport;
    const statuses = (r: ReproReport["head_runs"][number]) => r.cases.map((c) => `${c.ancestorTitles.join(" > ")} > ${c.title}:${c.status}`);
    expect(statuses(done.head_runs[0] as ReproReport["head_runs"][number])).toEqual(["repro > breaks:failed", `${SIBLING}:failed`]);
    expect(statuses(done.base_runs[2] as ReproReport["base_runs"][number])).toEqual(["repro > breaks:passed", `${SIBLING}:passed`]);
  });

  it("a failed case keeps the head of the run's output, for a person who decides a dispute", async () => {
    const runs = new RunnerJudgeRuns({ run: answer(() => "failed") }, config);
    const done = report(await settled(() => runs.repros(request))) as ReproReport;
    expect(done.head_runs[0]?.cases[0]?.failure).toBe("FAIL repro > breaks\nAssertionError: boom");
  });

  it("a file that does not load is named once in the run's load errors", async () => {
    const runs = new RunnerJudgeRuns({ run: async () => result([], { exitCode: 1, loadError: true }) }, config);
    const done = report(await settled(() => runs.repros(request))) as ReproReport;
    expect(done.head_runs.map((r) => r.load_errors)).toEqual([[BREAK], [BREAK], [BREAK]]);
    expect(done.base_runs.map((r) => r.cases)).toEqual([[], [], []]);
  });

  it("one run the runner lost: lost, whatever the others said", async () => {
    let n = 0;
    const run = answer(() => "failed");
    const runs = new RunnerJudgeRuns({ run: async (req) => (++n === 8 ? result([], { exitCode: null }) : run(req)) }, config);
    expect(await settled(() => runs.repros(request))).toEqual({ lost: "a run on the runner did not end on its own" });
    expect(n).toBe(8);
  });
});
