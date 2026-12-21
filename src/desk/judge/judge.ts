/**
 * The judge (design doc RELE-4 §4): a pipeline in order, all on the one `head_sha` of the
 * submission (I8), where the first red rung decides (`REJECTED` or `FAULT` with its reason) and the
 * rungs after it are `skipped`. J1-J3 run at submit (`judge`); when they pass, J4-J6 stay `pending`
 * and the poller (`tick.ts`) runs J4-J5 on each pass (`judgeLater`), then J6 (`adversarial-step.ts`,
 * RELE-13), the only rung that can end in ACCEPTED (`accepted`).
 *
 * FAULT vs REJECTED: none of the contract's FAULT reasons (base_red, runner_lost, job_cancelled,
 * no_test_report, red_not_reproducible) fits a failure of J1-J3's own machinery, so a forge that
 * cannot be reached, a commit the desk's clone does not have or a unit of a repo this desk has no
 * clone of THROW: the caller answers `500 internal_error`, nothing is recorded, and the submission
 * stays judging until the same request is repeated.
 */

import type { DeskConfig } from "../config.js";
import type { ChecksPort, ForgePort, GitPort, MergePort } from "../ports.js";
import type { Judgement, PendingVerdict, SubmissionCase, SubmissionResponse } from "../store/desk-store.js";
import { CHORE_SKIPS } from "../protocol.js";
import { isChore, type Unit } from "../unit.js";
import { checksStep } from "./checks-step.js";
import { leaseStep } from "./lease-step.js";
import { fault, type Fault, type LaterOutcome, type Red } from "./red.js";
import { redStep } from "./red-step.js";
import type { JudgeRunsPort } from "./runs.js";
import { scopeStep } from "./scope-step.js";

export interface JudgeDeps {
  /** `desk.config.json` of the one repo this desk judges, whose clone `git` reads. */
  config: DeskConfig;
  git: GitPort;
  forge: ForgePort;
  /** J5: check runs, always read on the submission's head_sha. */
  checks: ChecksPort;
  /** J4 and J6: the red test's and the repros' runs on the desk's runner (RELE-53). */
  runs: JudgeRunsPort;
  /** The desk's merge of an ACCEPTED submission, used only for the kinds `config.auto_merge` turns on (RELE-63, RELE-73). */
  merger?: MergePort;
  /** Moves an `accepted` unit to `merged` once its pull request is merged, by the desk or a person. */
  mergeWatch?: MergeWatchPort;
}

/** Whether a pull request is merged, whoever merged it: the desk, or a person (the unit's `merged`). */
export interface MergeWatchPort {
  /**
   * The merge commit when the pull request at `url` is merged into the repo's default branch at
   * `headSha`, else null. Throws when the forge cannot be reached: the next pass asks again.
   */
  mergedAt(url: string, headSha: string): Promise<string | null>;
}

type Step = SubmissionResponse["steps"][number];
type StepName = Step["step"];

const LATER: readonly StepName[] = ["J4", "J5", "J6"];

const ORDER: readonly StepName[] = ["J1", "J2", "J3", ...LATER];
const EARLY: readonly StepName[] = ["J1", "J2", "J3"];

export function rejected(passed: readonly StepName[], failed: StepName, red: Red | Fault): Judgement {
  const after = ORDER.slice(ORDER.indexOf(failed) + 1);
  const steps: Step[] = [
    ...passed.map((step): Step => ({ step, status: "pass" })),
    { step: failed, status: "fail", detail: red.detail },
    ...after.map((step): Step => ({ step, status: "skipped" })),
  ];
  if ("fault" in red) return { verdict: "FAULT", reason: red.fault, steps };
  return { verdict: "REJECTED", reason: red.reason, steps };
}

/** J2: `unit_commit` is an ancestor of `head_sha` (merged, never rebased away). */
async function descendantStep(unit: Unit, headSha: string, git: GitPort): Promise<Red | null> {
  const ancestor = await git.isAncestor(unit.unit_commit, headSha);
  if (ancestor === null) throw new Error("the desk's clone lacks unit_commit or head_sha");
  return ancestor ? null : { reason: "not_descendant", detail: "unit_commit is not an ancestor of head_sha" };
}

const skipped: readonly StepName[] = CHORE_SKIPS;

/**
 * A chore's steps (RELE-82): J4 and J6 `not_applicable`, whatever the pipeline wrote on them, so
 * no reader takes a skipped rung for one that ran. Any other unit's steps are left as they are.
 */
export function laneOf(unit: Pick<Unit, "kind">, j: Judgement): Judgement {
  if (!isChore(unit)) return j;
  const steps = j.steps.map((s): Step => (skipped.includes(s.step) ? { step: s.step, status: "not_applicable" } : s));
  return { ...j, steps };
}

