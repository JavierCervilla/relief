/**
 * The expensive check of proposal intake, run last (design doc RELE-4 §4 «Flakies»): the red test
 * fails 3 times out of 3 on `unit_commit`, with the same `failure_hash` every time. Red is read
 * from the run's per-case results, never from its exit code: on every run the file loads, exactly
 * one case runs, it is in `red_test.path`, its path (describe titles and its own, joined by " > ") is `red_test.test_id`, and that case is the one that fails.
 */

import { within } from "./budget.js";
import { resolveCommand, type DeskConfig } from "./config.js";
import { failureExcerpt, failureHash, normalizeFailureOutput } from "./failure-output.js";
import { reject, type ProposalRequest, type Rejection } from "./intake-checks.js";
import { casePath, type RunnerPort, type RunResult } from "./ports.js";

export const RED_RUNS = 3;

export interface RedEvidence {
  failure_hash: string;
  failure_excerpt: string;
}

type Red = NonNullable<ProposalRequest["red_test"]>;

async function runAll(
  proposal: ProposalRequest,
  red: Red,
  runner: RunnerPort,
  config: DeskConfig,
  signal: AbortSignal,
): Promise<RunResult[]> {
  const { path, test_id, cmd } = red;
  const argv = resolveCommand(config.commands[cmd] ?? [], path, test_id);
  const results: RunResult[] = [];
  // One after the other: the runs share one checkout, and a parallel run would race it.
  for (let i = 0; i < RED_RUNS; i++) {
    const request = { repo: config.repo, commit: proposal.unit_commit, command: cmd, argv, signal };
    results.push(await within(runner.run(request), signal));
  }
  return results;
}

/** What makes one run unusable as evidence, whatever its case did. */
function runProblem(run: RunResult, red: Red): Rejection | null {
  if (run.exitCode === null) return reject("runner_error", "a run did not finish on its own");
  if (run.loadError) return reject("load_error", "the test file failed to load");
  const ran = run.cases.filter((c) => c.status !== "skipped");
  if (ran.length !== 1) return reject("red_not_isolated", `test_id selected ${ran.length} cases, not exactly 1`);
  // `vitest run <path>` selects every file whose path CONTAINS <path>: the case must be from it.
  if (ran[0]?.file !== red.path) return reject("red_wrong_file", "the case that ran is not in red_test.path");
  if (ran[0] === undefined || casePath(ran[0]) !== red.test_id) {
    return reject("test_id_mismatch", "the case that ran is not named test_id");
  }
  return null;
}

const isRed = (run: RunResult): boolean => run.cases.some((c) => c.status === "failed");

export async function redEvidence(
  proposal: ProposalRequest,
  runner: RunnerPort,
  config: DeskConfig,
  /** Intake's time budget (`budget.ts`); none, no budget. */
  signal: AbortSignal = new AbortController().signal,
): Promise<RedEvidence | Rejection> {
  const red = proposal.red_test;
  if (red === null) throw new Error("a chore has no red test to run");
  const results = await runAll(proposal, red, runner, config, signal);
  for (const run of results) {
    const problem = runProblem(run, red);
    if (problem !== null) return problem;
  }
  const reds = results.filter(isRed);
  if (reds.length === 0) return reject("red_passes", "the red test passes on unit_commit");
  if (reds.length < RED_RUNS) return reject("red_flaky", `the red test failed ${reds.length} of ${RED_RUNS} runs`);
  const normalized = reds.map((r) => normalizeFailureOutput(r.output, r.root));
  const hashes = new Set(normalized.map(failureHash));
  if (hashes.size !== 1) return reject("failure_unstable", "the normalized failure output differs between runs");
  const [first] = reds;
  // The human reads the first run's own output; the hash is over its normalized form.
  return {
    failure_hash: failureHash(normalized[0] ?? ""),
    failure_excerpt: failureExcerpt(first?.output ?? "", first?.root),
  };
}
