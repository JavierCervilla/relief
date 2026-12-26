/**
 * The adversary's routes (RELE-13, J6): `GET /desk/v1/adversarial/pending` lists the submissions
 * waiting for the adversarial pass, `POST /desk/v1/adversarial/repros` delivers its repros. Only the
 * `adversary` scope reaches them, with no agent headers: the adversary follows its own skill, not
 * JOIN.md. The delivery is checked against git here, synchronously, and stored only when every check
 * passes; a commit the desk's clone lacks is `500` with nothing stored.
 */

import { checkDelivery } from "../desk/judge/repro-delivery.js";
import { AdversarialPendingSchema, ReproDeliveryResponseSchema } from "../desk/protocol.js";
import type { DeliverResult, ReproDelivery } from "../desk/store/desk-store.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

const OWN = "you sent this submission: another adversary attacks it";

/** The adversary's Relevo name, from its token record. Routes that call this admit the adversary scope only. */
function adversaryHandle(ctx: HandlerContext): string {
  if (ctx.who.scope !== "adversary") throw new Error("an adversary route was reached by another scope");
  return ctx.who.handle;
}

/** An adversary never attacks its own account's submissions: same person, another token (J6). */
const ownAccount = (ctx: HandlerContext, adversary: string, agent: string | undefined): boolean =>
  agent !== undefined && ctx.tokens.sameAccount(adversary, agent);

export function adversarialPendingHandler(ctx: HandlerContext): JsonReply {
  const adversary = adversaryHandle(ctx);
  const { pending } = ctx.store.adversarialPending(adversary, ctx.tokens.accountHandles(adversary));
  return json(200, { pending }, AdversarialPendingSchema);
}

function delivered(result: DeliverResult): JsonReply {
  if (result === "recorded" || result === "repeated") return json(202, { state: "judging" }, ReproDeliveryResponseSchema);
  if (result.error === "different") return failure("bad_request", "this submission already has another delivery");
  if (result.error === "late") return failure("bad_request", "past deliver_by: the delivery is closed");
  if (result.error === "ratchet_changed") {
    return failure("bad_request", "the unit's ratchet changed while the delivery was checked: read the queue again");
  }
  return failure("bad_request", "the submission does not wait for the adversarial pass");
}

export async function reproDeliveryHandler(ctx: HandlerContext): Promise<JsonReply> {
  if (ctx.judge === null) return failure("unavailable", "this desk has no judge configured: delivery is closed");
  const adversary = adversaryHandle(ctx);
  const delivery = ctx.body as ReproDelivery;
  const target = ctx.store.adversarialTarget(delivery.submission_id, { adversary, delivery });
  if (target === null) return failure("bad_request", "no such submission");
  if (target.handle === adversary.toLowerCase()) return failure("forbidden_scope", OWN);
  if (ownAccount(ctx, adversary, target.handle)) return failure("forbidden_scope", OWN);
  // Before git: once J6 decided, the delivery's own repros may be in the unit's ratchet already.
  if (target.repeated === true) return delivered("repeated");
  const check = await checkDelivery(delivery, target, ctx.judge);
  if ("problem" in check) return failure("bad_request", check.problem);
  return delivered(ctx.store.deliverRepros({ adversary, delivery, blobs: check.blobs, kept: target.kept }));
}
