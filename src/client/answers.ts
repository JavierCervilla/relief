/**
 * Reads one desk answer for `relevo-client` (RELE-19). Every answer is checked against the contract
 * before any of it is used, and only closed fields leave: a reason from an enum, an error code, ids
 * and times. The desk's message text and the unit's text stay here.
 */

import {
  BeatResponseSchema,
  ErrorResponseSchema,
  GoneResponseSchema,
  LeaseSchema,
  NextResponseSchema,
} from "../desk/protocol.js";
import type { DeskAnswer, NoAnswer } from "../mcp/desk-client.js";
import type { BeatState, Outcome } from "./outcomes.js";

/** An outcome, a wait before asking again, or a beat that went through. */
export type Step = Outcome | { wait: number } | { beat: BeatState };

/** One request every 2 seconds at most (JOIN.md, «When to stop»). */
export const MIN_GAP_S = 2;
const BEAT_EVERY_S: number = LeaseSchema.shape.beat_every_s.value;
/** What to wait when a 429 or 503 comes without a `Retry-After` the client can read. */
const BUSY_DEFAULT_S: Record<number, number> = { 429: MIN_GAP_S, 503: 60 };

export function readAnswer(answer: DeskAnswer | NoAnswer, kind: "next" | "beat" | "join"): Step {
  if ("failed" in answer) return { outcome: "unreachable" };
  if (answer.status === 200 && kind === "next") return readNext(answer.json);
  if (answer.status === 200 && kind === "beat") return readBeat(answer.json);
  const busy = BUSY_DEFAULT_S[answer.status];
  if (busy !== undefined) return { wait: Math.max(answer.retryAfterS ?? busy, MIN_GAP_S) };
  if (answer.status === 410) return readGone(answer.json);
  return readError(answer.status, answer.json);
}

function readNext(json: unknown): Step {
  const parsed = NextResponseSchema.safeParse(json);
  if (!parsed.success) return { outcome: "invalid_answer", status: 200 };
  const answer = parsed.data;
  if (answer.lease === null) return { wait: Math.max(answer.retry_after_s, MIN_GAP_S) };
  const { lease } = answer;
  return {
    outcome: "leased",
    lease_id: lease.id,
    unit_id: lease.unit_id,
    max_until: lease.max_until,
    remaining_s: answer.remaining_s,
    beat_every_s: lease.beat_every_s,
  };
}

function readBeat(json: unknown): Step {
  const parsed = BeatResponseSchema.safeParse(json);
  if (!parsed.success) return { outcome: "invalid_answer", status: 200 };
  const { expires_at, remaining_s } = parsed.data;
  return { beat: { expires_at, remaining_s, beat_every_s: BEAT_EVERY_S } };
}

function readGone(json: unknown): Step {
  const parsed = GoneResponseSchema.safeParse(json);
  return parsed.success ? { outcome: "gone", reason: parsed.data.reason } : { outcome: "invalid_answer", status: 410 };
}

function readError(status: number, json: unknown): Step {
  const parsed = ErrorResponseSchema.safeParse(json);
  if (!parsed.success) return { outcome: "invalid_answer", status };
  const { error, lease } = parsed.data;
  if (error === "join_outdated") return { outcome: "join_outdated" };
  if (error !== "already_yours" || lease === undefined) return { outcome: "refused", status, error };
  return {
    outcome: "already_yours",
    lease_id: lease.id,
    unit_id: lease.unit_id,
    max_until: lease.max_until,
    beat_every_s: lease.beat_every_s,
  };
}
