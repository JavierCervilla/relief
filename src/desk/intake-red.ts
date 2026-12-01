/**
 * The expensive check of proposal intake, run last (design doc RELE-4 §4 «Flakies»): the red test
 * fails 3 times out of 3 on `unit_commit`, with the same `failure_hash` every time.
 */

import { resolveCommand, type DeskConfig } from "./config.js";
import { failureExcerpt, failureHash, normalizeFailureOutput } from "./failure-output.js";
import { reject, type ProposalRequest, type Rejection } from "./intake-checks.js";
import type { RunnerPort, RunResult } from "./ports.js";

export const RED_RUNS = 3;

export interface RedEvidence {
  failure_hash: string;
  failure_excerpt: string;
}

async function runAll(proposal: ProposalRequest, runner: RunnerPort, config: DeskConfig): Promise<RunResult[]> {
  const { path, test_id, cmd } = proposal.red_test;
  const argv = resolveCommand(config.commands[cmd] ?? [], path, test_id);
  const results: RunResult[] = [];
  // One after the other: the runs share one checkout, and a parallel run would race it.
  for (let i = 0; i < RED_RUNS; i++) {
    results.push(await runner.run({ repo: config.repo, commit: proposal.unit_commit, command: cmd, argv }));
  }
  return results;
}

export async function redEvidence(
  proposal: ProposalRequest,
  runner: RunnerPort,
  config: DeskConfig,
): Promise<RedEvidence | Rejection> {
  const results = await runAll(proposal, runner, config);
  if (results.some((r) => r.exitCode === null)) return reject("runner_error", "a run did not finish on its own");
  const reds = results.filter((r) => r.exitCode !== 0);
  if (reds.length === 0) return reject("red_passes", "the red test passes on unit_commit");
  if (reds.length < RED_RUNS) return reject("red_flaky", `the red test failed ${reds.length} of ${RED_RUNS} runs`);
  const normalized = reds.map((r) => normalizeFailureOutput(r.output, r.root));
  const hashes = new Set(normalized.map(failureHash));
  if (hashes.size !== 1) return reject("failure_unstable", "the normalized failure output differs between runs");
  const first = normalized[0] ?? "";
  return { failure_hash: failureHash(first), failure_excerpt: failureExcerpt(first) };
}
