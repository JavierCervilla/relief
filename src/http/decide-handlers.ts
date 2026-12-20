/**
 * `POST /desk/v1/units/:id/publish`, `/reject` and `/withdraw` (RELE-40): a person's decisions on a
 * unit. Who decides is the session's person, handle and `sub`, never a body field. A `desk-token`
 * human token names no person, so it cannot decide: 403. The CSRF rule and the session's budget are
 * the server's, as for every cookie-authenticated write (RELE-38).
 */

import type { z } from "zod";

import { DecidedResponseSchema, type PublishRequestSchema, type RejectRequestSchema, type WithdrawRequestSchema } from "../desk/decide-protocol.js";
import { UnitIdSchema } from "../desk/primitives.js";
import { noteFits } from "../desk/store/decision-note.js";
import type { DecideResult, DecisionInput } from "../desk/store/desk-store.js";
import { ApprovalSchema } from "../desk/unit.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

type Decider = { by: string; sub: string; unitId: string };

/** The unit and the person deciding, or the refusal. */
function decider(ctx: HandlerContext): Decider | JsonReply {
  const id = UnitIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a unit id");
  const session = ctx.who.session;
  // A maintainer token (RELE-51) decides in the name of the person who minted it: its handle signs,
  // that person's `sub` answers for it.
  if (ctx.who.scope === "maintainer") return { by: ctx.who.handle, sub: ctx.who.sub, unitId: id.data };
  if (session === null) return failure("forbidden_scope", "deciding needs a person's session: a desk token names nobody");
  return { by: session.handle, sub: session.sub, unitId: id.data };
}

function answer(unitId: string, result: DecideResult): JsonReply {
  if ("decided" in result) {
    return json(200, { unit_id: unitId, state: result.state, decision_id: result.decision_id }, DecidedResponseSchema);
  }
  switch (result.error) {
    case "not_found":
      return failure("not_found", "no such unit");
    case "stale_hash":
      return failure("stale_hash", "the unit changed since you read it", { approvalHash: result.approval_hash });
    case "already_decided":
      return failure("already_decided", "a person already decided this unit", { decisionId: result.decision_id });
    case "wrong_state":
      return failure("wrong_state", "the unit's state does not admit this decision", { state: result.state });
  }
}

function decide(ctx: HandlerContext, input: (who: { by: string; sub: string }) => DecisionInput): JsonReply {
  const who = decider(ctx);
  if ("kind" in who) return who;
  const decision = input({ by: who.by, sub: who.sub });
  if (!noteFits(decision.note)) return failure("bad_request", "a note has at most 2 KiB of UTF-8");
  return answer(who.unitId, ctx.store.decide(who.unitId, decision));
}

export function publishHandler(ctx: HandlerContext): JsonReply {
  // The unit's approval refuses a handle shaped like a credential, which the decision would take.
  const by = ctx.who.scope === "maintainer" ? ctx.who.handle : ctx.who.session?.handle;
  if (by !== undefined && !ApprovalSchema.shape.approved_by.safeParse(by).success) {
    return failure("forbidden_scope", "your handle cannot sign an approval: ask whoever runs the desk");
  }
  const body = ctx.body as z.infer<typeof PublishRequestSchema>;
  return decide(ctx, (who) => ({ kind: "publish", ...who, ...body, note: body.note ?? null }));
}

export function rejectHandler(ctx: HandlerContext): JsonReply {
  const body = ctx.body as z.infer<typeof RejectRequestSchema>;
  return decide(ctx, (who) => ({ kind: "reject", ...who, ...body, note: body.note ?? null }));
}

export function withdrawHandler(ctx: HandlerContext): JsonReply {
  const body = ctx.body as z.infer<typeof WithdrawRequestSchema>;
  return decide(ctx, (who) => ({ kind: "withdraw", ...who, ...body, note: body.note ?? null }));
}
