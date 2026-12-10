/**
 * Hold to decide (RELE-37, fourth pass): a decision is a press held for
 * `HOLD_MS`; letting go before that cancels it. A pure machine driven by
 * the time the caller reads, so it is tested without a clock.
 */

export const HOLD_MS = 1000;

export type Hold =
  | { kind: "idle" }
  | { kind: "holding"; since: number; progress: number }
  | { kind: "done" }
  | { kind: "cancelled" };

export const IDLE: Hold = { kind: "idle" };

/** A press starts a hold; a second press while holding changes nothing. */
export function press(hold: Hold, now: number): Hold {
  if (hold.kind === "holding" || hold.kind === "done") return hold;
  return { kind: "holding", since: now, progress: 0 };
}

/** Time passes: the progress grows, and a full hold is done. */
export function tick(hold: Hold, now: number, ms = HOLD_MS): Hold {
  if (hold.kind !== "holding") return hold;
  const progress = Math.min(1, Math.max(0, (now - hold.since) / ms));
  return progress >= 1 ? { kind: "done" } : { ...hold, progress };
}

/** Letting go: a hold that is not done is cancelled. */
export function release(hold: Hold): Hold {
  return hold.kind === "holding" ? { kind: "cancelled" } : hold;
}

/** How much of the hold is held, 0..1, for the ink and the bar. */
export function progressOf(hold: Hold): number {
  if (hold.kind === "done") return 1;
  return hold.kind === "holding" ? hold.progress : 0;
}
