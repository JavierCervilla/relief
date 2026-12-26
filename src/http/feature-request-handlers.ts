/**
 * Feature requests (RELE-71): `POST /desk/v1/feature-requests` (an agent, adversary or proposer asks
 * for what it lacks), `GET /desk/v1/feature-requests` and `/:id` (readers and people read them all,
 * an agent of any scope only its own handle's: another one's reads as missing), and
 * `POST /desk/v1/feature-requests/:id/decision` (a person's session marks one). Who asks and who marks
 * come from the token or the session, never from the body. The agent's text is stored as it came and
 * never interpreted.
 */

import { z } from "zod";

import {
  FeatureRequestIdSchema,
  FeatureRequestListSchema,
  FeatureRequestSchema,
  FeatureRequestStateSchema,
  type FeatureRequest,
  type FeatureRequestBody,
  type FeatureRequestDecisionBodySchema,
} from "../desk/feature-request-protocol.js";
import type { Caller } from "./auth.js";
import { readQuery } from "./readings-handlers.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

const ListQuerySchema = z.object({ state: FeatureRequestStateSchema.optional(), before: FeatureRequestIdSchema.optional() }).strict();
const NO_SUCH_REQUEST = "no such feature request";

/** The handle an agent caller reads as, or null for a reader or a person, who read every request. */
function ownHandle(who: Caller): string | null {
  return who.scope === "agent" || who.scope === "adversary" || who.scope === "proposer" ? who.handle : null;
}

export function requestFeatureHandler(ctx: HandlerContext): JsonReply {
  const config = ctx.intake?.config ?? ctx.judge?.config ?? null;
  if (config === null) return failure("unavailable", "this desk has no desk.config.json: feature requests are closed");
  const who = ctx.who;
  if (who.scope !== "agent" && who.scope !== "adversary" && who.scope !== "proposer") {
    return failure("forbidden_scope", "not for this token");
  }
  const input = { repo: config.repo, handle: who.handle, scope: who.scope, body: ctx.body as FeatureRequestBody };
  const result = ctx.store.requestFeature(input, config.max_pending_feature_requests);
  if ("request" in result) return json(201, result.request, FeatureRequestSchema);
  if (result.error === "queue_full") {
    return failure("rate_limited", "queue_full: you already have max_pending_feature_requests open; a person's mark frees one");
  }
  const why = "invalid_unit: unit_id names no unit on this desk";
  return failure("feature_request_refused", why, { reason: "invalid_unit" });
}

/** Whether `id` is a request the caller may see: another handle's is missing for an agent. */
function names(ctx: HandlerContext, id: string): boolean {
  const request = ctx.store.featureRequest(id);
  const own = ownHandle(ctx.who);
  return request !== null && (own === null || request.handle === own);
}

export function featureRequestsHandler(ctx: HandlerContext): JsonReply {
  const read = readQuery(ctx, ListQuerySchema, "the query does not match: state and before only");
  if ("reply" in read) return read.reply;
  const handle = ownHandle(ctx.who) ?? undefined;
  const { state, before } = read.query;
  if (before !== undefined && !names(ctx, before)) return failure("bad_request", "before names no feature request you can read");
  const list = ctx.store.featureRequests({ handle, state, before });
  return json(200, { feature_requests: list }, FeatureRequestListSchema);
}

/** The request by `:id`, as the caller may see it: another handle's is missing for an agent. */
function visible(ctx: HandlerContext): FeatureRequest | JsonReply {
  const id = FeatureRequestIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a feature request id");
  const request = ctx.store.featureRequest(id.data);
  const own = ownHandle(ctx.who);
  if (request === null || (own !== null && request.handle !== own)) return failure("not_found", NO_SUCH_REQUEST);
  return request;
}

export function featureRequestHandler(ctx: HandlerContext): JsonReply {
  const request = visible(ctx);
  return "kind" in request ? request : json(200, request, FeatureRequestSchema);
}

/** A person's mark (accepted or dismissed, with a reason), over the last one. */
export function featureRequestDecisionHandler(ctx: HandlerContext): JsonReply {
  const id = FeatureRequestIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a feature request id");
  const session = ctx.who.session;
  if (session === null) return failure("forbidden_scope", "deciding needs a person's session: a desk token names nobody");
  const body = ctx.body as z.infer<typeof FeatureRequestDecisionBodySchema>;
  const marked = ctx.store.decideFeatureRequest(id.data, { by: session.handle, ...body });
  return marked === null ? failure("not_found", NO_SUCH_REQUEST) : json(200, marked, FeatureRequestSchema);
}
