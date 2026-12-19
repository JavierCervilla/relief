/**
 * The cheap checks of proposal intake (design doc RELE-4 §5 step 2), each returning the typed
 * reason that rejects the proposal, or null. None of them runs the agent's code.
 */

import type { z } from "zod";

import type { DeskConfig } from "./config.js";
import { matchesRepoGlob } from "./glob-match.js";
import { MAX_BLOB_BYTES, type ChecksPort, type FileChange, type GitPort } from "./ports.js";
import { RepoPathSchema } from "./primitives.js";
import type { ProposalRequestSchema } from "./protocol.js";

export type ProposalRequest = z.infer<typeof ProposalRequestSchema>;

/** In the order intake tries them: the first one that fails decides. */
export const INTAKE_REASONS = [
  "schema",
  "repo_mismatch",
  "unknown_command",
  "unsafe_test_id",
  "queue_full",
  "unknown_commit",
  "parent_mismatch",
  "mode_change",
  "not_add_only",
  "special_file",
  "file_too_large",
  "binary_file",
  "not_a_test",
  "red_test_missing",
  "diff_too_large",
  "base_checks_red",
  "runner_error",
  "load_error",
  "red_not_isolated",
  "red_wrong_file",
  "test_id_mismatch",
  "red_passes",
  "red_flaky",
  "failure_unstable",
  "invalid_unit",
] as const;
export type IntakeReason = (typeof INTAKE_REASONS)[number];

/** `detail` is the desk's own words: it never echoes text an agent chose (I9). */
export interface Rejection {
  accepted: false;
  reason: IntakeReason;
  detail: string;
}

export const reject = (reason: IntakeReason, detail: string): Rejection => ({ accepted: false, reason, detail });

/** The only file mode a unit may add: a plain, non-executable file. */
const REGULAR_FILE = "100644";

/** A path from git, shown only when it is made of plain path characters. */
const shown = (path: string): string => (RepoPathSchema.safeParse(path).success ? path : "<unprintable path>");

export function configProblem(proposal: ProposalRequest, config: DeskConfig): Rejection | null {
  if (proposal.repo.toLowerCase() !== config.repo.toLowerCase()) {
    return reject("repo_mismatch", "the proposal is for another repo than this desk config");
  }
  const red = proposal.red_test;
  // A chore has no red test to run (RELE-82).
  if (red === null) return null;
  // `Object.hasOwn`: `constructor` is a valid command id and every object inherits one.
  if (!Object.hasOwn(config.commands, red.cmd)) {
    return reject("unknown_command", "red_test.cmd is not in desk.config.json commands");
  }
  // The test id becomes an argv entry: a leading `-` would be read as an option.
  if (red.test_id.startsWith("-")) return reject("unsafe_test_id", "red_test.test_id starts with -");
  return null;
}

export async function parentProblem(proposal: ProposalRequest, git: GitPort): Promise<Rejection | null> {
  const parents = await git.parents(proposal.unit_commit);
  if (parents === null) return reject("unknown_commit", "unit_commit is not a commit of the repo");
  if (parents.length !== 1 || parents[0] !== proposal.base_sha) {
    return reject("parent_mismatch", "unit_commit must have base_sha as its only parent");
  }
  return null;
}

export function fileProblem(change: FileChange, testGlobs: readonly string[]): Rejection | null {
  const at = shown(change.path);
  if (change.status !== "A" && change.status !== "D" && change.oldMode !== change.newMode) {
    return reject("mode_change", `mode or type change: ${at}`);
  }
  if (change.status !== "A") return reject("not_add_only", `only added files, got ${change.status}: ${at}`);
  if (change.newMode !== REGULAR_FILE) return reject("special_file", `mode ${change.newMode}: ${at}`);
  if (change.tooLarge) return reject("file_too_large", `over ${MAX_BLOB_BYTES} bytes: ${at}`);
  if (change.binary) return reject("binary_file", `binary: ${at}`);
  if (!testGlobs.some((glob) => matchesRepoGlob(change.path, glob, false))) return reject("not_a_test", `not a test file: ${at}`);
  return null;
}

/** The diff of `unit_commit` only adds test files, the red test among them (a chore has none). */
export async function diffProblem(proposal: ProposalRequest, git: GitPort, config: DeskConfig): Promise<Rejection | null> {
  const changes = await git.changes(proposal.base_sha, proposal.unit_commit);
  if ("error" in changes) return reject("diff_too_large", "the diff of unit_commit is too large to read");
  for (const change of changes) {
    const problem = fileProblem(change, config.test_globs);
    if (problem !== null) return problem;
  }
  const red = proposal.red_test;
  if (red !== null && !changes.some((c) => c.path === red.path)) {
    return reject("red_test_missing", "red_test.path is not among the files unit_commit adds");
  }
  return null;
}

export async function baseChecksProblem(
  proposal: ProposalRequest,
  checks: ChecksPort,
  config: DeskConfig,
): Promise<Rejection | null> {
  const conclusions = await checks.conclusions(config.repo, proposal.base_sha, config.required_checks);
  const red = config.required_checks.find((name) => conclusions[name] !== "success");
  return red === undefined ? null : reject("base_checks_red", `required check not green on base_sha: ${red}`);
}
