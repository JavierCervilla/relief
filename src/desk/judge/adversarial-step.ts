/**
 * J6, the adversarial pass (design doc RELE-4 §4, RELE-13): our `qa-adversario` attacks the head
 * that passed J1-J5 and delivers its repros on a `repro_commit` whose only parent is `head_sha`. The
 * desk trusts none of it: its runner re-runs every repro 3 times on `repro_commit` and 3 times on the
 * base, the merge base of `repro_commit` and the default branch with the repro files copied onto it
 * (RELE-53, `runs.ts`), and only what reproduces counts (`repro-or-drop`).
 * - Each repro is read on its own file: a load error of another file does not touch it (H1).
 * - A repro reproduces cleanly when, in all 3 head runs, its file loaded and its cases were found
 *   and all `failed`; it is red but not cleanly when every head run either failed it or could not
 *   load its file. It is green on the base when it passed in all 3 base runs, its file loaded.
 * - A ratchet repro (it broke an earlier submission of the unit) that reproduces cleanly is a break.
 *   One whose file does not load in a head run, or that a head run does not carry, cannot be read: FAULT
 *   no_test_report, as J4 does with the red test (the ratchet is the unit's acceptance, and it has no
 *   row of this submission to hold a dispute).
 * - A new repro that reproduces cleanly and is green on the base is a break. One that reproduces
 *   with the base not green, or is red on the head without loading cleanly, is `disputed` (a person
 *   decides: the plan's rule, only base green + head red rejects on its own). Anything else is dropped.
 * - Any break is REJECTED adversarial_break; else a ratchet that cannot be read is FAULT; else any
 *   dispute keeps J6 pending, with no deadline; else J6 passes and the submission is ACCEPTED.
 * - A disputed repro keeps the runs J6 read (RELE-30), for the person who decides it. Once they do,
 *   the next pass reads only the repros still `pending`: one they sustained (`kept`) is a break
 *   whatever its runs say, also when they leave no report, and one they dismissed counts no more.
 * - The ratchet is the one the delivery was checked against (`p.kept`, the store's snapshot): a
 *   repro kept after the delivery binds later deliveries, never this one (RELE-30).
 * The class the adversary declares is kept and shown, never read here: no verdict comes from a
 * model's label.
 */

import { reproBranch, type Judgement, type PendingAdversarial, type ReproDecision } from "../store/desk-store.js";
import { accepted, movedHead, rejected, type JudgeDeps } from "./judge.js";
import { fault, type Fault } from "./red.js";
import { runsOf, says, type Repro, type RunSays } from "./repro-reading.js";
import type { ReproReport, ReproRun } from "./repro-report.js";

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

/** How the 3 runs of one side read a repro. */
function side(runs: readonly ReproRun[], r: Repro) {
  const all = runs.map((run) => says(run, r));
  return {
    clean: (status: RunSays) => all.every((s) => s === status),
    redOrUnloaded: all.every((s) => s === "failed" || s === "load") && all.includes("load"),
    /** A run did not load its file or does not carry its cases: the repro was not read in full. */
    unread: all.some((s) => s === "load" || s === "absent"),
    /** A run skipped the repro, which proves nothing about the head. */
    skipped: all.includes("skipped"),
  };
}

function statusOf(report: ReproReport, r: Repro): ReproDecision["status"] {
  const head = side(report.head_runs, r);
  if (head.clean("failed")) return side(report.base_runs, r).clean("passed") ? "kept" : "disputed";
  return head.redOrUnloaded ? "disputed" : "dropped";
}

/** J6's decision on a new repro; a disputed one carries its runs, for the person who decides it. */
function decideNew(report: ReproReport, r: Repro & { id: string }): ReproDecision {
  const status = statusOf(report, r);
  return status === "disputed" ? { id: r.id, status, runs: runsOf(report, r) } : { id: r.id, status };
}

function brokenBy(p: PendingAdversarial, paths: readonly string[]): Judgement {
  const detail = `adversarial break: fetch ${reproBranch(p.id)}: ${paths.join(", ")}`.slice(0, MAX_DETAIL);
  return rejected(BEFORE_J6, "J6", { reason: "adversarial_break", detail });
}

function decide(report: ReproReport, p: PendingAdversarial, delivery: Delivery): AdversarialDecision {
  const fresh = delivery.repros.filter((r) => r.status === "pending");
  const repros = fresh.map((r) => decideNew(report, r));
  const keptNew = fresh.filter((_, i) => repros[i]?.status === "kept").map((r) => r.path);
  // A repro of this delivery still waiting for J6 and already kept: a person sustained it (RELE-30).
  const sustained = delivery.repros.filter((r) => r.status === "kept").map((r) => r.path);
  const ratchet = p.kept;
  const fromRatchet = ratchet.filter((k) => side(report.head_runs, k).clean("failed")).map((k) => k.path);
  const broken = [...fromRatchet, ...sustained, ...keptNew];
  if (broken.length > 0) return record(brokenBy(p, broken), repros);
  const unread = ratchet.find((k) => {
    const head = side(report.head_runs, k);
    return head.unread || head.skipped;
  });
  if (unread !== undefined) {
    return { ...faultAt(fault("no_test_report", `a ratchet repro did not load or did not run on the head: ${unread.path}`)), repros };
  }
  if (repros.some((r) => r.status === "disputed")) {
    return record({ verdict: null, reason: null, steps: [...passedBefore(), { step: "J6", status: "pending", detail: DISPUTED }] }, repros);
  }
  return record(accepted([...passedBefore(), { step: "J6", status: "pass" }]), repros);
}

