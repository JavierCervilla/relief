/**
 * J6, the adversarial pass (design doc RELE-4 §4, RELE-13): our `qa-adversario` attacks the head
 * that passed J1-J5 and delivers its repros on a `repro_commit` whose only parent is `head_sha`. The
 * desk trusts none of it: the `relevo-repro` check run on `repro_commit` re-runs every repro 3 times
 * on the head and 3 times on the base, and only what reproduces counts (`repro-or-drop`).
 * - A repro reproduces when it failed in all 3 head runs (no load error, its cases found, all
 *   `failed`); it is green on the base when it passed in all 3 base runs the same way.
 * - A ratchet repro (it broke an earlier submission of the unit) that reproduces is a break. A new
 *   one that reproduces and is green on the base is a break; reproducing with the base not green is
 *   `disputed` (a person decides); not reproducing is dropped.
 * - Any break is REJECTED adversarial_break; else any dispute keeps J6 pending, with no deadline;
 *   else J6 passes and the submission is ACCEPTED.
 * The class the adversary declares is kept and shown, never read here: no verdict comes from a
 * model's label.
 */

import { casePath } from "../ports.js";
import { reproBranch, type Judgement, type PendingAdversarial, type ReproDecision } from "../store/desk-store.js";
import { accepted, movedHead, rejected, type JudgeDeps } from "./judge.js";
import { fault, type Fault } from "./red.js";
import { CANCELLED, WAITING } from "./red-step.js";
import type { ReportRun } from "./report.js";
import { parseReproReport, type ReproReport } from "./repro-report.js";

/** The check run J6 reads on `repro_commit`. A constant, as `JUDGE_CHECK`: the desk's job, not the repo's. */
export const REPRO_CHECK = "relevo-repro";
export const DISPUTED = "disputed: waiting for a person";
/** The detail of a step travels in `untrustedLine(600)`. */
const MAX_DETAIL = 600;

/** What to record: a verdict, or a new dispute (no verdict), with the decision on each new repro. */
export interface AdversarialDecision {
  judgement: Judgement;
  repros: ReproDecision[];
}

type Delivery = NonNullable<PendingAdversarial["delivery"]>;

const BEFORE_J6 = ["J1", "J2", "J3", "J4", "J5"] as const;
const passedBefore = (): Judgement["steps"] => BEFORE_J6.map((step) => ({ step, status: "pass" }));
const record = (judgement: Judgement, repros: ReproDecision[] = []): AdversarialDecision => ({ judgement, repros });
const faultAt = (f: Fault): AdversarialDecision => record(rejected(BEFORE_J6, "J6", f));

/** Every one of `runs` saw the case, loaded, and found it `status`. */
function allRuns(runs: readonly ReportRun[], path: string, testId: string, status: "failed" | "passed"): boolean {
  return runs.every((run) => {
    const cases = run.cases.filter((c) => c.file === path && casePath(c) === testId);
    return !run.load_error && cases.length > 0 && cases.every((c) => c.status === status);
  });
}

function decide(report: ReproReport, p: PendingAdversarial, delivery: Delivery): AdversarialDecision {
  const reproduces = (r: { path: string; test_id: string }) => allRuns(report.head_runs, r.path, r.test_id, "failed");
  const baseGreen = (r: { path: string; test_id: string }) => allRuns(report.base_runs, r.path, r.test_id, "passed");
  const repros = delivery.repros.map((r): ReproDecision => {
    if (!reproduces(r)) return { id: r.id, status: "dropped" };
    return { id: r.id, status: baseGreen(r) ? "kept" : "disputed" };
  });
  const keptNew = delivery.repros.filter((_, i) => repros[i]?.status === "kept").map((r) => r.path);
  const broken = [...p.kept.filter(reproduces).map((k) => k.path), ...keptNew];
  if (broken.length > 0) {
    const detail = `adversarial break: fetch ${reproBranch(p.id)}: ${broken.join(", ")}`.slice(0, MAX_DETAIL);
    return record(rejected(BEFORE_J6, "J6", { reason: "adversarial_break", detail }), repros);
  }
  if (repros.some((r) => r.status === "disputed")) {
    return record({ verdict: null, reason: null, steps: [...passedBefore(), { step: "J6", status: "pending", detail: DISPUTED }] }, repros);
  }
  return record(accepted([...passedBefore(), { step: "J6", status: "pass" }]), repros);
}

async function rerun(p: PendingAdversarial, delivery: Delivery, commit: string, deps: JudgeDeps): Promise<AdversarialDecision | null> {
  const conclusion = (await deps.checks.conclusions(p.unit.repo, commit, [REPRO_CHECK]))[REPRO_CHECK] ?? null;
  if (WAITING.has(conclusion)) return null;
  if (CANCELLED.has(conclusion)) return faultAt(fault("job_cancelled", `the ${REPRO_CHECK} run was cancelled`));
  const report = parseReproReport(await deps.checks.reproReport(p.unit.repo, commit), commit);
  // The base the repros ran against must be the head's own history, or the comparison means nothing.
  if (report === null || (await deps.git.isAncestor(report.base_sha, p.head_sha)) !== true) {
    return faultAt(fault("no_test_report", `no valid ${REPRO_CHECK} report for repro_commit`));
  }
  return decide(report, p, delivery);
}

/**
 * One pass of J6 on a submission whose J5 passed: what to record, or null while it waits (for the
 * delivery, for CI, or for a person). First the forge, as in J4-J5 (I8). The ports throw when they
 * cannot be reached; the caller keeps the submission as it is.
 */
export async function adversarialStep(p: PendingAdversarial, deps: JudgeDeps): Promise<AdversarialDecision | null> {
  const moved = await movedHead(p, deps.forge);
  if (moved !== null) return record(moved);
  const delivery = p.delivery;
  if (delivery === null) return null;
  if (delivery.repro_commit === null) return record(accepted([...passedBefore(), { step: "J6", status: "pass" }]));
  if (delivery.repros.some((r) => r.status === "disputed")) return null;
  return rerun(p, delivery, delivery.repro_commit, deps);
}

/** J6 did not finish in the desk's time: FAULT runner_lost on J6, never the agent's. */
export function adversaryLost(p: PendingAdversarial): Judgement {
  const why = p.delivery === null ? "the adversarial pass did not deliver in time" : "CI did not report on the repros before the judge's deadline";
  return rejected(BEFORE_J6, "J6", fault("runner_lost", why));
}

/** A repro of the submission waits for a person: J6 has no deadline then. */
export const disputed = (p: PendingAdversarial): boolean => p.delivery?.repros.some((r) => r.status === "disputed") ?? false;
