/**
 * J6, the adversarial pass (design doc RELE-4 §4, RELE-13): our `qa-adversario` attacks the head
 * that passed J1-J5 and delivers its repros on a `repro_commit` whose only parent is `head_sha`. The
 * desk trusts none of it: the `relevo-repro` check run on `repro_commit` re-runs every repro 3 times
 * on the head and 3 times on the base, and only what reproduces counts (`repro-or-drop`).
 * - Each repro is read on its own file: a load error of another file does not touch it (H1).
 * - A repro reproduces cleanly when, in all 3 head runs, its file loaded and its cases were found
 *   and all `failed`; it is red but not cleanly when every head run either failed it or could not
 *   load its file. It is green on the base when it passed in all 3 base runs, its file loaded.
 * - A ratchet repro (it broke an earlier submission of the unit) that reproduces cleanly is a break.
 *   One whose file does not load on the head, or that no head run carries, cannot be read: FAULT
 *   no_test_report, as J4 does with the red test (the ratchet is the unit's acceptance, and it has no
 *   row of this submission to hold a dispute).
 * - A new repro that reproduces cleanly and is green on the base is a break. One that reproduces
 *   with the base not green, or is red on the head without loading cleanly, is `disputed` (a person
 *   decides: the plan's rule, only base green + head red rejects on its own). Anything else is dropped.
 * - Any break is REJECTED adversarial_break; else a ratchet that cannot be read is FAULT; else any
 *   dispute keeps J6 pending, with no deadline; else J6 passes and the submission is ACCEPTED.
 * The class the adversary declares is kept and shown, never read here: no verdict comes from a
 * model's label.
 */

import { casePath } from "../ports.js";
import { reproBranch, type Judgement, type PendingAdversarial, type ReproDecision } from "../store/desk-store.js";
import { accepted, movedHead, rejected, type JudgeDeps } from "./judge.js";
import { fault, type Fault } from "./red.js";
import { CANCELLED, WAITING } from "./red-step.js";
import { parseReproReport, type ReproReport, type ReproRun } from "./repro-report.js";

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

interface Repro {
  path: string;
  test_id: string;
}

/** What one run says of one repro: its file did not load, its cases are missing, or how they ended. */
type RunSays = "load" | "absent" | "failed" | "passed" | "mixed";

function says(run: ReproRun, r: Repro): RunSays {
  if (run.load_errors.includes(r.path)) return "load";
  const cases = run.cases.filter((c) => c.file === r.path && casePath(c) === r.test_id);
  if (cases.length === 0) return "absent";
  if (cases.every((c) => c.status === "failed")) return "failed";
  return cases.every((c) => c.status === "passed") ? "passed" : "mixed";
}

/** How the 3 runs of one side read a repro. */
function side(runs: readonly ReproRun[], r: Repro) {
  const all = runs.map((run) => says(run, r));
  return {
    clean: (status: RunSays) => all.every((s) => s === status),
    redOrUnloaded: all.every((s) => s === "failed" || s === "load") && all.includes("load"),
    unloaded: all.includes("load"),
  };
}

function decideNew(report: ReproReport, r: Repro): ReproDecision["status"] {
  const head = side(report.head_runs, r);
  if (head.clean("failed")) return side(report.base_runs, r).clean("passed") ? "kept" : "disputed";
  return head.redOrUnloaded ? "disputed" : "dropped";
}

function decide(report: ReproReport, p: PendingAdversarial, delivery: Delivery): AdversarialDecision {
  const repros = delivery.repros.map((r): ReproDecision => ({ id: r.id, status: decideNew(report, r) }));
  const keptNew = delivery.repros.filter((_, i) => repros[i]?.status === "kept").map((r) => r.path);
  const broken = [...p.kept.filter((k) => side(report.head_runs, k).clean("failed")).map((k) => k.path), ...keptNew];
  if (broken.length > 0) {
    const detail = `adversarial break: fetch ${reproBranch(p.id)}: ${broken.join(", ")}`.slice(0, MAX_DETAIL);
    return record(rejected(BEFORE_J6, "J6", { reason: "adversarial_break", detail }), repros);
  }
  const unread = p.kept.find((k) => side(report.head_runs, k).unloaded || side(report.head_runs, k).clean("absent"));
  if (unread !== undefined) {
    return { ...faultAt(fault("no_test_report", `a ratchet repro did not load or did not run on the head: ${unread.path}`)), repros };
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
  if (report === null || !(await mainSideBase(report.base_sha, p, deps))) {
    return faultAt(fault("no_test_report", `no valid ${REPRO_CHECK} report for repro_commit`));
  }
  return decide(report, p, delivery);
}

/**
 * The base the repros ran against is the main side of the head: an ancestor of the head that
 * descends from the unit's `base_sha` and holds none of the unit's own commits (not `unit_commit`,
 * so none of the agent's either). That is the merge base of `repro_commit` and `main` the workflow
 * runs on; any other base (the head's own parent, say) would make the comparison mean nothing.
 */
async function mainSideBase(base: string, p: PendingAdversarial, deps: JudgeDeps): Promise<boolean> {
  const [toHead, fromUnitBase, hasUnit] = await Promise.all([
    deps.git.isAncestor(base, p.head_sha),
    deps.git.isAncestor(p.unit.base_sha, base),
    deps.git.isAncestor(p.unit.unit_commit, base),
  ]);
  return toHead === true && fromUnitBase === true && hasUnit === false;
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
