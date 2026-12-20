/**
 * Disputes over HTTP (RELE-30): `GET /desk/v1/repros?status=disputed` for readers and people, and
 * `POST /desk/v1/repros/:id/decision` for a person's session. As for the other lists, the query
 * string is checked whole; as for RELE-40's decisions, who decides is the session's person and a
 * `desk-token` human token, which names nobody, gets 403.
 */

import { z } from "zod";

import { DisputePageSchema, ReproDecidedResponseSchema, type ReproDecisionRequestSchema } from "../desk/dispute-protocol.js";
import { ReproIdSchema } from "../desk/protocol.js";
import { decodeCursor } from "../desk/store/decision-ops.js";
import { noteFits } from "../desk/store/decision-note.js";
import type { ReproDecideResult } from "../desk/store/desk-store.js";
import { REPRO_ID_PATTERN } from "../desk/store/dispute-ops.js";
import { readQuery } from "./readings-handlers.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

/** Only the disputes for now: `status` is required, so another status later changes no client. */
const ReprosQuerySchema = z.object({ status: z.literal("disputed"), cursor: z.string().optional() }).strict();

export function reprosHandler(ctx: HandlerContext): JsonReply {
  const read = readQuery(ctx, ReprosQuerySchema, "the query does not match: status=disputed and cursor only");
  if ("reply" in read) return read.reply;
  const { cursor } = read.query;
  const after = cursor === undefined ? undefined : decodeCursor(cursor, REPRO_ID_PATTERN);
  if (after === null) return failure("bad_request", "not a cursor this desk gave");
  return json(200, ctx.store.disputes({ cursor: after }), DisputePageSchema);
}

function answer(reproId: string, result: ReproDecideResult): JsonReply {
  if ("decided" in result) {
    return json(200, { repro_id: reproId, status: result.status, decision_id: result.decision_id }, ReproDecidedResponseSchema);
  }
  if (result.error === "not_found") return failure("not_found", "no disputed repro with this id");
  return failure("already_decided", "a person already decided this dispute", { decisionId: result.decision_id });
}

export function reproDecisionHandler(ctx: HandlerContext): JsonReply {
  const id = ReproIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a repro id");
  const session = ctx.who.session;
  if (session === null) return failure("forbidden_scope", "deciding needs a person's session: a desk token names nobody");
  const body = ctx.body as z.infer<typeof ReproDecisionRequestSchema>;
  const input = { kind: body.decision, by: session.handle, sub: session.sub, note: body.note ?? null };
  if (!noteFits(input.note)) return failure("bad_request", "a note has at most 2 KiB of UTF-8");
  return answer(id.data, ctx.store.decideRepro(id.data, input));
}
