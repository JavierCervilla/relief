/**
 * J4's and J6's executions on the desk's runner (RELE-53), in place of the `relevo-judge` and
 * `relevo-repro` workflows. J4 runs the red test 3 times on `head_sha`; J6 runs every repro 3 times
 * on `repro_commit` and 3 times on its base, with the repro files copied onto the base (the run's
 * overlay). Each run is the unit's command of `desk.config.json` with `<path>` and `<test_id>`
 * filled, alone in its own container, as intake runs the red test.
 *
 * A judge pass gives each submission 30 s (`JUDGE_CALL_LIMIT_MS`) and a run takes longer, so the runs
 * go on outside the pass: the first ask starts them and answers `running`, and a later pass reads
 * what they left. One job at a time, in the order they were asked for: the runner has one slot. What
 * a job left is kept in memory, the latest MAX_KEPT; a restarted desk runs it again.
 *
 * The evidence is built into the same reports the workflows wrote and checked by the same schemas, so
 * J4 and J6 read it as before and a report past their limits is still `no_test_report`. A run that
 * did not end on its own is the runner's (`lost`), never the agent's.
 */

import { resolveCommand, type DeskConfig } from "../config.js";
import { failureExcerpt } from "../failure-output.js";
import { casePath, type CaseResult, type RunnerPort, type RunRequest, type RunResult } from "../ports.js";
import type { Unit } from "../unit.js";
import { checkJudgeReport, JUDGE_REPORT_SCHEMA, JUDGE_RUNS, type JudgeReport } from "./report.js";
import type { Repro } from "./repro-reading.js";
import {
  checkReproReport, MAX_CASE_FAILURE_CHARS, REPRO_REPORT_SCHEMA, type ReproCase, type ReproReport, type ReproRun,
} from "./repro-report.js";

/** What a job left: still running, lost by the runner, or a report (null when it fails the schema). */
export type Evidence<T> = "running" | { lost: string } | { report: T | null };

export interface ReproRunsRequest {
  repo: string;
  /** The unit's command of `desk.config.json`. */
  command: string;
  repro_commit: string;
  /** The base the repros also run on: the merge base of `repro_commit` and the default branch. */
  base_sha: string;
  /** The repros to run. */
  repros: Repro[];
  /** Every repro file of `repro_commit`, copied onto the base for its runs. */
  files: string[];
}

/** Where J4's and J6's evidence comes from. Answers at once; never throws for a run. */
export interface JudgeRunsPort {
  red(unit: Unit, headSha: string): Promise<Evidence<JudgeReport>>;
  repros(request: ReproRunsRequest): Promise<Evidence<ReproReport>>;
}

/** Finished jobs kept for the pass that reads them; older ones are run again if asked. */
export const MAX_KEPT = 256;

const NOT_ENDED = "a run on the runner did not end on its own";

class Lost extends Error {}

type ReportCase = JudgeReport["runs"][number]["cases"][number];
const toCase = ({ file, ancestorTitles, title, status }: CaseResult): ReportCase => ({ file, ancestorTitles, title, status });

/** The cases of `repro` in one run, with the head of the run's output on a failed one. */
function reproCases(run: RunResult, repro: Repro): ReproCase[] {
  const mine = run.cases.filter((c) => c.file === repro.path && casePath(c) === repro.test_id);
  return mine.map((c) => {
    if (c.status !== "failed") return toCase(c);
    const failure = failureExcerpt(run.output, run.root, MAX_CASE_FAILURE_CHARS).slice(0, MAX_CASE_FAILURE_CHARS);
    return { ...toCase(c), failure };
  });
}

export class RunnerJudgeRuns implements JudgeRunsPort {
  readonly #runner: RunnerPort;
  readonly #config: DeskConfig;
  readonly #jobs = new Map<string, Evidence<unknown>>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(runner: RunnerPort, config: DeskConfig) {
    this.#runner = runner;
    this.#config = config;
  }

  async red(unit: Unit, headSha: string): Promise<Evidence<JudgeReport>> {
    if (unit.red_test === null) throw new Error("a chore has no red test to run");
    const { path, test_id, cmd } = unit.red_test;
    const key = JSON.stringify(["red", unit.repo, headSha, cmd, path, test_id]);
    return this.#ask(key, async () => {
      const runs: JudgeReport["runs"] = [];
      for (let i = 0; i < JUDGE_RUNS; i++) {
        const run = await this.#run({ repo: unit.repo, commit: headSha, command: cmd, argv: this.#argv(cmd, path, test_id) });
        runs.push({ load_error: run.loadError, cases: run.cases.map(toCase) });
      }
      return checkJudgeReport({ schema: JUDGE_REPORT_SCHEMA, head_sha: headSha, runs }, headSha);
    });
  }

  async repros(request: ReproRunsRequest): Promise<Evidence<ReproReport>> {
    return this.#ask(JSON.stringify(["repros", request]), async () => {
      const head = await this.#side(request, request.repro_commit, undefined);
      const overlay = { commit: request.repro_commit, paths: request.files };
      const base = await this.#side(request, request.base_sha, overlay);
      const report = { schema: REPRO_REPORT_SCHEMA, repro_commit: request.repro_commit, base_sha: request.base_sha, head_runs: head, base_runs: base };
      return checkReproReport(report, request.repro_commit);
    });
  }

  /** The 3 runs of one side: each repro alone in each run, read into one run of the report. */
  async #side(request: ReproRunsRequest, commit: string, overlay: RunRequest["overlay"]): Promise<ReproRun[]> {
    const runs: ReproRun[] = [];
    for (let i = 0; i < JUDGE_RUNS; i++) {
      const run: ReproRun = { load_errors: [], cases: [] };
      for (const repro of request.repros) {
        const argv = this.#argv(request.command, repro.path, repro.test_id);
        const result = await this.#run({ repo: request.repo, commit, command: request.command, argv, overlay });
        if (result.loadError && !run.load_errors.includes(repro.path)) run.load_errors.push(repro.path);
        run.cases.push(...reproCases(result, repro));
      }
      runs.push(run);
    }
    return runs;
  }

  #argv(command: string, path: string, testId: string): string[] {
    return resolveCommand(this.#config.commands[command] ?? [], path, testId);
  }

  async #run(request: RunRequest): Promise<RunResult> {
    const result = await this.#runner.run(request);
    if (result.exitCode === null) throw new Lost(NOT_ENDED);
    return result;
  }

  /** What the job of `key` left, starting it behind the others when it is new. */
  async #ask<T>(key: string, work: () => Promise<T | null>): Promise<Evidence<T>> {
    const known = this.#jobs.get(key) as Evidence<T> | undefined;
    if (known !== undefined) return known;
    this.#jobs.set(key, "running");
    const job = this.#queue.then(() => this.#settle(work));
    this.#queue = job;
    void job.then((evidence) => this.#keep(key, evidence));
    return "running";
  }

  async #settle<T>(work: () => Promise<T | null>): Promise<Evidence<T>> {
    try {
      return { report: await work() };
    } catch (error) {
      // A runner that threw lost the run as surely as one that answered `exitCode: null`.
      return { lost: error instanceof Lost ? error.message : NOT_ENDED };
    }
  }

  #keep(key: string, evidence: Evidence<unknown>): void {
    this.#jobs.delete(key);
    this.#jobs.set(key, evidence);
    const finished = [...this.#jobs].filter(([, e]) => e !== "running").map(([k]) => k);
    for (const old of finished.slice(0, Math.max(0, finished.length - MAX_KEPT))) this.#jobs.delete(old);
  }
}
