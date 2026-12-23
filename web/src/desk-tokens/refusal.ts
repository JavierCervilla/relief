/**
 * What «Tokens» does with an answer the desk refused: what to say, and
 * whether to wait before reading again.
 */

import type { Result } from "../api/call.js";
import { failed, type Outcome } from "../inbox/outcome.js";

type Failure = Extract<Result<unknown>, { ok: false }>;

const ENDED: Outcome =
  { effect: "expire", tone: "error", key: "inbox.expired", vars: {} };

/**
 * What to say of a failed answer. A 401 is said too: the page stays while
 * a new token is on it (RELE-90).
 */
export function refusal(answer: Failure, onExpired: () => void): Outcome {
  if (answer.status !== 401) return failed(answer);
  onExpired();
  return ENDED;
}

/** The longest wait kept quiet: a longer one is said, with «Retry». */
const QUIET_S = 5;

/** The ms to wait before reading again, or null when it must be said. */
export function waitOf(answer: Failure, patience: number): number | null {
  if (answer.status !== 429 || patience === 0) return null;
  const seconds = Math.max(1, answer.error?.retry_after_s ?? 1);
  return seconds > QUIET_S ? null : seconds * 1000;
}
