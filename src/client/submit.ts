/**
 * `relevo-client submit` (U-relief-0031): a submission that survives the desk's `500` on a head its
 * clone has not fetched yet. The clone fetches about once a minute and the pull request's head lags a
 * push by seconds, so the first try waits for both; a `500` or no answer is repeated with the same
 * `Idempotency-Key`, as JOIN.md says, so the submission the desk stored is the one that gets judged.
 */

import { SubmitResponseSchema } from "../desk/protocol.js";
import type { DeskAnswer, NoAnswer } from "../mcp/desk-client.js";
import { MIN_GAP_S, readAnswer } from "./answers.js";
import type { LoopDeps } from "./loop.js";
import type { Outcome } from "./outcomes.js";

export interface SubmitOptions {
  joinSha256: string;
  leaseId: string;
  prUrl: string;
  headSha: string;
}

/** Long enough for the desk's clone (it fetches about once a minute) and the forge to see the push. */
export const SETTLE_S = 60;
/** The waits before each repeat of a `500` or of no answer; then the outcome is `unreachable`. */
const RETRY_WAITS_S: readonly number[] = [15, 30, 60, 60, 120];
const NAP_S = 5;

type Try = { done: Outcome } | { retry: true } | { wait: number };

export async function submitUnit(deps: LoopDeps, options: SubmitOptions): Promise<Outcome> {
  const joined = await checkJoin(deps, options.joinSha256);
  if (joined !== null) return joined;
  if (await nap(deps, SETTLE_S)) return { outcome: "stopped" };
  const key = { "idempotency-key": deps.newKey() };
  const body = { lease_id: options.leaseId, pr_url: options.prUrl, head_sha: options.headSha };
  let retries = 0;
  for (;;) {
    const step = readSubmit(await deps.desk.call("POST", "/desk/v1/submit", body, key));
    if ("done" in step) return step.done;
    const wait = "wait" in step ? step.wait : RETRY_WAITS_S[retries++];
    if (wait === undefined) return { outcome: "unreachable" };
    if (await nap(deps, Math.max(wait, MIN_GAP_S))) return { outcome: "stopped" };
  }
}

function readSubmit(answer: DeskAnswer | NoAnswer): Try {
  if ("failed" in answer || answer.status === 500) return { retry: true };
  if (answer.status === 202) {
    const parsed = SubmitResponseSchema.safeParse(answer.json);
    if (!parsed.success) return { done: { outcome: "invalid_answer", status: 202 } };
    return { done: { outcome: "submitted", submission_id: parsed.data.submission_id } };
  }
  const step = readAnswer(answer, "join");
  if ("wait" in step) return step;
  if ("outcome" in step) return { done: step };
  return { done: { outcome: "invalid_answer", status: answer.status } };
}

/** JOIN.md first, as `wait` and `beat` do: a desk that serves another one gets nothing sent. */
async function checkJoin(deps: LoopDeps, joinSha256: string): Promise<Outcome | null> {
  for (;;) {
    if (await nap(deps, MIN_GAP_S)) return { outcome: "stopped" };
    const step = readJoin(await deps.desk.join(), joinSha256);
    if (!("wait" in step)) return step.done;
    if (await nap(deps, step.wait)) return { outcome: "stopped" };
  }
}

function readJoin(answer: DeskAnswer | NoAnswer, joinSha256: string): { done: Outcome | null } | { wait: number } {
  if ("failed" in answer) return { done: { outcome: "unreachable" } };
  if (answer.status === 200) return { done: answer.bodySha256 === joinSha256 ? null : { outcome: "join_outdated" } };
  const step = readAnswer(answer, "join");
  if ("wait" in step) return step;
  return { done: "outcome" in step ? step : { outcome: "invalid_answer", status: answer.status } };
}

/** Sleeps `seconds` in short naps; true when the owner asked to stop meanwhile. */
async function nap(deps: LoopDeps, seconds: number): Promise<boolean> {
  let left = seconds;
  while (left > 0) {
    const slice = Math.min(NAP_S, left);
    await deps.sleep(slice);
    left -= slice;
    if (deps.stopRequested()) return true;
  }
  return false;
}
