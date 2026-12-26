/**
 * `POST /desk/v1/submit` and `GET /desk/v1/submissions/:id` (RELE-11, design doc RELE-4 §3). The
 * store binds the submission to its lease and keeps the caps; the judge's J1-J3 run here, before the
 * `202`, because they are the desk's own and cheap: the `202` still says `judging`, since J4-J6 come
 * later. If the judge throws (forge or git unreachable, see `judge.ts`) the server answers
 * `500 internal_error`: the submission stays stored in `judging` without its J1-J3 judgement, and
 * repeating the request with the same Idempotency-Key judges it again.
 */

import { judge } from "../desk/judge/judge.js";
import { SubmissionIdSchema } from "../desk/primitives.js";
import { IdempotencyKeySchema, SubmissionResponseSchema, SubmitResponseSchema } from "../desk/protocol.js";
import type { SubmitRequest, SubmitResult } from "../desk/store/desk-store.js";
import { single } from "./auth.js";
import { agentHandle, gone } from "./lease-handlers.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

function refused(result: Exclude<SubmitResult, { submission: unknown }>): JsonReply {
  if (result.error === "lease_gone") return gone({ withdrawn: true, reason: result.reason });
  if (result.error === "too_many") return failure("bad_request", "this lease already has its 3 submissions");
  if (result.error === "too_many_strays") {
    return failure("bad_request", "you already have 10 submissions in 24 h on leases that are not yours: submit on your own");
  }
  if (result.error === "key_reused") return failure("bad_request", "this Idempotency-Key was used with another body");
  return failure("bad_request", `this head_sha was already submitted on this lease: ${result.submissionId}`);
}

export async function submitHandler(ctx: HandlerContext): Promise<JsonReply> {
  const key = IdempotencyKeySchema.safeParse(single(ctx.headers, "idempotency-key"));
  if (!key.success) return failure("bad_request", "Idempotency-Key is required: 8 to 128 of A-Z a-z 0-9 _ -");
  if (ctx.judge === null) return failure("unavailable", "this desk has no judge configured: submission is closed");
  const handle = agentHandle(ctx);
  const result = ctx.store.submit({ handle, idempotencyKey: key.data, request: ctx.body as SubmitRequest });
  if ("error" in result) return refused(result);
  const { submission } = result;
  if (!result.judged) ctx.store.recordJudgement(submission.id, await judge(submission, ctx.judge));
  return json(202, { submission_id: submission.id, state: "judging" }, SubmitResponseSchema);
}

/** Only its sender reads a submission; anyone else gets the 404 of an unknown id. */
export function submissionHandler(ctx: HandlerContext): JsonReply {
  const id = SubmissionIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a submission id");
  const submission = ctx.store.submission(agentHandle(ctx), id.data);
  if (submission === null) return failure("not_found", "no such submission of yours");
  return json(200, submission, SubmissionResponseSchema);
}