/** The repros J6 reads, each once: the delivery's still pending and the unit's ratchet. */
function toRun(p: PendingAdversarial, delivery: Delivery): Repro[] {
  const all = [...delivery.repros.filter((r) => r.status === "pending"), ...p.kept];
  const seen = new Set<string>();
  return all
    .map(({ path, test_id }) => ({ path, test_id }))
    .filter((r) => {
      const key = `${r.path}\0${r.test_id}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
}

async function rerun(p: PendingAdversarial, delivery: Delivery, commit: string, deps: JudgeDeps): Promise<AdversarialDecision | null> {
  const branch = await deps.checks.baseBranch(p.unit.repo);
  const base = await deps.git.mergeBase(commit, branch);
  if (base === null || !(await mainSideBase(base, p, deps))) {
    return faultAt(fault("no_test_report", "repro_commit has no base on the default branch to run the repros on"));
  }
  // J6 never runs on a chore (RELE-82): its ACCEPTED is written at J5.
  if (p.unit.red_test === null) throw new Error("a chore has no J6");
  const files = [...new Set([...delivery.repros, ...p.kept].map((r) => r.path))];
  const request = { repo: p.unit.repo, command: p.unit.red_test.cmd, repro_commit: commit, base_sha: base, repros: toRun(p, delivery), files };
  const evidence = await deps.runs.repros(request);
  if (evidence === "running") return null;
  if ("lost" in evidence) return faultAt(fault("runner_lost", evidence.lost));
  if (evidence.report === null) return faultAt(fault("no_test_report", "the repros' runs left no valid report"));
  return decide(evidence.report, p, delivery);
}

/**
 * The base the repros ran against is the default-branch side of the head: an ancestor of the head that
 * descends from the unit's `base_sha` and holds none of the unit's own commits (not `unit_commit`,
 * so none of the agent's either). The merge base of `repro_commit` and the default branch is one; a
 * default branch that already holds the unit's commits gives none, and any other base (the head's
 * own parent, say) would make the comparison mean nothing.
 */
async function mainSideBase(base: string, p: PendingAdversarial, deps: JudgeDeps): Promise<boolean> {
  const [toHead, fromUnitBase, hasUnit] = await Promise.all([
    deps.git.isAncestor(base, p.head_sha),
    deps.git.isAncestor(p.unit.base_sha, base),
    deps.git.isAncestor(p.unit.unit_commit, base),
  ]);
  return toHead === true && fromUnitBase === true && hasUnit === false;
}

/** `fault`, unless a person sustained a repro of the delivery: that is a break with no runs to read (RELE-30). */
function unlessSustained(p: PendingAdversarial, fault: Judgement): Judgement {
  const held = p.delivery?.repros.filter((r) => r.status === "kept") ?? [];
  return held.length === 0 ? fault : brokenBy(p, held.map((r) => r.path));
}

/**
 * One pass of J6 on a submission whose J5 passed: what to record, or null while it waits (for the
 * delivery, for the runs, or for a person). First the forge, as in J4-J5 (I8). The ports throw when they
 * cannot be reached; the caller keeps the submission as it is.
 */
export async function adversarialStep(p: PendingAdversarial, deps: JudgeDeps): Promise<AdversarialDecision | null> {
  const moved = await movedHead(p, deps.forge);
  if (moved !== null) return record(moved);
  const delivery = p.delivery;
  if (delivery === null) return null;
  if (delivery.repro_commit === null) return record(accepted([...passedBefore(), { step: "J6", status: "pass" }]));
  if (delivery.repros.some((r) => r.status === "disputed")) return null;
  const decision = await rerun(p, delivery, delivery.repro_commit, deps);
  if (decision?.judgement.verdict !== "FAULT") return decision;
  return { ...decision, judgement: unlessSustained(p, decision.judgement) };
}

/** J6 did not finish in the desk's time: FAULT runner_lost on J6, never the agent's; a sustained repro is still a break. */
export function adversaryLost(p: PendingAdversarial): Judgement {
  const why = p.delivery === null ? "the adversarial pass did not deliver in time" : "the repros' runs did not finish before the judge's deadline";
  return unlessSustained(p, rejected(BEFORE_J6, "J6", fault("runner_lost", why)));
}
