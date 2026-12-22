/**
 * The judge's poller (RELE-12): every pass reads the submissions whose J1-J3 passed and whose J4-J5
 * have not decided, runs J4-J5 on each (`judgeLater`, awaiting the forge and CI outside any store
 * transaction) and records what decided. A port that throws on one submission leaves that one as it
 * is until the next pass, and the others go on. Past `JUDGE_DEADLINE_MS` from J1-J3, a submission
 * whose J4 or J5 still waits (or whose ports do not answer) is FAULT runner_lost, so no unit waits
 * for CI for ever. A second round runs J6 (`adversarial-step.ts`, RELE-13) on every submission
 * whose J5 passed, the same way: past `ADVERSARY_DELIVERY_MS` from J4-J5 green with no delivery, or
 * past `ADVERSARY_DEADLINE_MS` with CI still waiting, it is FAULT runner_lost; a dispute has no
 * deadline (a person decides). A third round (RELE-63), only with `auto_merge` on and a merge port,
 * tries each queued merge at the head the judge accepted and records what the forge did; a forge that
 * throws or does not answer leaves it queued for the next pass. A last round, with a merge watch
 * wired, asks for each `accepted` unit whether its pull request is merged, by the desk or a person,
 * and records the unit `merged` once it is; a watch that throws leaves it for the next pass.
 *
 * No webhook: a pass every `JUDGE_EVERY_MS`, started by the server only when it has a judge.
 */

import { createHash } from "node:crypto";

import { autoMergesAny, autoMergesKind, type DeskConfig } from "../config.js";
import type { MergePort } from "../ports.js";
import { ADVERSARY_DELIVERY_MS, readingOf, type DeskStore, type Judgement, type PendingAdversarial, type PendingVerdict } from "../store/desk-store.js";
import type { AcceptedUnit, PendingMerge } from "../store/merge-ops.js";
import { adversarialStep, adversaryLost, type AdversarialDecision } from "./adversarial-step.js";
import { atDeadline } from "./checks-step.js";
import { judgeLater, runnerLost, waiting, type JudgeDeps, type MergeWatchPort } from "./judge.js";

/** How long J4-J5 may wait for CI, counted from when J1-J3 were recorded. */
export const JUDGE_DEADLINE_MS = 60 * 60_000;
/** How long J6 may wait for CI on a delivery, counted from J4-J5 green. */
export const ADVERSARY_DEADLINE_MS = 90 * 60_000;
export const JUDGE_EVERY_MS = 60_000;
/** The most one submission's J4-J5 may wait for the forge and CI in one pass; past it, a throw. */
export const JUDGE_CALL_LIMIT_MS = 30_000;

/** `work`, or a rejection after `ms`: a port that never answers cannot hold the pass for ever. */
function withLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the forge or CI did not answer in time")), ms);
    timer.unref();
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

async function laterOrNull(p: PendingVerdict, deps: JudgeDeps, limitMs: number): Promise<Judgement | null> {
  try {
    return await withLimit(judgeLater(p, deps), limitMs);
  } catch {
    // The forge or CI could not be reached, or not in time: not decided, tried again on the next pass.
    return null;
  }
}

interface Pass {
  store: DeskStore;
  deps: JudgeDeps;
  now: Date;
  limitMs: number;
}

async function judgeOne({ store, deps, now, limitMs }: Pass, p: PendingVerdict): Promise<void> {
  const late = now.getTime() - p.judgedAt >= JUDGE_DEADLINE_MS;
  // Past the deadline, a known red on the head is charged, not lost with main's unfinished run.
  const judgement = await laterOrNull(p, late ? { ...deps, checks: atDeadline(deps.checks) } : deps, limitMs);
  const undecided = judgement === null || waiting(judgement);
  if (undecided && late) store.recordVerdict(p.id, runnerLost(judgement, p.unit));
  else if (judgement !== null && !undecided) store.recordVerdict(p.id, judgement);
}

async function adversarialOrNull(p: PendingAdversarial, deps: JudgeDeps, limitMs: number): Promise<AdversarialDecision | null> {
  try {
    return await withLimit(adversarialStep(p, deps), limitMs);
  } catch {
    // The forge, CI or git could not be reached: not decided, tried again on the next pass.
    return null;
  }
}

/** The merge port, when this desk merges: `auto_merge` on for some kind and a port wired (RELE-63, RELE-73). */
const mergerOf = (deps: JudgeDeps): MergePort | null =>
  deps.config.auto_merge === true ? (deps.merger ?? null) : autoMergesAny(deps.config.auto_merge) ? (deps.merger ?? null) : null;

/** RELE-73: queue this unit's merge only when the port is wired and the policy turns its kind on. */
const queuesMerge = (deps: JudgeDeps, p: PendingAdversarial): boolean =>
  mergerOf(deps) !== null && autoMergesKind(deps.config.auto_merge, p.unit.kind);

/**
 * The policy is read again at merge time (U-relief-0030, J6): a merge queued under an older policy
 * stays queued, for a person, once its unit's kind is off. A unit this pass cannot find (past the
 * accepted units one pass reads) is not merged: a policy object fails closed.
 */
