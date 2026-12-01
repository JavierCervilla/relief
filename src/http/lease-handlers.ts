/** `next`, `beat` and `release` over HTTP: the store decides, these map its answers to the wire. */

import { z } from "zod";

import { looksLikeCredential } from "../desk/primitives.js";
import {
  BeatResponseSchema,
  GoneResponseSchema,
  NextResponseSchema,
  ReleasedResponseSchema,
  type BeatRequestSchema,
} from "../desk/protocol.js";
import type { AgentIdentity, GoneResponse, NextRequest, ReleaseRequest } from "../desk/store/desk-store.js";
import { unitForAgent } from "./agent-view.js";
import { single } from "./auth.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

/**
 * `Idempotency-Key`, bounded: a UUID fits, a paragraph does not. It is stored with the lease, so
 * something shaped like a credential (a desk token, say) is refused here too.
 */
export const IdempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,128}$/)
  .refine((key) => !looksLikeCredential(key));

const GONE_STATUS = 410;
const NO_SUCH_LEASE = "no such lease of yours";

/** The agent's handle, from its token record. Routes that call this admit the agent scope only. */
export function agentHandle(ctx: HandlerContext): string {
  if (ctx.who.scope !== "agent") throw new Error("an agent route was reached by another scope");
  return ctx.who.handle;
}

/** The model and harness the agent declared in this request's headers. */
function agentIdentity(ctx: HandlerContext): AgentIdentity {
  if (ctx.agent === null) throw new Error("an agent route was reached without the agent context");
  return { model: ctx.agent.model, harness: ctx.agent.harness };
}

function gone(result: GoneResponse): JsonReply {
  return json(GONE_STATUS, result, GoneResponseSchema);
}

/**
 * A second `next` while holding one lease, without `another: true`, is `409 already_yours` with that
 * lease (design §3). The store says `concurrency_cap`; the lease it means is read back here.
 */
function alreadyYours(ctx: HandlerContext, handle: string, request: NextRequest): JsonReply | null {
  if (request.another === true) return null;
  const live = ctx.store.status(handle).leases;
  const [lease] = live;
  if (live.length !== 1 || lease === undefined) return null;
  return failure("already_yours", "you already hold a lease: work on it, or ask with another: true", { lease });
}

export function nextHandler(ctx: HandlerContext): JsonReply {
  const key = IdempotencyKeySchema.safeParse(single(ctx.headers, "idempotency-key"));
  if (!key.success) return failure("bad_request", "Idempotency-Key is required: 8 to 128 of A-Z a-z 0-9 _ -");
  const handle = agentHandle(ctx);
  const request = ctx.body as NextRequest;
  const response = ctx.store.next({ handle, idempotencyKey: key.data, request, agent: agentIdentity(ctx) });
  if (response.lease === null && response.why === "concurrency_cap") {
    const mine = alreadyYours(ctx, handle, request);
    if (mine !== null) return mine;
  }
  const body = response.lease === null ? response : { ...response, unit: unitForAgent(response.unit) };
  return json(200, body, NextResponseSchema);
}

export function beatHandler(ctx: HandlerContext): JsonReply {
  const { lease_id } = ctx.body as z.infer<typeof BeatRequestSchema>;
  const result = ctx.store.beat(agentHandle(ctx), lease_id);
  if ("error" in result) return failure("not_found", NO_SUCH_LEASE);
  if ("withdrawn" in result) return gone(result);
  return json(200, result, BeatResponseSchema);
}

export function releaseHandler(ctx: HandlerContext): JsonReply {
  const result = ctx.store.release(agentHandle(ctx), ctx.body as ReleaseRequest, agentIdentity(ctx));
  if ("withdrawn" in result) return gone(result);
  if (!("error" in result)) return json(200, result, ReleasedResponseSchema);
  if (result.error === "not_found") return failure("not_found", NO_SUCH_LEASE);
  return failure("bad_request", "submission is not open yet: release with out_of_time when you stop");
}
