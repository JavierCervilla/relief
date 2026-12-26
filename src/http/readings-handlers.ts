/**
 * The reads the screens show (RELE-39): `GET /desk/v1/units`, `GET /desk/v1/inbox` and
 * `GET /desk/v1/units/:id/submissions`, for readers and people only, and `GET /desk/v1/units/:id`
 * (any scope, moved here from `routes.ts` in RELE-64 so the living canvas watches it). As for the decisions, the
 * query string is checked whole: an unknown or repeated parameter, a value outside the contract or a
 * cursor the desk did not give is a 400, never a filter silently dropped.
 */

import { z } from "zod";

import { approvalHash } from "../desk/approval-hash.js";
import { RepoSchema, UnitIdSchema } from "../desk/primitives.js";
import { InboxSchema, UnitPageSchema, UnitSubmissionsSchema, UnitViewSchema } from "../desk/readings.js";
import { decodeCursor } from "../desk/store/decision-ops.js";
import { UNIT_ID_PATTERN } from "../desk/store/unit-list-ops.js";
import { UnitStateSchema } from "../desk/unit.js";
import { unitForAgent } from "./agent-view.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

const UnitsQuerySchema = z
  .object({ state: UnitStateSchema.optional(), repo: RepoSchema.optional(), cursor: z.string().optional() })
  .strict();
const NoQuerySchema = z.object({}).strict();

/** The query as `schema` reads it, or the 400 to answer. */
export function readQuery<T>(ctx: HandlerContext, schema: z.ZodType<T>, says: string): { query: T } | { reply: JsonReply } {
  const keys = [...ctx.query.keys()];
  if (new Set(keys).size !== keys.length) return { reply: failure("bad_request", "a query parameter is repeated") };
  const query = schema.safeParse(Object.fromEntries(ctx.query));
  return query.success ? { query: query.data } : { reply: failure("bad_request", says) };
}

export function unitsHandler(ctx: HandlerContext): JsonReply {
  const read = readQuery(ctx, UnitsQuerySchema, "the query does not match: state, repo and cursor only");
  if ("reply" in read) return read.reply;
  const { state, repo, cursor } = read.query;
  const after = cursor === undefined ? undefined : decodeCursor(cursor, UNIT_ID_PATTERN);
  // A cursor names a unit of this desk's; its state, and so its place on the list, may have moved since.
  const known = after === undefined || (after !== null && ctx.store.unit(after.id) !== null);
  if (after === null || !known) return failure("bad_request", "not a cursor this desk gave");
  return json(200, ctx.store.units({ state, repo, cursor: after }), UnitPageSchema);
}

export function inboxHandler(ctx: HandlerContext): JsonReply {
  const read = readQuery(ctx, NoQuerySchema, "the inbox takes no query parameter");
  if ("reply" in read) return read.reply;
  return json(200, ctx.store.inbox(), InboxSchema);
}

/** Every submission of the unit, newest first, as JSON: readers and people read it whole. */
export function unitSubmissionsHandler(ctx: HandlerContext): JsonReply {
  const id = UnitIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a unit id");
  const list = ctx.store.unitSubmissions(id.data);
  if (list === null) return failure("not_found", "no such unit");
  return json(200, list, UnitSubmissionsSchema);
}

/**
 * A unit by id. An agent never sees a `proposed` one: it is unapproved text (I1), and for an agent
 * it does not exist yet. A reader (any client with a read token) does. An agent gets the earlier
 * giveups without their free text (`agent-view.ts`). A reader or a person also gets the hash a publish
 * would have to carry today (RELE-39).
 */
export function unitHandler(ctx: HandlerContext): JsonReply {
  const id = UnitIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a unit id");
  const unit = ctx.store.unit(id.data);
  if (unit === null || (ctx.who.scope === "agent" && unit.state === "proposed")) {
    return failure("not_found", "no such unit");
  }
  const shown = ctx.who.scope === "agent" ? unitForAgent(unit) : unit;
  const review = ctx.who.scope === "agent" ? {} : { approval_hash: approvalHash(unit) };
  return json(200, { ...shown, ...review }, UnitViewSchema);
}
