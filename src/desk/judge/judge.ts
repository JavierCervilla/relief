/**
 * The judge, rungs J1-J3 (design doc RELE-4 §4): a pipeline in order, all on the one `head_sha` of
 * the submission (I8), where the first red rung decides (`REJECTED` with its reason) and the rungs
 * after it are `skipped`. When J1-J3 pass, J4-J6 (red test, checks, adversarial pass: RELE-12,
 * RELE-13) stay `pending` and the submission keeps judging, with no verdict.
 *
 * FAULT vs REJECTED: none of the contract's FAULT reasons (base_red, runner_lost, job_cancelled,
 * no_test_report, red_not_reproducible) fits a failure of J1-J3's own machinery, so a forge that
 * cannot be reached, a commit the desk's clone does not have or a unit of a repo this desk has no
 * clone of THROW: the caller answers `500 internal_error`, nothing is recorded, and the submission
 * stays judging until the same request is repeated.
 */

import type { DeskConfig } from "../config.js";
import type { ForgePort, GitPort } from "../ports.js";
import type { Judgement, SubmissionCase, SubmissionResponse } from "../store/desk-store.js";
import type { Unit } from "../unit.js";
import { leaseStep } from "./lease-step.js";
import type { Red } from "./red.js";
import { scopeStep } from "./scope-step.js";

export interface JudgeDeps {
  /** `desk.config.json` of the one repo this desk judges, whose clone `git` reads. */
  config: DeskConfig;
  git: GitPort;
  forge: ForgePort;
}

type Step = SubmissionResponse["steps"][number];
type StepName = Step["step"];

const LATER: readonly StepName[] = ["J4", "J5", "J6"];

function rejected(passed: readonly StepName[], failed: StepName, red: Red): Judgement {
  const order: readonly StepName[] = ["J1", "J2", "J3", ...LATER];
  const after = order.slice(order.indexOf(failed) + 1);
  const steps: Step[] = [
    ...passed.map((step): Step => ({ step, status: "pass" })),
    { step: failed, status: "fail", detail: red.detail },
    ...after.map((step): Step => ({ step, status: "skipped" })),
  ];
  return { verdict: "REJECTED", reason: red.reason, steps };
}

/** J2: `unit_commit` is an ancestor of `head_sha` (merged, never rebased away). */
async function descendantStep(unit: Unit, headSha: string, git: GitPort): Promise<Red | null> {
  const ancestor = await git.isAncestor(unit.unit_commit, headSha);
  if (ancestor === null) throw new Error("the desk's clone lacks unit_commit or head_sha");
  return ancestor ? null : { reason: "not_descendant", detail: "unit_commit is not an ancestor of head_sha" };
}

export async function judge(c: SubmissionCase, deps: JudgeDeps): Promise<Judgement> {
  const lease = await leaseStep(c, deps.forge);
  if ("reason" in lease) return rejected([], "J1", lease);
  if (lease.repo.toLowerCase() !== deps.config.repo.toLowerCase()) throw new Error("no clone of the unit's repo");
  const descent = await descendantStep(lease, c.head_sha, deps.git);
  if (descent !== null) return rejected(["J1"], "J2", descent);
  const scope = await scopeStep(lease, c.head_sha, deps.git, deps.config);
  if (scope !== null) return rejected(["J1", "J2"], "J3", scope);
  const passed: Step[] = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" }));
  return { verdict: null, reason: null, steps: [...passed, ...LATER.map((step): Step => ({ step, status: "pending" }))] };
}