export async function judge(c: SubmissionCase, deps: JudgeDeps): Promise<Judgement> {
  const judgement = await judgeEarly(c, deps);
  return c.unit === null ? judgement : laneOf(c.unit, judgement);
}

async function judgeEarly(c: SubmissionCase, deps: JudgeDeps): Promise<Judgement> {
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

/** J1-J3 passed and J4 onwards `pending` from `from` on: the submission keeps judging, no verdict. */
function judging(from: StepName): Judgement {
  const at = ORDER.indexOf(from);
  const steps = ORDER.map((step, i): Step => ({ step, status: i < at ? "pass" : "pending" }));
  return { verdict: null, reason: null, steps };
}

/** I8: the pull request still points at the submitted head, or the judge stops at J1. */
export const HEAD_MOVED = "the pull request's head changed during judging: submit the new one";

/** I8, asked of the forge again on every later pass: lease_invalid at J1 when the head moved. */
export async function movedHead(p: { pr_url: string; head_sha: string }, forge: ForgePort): Promise<Judgement | null> {
  const pr = await forge.pullRequest(p.pr_url);
  if (pr?.headSha === p.head_sha) return null;
  return rejected([], "J1", { reason: "lease_invalid", detail: pr === null ? "no such pull request" : HEAD_MOVED });
}

/**
 * The only ACCEPTED: J1-J6 all `pass`, in order, or for a chore (RELE-82, `unit` given) J4 and J6
 * `not_applicable` and the rest `pass`. Anything else throws, so no caller can build an ACCEPTED
 * around a rung that did not pass.
 */
export function accepted(steps: readonly Step[], unit?: Pick<Unit, "kind">): Judgement {
  const chore = unit !== undefined && isChore(unit);
  const held = (s: Step): boolean => s.status === "pass" || (chore && skipped.includes(s.step) && s.status === "not_applicable");
  const ok = steps.length === ORDER.length && steps.every((s, i) => s.step === ORDER[i] && held(s));
  if (!ok) throw new Error("ACCEPTED needs J1-J6 passed");
  return { verdict: "ACCEPTED", reason: null, steps: [...steps] };
}

/**
 * One pass of J4-J5 on a submission whose J1-J3 are recorded, in order, all on its `head_sha` (I8):
 * the first red or FAULT decides, a `pending` stops the pass. First the forge is asked again: a pull
 * request whose head moved since the submission is lease_invalid at J1. J4-J5 green is not
 * ACCEPTED: J6 (RELE-13) stays pending and the submission keeps judging. The ports throw when they
 * cannot be reached; the caller keeps the submission as it is.
 */
export async function judgeLater(p: PendingVerdict, deps: JudgeDeps): Promise<Judgement> {
  const later = await judgeLaterSteps(p, deps);
  // A chore has no J6 (RELE-82): J5 green is its ACCEPTED.
  if (isChore(p.unit) && later.verdict === null && !waiting(later)) return accepted(laneOf(p.unit, later).steps, p.unit);
  return laneOf(p.unit, later);
}

async function judgeLaterSteps(p: PendingVerdict, deps: JudgeDeps): Promise<Judgement> {
  const moved = await movedHead(p, deps.forge);
  if (moved !== null) return moved;
  const steps: Array<[StepName, () => Promise<LaterOutcome>]> = [
    ["J4", () => (isChore(p.unit) ? Promise.resolve("pass") : redStep(p.unit, p.head_sha, deps.runs))],
    ["J5", () => checksStep(p.unit, p.head_sha, deps.checks)],
  ];
  const passed: StepName[] = [...EARLY];
  for (const [step, run] of steps) {
    const outcome = await run();
    if (outcome === "pending") return judging(step);
    if (outcome !== "pass") return rejected(passed, step, outcome);
    passed.push(step);
  }
  return judging("J6");
}

/** Whether J4 or J5 still waits: the judgement of a pass that decided nothing. */
export const waiting = (j: Judgement): boolean =>
  j.steps.some((s) => (s.step === "J4" || s.step === "J5") && s.status === "pending");

/**
 * The deadline passed with J4 or J5 still waiting, or with the ports not answering (`null`): FAULT
 * runner_lost on the first rung that waits (J4 when nothing answered).
 */
export function runnerLost(j: Judgement | null, unit?: Pick<Unit, "kind">): Judgement {
  const lane = unit ?? { kind: "fix" };
  const first = isChore(lane) ? "J5" : "J4";
  const step = j?.steps.find((s) => (s.step === "J4" || s.step === "J5") && s.status === "pending")?.step ?? first;
  const passed = ORDER.slice(0, ORDER.indexOf(step));
  const why = step === "J4" ? "the red test's runs did not finish before the judge's deadline" : "CI did not report on head_sha before the judge's deadline";
  return laneOf(lane, rejected(passed, step, fault("runner_lost", why)));
}