function mergeableNow(store: DeskStore, deps: JudgeDeps): (m: PendingMerge) => boolean {
  const policy = deps.config.auto_merge;
  if (typeof policy === "boolean") return () => true; // mergerOf already decided for every kind
  const units = new Map((store.acceptedUnits?.() ?? []).map((a) => [`${a.prUrl} ${a.headSha}`, a.unitId]));
  return (m) => {
    const id = units.get(`${m.prUrl} ${m.headSha}`);
    const kind = id === undefined ? undefined : store.unit(id)?.kind;
    return kind !== undefined && autoMergesKind(policy, kind);
  };
}

async function adversarialOne({ store, deps, now, limitMs }: Pass, p: PendingAdversarial): Promise<void> {
  const decision = await adversarialOrNull(p, deps, limitMs);
  // Recorded against what this pass read: a dispute decided meanwhile leaves it unwritten (RELE-30).
  if (decision !== null) {
    return store.recordAdversarial(p.id, decision.judgement, decision.repros, readingOf(p), queuesMerge(deps, p));
  }
  const limit = p.delivery === null ? ADVERSARY_DELIVERY_MS : ADVERSARY_DEADLINE_MS;
  // A dispute has no deadline: the store writes nothing over it (recordAdversarial).
  if (now.getTime() - p.j6Since >= limit) store.recordAdversarial(p.id, adversaryLost(p), [], readingOf(p));
}

/** RELE-73: the sha256 of the policy as canonical JSON, keys sorted, kept with each merge it allowed. */
function policyShaOf(policy: DeskConfig["auto_merge"] | undefined): string {
  const canonical = typeof policy !== "object" ? (policy ?? false) : Object.fromEntries(Object.entries(policy).sort(([a], [b]) => a.localeCompare(b)));
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

/**
 * One queued merge: what the forge did is recorded once. A throw (the forge unreachable, rate
 * limited, too slow) records nothing, so the next pass tries again. Not merged is said on stderr:
 * the pull request waits for a person.
 */
async function mergeOne(store: DeskStore, merger: MergePort, limitMs: number, m: PendingMerge, policySha: string): Promise<void> {
  const outcome = await withLimit(merger.merge(m.prUrl, m.headSha, m.baseSha), limitMs);
  store.recordMerge(m.id, outcome, policySha);
  if (!outcome.merged) process.stderr.write(`relevo-desk: ${m.id} not merged (${outcome.reason}); its pull request waits for a person\n`);
}

/** One accepted unit: `merged` once the forge says its pull request is merged at the accepted head. */
async function watchOne(store: DeskStore, watch: MergeWatchPort, limitMs: number, a: AcceptedUnit): Promise<void> {
  const sha = await withLimit(watch.mergedAt(a.prUrl, a.headSha), limitMs);
  if (sha !== null) store.recordUnitMerged?.(a.unitId);
}

/** Runs `one` on every item, oldest first; an item whose record throws is left for the next pass. */
async function each<T>(items: readonly T[], one: (item: T) => Promise<void>, what = "a verdict"): Promise<void> {
  for (const item of items) {
    try {
      await one(item);
    } catch {
      process.stderr.write(`relevo-desk: ${what} could not be recorded; the next pass retries\n`);
    }
  }
}

/**
 * One pass over every pending submission, oldest first: J4-J5, then J6, then the queued merges when
 * this desk merges (RELE-63), then the accepted units whose pull request may have been merged. A submission whose record
 * throws (a bad row, a busy store) is left for the next pass; the others go on.
 */
export async function judgeTick(store: DeskStore, deps: JudgeDeps, now: Date, limitMs = JUDGE_CALL_LIMIT_MS): Promise<void> {
  const pass: Pass = { store, deps, now, limitMs };
  await each(store.pendingVerdicts(), (p) => judgeOne(pass, p));
  await each(store.pendingAdversarial(), (p) => adversarialOne(pass, p));
  const merger = mergerOf(deps);
  if (merger !== null) {
    const mergeable = mergeableNow(store, deps);
    const policySha = policyShaOf(deps.config.auto_merge);
    await each(store.pendingMerges().filter(mergeable), (m) => mergeOne(store, merger, limitMs, m, policySha), "a merge");
  }
  const watch = deps.mergeWatch;
  if (watch !== undefined) await each(store.acceptedUnits?.() ?? [], (a) => watchOne(store, watch, limitMs, a), "a merged unit");
}

/**
 * Runs `judgeTick` every `everyMs`, one pass at a time (a pass still running when the next is due
 * skips it). The timer is `unref`: it never keeps the process alive. Returns the stop function.
 */
export function startJudgeLoop(
  store: DeskStore,
  deps: JudgeDeps,
  clock: () => Date,
  everyMs: number = JUDGE_EVERY_MS,
): () => void {
  let inFlight = false;
  const timer = setInterval(() => {
    if (inFlight) return;
    inFlight = true;
    judgeTick(store, deps, clock())
      .catch(() => process.stderr.write("relevo-desk: a judge pass failed; the next one retries\n"))
      .finally(() => {
        inFlight = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
