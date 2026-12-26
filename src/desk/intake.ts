/**
 * `POST /units` without a human (design doc RELE-4 §5 steps 1–2): a proposal becomes a `proposed`
 * unit only if every mechanical check passes; the first one that fails decides, with a typed reason.
 * Cheap checks first (schema, config, queue, git, check runs); running the test 3 times goes last,
 * so garbage never costs a runner.
 */

import type { z } from "zod";

import { within } from "./budget.js";
import { DEFAULT_PROTECTED_PATHS, type DeskConfig } from "./config.js";
import {
  baseChecksProblem,
  configProblem,
  diffProblem,
  parentProblem,
  reject,
  type ProposalRequest,
  type Rejection,
} from "./intake-checks.js";
import { redEvidence, type RedEvidence } from "./intake-red.js";
import { isProtected, shown } from "./judge/paths.js";
import type { ChecksPort, GitPort, RunnerPort } from "./ports.js";
import { ProposalRequestSchema, type ProposalResponseSchema } from "./protocol.js";
import type { DeskStore, UnitDraft } from "./store/desk-store.js";
import { adversarialFor, UNIT_SCHEMA_ID, type Unit } from "./unit.js";

export type ProposalResponse = z.infer<typeof ProposalResponseSchema>;

export interface IntakeDeps {
  config: DeskConfig;
  git: GitPort;
  runner: RunnerPort;
  checks: ChecksPort;
  store: Pick<DeskStore, "pendingProposals" | "propose" | "unit">;
}

/**
 * What intake needs besides the store: the desk's own ports (RELE-52), and its time budget
 * (`INTAKE_BUDGET_MS` when absent; a test shortens it).
 */
export type IntakePorts = Omit<IntakeDeps, "store"> & { budgetMs?: number };

export interface Accepted {
  accepted: true;
  response: ProposalResponse;
  unit: Unit;
  /** The hash a human approves (I2); the ledger decision carries it. */
  approvedHash: string;
}

export type IntakeResult = Accepted | Rejection;

const QUEUE_FULL =
  "you already have max_pending_proposals units of this repo waiting for a human";

/** Order kept, duplicates dropped. */
const union = (...lists: ReadonlyArray<readonly string[]>): string[] => [...new Set(lists.flat())];

/**
 * `protected_paths` of the unit = the defaults ∪ the repo's extras ∪ its test globs (every test file,
 * the red test included: intake checked that it matches one) ∪ the proposal's extras.
 */
const protectedBy = (proposal: ProposalRequest, config: DeskConfig): string[] =>
  union(DEFAULT_PROTECTED_PATHS, config.protected_paths, config.test_globs, proposal.protected_paths);

/** The unit as proposed. */
function draftOf(proposal: ProposalRequest, config: DeskConfig, red: RedEvidence | null): UnitDraft {
  return {
    schema: UNIT_SCHEMA_ID,
    repo: config.repo,
    base_sha: proposal.base_sha,
    unit_commit: proposal.unit_commit,
    red_test: proposal.red_test === null || red === null ? null : { ...proposal.red_test, ...red },
    spec: proposal.spec,
    allowed_paths: proposal.allowed_paths,
    protected_paths: protectedBy(proposal, config),
    acceptance: {
      checks: [...config.required_checks],
      adversarial: adversarialFor(proposal.kind),
      diff_budget_lines: config.diff_budget_lines[proposal.level],
    },
    level: proposal.level,
    kind: proposal.kind,
    deps: proposal.deps,
    source: proposal.source,
    // `POST /desk/v1/units` refuses a proposed_by.handle other than
    // its proposer token's (RELE-10 H1, RELE-52); `depsProblem` already
    // refused a dep that is not a unit (RELE-27 H4).
    proposed_by: proposal.proposed_by,
  };
}

/** I11, per proposer (RELE-52): a full queue of one does not stop another. */
function queueProblem(proposal: ProposalRequest, deps: IntakeDeps): Rejection | null {
  const { config, store } = deps;
  const pending = store.pendingProposals(config.repo, proposal.proposed_by.handle);
  if (pending < config.max_pending_proposals) return null;
  return reject("queue_full", QUEUE_FULL);
}

/** RELE-27 H4: a dep that is not a unit, or that a person took out, would keep the published unit in `approved` for good. */
function depsProblem(proposal: ProposalRequest, deps: IntakeDeps): Rejection | null {
  for (const id of proposal.deps) {
    const unit = deps.store.unit(id);
    if (unit === null) return reject("invalid_unit", `deps: ${id} is not a unit of this desk`);
    if (unit.state === "withdrawn") return reject("invalid_unit", `deps: ${id} is withdrawn, so it never merges`);
  }
  return null;
}

/** J3 rejects a head that touches a protected path, so naming that one file here asks for a change no judge accepts. */
function allowedProblem(proposal: ProposalRequest, config: DeskConfig): Rejection | null {
  const globs = [...protectedBy(proposal, config), ...(proposal.red_test === null ? [] : [proposal.red_test.path])];
  // A glob can also reach files that are not protected: J3 decides on each one.
  const named = proposal.allowed_paths.filter((path) => !/[*?[\]{}]/.test(path));
  const hit = named.find((path) => isProtected(path, globs));
  return hit === undefined ? null : reject("invalid_unit", `allowed_paths: ${shown(hit)} is protected, so J3 rejects any change to it`);
}

async function cheapProblem(proposal: ProposalRequest, deps: IntakeDeps): Promise<Rejection | null> {
  return (
    configProblem(proposal, deps.config) ??
    allowedProblem(proposal, deps.config) ??
    queueProblem(proposal, deps) ??
    depsProblem(proposal, deps) ??
    (await parentProblem(proposal, deps.git)) ??
    (await diffProblem(proposal, deps.git, deps.config)) ??
    (await baseChecksProblem(proposal, deps.checks, deps.config))
  );
}

/**
 * `signal` is the time budget (`budget.ts`): once it fires, intake throws IntakeTimeout at once,
 * having stored nothing, and the run in flight gets the abort. With none, intake has no budget.
 * `deadline` is the same budget's end (epoch ms) for the store: a commit past it does not happen.
 */
export async function intake(
  input: unknown,
  deps: IntakeDeps,
  signal: AbortSignal = new AbortController().signal,
  deadline?: number,
): Promise<IntakeResult> {
  const parsed = ProposalRequestSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return reject("schema", issue === undefined ? "invalid" : `${issue.path.map(String).join(".")}: ${issue.code}`);
  }
  const proposal = parsed.data;
  const problem = await within(cheapProblem(proposal, deps), signal);
  if (problem !== null) return problem;
  // A chore has no red test (RELE-82): nothing runs, a person reads its criteria when publishing.
  const red = proposal.red_test === null ? null : await redEvidence(proposal, deps.runner, deps.config, signal);
  if (red !== null && "accepted" in red) return red;
  // The store counts again inside its transaction: two proposals racing past queueProblem stop here.
  const stored = deps.store.propose(draftOf(proposal, deps.config, red), deps.config.max_pending_proposals, deadline);
  if ("error" in stored) {
    return stored.error === "queue_full"
      ? reject("queue_full", QUEUE_FULL)
      : reject("invalid_unit", stored.detail);
  }
  const { unit, approvedHash } = stored;
  return { accepted: true, response: { id: unit.id, state: "proposed", checks: unit.acceptance.checks }, unit, approvedHash };
}
