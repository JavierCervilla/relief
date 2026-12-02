/**
 * The judge's poller (RELE-12): every pass reads the submissions whose J1-J3 passed and whose J4-J5
 * have not decided, runs J4-J5 on each (`judgeLater`, awaiting the forge and CI outside any store
 * transaction) and records what decided. A port that throws on one submission leaves that one as it
 * is until the next pass, and the others go on. Past `JUDGE_DEADLINE_MS` from J1-J3, a submission
 * whose J4 or J5 still waits (or whose ports do not answer) is FAULT runner_lost, so no unit waits
 * for CI for ever. J6's deadline is RELE-13's.
 *
 * No webhook: a pass every `JUDGE_EVERY_MS`, started by the server only when it has a judge.
 */

import type { DeskStore, Judgement, PendingVerdict } from "../store/desk-store.js";
import { judgeLater, runnerLost, waiting, type JudgeDeps } from "./judge.js";

/** How long J4-J5 may wait for CI, counted from when J1-J3 were recorded. */
export const JUDGE_DEADLINE_MS = 60 * 60_000;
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
  const judgement = await laterOrNull(p, deps, limitMs);
  const undecided = judgement === null || waiting(judgement);
  if (undecided && now.getTime() - p.judgedAt >= JUDGE_DEADLINE_MS) store.recordVerdict(p.id, runnerLost(judgement));
  else if (judgement !== null && !undecided) store.recordVerdict(p.id, judgement);
}

/**
 * One pass over every pending submission, oldest first. A submission whose record throws (a bad row,
 * a busy store) is left for the next pass; the others go on.
 */
export async function judgeTick(store: DeskStore, deps: JudgeDeps, now: Date, limitMs = JUDGE_CALL_LIMIT_MS): Promise<void> {
  const pass: Pass = { store, deps, now, limitMs };
  for (const p of store.pendingVerdicts()) {
    try {
      await judgeOne(pass, p);
    } catch {
      process.stderr.write("relevo-desk: a verdict could not be recorded; the next pass retries\n");
    }
  }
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
