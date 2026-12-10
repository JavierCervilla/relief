/**
 * What the screen does with each answer of the desk to a decision
 * (RELE-44): the row leaves, the unit is read again, the session ended, or
 * the person is told and can retry. The web decides nothing: it only
 * reports what the desk answered.
 */

import type { Result } from "../api/call.js";
import type { Decided } from "../api/units.js";
import type { MessageKey } from "../i18n/i18n.js";

export type Kind = "publish" | "reject";

/**
 * `leave`: the row leaves and the next unit opens. `reread`: read the
 * unit again and sign again. `expire`: the session ended. `retry`: the
 * person may send it again (safe: it is bound to the hash). `stay`: told.
 */
export type Effect = "leave" | "reread" | "expire" | "retry" | "stay";

export interface Outcome {
  effect: Effect;
  /** `done` goes to the live region; the rest is a band over the unit. */
  tone: "done" | "changed" | "notice" | "error";
  key: MessageKey;
  vars: Record<string, string | number>;
}

type Failure = Extract<Result<unknown>, { ok: false }>;

function conflict(id: string, failure: Failure): Outcome | null {
  const error = failure.error;
  if (error?.error === "stale_hash") {
    return { effect: "reread", tone: "changed", key: "inbox.stale", vars: {} };
  }
  if (error?.error === "already_decided") {
    const decision = error.decision_id ?? "D-?";
    const vars = { id, decision };
    return { effect: "leave", tone: "notice", key: "inbox.already", vars };
  }
  if (error?.error === "wrong_state") {
    const vars = { id, state: error.state ?? "?" };
    return { effect: "leave", tone: "notice", key: "inbox.wrongState", vars };
  }
  return null;
}

/** A failed read or write that is not a conflict: retry or told. */
export function failed(failure: Failure): Outcome {
  const { status, error } = failure;
  if (status === 0) {
    return { effect: "retry", tone: "error", key: "inbox.offline", vars: {} };
  }
  if (status === 429) {
    const seconds = error?.retry_after_s ?? 0;
    const vars = { seconds };
    return { effect: "retry", tone: "error", key: "inbox.busy", vars };
  }
  const vars = { status, code: error?.error ?? "?" };
  if (status >= 500) {
    return { effect: "retry", tone: "error", key: "inbox.down", vars };
  }
  return { effect: "stay", tone: "error", key: "inbox.refused", vars };
}

/**
 * The screen's next step after the desk answered `answer` on `id`. With a
 * note, a `400` is the note: the web builds the rest from the desk's data.
 */
export function outcomeOf(
  kind: Kind,
  id: string,
  answer: Result<Decided>,
  noted = false,
): Outcome {
  if (answer.ok) {
    const { state, decision_id: decision } = answer.data;
    const key = kind === "publish" ? "inbox.published" : "inbox.rejected";
    return { effect: "leave", tone: "done", key, vars: { id, state, decision } };
  }
  if (answer.status === 401) {
    return { effect: "expire", tone: "error", key: "inbox.expired", vars: {} };
  }
  if (answer.status === 400 && noted) {
    return { effect: "stay", tone: "error", key: "inbox.noteRefused", vars: {} };
  }
  return conflict(id, answer) ?? failed(answer);
}
